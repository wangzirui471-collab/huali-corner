"""平台全栈进阶能力：零改旧表结构、SQLite/MySQL 双库兼容、参数化查询防注入。"""
import csv, hashlib, io, json, os, re, secrets, shutil, time
from pathlib import Path
from ..core.errors import DomainError

CAMPUS_EMAIL_RE = re.compile(r'^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,12}$')
ALLOWED_CAMPUS_DOMAINS = (
    'hualixy.edu.cn', 'huali.edu.cn', 'stu.hualixy.edu.cn',
    'mail.hualixy.edu.cn'
)


from .desk import OperationsDesk


class PlatformProService(OperationsDesk):
    # =========================================================================
    # 1. 7 天误删回收站（软删除留档与一键恢复）
    # =========================================================================
    def record_trash(self, c, u, kind, item_id, title):
        now = time.time()
        self._set_setting_json(c, f'trash:{u}:{kind}:{item_id}', {
            'id': secrets.token_hex(12), 'kind': kind, 'item_id': item_id,
            'title': title[:80], 'created': now, 'expires_at': now + 7 * 86400,
        })

    def trash_post(self, u, pid):
        with self.tx() as c:
            p = c.execute('SELECT body FROM posts WHERE id=? AND user_id=? AND removed=0', (pid,u)).fetchone()
            self.require(p, '帖子不存在或不可删除', 404)
            cur = c.execute('UPDATE posts SET removed=2 WHERE id=? AND user_id=? AND removed=0', (pid,u))
            self.require(cur.rowcount == 1, '帖子状态已变化', 409)
            self.record_trash(c,u,'post',pid,p['body'])
        return {'ok': True}

    def _trash_items(self, u):
        now = time.time()
        for r in self.rows('SELECT value FROM settings WHERE key LIKE ?', (f'trash:{int(u)}:%',)):
            item = json.loads(r['value'])
            if item['expires_at'] > now:
                item['days_left'] = min(7, 1 + int((item['expires_at'] - now) // 86400))
                yield item

    def list_trash(self, u):
        return {'items': sorted(self._trash_items(u), key=lambda item:item['created'], reverse=True)}

    def restore_trash(self, u, trash_id):
        item = next((i for i in self._trash_items(u) if i['id'] == trash_id), None)
        self.require(item, '回收站记录不存在或已超过 7 天保存期', 404)
        pid, kind = item['item_id'], item['kind']
        if kind == 'product':
            self.set_product_status(u,pid,'relist')
        else:
            with self.tx() as c:
                cur = c.execute('UPDATE posts SET removed=0 WHERE id=? AND user_id=? AND removed=2',(pid,u))
                self.require(cur.rowcount == 1, '帖子已恢复或由平台处置', 409)
                c.execute('DELETE FROM settings WHERE key=?',(f'trash:{u}:post:{pid}',))
        return {'ok': True, 'kind': kind, 'id': pid}

    def _batch_ids(self, ids, limit):
        self.require(isinstance(ids, list) and 1 <= len(ids) <= limit, f'请选择 1 至 {limit} 件商品')
        self.require(all(type(i) is int and 0 < i < 2**63 for i in ids), '商品编号格式不正确')
        return list(dict.fromkeys(ids))

    def batch_manage_products(self, u, ids, action, discount_percent=None):
        ids = self._batch_ids(ids, 30)
        self.require(action in ('polish', 'discount', 'sold', 'delist'), '不支持的批量操作')
        if action == 'discount':
            self.require(type(discount_percent) is int and 10 <= discount_percent <= 95, '折扣需在 1 折至 9.5 折之间')
        skipped = []
        affected = 0
        for pid in ids:
            try:
                if action == 'polish':
                    self.polish_product(u,pid)
                elif action == 'sold':
                    self.mark_product_sold(u,pid)
                elif action == 'delist':
                    self.set_product_status(u,pid,'delist')
                else:
                    p = self.row("SELECT price FROM products WHERE id=? AND seller_id=? AND status='available'", (pid,u))
                    self.require(p and p['price'], '仅支持在售且有标价的商品')
                    self.update_product_price(u,pid,max(1,p['price'] * discount_percent // 100),p['price'])
                affected += 1
            except DomainError as err:
                skipped.append({'id':pid, 'reason':str(err)})
        return {'ok': True, 'action': action, 'affected': affected, 'skipped':skipped}

    def product_similar_and_benchmark(self, pid, viewer=None):
        base = self.row("SELECT * FROM products WHERE id=? AND status<>'removed'", (int(pid),))
        self.require(base, '商品不存在', 404)
        base_price = int(base['price'])
        campus = json.loads(base['data']).get('campus','gz-huali')
        blocked = self.blocked_user_ids(viewer)
        rows = self.rows(
            "SELECT p.id,p.title,p.price,p.data,p.region,p.status,p.seller_id,p.delivery,p.delivery_fee,p.category,p.created,u.nickname FROM products p JOIN users u ON p.seller_id=u.id "
            "WHERE p.category=? AND p.status='available' AND u.status='active' ORDER BY p.created DESC LIMIT 200",
            (base['category'],))
        prices, similar = [], []
        for r in rows:
            data = json.loads(r['data'])
            if r['seller_id'] in blocked or data.get('campus','gz-huali') != campus:
                continue
            if r['price'] > 0 and r['id'] != base['id'] and not data.get('simulation'):
                prices.append(r['price'])
            if r['id'] != base['id'] and r['status']=='available':
                r.pop('data')
                for field in ('simulation','edition','notes','missing','condition','original_price'):
                    if field in data:
                        r[field] = data[field]
                r['photos'] = data.get('photos',[])[:1]
                similar.append(r)
        similar.sort(key=lambda r:(r['region'] != base['region'], abs(r['price'] - base_price)))
        similar = similar[:4]
        if viewer:
            favs = {row['product_id'] for row in self.rows("SELECT product_id FROM reactions WHERE user_id=? AND kind='favorite'",(viewer,))}
            for r in similar:
                r['favorited'] = r['id'] in favs
        prices.sort()
        benchmark = None
        if len(prices) >= 2 and base_price > 0:
            low = prices[0]
            high = prices[-1]
            avg = sum(prices) // len(prices)
            med = (prices[(len(prices)-1)//2] + prices[len(prices)//2]) // 2
            span = max(1, high - low)
            pos = 0 if base_price <= 0 else max(0, min(100, int(round((base_price - low) * 100 / span))))
            verdict = '低于' if base_price < med else '高于' if base_price > med else '等于'
            verdict += '同校同类在售标价中位数'
            benchmark = {
                'count': len(prices),
                'min': low,
                'avg': avg,
                'median': med,
                'max': high,
                'current': base_price,
                'percent': pos,
                'verdict': verdict,
            }
        return {'similar': similar, 'benchmark': benchmark}

    # =========================================================================
    # 4. 首页同校实时流转播报（严格脱敏）
    # =========================================================================
    def live_campus_ticker(self, campus='all', viewer=None):
        events = []
        blocked = self.blocked_user_ids(viewer)
        if campus == 'all' and not blocked:
            for o in self.rows("SELECT completed_at FROM orders WHERE status='completed' AND completed_at IS NOT NULL ORDER BY completed_at DESC LIMIT 6"):
                events.append({'kind':'deal','text':'校内同学完成了一笔交易','created':o['completed_at']})
        for p in self.rows("SELECT p.id,p.seller_id,p.title,p.price,p.created,p.data FROM products p JOIN users u ON u.id=p.seller_id WHERE p.status='available' AND u.status='active' ORDER BY p.created DESC LIMIT 200"):
            data = json.loads(p['data'])
            if p['seller_id'] in blocked or data.get('simulation'):
                continue
            if campus != 'all' and data.get('campus','gz-huali') not in (campus,'zc-union'):
                continue
            price = '免费送' if not p['price'] else f'¥{p["price"]/100:.2f}'
            events.append(dict(kind='new',product_id=p['id'],text=f'新上架 「{p["title"][:18]}」{price}',created=p['created']))
            if len(events) >= 16:
                break
        events.sort(key=lambda x: x['created'], reverse=True)
        return {'items': events[:10]}

    # =========================================================================
    # 5. 轻量交易付款凭证留痕（不改旧订单表）
    # =========================================================================
    def order_receipts(self, oid):
        return self._setting_json(f'order_receipts:{int(oid)}', [])

    def can_read_receipt(self, u, fid):
        oid = self._setting_json(f'receipt:{fid}', None)
        return bool(oid and self.row('SELECT 1 FROM orders WHERE id=? AND (buyer_id=? OR seller_id=?)', (oid,u,u)))

    def add_order_receipt(self, u, oid, upload_id, note=''):
        fid = self.text(upload_id, 64, '凭证图片编号')
        self.require(re.fullmatch('[a-f0-9]{32}',fid), '凭证图片编号无效')
        nickname = self.profile(u)['nickname']
        with self.tx() as c:
            lock = ' FOR UPDATE' if self.dialect=='mysql' else ''
            r = c.execute('SELECT buyer_id,seller_id FROM orders WHERE id=?'+lock, (oid,)).fetchone()
            self.require(r, '订单不存在', 404)
            self.require(u in (r['buyer_id'], r['seller_id']), '仅交易双方可上传凭证', 403)
            up = c.execute("SELECT id FROM uploads WHERE id=? AND user_id=? AND private=1 AND angle='receipt'"+lock,(fid,u)).fetchone()
            self.require(up, '请上传本人的私密交易凭证')
            cur = c.execute('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)',(f'receipt:{fid}',str(oid)))
            self.require(cur.rowcount==1, '图片已用于交易凭证',409)
            key = f'order_receipts:{oid}'
            row = c.execute('SELECT value FROM settings WHERE key=?'+lock,(key,)).fetchone()
            items = json.loads(row['value']) if row else []
            self.require(len(items)<6, '每笔订单最多保留 6 张凭证')
            buyer = u == r['buyer_id']
            role = '买家' if buyer else '卖家'
            entry = {'id': secrets.token_hex(6), 'user_id':u, 'role':role, 'nickname':nickname,
                     'url':'/media/'+fid, 'note':str(note or '').strip()[:120], 'created':time.time()}
            items.append(entry)
            self._set_setting_json(c,key,items)
            self.notify(c,r['seller_id'] if buyer else r['buyer_id'],'order_receipt',
                        f'订单 #{oid} 的{role}已上传交易凭证，请在订单中查看。',oid)
        return {'ok':True,'receipt':entry,'receipts':items}

    def _is_campus_email(self, email):
        extra = os.environ.get('HUALI_CAMPUS_EMAIL_DOMAINS','').lower().split(',')
        allowed = [x.strip() for x in extra if x.strip()] or ALLOWED_CAMPUS_DOMAINS
        domain = email.partition('@')[2]
        return (len(email)<=254 and CAMPUS_EMAIL_RE.fullmatch(email) and
                any(domain==d or domain.endswith('.'+d) for d in allowed))

    def send_campus_email_code(self,u,email):
        addr = str(email or '').strip().lower()
        self.require(self._is_campus_email(addr),'请填写有效的高校校园邮箱')
        self.require(u not in self.verified_user_ids(),'你已完成在校生认证')
        key = f'campus_email_code:{u}'
        now = time.time()
        code = str(secrets.randbelow(900000)+100000)
        with self.tx() as c:
            lock = ' FOR UPDATE' if self.dialect=='mysql' else ''
            prev = c.execute('SELECT value FROM settings WHERE key=?'+lock,(key,)).fetchone()
            self.require(not prev or now-json.loads(prev['value'])['sent_at']>=45,'请 45 秒后再试',429)
            self._set_setting_json(c,key,{'email':addr,'code':code,'sent_at':now,'expires_at':now+600,'attempts':0})
        if not self.trial:
            return {'ok':True,'delivered':'demo','demo_code':code,'message':'仅本地演示使用'}
        if not self.send_smtp_email(addr,'【转角】校园邮箱认证',f'验证码为 {code}，10 分钟内有效，请勿转发。'):
            with self.tx() as c:
                # 迟到的发信失败回调不能删掉用户重新申请的验证码。
                current = c.execute('SELECT value FROM settings WHERE key=?'+lock,(key,)).fetchone()
                if current and json.loads(current['value'])['sent_at']==now:
                    c.execute('DELETE FROM settings WHERE key=?',(key,))
            raise DomainError('邮件发送失败，请稍后重试或使用人工审核',503)
        return {'ok':True,'delivered':'email','message':'请查收校园邮箱，验证码 10 分钟内有效'}

    def verify_campus_email_code(self,u,email,code):
        addr = str(email or '').strip().lower()
        key = f'campus_email_code:{u}'
        with self.tx() as c:
            lock = ' FOR UPDATE' if self.dialect=='mysql' else ''
            row = c.execute('SELECT value FROM settings WHERE key=?'+lock,(key,)).fetchone()
            self.require(row,'请先获取校园邮箱验证码')
            rec = json.loads(row['value'])
            self.require(rec['expires_at']>time.time(),'验证码已过期，请重新发送')
            self.require(rec['attempts']<6,'验证码错误次数过多，请重新获取',429)
            if rec['email']!=addr or rec['code']!=str(code).strip():
                rec['attempts'] += 1
                self._set_setting_json(c,key,rec)
            else:
                binding = 'mail:' + hashlib.sha256(addr.encode()).hexdigest()[:48]
                c.execute('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)',(binding,str(u)))
                owner = c.execute('SELECT value FROM settings WHERE key=?'+lock,(binding,)).fetchone()
                self.require(int(owner['value'])==u,'该邮箱已绑定其他账号',409)
                c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES('verified_users','[]')")
                saved = c.execute("SELECT value FROM settings WHERE key='verified_users'"+lock).fetchone()
                self._set_setting_json(c,'verified_users',sorted(set(map(int,json.loads(saved['value'])))|{u}))
                c.execute("UPDATE tickets SET status='resolved',outcome='approved',reason='已通过校园邮箱认证' WHERE user_id=? AND type='campus_verify' AND status NOT IN ('resolved','rejected')",(u,))
                c.execute('DELETE FROM settings WHERE key=?',(key,))
                self.notify(c,u,'campus_verify','已通过校园邮箱认证')
                return {'ok':True,'verified':True,'message':'校园邮箱验证成功'}
        # 错误计数必须先提交，避免随异常回滚。
        raise DomainError('验证码不正确，请核对后再试')

    def export_admin_report_csv(self, u, kind='summary'):
        self.require_cap(u,'business_ops')
        self.require(kind in ('orders','staff','colleges','summary'),'报表类型无效')
        def safe_cell(v):
            if type(v) in (int, float):
                return v
            text = self.redact_pii('' if v is None else str(v))
            return "'" + text if (text.startswith(('=', '+', '-', '@', '\t', '\r')) or text.lstrip().startswith(('=', '+', '-', '@'))) else text
        buf = io.StringIO()
        buf.write('\ufeff')  # UTF-8 BOM，确保中文 Excel 打开零乱码
        w = csv.writer(buf)
        exported_rows = 0
        if kind == 'orders':
            w.writerow(['订单号', '状态', '买家编号', '卖家编号', '交付方式', '商品数量', '成交金额(元)', '创建时间'])
            rows = self.rows('SELECT id,status,buyer_id,seller_id,delivery,items,total,created FROM orders ORDER BY id DESC LIMIT 2000')
            for r in rows:
                try:
                    cnt = len(json.loads(r['items'] or '[]'))
                except Exception:
                    cnt = 1
                w.writerow([
                    r['id'], safe_cell(r['status']), r['buyer_id'], r['seller_id'], safe_cell(r['delivery']), cnt,
                    f"{int(r['total'] or 0)/100:.2f}",
                    time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(float(r['created'] or 0))),
                ])
                exported_rows += 1
        elif kind == 'colleges':
            w.writerow(['学院', '注册同学数', '在售好物数', '已成交件数', '估算减碳(千克)'])
            users = self.rows("SELECT id, college FROM users WHERE status='active'")
            by_col = {}
            for us in users:
                col = (us['college'] or '未填写学院').strip()
                by_col.setdefault(col, {'users': 0, 'avail': 0, 'sold': 0})['users'] += 1
            prods = self.rows("SELECT p.status, u.college FROM products p JOIN users u ON u.id=p.seller_id")
            for pr in prods:
                col = (pr['college'] or '未填写学院').strip()
                st = by_col.setdefault(col, {'users': 0, 'avail': 0, 'sold': 0})
                if pr['status'] == 'available':
                    st['avail'] += 1
                elif pr['status'] == 'sold':
                    st['sold'] += 1
            for col, st in sorted(by_col.items(), key=lambda kv: (-kv[1]['sold'], -kv[1]['avail'])):
                w.writerow([safe_cell(col), st['users'], st['avail'], st['sold'], f"{st['sold']*2.4:.1f}"])
                exported_rows += 1
        elif kind == 'staff':
            w.writerow(['客服/管理员编号', '昵称', '角色', '近30天审计处置数', '已解决工单数'])
            since = time.time() - 30 * 86400
            ops = self.rows("SELECT id, nickname, role FROM users WHERE role IN ('support','admin','developer','owner')")
            for op in ops:
                act_n = self.row('SELECT COUNT(*) n FROM audit WHERE actor=? AND created>=?', (op['id'], since))['n']
                tkt_n = self.row("SELECT COUNT(*) n FROM tickets WHERE status='resolved' AND assignee=?", (op['id'],))['n']
                w.writerow([op['id'], safe_cell(op['nickname']), safe_cell(op['role']), act_n, tkt_n])
                exported_rows += 1
        else:
            w.writerow(['指标项', '数值', '统计时间'])
            now_s = time.strftime('%Y-%m-%d %H:%M:%S', time.localtime())
            u_cnt = self.row("SELECT COUNT(*) n FROM users WHERE status='active'")['n']
            p_avail = self.row("SELECT COUNT(*) n FROM products WHERE status='available'")['n']
            p_sold = self.row("SELECT COUNT(*) n FROM products WHERE status='sold'")['n']
            o_cnt = self.row('SELECT COUNT(*) n FROM orders')['n']
            o_sum = self.row("SELECT COALESCE(SUM(total),0) s FROM orders WHERE status IN ('paid','awaiting_handover','awaiting_receipt','completed')")['s']
            t_open = self.row("SELECT COUNT(*) n FROM tickets WHERE status<>'resolved'")['n']
            summary_rows = [
                ['活跃注册同学数', u_cnt, now_s],
                ['当前在售好物数', p_avail, now_s],
                ['累计已出好物数', p_sold, now_s],
                ['累计订单总数', o_cnt, now_s],
                ['累计有效成交额(元)', f'{int(o_sum or 0)/100:.2f}', now_s],
                ['待处理售后/举报工单', t_open, now_s],
            ]
            for srow in summary_rows:
                w.writerow([safe_cell(srow[0]), srow[1], srow[2]])
                exported_rows += 1
        with self.tx() as c:
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (u, u, 'ops_report_export', f'导出运营报表（{kind}），共 {exported_rows} 行', time.time()),
            )
        return buf.getvalue().encode('utf-8')

    def batch_moderate_products(self, u, ids, action, reason=''):
        self.require_cap(u,'business_ops')
        ids = self._batch_ids(ids, 40)
        self.require(action in ('approve', 'remove'), '不支持的批量审核动作')
        reason_clean = str(reason or '').strip()[:160]
        if action == 'remove' and not reason_clean:
            reason_clean = '批量巡检：商品信息不符合校园交易规范，已暂行下架'
        skipped = []
        done = 0
        for raw_id in ids:
            try:
                pid = int(raw_id)
                if action == 'approve':
                    self.review_product(u, pid, 'approve', reason_clean or '批量审核通过')
                else:
                    self.moderate_product(u, pid, 'delist', reason_clean)
                done += 1
            except DomainError as err:
                skipped.append({'id':pid, 'reason':str(err)})
        return {'ok': True, 'action': action, 'processed': done, 'skipped':skipped}

    def _storage_inventory(self):
        # 只处理没有上传登记的 WebP 残留。登记在册的图片可能仍在草稿、工单或凭证中。
        registered = {r['id'] for r in self.rows('SELECT id FROM uploads')}
        files, orphan = [], []
        for p in (Path(self.root)/'uploads').iterdir():
            if p.is_symlink() or not p.is_file():
                continue
            st = p.stat()
            files.append(st.st_size)
            match = re.fullmatch(r'([a-f0-9]{32})(?:_thumb)?[.]webp',p.name)
            if match and match[1] not in registered and st.st_mtime < time.time()-86400:
                orphan.append((p,st.st_size))
        return files, orphan

    def ops_health_overview(self,u):
        self.require_cap(u,'system_ops')
        files, orphan = self._storage_inventory()
        usage = shutil.disk_usage(self.root)
        pattern = 'mysql-*.zip' if self.dialect=='mysql' else 'market-*.zip'
        latest = max((p.stat().st_mtime for p in (self.root/'backups').glob(pattern)),default=None)
        return {
            'database':self.dialect, 'last_backup':latest,
            'disk_percent':round(usage.used*100/usage.total,1),
            'disk_free_gb':round(usage.free/1024**3,2), 'disk_total_gb':round(usage.total/1024**3,2),
            'media_files':len(files), 'media_mb':round(sum(files)/1024**2,2),
            'orphan_files':len(orphan), 'orphan_mb':round(sum(sz for _,sz in orphan)/1024**2,2),
            'open_tickets':self.row("SELECT COUNT(*) n FROM tickets WHERE status NOT IN ('resolved','rejected')")['n'],
            'smtp_ready':self.smtp_ready(), 'checked_at':time.time(),
        }

    def ops_cleanup_storage(self,u):
        self.require_cap(u,'system_ops')
        _, orphan = self._storage_inventory()
        removed = freed = skipped = 0
        for path,size in orphan:
            try:
                path.unlink()
                removed += 1
                freed += size
            except OSError:
                skipped += 1
                continue
        now = time.time()
        freed_mb = round(freed/1024**2, 2)
        expired_settings = 0
        with self.tx() as c:
            expired = c.execute('DELETE FROM sessions WHERE expires<?',(now,)).rowcount
            for prefix in ('trash:', 'campus_email_code:'):
                for row in c.execute('SELECT key,value FROM settings WHERE key LIKE ?',(prefix+'%',)).fetchall():
                    if json.loads(row['value'])['expires_at'] <= now:
                        c.execute('DELETE FROM settings WHERE key=? AND value=?',(row['key'],row['value']))
                        expired_settings += 1
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u,u,'ops_cleanup',f'清理残留图片 {removed} 个（释放 {freed_mb} MB，跳过 {skipped} 个）、过期会话 {expired} 条、过期临时项 {expired_settings} 条',now))
        return {'ok':True,'removed_files':removed,'freed_mb':freed_mb,'skipped_files':skipped,'expired_sessions':expired,'expired_settings':expired_settings}

    def ops_send_alert_test(self, u, to_email=''):
        import smtplib, sys
        self.require_cap(u,'system_ops')
        health = self.ops_health_overview(u)
        target = str(to_email or os.environ.get('HUALI_ALERT_EMAIL') or '').strip()
        masked_target = self.mask_phone(target) if target else '未配置告警邮箱'
        summary = (
            f"转角运维健康巡检报告\n"
            f"磁盘使用率：{health['disk_percent']}%（剩余 {health['disk_free_gb']}GB）\n"
            f"媒体文件：{health['media_files']} 个（{health['media_mb']}MB），待清理孤儿文件 {health['orphan_files']} 个\n"
            f"待处理工单：{health['open_tickets']} 件\n"
        )
        sent = False
        if target and hasattr(self, 'send_smtp_email'):
            try:
                sent = bool(self.send_smtp_email(target, '【转角】运维巡检健康报告', summary))
            except (OSError, ValueError, RuntimeError, smtplib.SMTPException) as err:
                print(f'[ops_alert_test] 邮件发送失败（目标 {masked_target}）：{err.__class__.__name__}', file=sys.stderr)
                sent = False
        with self.tx() as c:
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (u, u, 'ops_alert_test', f'触发运维巡检提醒测试，目标 {masked_target}，发信{"成功" if sent else "未发出"}', time.time()),
            )
        return {
            'ok': True,
            'sent': sent,
            'target': masked_target,
            'summary': summary,
            'message': '巡检邮件已发送，请查收邮箱' if sent else '已生成健康巡检报告（配置发信环境变量与告警邮箱后可自动发送站外邮件）',
        }
