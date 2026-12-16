"""运营公告与异常订单。复用 settings 存放管理状态，不改订单和资金记录。"""
import json
import secrets
import time
from pathlib import Path

from ..core.errors import ValidationMixin

CAMPUSES = ('all', 'gz-huali', 'jm-huali', 'zc-union')
BOARD = 'ops:bulletins:v1'
FOLLOW = 'ops:follow:'
PLATFORM_SETTINGS = 'ops:platform_settings:v1'
DEFAULT_PLATFORM_SETTINGS = {
    'revision': 0,
    'support_hours': '08:00–20:00',
    'trade_notice': '优先选教学楼、图书馆或宿舍楼下公共区域当面核对实物。',
    'night_market_enabled': True,
    'night_market_slogan': '今晚拆个校园盲袋，看看同学刚上架的好物。',
}
ORDER_STATUS_FILTERS = (
    'all', 'pending', 'paid', 'awaiting_handover',
    'completed', 'disputed', 'cancelled', 'refunded'
)
PRODUCT_STATUS_FILTERS = ('all', 'available', 'review', 'promoted', 'sold', 'removed')
PRODUCT_CATEGORY_FILTERS = ('', 'books', 'living', 'electronics', 'sports')
DUE = "(o.status='disputed' OR (o.status IN ('paid','awaiting_handover') AND o.appointment<?))"


class OperationsDesk(ValidationMixin):
    def _ops_lock(self, c, key, default):
        c.execute('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', (key, json.dumps(default)))
        lock = ' FOR UPDATE' if self.dialect == 'mysql' else ''
        row = c.execute('SELECT value FROM settings WHERE key=?' + lock, (key,)).fetchone()
        return json.loads(row['value'])

    @staticmethod
    def _ops_audit(c, u, kind, reason, now):
        c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                  (u, u, kind, reason, now))

    def public_bulletins(self, campus):
        self.require(campus in CAMPUSES, '无效校区')
        now = time.time()
        board = self._setting_json(BOARD, {})
        return {'items': [{k: item[k] for k in ('id','title','body','end','link','campus')}
                          for item in board.get('items', [])
                          if item['campus'] in ('all', campus) and item['start'] <= now < item['end']]}

    def bulletin_board(self, u, data=None):
        self.require_cap(u,'business_ops')
        empty = {'revision': 0, 'items': []}
        if data is None:
            return self._setting_json(BOARD, empty)
        now = time.time()
        with self.tx() as c:
            board = self._ops_lock(c, BOARD, empty)
            self.require(board['revision'] == data.get('revision'), '公告已变更，请刷新后再操作', 409)
            items = [x for x in board['items'] if x['end'] > now - 7*86400]
            action = data.get('action')
            if action == 'revoke':
                entry = next((x for x in items if x['id'] == data.get('id')), None)
                self.require(entry and entry['end'] > now, '公告已失效', 409)
                items.remove(entry)
                event = '撤回'
            else:
                self.require(action == 'schedule', '不支持的操作')
                campus, link = data.get('campus'), data.get('link')
                self.require(campus in CAMPUSES and link in ('none','night','free','publish','support'), '校区或入口无效')
                start, end = data.get('start'), data.get('end')
                self.require(type(start) is int and type(end) is int, '请填写起止时间')
                start = now if start == 0 else start
                self.require(now-300 <= start <= now+90*86400 and max(start,now) < end <= start+31*86400,
                             '最多提前 90 天排期，展示时间不超过 31 天')
                self.require(sum(x['end']>now for x in items)<20, '最多同时管理 20 条待展示及展示中的公告')
                self.require(not any(x['campus']==campus and x['start']<end and start<x['end'] for x in items),
                             '该范围已有重叠时段，请调整排期或撤回原公告',409)
                entry = dict(id=secrets.token_hex(8), title=self.text(data.get('title'),32,'标题'),
                             body=self.text(data.get('body'),180,'正文'), campus=campus,
                             link=link, start=start, end=end, author=u)
                items.insert(0,entry)
                event = '排期'
            live = [x for x in items if x['end']>now]
            history = sorted((x for x in items if x['end']<=now),key=lambda x:-x['end'])[:10]
            board = {'revision':board['revision']+1, 'items':live+history}
            self._set_setting_json(c, BOARD, board)
            self._ops_audit(c,u,'ops_bulletin',f"{event} · {entry['campus']} · {entry['title']} · {entry['id']}",now)
        return board

    def follow_queue(self, u, query):
        self.require_cap(u,'business_ops')
        now = time.time()
        scope = query.get('scope','all')
        self.require(scope in ('all','disputed','late','mine','unclaimed'), '筛选无效')
        page = str(query.get('page','1'))
        self.require(page.isdecimal() and len(page)<=6 and int(page)>0,'页码无效')
        page = int(page)
        key = "CONCAT('ops:follow:',o.id)" if self.dialect=='mysql' else "('ops:follow:' || o.id)"
        owner = "JSON_UNQUOTE(JSON_EXTRACT(s.value,'$.owner'))" if self.dialect=='mysql' else "json_extract(s.value,'$.owner')"
        join = f" FROM orders o LEFT JOIN settings s ON s.key={key} LEFT JOIN users a ON a.id={owner} WHERE {DUE}"
        args = [now]
        counts = self.row("SELECT COUNT(*) total,COUNT(CASE WHEN o.status='disputed' THEN 1 END) disputed,"
                          "COUNT(CASE WHEN a.id=? THEN 1 END) mine,COUNT(CASE WHEN a.id IS NULL THEN 1 END) unclaimed"
                          +join,(u,now))
        if scope == 'mine':
            join += ' AND a.id=?'
            args.append(u)
        elif scope == 'unclaimed':
            join += ' AND a.id IS NULL'
        elif scope != 'all':
            join += " AND o.status='disputed'" if scope=='disputed' else " AND o.status<>'disputed'"
        counts['late'] = counts['total']-counts['disputed']
        total = counts['total' if scope=='all' else scope]
        page = min(page,max(1,(total+11)//12))
        rows = self.rows("SELECT o.id,o.status,o.appointment,o.total,s.value,a.nickname handler,"
                         "(SELECT MAX(t.id) FROM tickets t WHERE t.order_id=o.id AND t.status NOT IN ('rejected','resolved')) ticket"
                         +join+" ORDER BY CASE WHEN o.status='disputed' THEN 0 ELSE 1 END,o.appointment,o.id LIMIT 12 OFFSET ?",
                         (*args,(page-1)*12))
        for row in rows:
            row.update(json.loads(row.pop('value') or '{}'))
        return dict(items=rows,counts=counts,total=total,page=page,scope=scope,now=now)

    def follow_order(self, u, data):
        self.require_cap(u,'business_ops')
        oid, action = data.get('id'), data.get('action')
        self.require(type(oid) is int and 0<oid<2**63, '订单号无效')
        self.require(action in ('claim','release','note','remind'), '操作无效')
        now = time.time()
        with self.tx() as c:
            lock = ' FOR UPDATE' if self.dialect=='mysql' else ''
            order = c.execute("SELECT o.buyer_id,o.seller_id,o.status FROM orders o WHERE o.id=? AND "+DUE+lock,
                              (oid,now)).fetchone()
            self.require(order,'订单已离开待处理队列，请刷新',409)
            key = FOLLOW+str(oid)
            state = self._ops_lock(c,key,dict(revision=0,events=[]))
            self.require(data.get('revision')==state['revision'],'其他管理员已更新，请刷新',409)
            if action == 'claim':
                self.require(not state.get('owner') or now-state['updated']>=86400,'订单已被认领',409)
                state['owner']=u
                text='认领跟进'
            else:
                self.require(state.get('owner')==u,'请先认领该订单',403)
                if action == 'release':
                    state.pop('owner')
                    text='交回待认领队列'
                elif action == 'note':
                    text=self.text(data.get('note'),200,'跟进记录')
                else:
                    self.require(order['status']!='disputed','争议订单请从售后工单跟进',409)
                    self.require(now-state.get('reminded',0)>=86400,'24 小时内已提醒过双方',429)
                    for who in (order['buyer_id'],order['seller_id']):
                        self.notify(c,who,'ops_follow',f'订单 #{oid} 已过约定时间，请联系对方确认进度。如需改约或帮助，请打开订单。',oid)
                    state['reminded']=now
                    text='已向买卖双方发送站内提醒'
            state['revision']+=1
            state['updated']=now
            state['events'] = [dict(actor=u,action=action,text=text,at=now)]+state['events'][:19]
            self._set_setting_json(c,key,state)
            self._ops_audit(c,u,'ops_follow',f'订单 #{oid} · '+('添加内部记录' if action=='note' else text),now)
        return {'ok':True,'revision':state['revision']}

    def _merged_platform_settings(self, raw=None):
        merged = dict(DEFAULT_PLATFORM_SETTINGS)
        if isinstance(raw, dict):
            for key in ('revision', 'support_hours', 'trade_notice', 'night_market_enabled', 'night_market_slogan', 'updated_at', 'updated_by'):
                if key in raw:
                    merged[key] = raw[key]
        return merged

    def _backup_entries(self):
        backup_dir = Path(self.root) / 'backups'
        if not backup_dir.is_dir():
            return []
        files = []
        for p in backup_dir.iterdir():
            if p.is_symlink() or not p.is_file() or p.suffix.lower() != '.zip':
                continue
            try:
                st = p.stat()
            except OSError:
                continue
            files.append({
                'name': p.name,
                'size_kb': round(st.st_size / 1024, 1),
                'created': st.st_mtime,
                'kind': '自动轮换' if 'daily' in p.name else '手动快照',
            })
        files.sort(key=lambda item: item['created'], reverse=True)
        return files[:15]

    def public_platform_settings(self):
        cfg = self._merged_platform_settings(self._setting_json(PLATFORM_SETTINGS, {}))
        return {
            'support_hours': cfg['support_hours'],
            'trade_notice': cfg['trade_notice'],
            'night_market_enabled': bool(cfg['night_market_enabled']),
            'night_market_slogan': cfg['night_market_slogan'],
        }

    def admin_platform_settings(self, u, data=None):
        self.require_cap(u,'system_ops')
        if data is None:
            cfg = self._merged_platform_settings(self._setting_json(PLATFORM_SETTINGS, {}))
            return {
                'settings': cfg,
                'health': self.ops_health_overview(u),
                'backups': self._backup_entries(),
            }
        self.require(isinstance(data, dict), '配置参数无效')
        support_hours = self.text(data.get('support_hours'), 30, '客服值班时段')
        trade_notice = self.text(data.get('trade_notice'), 120, '默认安全面交提示')
        night_market_slogan = self.text(data.get('night_market_slogan'), 60, '夜市入口引导语')
        night_market_enabled = bool(data.get('night_market_enabled'))
        now = time.time()
        with self.tx() as c:
            cur = self._merged_platform_settings(self._ops_lock(c, PLATFORM_SETTINGS, dict(DEFAULT_PLATFORM_SETTINGS)))
            self.require(data.get('revision') == cur.get('revision', 0), '配置已被其他管理员更新，请刷新后再保存', 409)
            new_cfg = {
                'revision': cur.get('revision', 0) + 1,
                'support_hours': support_hours,
                'trade_notice': trade_notice,
                'night_market_enabled': night_market_enabled,
                'night_market_slogan': night_market_slogan,
                'updated_at': now,
                'updated_by': u,
            }
            self._set_setting_json(c, PLATFORM_SETTINGS, new_cfg)
            summary = f"更新平台配置（值班 {support_hours} · 夜市{'开启' if night_market_enabled else '关闭'}）"
            self._ops_audit(c, u, 'ops_settings', summary, now)
        return {
            'ok': True,
            'settings': new_cfg,
            'health': self.ops_health_overview(u),
            'backups': self._backup_entries(),
        }

    def admin_trigger_backup(self, u):
        self.require_cap(u,'backup')
        path_str = self.backup(u)
        p = Path(path_str)
        st = p.stat()
        now = time.time()
        with self.tx() as c:
            self._ops_audit(c, u, 'ops_backup', f'手动创建数据归档 · {p.name}', now)
        return {
            'ok': True,
            'name': p.name,
            'size_kb': round(st.st_size / 1024, 1),
            'created': now,
        }

    def admin_orders_list(self, u, query):
        self.require_cap(u,'business_ops')
        status = str(query.get('status', 'all') or 'all')
        self.require(status in ORDER_STATUS_FILTERS, '订单状态筛选无效')
        q = str(query.get('q', '') or '').strip()[:40]
        page = str(query.get('page', '1') or '1')
        self.require(page.isdecimal() and len(page) <= 6 and int(page) > 0, '页码无效')
        page = int(page)
        counts = self.row(
            "SELECT COUNT(*) total,"
            "SUM(CASE WHEN status IN ('awaiting_payment','pending') THEN 1 ELSE 0 END) pending,"
            "SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END) paid,"
            "SUM(CASE WHEN status='awaiting_handover' THEN 1 ELSE 0 END) awaiting_handover,"
            "SUM(CASE WHEN status='awaiting_receipt' THEN 1 ELSE 0 END) awaiting_receipt,"
            "SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) completed,"
            "SUM(CASE WHEN status='disputed' THEN 1 ELSE 0 END) disputed,"
            "SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) cancelled,"
            "SUM(CASE WHEN status IN ('refunded','partial_refunded') THEN 1 ELSE 0 END) refunded "
            "FROM orders"
        ) or {}
        for k in ('total', 'pending', 'paid', 'awaiting_handover', 'awaiting_receipt', 'completed', 'disputed', 'cancelled', 'refunded'):
            counts[k] = int(counts.get(k) or 0)
        clauses, params = [], []
        if status == 'pending':
            clauses.append("o.status IN ('awaiting_payment','pending')")
        elif status == 'refunded':
            clauses.append("o.status IN ('refunded','partial_refunded')")
        elif status != 'all':
            clauses.append("o.status=?")
            params.append(status)
        if q:
            like = '%' + q + '%'
            if q.isdecimal() and 0 < int(q) < 2**63:
                clauses.append("(o.id=? OR b.nickname LIKE ? OR s.nickname LIKE ?)")
                params.extend([int(q), like, like])
            else:
                clauses.append("(b.nickname LIKE ? OR s.nickname LIKE ?)")
                params.extend([like, like])
        where_sql = (' WHERE ' + ' AND '.join(clauses)) if clauses else ''
        join_sql = " FROM orders o JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id"
        total = int((self.row("SELECT COUNT(*) n" + join_sql + where_sql, tuple(params)) or {}).get('n') or 0)
        page = min(page, max(1, (total + 14) // 15))
        rows = self.rows(
            "SELECT o.id,o.status,o.delivery,o.address,o.appointment,o.subtotal,o.delivery_fee,o.total,"
            "o.created,o.paid_at,o.delivered_at,o.handover_at,o.completed_at,o.items,"
            "o.buyer_id,o.seller_id,b.nickname buyer,s.nickname seller,"
            "(SELECT MAX(t.id) FROM tickets t WHERE t.order_id=o.id AND t.status NOT IN ('rejected','resolved')) ticket"
            + join_sql + where_sql + " ORDER BY o.id DESC LIMIT 15 OFFSET ?",
            (*params, (page - 1) * 15)
        )
        for row in rows:
            raw_items = row.pop('items', '[]')
            try:
                parsed = json.loads(raw_items or '[]')
            except (ValueError, TypeError):
                parsed = []
            first_title = parsed[0].get('title', '校园商品') if parsed else '校园商品'
            row['item_count'] = len(parsed)
            row['item_summary'] = first_title if len(parsed) <= 1 else f'{first_title} 等 {len(parsed)} 件'
        return {
            'items': rows,
            'counts': counts,
            'total': total,
            'page': page,
            'status': status,
            'q': q,
        }

    def admin_order_detail(self, u, oid):
        self.require_cap(u,'business_ops')
        self.require(type(oid) is int and 0 < oid < 2**63, '订单号无效')
        order = self.row(
            "SELECT o.id,o.buyer_id,o.seller_id,o.items,o.subtotal,o.delivery_fee,o.total,"
            "o.delivery,o.address,o.appointment,o.status,o.created,o.paid_at,o.delivered_at,"
            "o.handover_at,o.completed_at,o.schedule_confirmed,"
            "b.nickname buyer_name,b.college buyer_college,b.score buyer_score,"
            "s.nickname seller_name,s.college seller_college,s.score seller_score "
            "FROM orders o JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id "
            "WHERE o.id=?",
            (oid,)
        )
        self.require(order, '订单不存在', 404)
        try:
            items = json.loads(order.pop('items', '[]') or '[]')
        except (ValueError, TypeError):
            items = []
        clean_items = []
        for item in items:
            if isinstance(item, dict):
                copy = dict(item)
                copy.pop('contact_wechat', None)
                copy.pop('proof', None)
                clean_items.append(copy)
        order['items'] = clean_items
        order['ledger'] = self.rows(
            "SELECT kind,amount,created FROM ledger WHERE order_id=? ORDER BY id", (oid,)
        )
        order['notes'] = self.rows(
            "SELECT n.id,n.user_id,n.body,n.created,COALESCE(u.nickname,'系统') author_name "
            "FROM order_notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.order_id=? ORDER BY n.id DESC",
            (oid,)
        )
        order['tickets'] = self.rows(
            "SELECT id,type,status,subject,created FROM tickets WHERE order_id=? ORDER BY id DESC",
            (oid,)
        )
        order['follow'] = self._setting_json(FOLLOW + str(oid), {})
        receipts = self._setting_json(f'order_receipts:{oid}', [])
        order['receipt_count'] = len(receipts) if isinstance(receipts, list) else 0
        return order

    @staticmethod
    def _parse_product_data(raw):
        try:
            parsed = json.loads(raw or '{}')
            return parsed if isinstance(parsed, dict) else {}
        except (ValueError, TypeError):
            return {}

    def admin_products_list(self, u, query):
        self.require_cap(u,'business_ops')
        status = str(query.get('status', 'all') or 'all')
        self.require(status in PRODUCT_STATUS_FILTERS, '商品状态筛选无效')
        category = str(query.get('category', '') or '')
        self.require(category in PRODUCT_CATEGORY_FILTERS, '商品分类筛选无效')
        q = str(query.get('q', '') or '').strip()[:40]
        page_raw = str(query.get('page', '1') or '1')
        self.require(page_raw.isdecimal() and len(page_raw) <= 6 and int(page_raw) > 0, '页码无效')
        page = int(page_raw)
        now = time.time()

        all_meta = self.rows("SELECT id,status,promoted_until,data FROM products")
        counts = {'total': 0, 'available': 0, 'review': 0, 'promoted': 0, 'sold': 0, 'removed': 0}
        for meta in all_meta:
            counts['total'] += 1
            st = meta.get('status') or 'available'
            if st in counts:
                counts[st] += 1
            parsed = self._parse_product_data(meta.get('data'))
            mod = parsed.get('moderation') or {}
            if st != 'removed' and isinstance(mod, dict) and mod and not mod.get('reviewed'):
                counts['review'] += 1
            if st == 'available' and float(meta.get('promoted_until') or 0) > now:
                counts['promoted'] += 1

        clauses, params = [], []
        if category:
            clauses.append('p.category=?')
            params.append(category)
        if status in ('available', 'sold', 'removed'):
            clauses.append('p.status=?')
            params.append(status)
        elif status == 'promoted':
            clauses.append("p.status='available' AND p.promoted_until>?")
            params.append(now)
        elif status == 'review':
            clauses.append("p.status<>'removed'")
        if q:
            like = '%' + q + '%'
            if q.isdecimal() and 0 < int(q) < 2**63:
                clauses.append('(p.id=? OR p.title LIKE ? OR u.nickname LIKE ?)')
                params.extend([int(q), like, like])
            else:
                clauses.append('(p.title LIKE ? OR u.nickname LIKE ?)')
                params.extend([like, like])

        where_sql = (' WHERE ' + ' AND '.join(clauses)) if clauses else ''
        rows = self.rows(
            "SELECT p.id,p.seller_id,p.title,p.category,p.price,p.delivery,p.region,"
            "p.status,p.created,p.promoted_until,p.delisted_by,p.data,"
            "COALESCE(u.nickname,'已注销用户') seller_name,COALESCE(u.score,100) seller_score "
            "FROM products p LEFT JOIN users u ON u.id=p.seller_id"
            + where_sql + " ORDER BY p.id DESC",
            tuple(params)
        )

        filtered = []
        for row in rows:
            parsed = self._parse_product_data(row.get('data'))
            mod = parsed.get('moderation') or {}
            under_review = row.get('status') != 'removed' and isinstance(mod, dict) and bool(mod) and not mod.get('reviewed')
            if status == 'review' and not under_review:
                continue
            filtered.append((row, parsed, under_review))

        total = len(filtered)
        page = min(page, max(1, (total + 19) // 20))
        slice_rows = filtered[(page - 1) * 20:page * 20]
        items = []
        for row, parsed, under_review in slice_rows:
            photos = parsed.get('photos') or []
            thumb = ''
            if isinstance(photos, list) and photos and isinstance(photos[0], dict):
                thumb = str(photos[0].get('url') or '')
            promoted_until = float(row.get('promoted_until') or 0)
            relist_locked = False
            if row.get('status') == 'removed':
                if row.get('delisted_by'):
                    relist_locked = True
                elif hasattr(self, '_relist_lock'):
                    relist_locked = bool(self._relist_lock(row, row.get('seller_id'))[0])
            items.append({
                'id': int(row['id']),
                'seller_id': int(row['seller_id'] or 0),
                'seller_name': str(row.get('seller_name') or '已注销用户'),
                'seller_score': int(row.get('seller_score') or 100),
                'title': str(row.get('title') or ''),
                'category': str(row.get('category') or ''),
                'price': int(row.get('price') or 0),
                'delivery': str(row.get('delivery') or 'pickup'),
                'region': str(row.get('region') or ''),
                'status': str(row.get('status') or 'available'),
                'created': float(row.get('created') or 0),
                'promoted_until': promoted_until,
                'promoted': row.get('status') == 'available' and promoted_until > now,
                'delisted_by': int(row.get('delisted_by') or 0),
                'relist_locked': relist_locked,
                'under_review': under_review,
                'campus': str(parsed.get('campus') or 'gz-huali'),
                'thumb': thumb,
            })

        return {
            'items': items,
            'counts': counts,
            'total': total,
            'page': page,
            'status': status,
            'category': category,
            'q': q,
        }

    def admin_feature_product(self, u, data):
        self.require_cap(u,'business_ops')
        pid = data.get('id')
        self.require(type(pid) is int and 0 < pid < 2**63, '商品编号无效')
        featured = bool(data.get('featured', True))
        days = data.get('days', 3)
        if featured:
            self.require(type(days) is int and 1 <= days <= 30, '置顶天数需在 1 至 30 天之间')
        now = time.time()
        with self.tx() as c:
            lock = ' FOR UPDATE' if self.dialect == 'mysql' else ''
            p = c.execute(
                'SELECT id,seller_id,title,status,promoted_until FROM products WHERE id=?' + lock,
                (pid,)
            ).fetchone()
            self.require(p, '商品不存在', 404)
            if featured:
                self.require(p['status'] == 'available', '仅在售商品可设为官方推荐置顶', 409)
            until = (now + days * 86400) if featured else 0
            c.execute('UPDATE products SET promoted_until=? WHERE id=?', (until, pid))
            title_short = str(p['title'] or '')[:24]
            audit_reason = (
                f'官方置顶推荐商品 #{pid}《{title_short}》{days} 天'
                if featured else
                f'取消商品 #{pid}《{title_short}》官方置顶'
            )
            self._ops_audit(c, u, 'promote', audit_reason, now)
            notice = (
                f'你的商品《{title_short}》已被平台选为「官方推荐」，置顶展示 {days} 天。'
                if featured else
                f'你的商品《{title_short}》已结束平台推荐置顶，恢复正常排序展示。'
            )
            if p['seller_id']:
                self.notify(c, p['seller_id'], 'promote', notice, pid)
        return {'ok': True, 'id': pid, 'featured': featured, 'promoted_until': until}

    def ops_overview_counts(self, u):
        self.require_cap(u,'business_ops')
        now = time.time()
        lt = time.localtime(now)
        today_start = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, 0, 0, 0, lt.tm_wday, lt.tm_yday, lt.tm_isdst))
        follow_total = int((self.row("SELECT COUNT(*) n FROM orders o WHERE " + DUE, (now,)) or {}).get('n') or 0)
        board = self._setting_json(BOARD, {})
        live_bulletins = sum(
            1 for item in board.get('items', [])
            if item.get('start', 0) <= now < item.get('end', 0)
        )
        ord_stats = self.row(
            "SELECT COUNT(*) orders_total,"
            "SUM(CASE WHEN created>=? THEN 1 ELSE 0 END) orders_today,"
            "SUM(CASE WHEN status='disputed' THEN 1 ELSE 0 END) orders_disputed,"
            "COALESCE(SUM(CASE WHEN status NOT IN ('awaiting_payment','pending','cancelled','refunded','partial_refunded') THEN total ELSE 0 END),0) gmv_total,"
            "COALESCE(SUM(CASE WHEN created>=? AND status NOT IN ('awaiting_payment','pending','cancelled','refunded','partial_refunded') THEN total ELSE 0 END),0) gmv_today "
            "FROM orders",
            (today_start, today_start)
        ) or {}
        prod_rows = self.rows("SELECT status,promoted_until,data FROM products")
        products_total = len(prod_rows)
        products_available = 0
        products_review = 0
        products_promoted = 0
        products_sold = 0
        for row in prod_rows:
            st = row.get('status') or 'available'
            if st == 'available':
                products_available += 1
                if float(row.get('promoted_until') or 0) > now:
                    products_promoted += 1
            elif st == 'sold':
                products_sold += 1
            parsed = self._parse_product_data(row.get('data'))
            mod = parsed.get('moderation') or {}
            if st != 'removed' and isinstance(mod, dict) and mod and not mod.get('reviewed'):
                products_review += 1
        tkt_stats = self.row(
            "SELECT SUM(CASE WHEN status NOT IN ('resolved','rejected') THEN 1 ELSE 0 END) open_tickets,"
            "SUM(CASE WHEN type='campus_verify' AND status NOT IN ('resolved','rejected') THEN 1 ELSE 0 END) pending_verifies,"
            "SUM(CASE WHEN type='no_show' AND status NOT IN ('resolved','rejected') THEN 1 ELSE 0 END) pending_no_shows "
            "FROM tickets"
        ) or {}
        usr_stats = self.row(
            "SELECT SUM(CASE WHEN status<>'deleted' THEN 1 ELSE 0 END) users_total,"
            "SUM(CASE WHEN status='banned' THEN 1 ELSE 0 END) users_banned "
            "FROM users"
        ) or {}
        return {
            'follow_total': follow_total,
            'live_bulletins': live_bulletins,
            'gmv_total': int(ord_stats.get('gmv_total') or 0),
            'gmv_today': int(ord_stats.get('gmv_today') or 0),
            'orders_total': int(ord_stats.get('orders_total') or 0),
            'orders_today': int(ord_stats.get('orders_today') or 0),
            'orders_disputed': int(ord_stats.get('orders_disputed') or 0),
            'products_total': products_total,
            'products_available': products_available,
            'products_review': products_review,
            'products_promoted': products_promoted,
            'products_sold': products_sold,
            'open_tickets': int(tkt_stats.get('open_tickets') or 0),
            'pending_verifies': int(tkt_stats.get('pending_verifies') or 0),
            'pending_no_shows': int(tkt_stats.get('pending_no_shows') or 0),
            'users_total': int(usr_stats.get('users_total') or 0),
            'users_banned': int(usr_stats.get('users_banned') or 0),
        }
