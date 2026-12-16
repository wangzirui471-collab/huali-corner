"""增长、信任与交易闭环扩展服务（零改旧表，复用既有扩展字段与键值表）。"""
import hashlib, json, os, re, secrets, smtplib, threading, time
from email.message import EmailMessage
from ..core.errors import ValidationMixin, DomainError
from ..moderation import scan_text, scan_product, message_for, report_of

# 校园高频搜索同义词词典：搜简称自动命中全称，搜全称也能命中简称。
_CAMPUS_SYNONYMS = [
    ('高数', '高等数学', '微积分'),
    ('线代', '线性代数'),
    ('概统', '概率论', '概率论与数理统计'),
    ('大英', '大学英语'),
    ('四六级', '四级', '六级', 'cet4', 'cet6'),
    ('计组', '计算机组成原理'),
    ('计网', '计算机网络'),
    ('数据结构', '算法', '数据结构与算法'),
    ('操作系统', 'os'),
    ('台灯', '护眼灯', '护眼台灯', '小夜灯'),
    ('单车', '自行车', '山地车'),
    ('耳机', '蓝牙耳机', '降噪耳机', '有线耳机'),
    ('电脑', '笔记本', '轻薄本'),
    ('充电宝', '移动电源'),
    ('风扇', '小风扇', '桌面风扇'),
    ('吹风机', '电吹风'),
    ('考研', '408', '肖秀荣', '张宇', '政治', '考研资料'),
]

GRADE_TERMS = (
    '大一上', '大一下', '大二上', '大二下',
    '大三上', '大三下', '大四/毕业', '考研/考公', '通用',
)

# 拍图识物本地规则库：即使未配置外部大模型密钥也能稳定输出合理的校园物品草稿。
_PHOTO_HINTS = [
    (['高数', '线代', '概率', '教材', '课本', '英语', '四级', '六级', '考研', '数据结构', '计算机', '算法', '操作系统', '题库', 'book', 'textbook'],
     'books', '九成新专业教材（可议价）', 1800, '九成新', '大二上',
     '期末考完出闲置教材，内页整洁无缺页，有少量重点划记，方便下届同学复习使用，校内教学楼或宿舍楼下均可面交。'),
    (['台灯', '风扇', '吹风机', '收纳', '衣架', '水壶', '被子', '床帘', '小桌', '镜子', '插排', '加湿器', 'lamp', 'fan', 'dorm'],
     'living', '宿舍自用闲置好物（功能完好）', 2500, '九成新', '通用',
     '宿舍自用闲置，外观干净、功能正常无暗病，因毕业/换寝室低价转出，欢迎宿舍楼下当面试用验收。'),
    (['键盘', '鼠标', '耳机', '显示器', '平板', '支架', '充电宝', '路由器', '音响', '相机', 'u盘', '硬盘', 'keyboard', 'mouse', 'headphone', 'ipad'],
     'electronics', '自用数码外设（成色很新）', 8800, '九成新', '通用',
     '个人自用数码装备，功能完好无拆修，配件齐全，支持校内当面验机测试满意再确认。'),
    (['羽毛球', '篮球', '足球', '乒乓', '网球', '瑜伽', '哑铃', '跳绳', '单车', '自行车', '滑板', '球拍', 'sport', 'bike', 'racket'],
     'sports', '校园运动装备闲置转出', 3900, '八成新', '通用',
     '平时在操场/体育馆偶尔使用，无磕碰损坏，手感很好，支持操场或宿舍楼下现场看实物。'),
]


class GrowthService(ValidationMixin):
    # --- 通用键值设置读写 -------------------------------------------------
    def _setting_json(self, key, default):
        row = self.row('SELECT value FROM settings WHERE key=?', (key,))
        if not row or not row.get('value'):
            return default
        try:
            return json.loads(row['value'])
        except (ValueError, TypeError):
            return default

    def _set_setting_json(self, c, key, val):
        raw = json.dumps(val, ensure_ascii=False)
        c.execute('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', (key, raw))

    # --- 拉黑彻底隔离（#15） -----------------------------------------------
    def blocked_user_ids(self, u):
        if not u:
            return set()
        rows = self.rows('SELECT target FROM blocks WHERE user_id=?', (int(u),))
        return {int(r['target']) for r in rows}

    # --- 免费好物每周限领 2 件防白嫖（#9） ---------------------------------
    def free_claim_count_7d(self, c, buyer_id, now):
        since = now - 7 * 86400
        rows = c.execute(
            "SELECT items FROM orders WHERE buyer_id=? AND created>? AND status NOT IN ('cancelled','refunded')",
            (int(buyer_id), since),
        ).fetchall()
        count = 0
        for r in rows:
            try:
                items = json.loads(r['items'] or '[]')
            except (ValueError, TypeError):
                items = []
            for it in items:
                if int(it.get('price') or 0) == 0:
                    count += 1
        return count

    # --- 商品公开问答（#1） ------------------------------------------------
    def product_qa(self, pid):
        p = self.row('SELECT id,seller_id,data FROM products WHERE id=?', (int(pid),))
        self.require(p, '商品不存在', 404)
        data = json.loads(p['data'] or '{}')
        qa = data.get('qa')
        return qa if isinstance(qa, list) else []

    def ask_product_qa(self, u, pid, question):
        pid = int(pid)
        p = self.row('SELECT * FROM products WHERE id=?', (pid,))
        self.require(p, '商品不存在', 404)
        self.require(p['status'] == 'available', '仅在售商品支持公开提问')
        self.require(p['seller_id'] != u, '这是你自己发布的商品，请直接回复同学提问')
        q = self.text(question, 200, '提问内容')
        self.require(len(q) >= 2, '提问内容至少 2 个字')
        report = scan_text(q)
        self.require(not report['blocked'], '提问内容不能包含违规或站外引流信息：' + message_for(report), 422)
        now = time.time()
        asker = self.profile(u)
        with self.tx() as c:
            cur = c.execute('SELECT status,seller_id,title,data FROM products WHERE id=?', (pid,)).fetchone()
            self.require(cur and cur['status'] == 'available', '商品状态已变化，请刷新重试', 409)
            data = json.loads(cur['data'] or '{}')
            qa = data.get('qa') if isinstance(data.get('qa'), list) else []
            self.require(len(qa) < 30, '该商品公开问答已达上限，请直接私信卖家咨询')
            if any(it.get('user_id') == u and it.get('question') == q and now - float(it.get('created') or 0) < 30 for it in qa):
                raise DomainError('请勿短时间内重复提交相同提问', 429)
            item = {
                'id': 'q_' + secrets.token_hex(6),
                'user_id': int(u),
                'nickname': asker['nickname'],
                'question': q,
                'created': now,
                'answer': '',
                'answered_at': 0,
            }
            qa.append(item)
            data['qa'] = qa
            c.execute('UPDATE products SET data=? WHERE id=?', (json.dumps(data, ensure_ascii=False), pid))
            self.notify(
                c, cur['seller_id'], 'qa_question',
                f"同学「{asker['nickname']}」对你的商品「{cur['title'][:20]}」公开提问：{q[:28]}",
                product_id=pid,
            )
        return {'ok': True, 'item': item, 'qa': qa}

    def answer_product_qa(self, u, pid, qid, answer):
        pid = int(pid)
        qid = self.text(qid, 40, '问题编号')
        ans = self.text(answer, 300, '回复内容')
        report = scan_text(ans)
        self.require(not report['blocked'], '回复内容不能包含违规或站外引流信息：' + message_for(report), 422)
        now = time.time()
        with self.tx() as c:
            cur = c.execute('SELECT seller_id,title,data FROM products WHERE id=?', (pid,)).fetchone()
            self.require(cur, '商品不存在', 404)
            self.require(cur['seller_id'] == u, '仅商品发布者可公开回复提问', 403)
            data = json.loads(cur['data'] or '{}')
            qa = data.get('qa') if isinstance(data.get('qa'), list) else []
            target = next((it for it in qa if it.get('id') == qid), None)
            self.require(target, '未找到对应提问', 404)
            target['answer'] = ans
            target['answered_at'] = now
            data['qa'] = qa
            c.execute('UPDATE products SET data=? WHERE id=?', (json.dumps(data, ensure_ascii=False), pid))
            if target.get('user_id') and int(target['user_id']) != u:
                self.notify(
                    c, int(target['user_id']), 'qa_answer',
                    f"卖家回复了你在「{cur['title'][:20]}」下的提问：{ans[:28]}",
                    product_id=pid,
                )
        return {'ok': True, 'item': target, 'qa': qa}

    # --- 快速改价与降价提醒收藏者（#2） ------------------------------------
    def update_product_price(self, u, pid, new_price, expected_price=None):
        pid = int(pid)
        new_price = self.cents(new_price, '新价格')
        now = time.time()
        notified = 0
        with self.tx() as c:
            p = c.execute('SELECT * FROM products WHERE id=?', (pid,)).fetchone()
            self.require(p, '商品不存在', 404)
            self.require(p['seller_id'] == u, '只能修改自己发布商品的价格', 403)
            self.require(p['status'] == 'available', '只有在售商品可以调整价格')
            old_price = int(p['price'] or 0)
            self.require(new_price != old_price, '新价格与当前价格相同，无需修改')
            data = json.loads(p['data'] or '{}')
            self.require(expected_price is None or expected_price == old_price, '商品价格已变动', 409)
            dropped = new_price < old_price
            if dropped:
                prev_orig = int(data.get('original_price') or 0)
                data['original_price'] = max(prev_orig, old_price)
                data['price_dropped_at'] = now
            cur = c.execute(
                "UPDATE products SET price=?,data=? WHERE id=? AND status='available' AND price=?",
                (new_price, json.dumps(data, ensure_ascii=False), pid, old_price),
            )
            self.require(cur.rowcount == 1, '商品状态已变化', 409)
            c.execute(
                'INSERT INTO audit(actor,target,type,delta,reason,created) VALUES(?,?,?,?,?,?)',
                (u, pid, 'price_update', new_price - old_price, f'商品 #{pid} 改价：{old_price/100:.2f} -> {new_price/100:.2f}', now),
            )
            if dropped:
                watchers = c.execute(
                    "SELECT DISTINCT user_id FROM reactions WHERE product_id=? AND kind IN ('favorite','like') AND user_id<>?",
                    (pid, u),
                ).fetchall()
                old_yuan = f'{old_price / 100:.2f}'.rstrip('0').rstrip('.')
                new_yuan = '免费送' if new_price == 0 else f'¥{new_price / 100:.2f}'.rstrip('0').rstrip('.')
                for w in watchers[:100]:
                    self.notify(
                        c, int(w['user_id']), 'price_drop',
                        f"你收藏/点赞的「{p['title'][:20]}」已降价：原价 ¥{old_yuan}，现仅 {new_yuan}，快来看看吧！",
                        product_id=pid,
                    )
                    notified += 1
        active_offers = self.row("SELECT COUNT(*) n FROM offers WHERE product_id=? AND status='accepted'", (pid,))['n']
        return {'ok': True, 'id': pid, 'old_price': old_price, 'price': new_price, 'dropped': dropped, 'notified': notified, 'active_offers': int(active_offers or 0)}

    # --- 求购单自动匹配新上架提醒（#3） ------------------------------------
    def notify_matching_wants(self, seller_id, pid, title, description, category, price):
        hay = ' '.join([str(title or ''), str(description or ''), str(category or '')]).lower()
        wants = self.rows(
            "SELECT id,user_id,keyword,budget FROM wants WHERE status='open' AND user_id<>? ORDER BY id DESC LIMIT 200",
            (int(seller_id),),
        )
        matched_users = set()
        with self.tx() as c:
            for w in wants:
                kw = str(w['keyword'] or '').strip().lower()
                if not kw or kw not in hay:
                    continue
                if int(price or 0) > int(w['budget'] or 0):
                    continue
                uid = int(w['user_id'])
                if uid in matched_users:
                    continue
                matched_users.add(uid)
                price_txt = '免费送' if int(price or 0) == 0 else f'¥{int(price)/100:.2f}'.rstrip('0').rstrip('.')
                self.notify(
                    c, uid, 'want_match',
                    f"你求购的「{w['keyword']}」有新货上架啦：「{str(title)[:20]}」（{price_txt}），快去抢先联系卖家！",
                    product_id=int(pid),
                )
                if len(matched_users) >= 20:
                    break
        return len(matched_users)

    # --- 智能拍图识物自动填表（#6） ----------------------------------------
    def ai_recognize_photo(self, u, d):
        filename = str(d.get('filename') or '').strip()
        hint = str(d.get('hint') or '').strip()[:80]
        upload_id = str(d.get('upload_id') or '').strip()
        if upload_id:
            up = self.row('SELECT id,user_id FROM uploads WHERE id=?', (upload_id,))
            self.require(up and up['user_id'] == u, '只能识别本人上传的图片', 403)
        corpus = f'{filename} {hint}'.lower()
        matched = None
        for keywords, cat, title, price, cond, term, desc in _PHOTO_HINTS:
            if any(k in corpus for k in keywords):
                matched = (cat, title, price, cond, term, desc)
                break
        if matched:
            cat, title, price, cond, term, desc = matched
            if hint:
                title = f'{hint[:22]}（{cond}）'
            return {
                'category': cat,
                'title': title,
                'price': price,
                'quick_price': max(100, int(price * 0.8)),
                'normal_price': int(price * 1.1),
                'condition': cond,
                'grade_term': term,
                'description': desc,
                'inspect_tips': ['确认机身/封面无明显裂痕或水渍', '实拍清晰展示核心接口/内页笔记情况', '注明是否含充电线、包装或随书答案'],
                'source': 'smart-local',
                'confidence': 'high',
            }
        # 默认兜底：依据用户选择的已有分类或给出通用校园闲置建议
        fallback_cat = d.get('category') if d.get('category') in ['books', 'living', 'sports', 'electronics'] else 'living'
        defaults = {
            'books': ('九成新校园教材/教辅资料', 1500, '九成新', '大二上', '自用教材/复习资料，页码完整字迹清晰，校内面交省快递费。'),
            'living': ('宿舍自用闲置好物（功能完好）', 2500, '九成新', '通用', '宿舍平时爱惜使用，成色很新无损坏，欢迎宿舍楼下当面验货带走。'),
            'sports': ('校园运动闲置装备', 3500, '八成新', '通用', '操场/体育课自用装备，手感良好无暗病，支持现场看实物试手感。'),
            'electronics': ('自用数码小物件（成色良好）', 6800, '九成新', '通用', '个人自用数码配件，功能全部正常，校内当面验机放心交易。'),
        }
        title, price, cond, term, desc = defaults[fallback_cat]
        if hint:
            title = f'{hint[:24]}（{cond}）'
        return {
            'category': fallback_cat,
            'title': title,
            'price': price,
            'quick_price': max(100, int(price * 0.8)),
            'normal_price': int(price * 1.1),
            'condition': cond,
            'grade_term': term,
            'description': desc,
            'inspect_tips': ['拍一张光线充足的正面主图', '若有细微划痕或笔记请提前写明减少纠纷'],
            'source': 'smart-fallback',
            'confidence': 'medium',
        }

    # --- 关注卖家与上新动态（#10） -----------------------------------------
    def _follow_list(self, u):
        raw = self._setting_json(f'follow:{int(u)}', [])
        return [int(x) for x in raw if str(x).isdigit()]

    def is_following(self, u, seller_id):
        if not u or not seller_id or int(u) == int(seller_id):
            return False
        return int(seller_id) in self._follow_list(u)

    def follower_count(self, seller_id):
        sid = int(seller_id)
        rows = self.rows("SELECT value FROM settings WHERE key LIKE ?", ('follow:%',))
        total = 0
        for r in rows:
            try:
                arr = json.loads(r['value'] or '[]')
                if sid in arr:
                    total += 1
            except (ValueError, TypeError):
                continue
        return total

    def toggle_follow(self, u, seller_id, on=True):
        sid = int(seller_id)
        self.require(sid != int(u), '不能关注自己')
        seller = self.row("SELECT id,nickname,status FROM users WHERE id=?", (sid,))
        self.require(seller and seller['status'] == 'active', '该同学主页暂不可关注', 404)
        ids = self._follow_list(u)
        if on:
            if sid not in ids:
                self.require(len(ids) < 100, '最多关注 100 位校园卖家，请先取关不常看的主页')
                ids.insert(0, sid)
        else:
            ids = [x for x in ids if x != sid]
        with self.tx() as c:
            self._set_setting_json(c, f'follow:{int(u)}', ids)
        return {'ok': True, 'following': bool(on), 'seller_id': sid, 'count': len(ids)}

    def follows(self, u):
        ids = self._follow_list(u)
        if not ids:
            return []
        verified = self.verified_user_ids()
        out = []
        for sid in ids:
            user = self.row("SELECT id,nickname,college,score,status FROM users WHERE id=?", (sid,))
            if not user or user['status'] != 'active':
                continue
            avail = self.row("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='available'", (sid,))['n']
            latest = self.row("SELECT id,title,price,created FROM products WHERE seller_id=? AND status='available' ORDER BY id DESC LIMIT 1", (sid,))
            out.append({
                'seller_id': sid,
                'nickname': user['nickname'],
                'college': user['college'],
                'score': user['score'],
                'available_count': avail,
                'campus_verified': sid in verified,
                'latest_product': latest,
            })
        return out

    def notify_followers_on_publish(self, seller_id, pid, title):
        sid = int(seller_id)
        nick = self.profile(sid)['nickname']
        rows = self.rows("SELECT key,value FROM settings WHERE key LIKE ?", ('follow:%',))
        followers = []
        for r in rows:
            try:
                arr = json.loads(r['value'] or '[]')
                if sid in arr:
                    uid = int(str(r['key']).split(':', 1)[1])
                    if uid != sid:
                        followers.append(uid)
            except (ValueError, TypeError):
                continue
        if not followers:
            return 0
        notified = 0
        with self.tx() as c:
            for uid in followers[:100]:
                if c.execute('SELECT 1 FROM blocks WHERE user_id=? AND target=?', (uid, sid)).fetchone():
                    continue
                self.notify(
                    c, uid, 'seller_new',
                    f"你关注的同学「{nick}」刚发布了新闲置：「{str(title)[:22]}」，快去看看！",
                    product_id=int(pid),
                )
                notified += 1
        return notified

    # --- 在校生身份核验（#11） ---------------------------------------------
    def verified_user_ids(self):
        raw = self._setting_json('verified_users', [])
        return {int(x) for x in raw if str(x).isdigit()}

    def campus_verify_status(self, u):
        uid = int(u)
        verified = uid in self.verified_user_ids()
        pending = self.row(
            "SELECT id,status,created FROM tickets WHERE user_id=? AND type='campus_verify' AND status NOT IN ('resolved','rejected') ORDER BY id DESC LIMIT 1",
            (uid,),
        )
        return {'verified': verified, 'pending': bool(pending), 'ticket': pending}

    def apply_campus_verify(self, u, d):
        uid = int(u)
        self.require(uid not in self.verified_user_ids(), '你已完成在校生身份核验，无需重复提交')
        pending = self.row(
            "SELECT id FROM tickets WHERE user_id=? AND type='campus_verify' AND status NOT IN ('resolved','rejected')",
            (uid,),
        )
        self.require(not pending, '你已有审核中的在校生核验申请，请耐心等待客服处理')
        campus_email = str(d.get('campus_email') or '').strip()[:80]
        student_hint = self.text(d.get('student_hint') or campus_email, 80, '学院班级或学号后四位说明')
        proof_id = str(d.get('proof_upload_id') or '').strip()
        if proof_id:
            pr = self.row('SELECT id,user_id,private FROM uploads WHERE id=?', (proof_id,))
            self.require(pr and pr['user_id'] == uid and pr['private'], '证明图片须为本人上传的私密图片')
        body_payload = json.dumps({
            'campus_email': campus_email,
            'student_hint': student_hint,
            'proof_upload_id': proof_id,
        }, ensure_ascii=False)
        now = time.time()
        with self.tx() as c:
            tid = c.execute(
                "INSERT INTO tickets(user_id,order_id,product_id,type,subject,body,status,created) VALUES(?,?,?,?,?,?,?,?)",
                (uid, None, None, 'campus_verify', f'在校生身份核验：{student_hint[:30]}', body_payload, 'open', now),
            ).lastrowid
        return {'ok': True, 'ticket_id': tid, 'status': 'open'}

    def campus_verify_queue(self, staff_u):
        self.staff(staff_u)
        rows = self.rows(
            "SELECT t.id,t.user_id,t.subject,t.body,t.status,t.created,u.nickname,u.college,u.major,u.grade "
            "FROM tickets t JOIN users u ON u.id=t.user_id "
            "WHERE t.type='campus_verify' AND t.status NOT IN ('resolved','rejected') ORDER BY t.id ASC LIMIT 100"
        )
        for r in rows:
            try:
                r['detail'] = json.loads(r['body'] or '{}')
            except (ValueError, TypeError):
                r['detail'] = {'student_hint': r['body']}
        return rows

    def review_campus_verify(self, staff_u, ticket_id, approved, reason=''):
        self.staff(staff_u)
        tid = int(ticket_id)
        t = self.row("SELECT * FROM tickets WHERE id=? AND type='campus_verify'", (tid,))
        self.require(t, '认证申请不存在', 404)
        self.require(t['status'] not in ('resolved', 'rejected'), '该认证申请已处理')
        reason_txt = str(reason or ('审核通过，已点亮在校生认证徽章' if approved else '提交材料不清晰，请补充后重新提交')).strip()[:200]
        now = time.time()
        target_uid = int(t['user_id'])
        with self.tx() as c:
            c.execute(
                'UPDATE tickets SET status=?,assignee=?,outcome=?,reason=? WHERE id=?',
                ('resolved' if approved else 'rejected', staff_u, 'approved' if approved else 'rejected', reason_txt, tid),
            )
            if approved:
                vset = sorted(self.verified_user_ids() | {target_uid})
                self._set_setting_json(c, 'verified_users', vset)
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,ticket_id,created) VALUES(?,?,?,?,?,?)',
                (staff_u, target_uid, 'campus_verify_' + ('approve' if approved else 'reject'), reason_txt, tid, now),
            )
            self.notify(
                c, target_uid, 'campus_verify',
                '你的在校生身份核验已通过！主页与商品卡片现已点亮认证徽章。' if approved else f'你的在校生身份核验未通过：{reason_txt}',
                ticket_id=tid,
            )
        return {'ok': True, 'approved': bool(approved), 'user_id': target_uid}

    # --- 卖家真实口碑名片（#12）与暖心学长徽章（#9） -----------------------
    def free_gifted_map(self, seller_ids):
        ids = sorted({int(x) for x in seller_ids if x})
        if not ids:
            return {}
        marks = ','.join('?' * len(ids))
        rows = self.rows(
            f"SELECT seller_id,COUNT(*) n FROM products WHERE status='sold' AND price=0 AND seller_id IN ({marks}) GROUP BY seller_id",
            tuple(ids),
        )
        return {int(r['seller_id']): int(r['n']) for r in rows}

    def seller_reputation(self, seller_id):
        sid = int(seller_id)
        sold_products = self.row("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='sold'", (sid,))['n']
        free_gifted = self.row("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='sold' AND price=0", (sid,))['n']
        completed_orders = self.row("SELECT COUNT(*) n FROM orders WHERE seller_id=? AND status='completed'", (sid,))['n']
        sold_count = max(int(sold_products or 0), int(completed_orders or 0))
        rev_rows = self.rows(
            "SELECT r.rating,r.body,r.created,u.nickname FROM reviews r JOIN orders o ON o.id=r.order_id JOIN users u ON u.id=r.user_id WHERE o.seller_id=? AND r.user_id=o.buyer_id ORDER BY r.id DESC",
            (sid,),
        )
        review_count = len(rev_rows)
        good_rate = round(sum(1 for x in rev_rows if int(x['rating'] or 0) >= 4) * 100 / review_count) if review_count else None
        recent_reviews = []
        for x in rev_rows[:8]:
            nick = str(x.get('nickname') or '同学')
            masked = nick[0] + '***' if len(nick) > 1 else nick + '*'
            recent_reviews.append({
                'rating': int(x.get('rating') or 5),
                'body': str(x.get('body') or '')[:160],
                'nickname': masked,
                'created': float(x.get('created') or 0),
            })
        # 平均回复速度估算：从近 10 个私聊房间的最新问答对计算中位响应分钟数
        avg_reply_min = self._estimate_reply_minutes(sid)
        no_show = self.row(
            "SELECT COUNT(*) n FROM audit WHERE target=? AND type='no_show_confirmed' AND created>?",
            (sid, time.time() - 30 * 86400),
        )['n']
        verified = sid in self.verified_user_ids()
        return {
            'seller_id': sid,
            'sold_count': sold_count,
            'free_gifted': int(free_gifted or 0),
            'warm_senior': int(free_gifted or 0) >= 1,
            'review_count': review_count,
            'good_rate': good_rate,
            'recent_reviews': recent_reviews,
            'avg_reply_min': avg_reply_min,
            'no_show_count': int(no_show or 0),
            'campus_verified': verified,
            'follower_count': self.follower_count(sid),
        }

    def _estimate_reply_minutes(self, sid):
        rooms = self.rows(
            "SELECT r.id FROM rooms r JOIN members m ON m.room_id=r.id WHERE m.user_id=? AND r.kind='private' AND r.support=0 ORDER BY r.id DESC LIMIT 8",
            (sid,),
        )
        diffs = []
        for rm in rooms:
            msgs = self.rows(
                "SELECT user_id,created FROM messages WHERE room_id=? AND removed=0 ORDER BY id DESC LIMIT 20",
                (rm['id'],),
            )
            msgs.reverse()
            waiting_since = None
            for m in msgs:
                if int(m['user_id']) != sid:
                    if waiting_since is None:
                        waiting_since = float(m['created'] or 0)
                elif waiting_since is not None:
                    delta = float(m['created'] or 0) - waiting_since
                    if 0 <= delta <= 86400 * 3:
                        diffs.append(delta / 60.0)
                    waiting_since = None
        if not diffs:
            return None
        diffs.sort()
        return max(1, int(round(diffs[len(diffs) // 2])))

    # --- 面交 4 位确认码与现场核对清单（#13） ------------------------------
    @staticmethod
    def _handover_pin(order_row):
        raw = f"huali-handover:{order_row['id']}:{order_row['buyer_id']}:{order_row['seller_id']}:{int(order_row['created'] or 0)}"
        digest = hashlib.sha256(raw.encode('utf-8')).hexdigest()
        return f"{int(digest[:8], 16) % 10000:04d}"

    def order_handover_code(self, u, oid):
        oid = int(oid)
        r = self.row('SELECT * FROM orders WHERE id=?', (oid,))
        self.require(r, '订单不存在', 404)
        self.require(u in (r['buyer_id'], r['seller_id']), '只能查看本人参与的订单确认码', 403)
        self.require(r['status'] in ('paid', 'awaiting_handover', 'awaiting_receipt', 'completed'), '订单付款后才会生成面交确认码')
        pin = self._handover_pin(r)
        is_buyer = (u == r['buyer_id'])
        verified = r['status'] in ('awaiting_receipt', 'completed')
        checklist = [
            '选择教学楼大厅、图书馆门口、食堂或宿舍楼下等人多的公共区域交接',
            '当面核对实物外观、配件、页码或通电试机，确认与页面描述一致',
            '验货满意后再向卖家出示 4 位面交确认码，避免提前告知',
        ]
        return {
            'order_id': oid,
            'status': r['status'],
            'role': 'buyer' if is_buyer else 'seller',
            'code': pin if is_buyer else '',
            'verified': verified,
            'checklist': checklist,
        }

    def verify_handover_code(self, u, oid, code):
        oid = int(oid)
        code_txt = re.sub(r'\s+', '', str(code or ''))
        self.require(bool(re.fullmatch(r'\d{4}', code_txt)), '请输入 4 位数字面交确认码')
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
            self.require(r, '订单不存在', 404)
            self.require(u == r['seller_id'], '仅卖家可核验买家出示的 4 位确认码', 403)
            self.require(r['status'] in ('paid', 'awaiting_handover'), '当前订单状态无需核验确认码')
            expected = self._handover_pin(r)
            self.require(code_txt == expected, '面交确认码不正确，请请买家核对订单页面上的 4 位数字')
            c.execute(
                "UPDATE orders SET status='awaiting_receipt',schedule_confirmed=1,delivered_at=COALESCE(delivered_at,?),handover_at=? WHERE id=?",
                (now, now, oid),
            )
            c.execute(
                'INSERT INTO order_notes(order_id,user_id,body,created) VALUES(?,?,?,?)',
                (oid, u, '已通过 4 位面交确认码完成当面核验交接', now),
            )
            self.notify(
                c, r['buyer_id'], 'order_handover',
                f'订单 #{oid} 已通过当面 4 位确认码完成交接，请核对无误后确认收货（24 小时后自动完成）。',
                oid,
            )
        return self.order(u, oid)

    # --- 放鸽子爽约报备与面交前 30 分钟提醒（#14） --------------------------
    def report_no_show(self, u, oid, reason):
        oid = int(oid)
        reason_txt = self.text(reason or '对方超过约定面交时间未到场且未提前改约', 300, '爽约说明')
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
            self.require(r, '订单不存在', 404)
            self.require(u in (r['buyer_id'], r['seller_id']), '只能报备本人参与的订单', 403)
            self.require(r['status'] in ('paid', 'awaiting_handover'), '仅在等待面交阶段可以报备放鸽子爽约')
            self.require(now >= float(r['appointment'] or 0), '尚未到约定的面交时间，暂不能报备爽约')
            dup = c.execute(
                "SELECT 1 FROM tickets WHERE user_id=? AND order_id=? AND type='no_show'",
                (u, oid),
            ).fetchone()
            self.require(not dup, '你已提交过该订单的爽约报备，请等待客服核实')
            other = r['seller_id'] if u == r['buyer_id'] else r['buyer_id']
            tid = c.execute(
                "INSERT INTO tickets(user_id,order_id,product_id,type,subject,body,status,created) VALUES(?,?,?,?,?,?,?,?)",
                (u, oid, None, 'no_show', f'订单 #{oid} 面交爽约报备', reason_txt, 'open', now),
            ).lastrowid
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,ticket_id,created) VALUES(?,?,?,?,?,?)',
                (u, other, 'no_show_report', f'订单 #{oid}：{reason_txt}', tid, now),
            )
            c.execute(
                'INSERT INTO order_notes(order_id,user_id,body,created) VALUES(?,?,?,?)',
                (oid, u, f'已提交面交爽约报备（工单 #{tid}）', now),
            )
            self.notify(
                c, other, 'no_show_report',
                f'订单 #{oid} 对方提交了面交爽约报备，如因临时有事请尽快联系对方改约或在工单 #{tid} 说明情况。',
                order_id=oid, ticket_id=tid,
            )
        return {'ok': True, 'ticket_id': tid}

    def send_handover_reminders(self, c, now):
        rows = c.execute(
            "SELECT * FROM orders WHERE status IN ('paid','awaiting_handover') AND appointment>? AND appointment<=?",
            (now, now + 1800),
        ).fetchall()
        sent = 0
        for r in rows:
            oid = r['id']
            already = c.execute(
                "SELECT 1 FROM order_notes WHERE order_id=? AND body LIKE ?",
                (oid, '[面交提醒]%'),
            ).fetchone()
            if already:
                continue
            loc = r['address'] or '约定校内公共地点'
            msg = f'订单 #{oid} 距离约定面交时间不到 30 分钟（地点：{loc}），请准时赴约并当面核对确认码；临时有事请提前改约。'
            self.notify(c, r['buyer_id'], 'handover_remind', msg, order_id=oid)
            self.notify(c, r['seller_id'], 'handover_remind', msg, order_id=oid)
            c.execute(
                'INSERT INTO order_notes(order_id,user_id,body,created) VALUES(?,?,?,?)',
                (oid, 0, '[面交提醒] 已在约定交接前 30 分钟提醒买卖双方准时赴约', now),
            )
            sent += 1
        return sent

    # --- 聊天记录关键词搜索（#16） -----------------------------------------
    def search_messages(self, u, q, limit=30):
        kw = str(q or '').strip()
        self.require(1 <= len(kw) <= 40, '请输入 1 到 40 个字的搜索关键词')
        limit = max(1, min(int(limit or 30), 50))
        pattern = '%' + kw.replace('%', '').replace('_', '') + '%'
        rows = self.rows(
            '''SELECT m.id,m.room_id,m.user_id,m.body,m.created,u.nickname,r.name room_name,r.kind room_kind
               FROM messages m
               JOIN members mb ON mb.room_id=m.room_id AND mb.user_id=?
               JOIN rooms r ON r.id=m.room_id
               JOIN users u ON u.id=m.user_id
               WHERE m.removed=0
                 AND NOT EXISTS(SELECT 1 FROM message_hides h WHERE h.message_id=m.id AND h.user_id=?)
                 AND LOWER(m.body) LIKE LOWER(?)
               ORDER BY m.id DESC LIMIT ?''',
            (int(u), int(u), pattern, limit),
        )
        return rows

    # --- 校园运营活动专题一键配置（#18） -----------------------------------
    def get_campaign(self):
        cfg = self._setting_json('campus_campaign', None)
        if not isinstance(cfg, dict) or not cfg.get('enabled'):
            scheduled = self.active_scheduled_campaign() if hasattr(self, 'active_scheduled_campaign') else None
            if scheduled:
                return scheduled
        if not isinstance(cfg, dict):
            return {
                'enabled': False,
                'badge': '校园专题',
                'title': '',
                'subtitle': '',
                'category': '',
                'bundle_only': False,
                'keyword': '',
            }
        return {
            'enabled': bool(cfg.get('enabled')),
            'badge': str(cfg.get('badge') or '校园专题')[:12],
            'title': str(cfg.get('title') or '')[:40],
            'subtitle': str(cfg.get('subtitle') or '')[:80],
            'category': str(cfg.get('category') or '') if cfg.get('category') in ('', 'books', 'living', 'sports', 'electronics') else '',
            'bundle_only': bool(cfg.get('bundle_only')),
            'keyword': str(cfg.get('keyword') or '')[:24],
            'updated_at': float(cfg.get('updated_at') or 0),
        }

    def set_campaign(self, staff_u, d):
        self.staff(staff_u)
        enabled = bool(d.get('enabled'))
        badge = str(d.get('badge') or '校园专题').strip()[:12] or '校园专题'
        title = str(d.get('title') or '').strip()[:40]
        subtitle = str(d.get('subtitle') or '').strip()[:80]
        cat = str(d.get('category') or '').strip()
        if cat not in ('', 'books', 'living', 'sports', 'electronics'):
            cat = ''
        bundle_only = bool(d.get('bundle_only'))
        keyword = str(d.get('keyword') or '').strip()[:24]
        if enabled:
            self.require(len(title) >= 2, '开启活动专题时，请至少填写 2 个字的专题标题')
        now = time.time()
        payload = {
            'enabled': enabled,
            'badge': badge,
            'title': title,
            'subtitle': subtitle,
            'category': cat,
            'bundle_only': bundle_only,
            'keyword': keyword,
            'updated_at': now,
            'updated_by': int(staff_u),
        }
        with self.tx() as c:
            self._set_setting_json(c, 'campus_campaign', payload)
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (staff_u, 0, 'campaign_update', f'更新校园活动专题：{"开启" if enabled else "关闭"} {title}', now),
            )
        return self.get_campaign()

    # --- 供需缺口热词与运营数据看盘（#19） ---------------------------------
    def record_search_gap(self, raw_q):
        kw = str(raw_q or '').strip().lower()
        if not (2 <= len(kw) <= 24):
            return
        if re.search(r'[<>{}\[\];"\'\\]', kw):
            return
        gaps = self._setting_json('search_gaps', {})
        if not isinstance(gaps, dict):
            gaps = {}
        entry = gaps.get(kw)
        if not isinstance(entry, dict):
            entry = {'count': 0, 'last_at': 0}
        entry['count'] = int(entry.get('count') or 0) + 1
        entry['last_at'] = time.time()
        gaps[kw] = entry
        if len(gaps) > 80:
            ranked = sorted(gaps.items(), key=lambda kv: (kv[1].get('count', 0), kv[1].get('last_at', 0)), reverse=True)[:80]
            gaps = dict(ranked)
        try:
            with self.tx() as c:
                self._set_setting_json(c, 'search_gaps', gaps)
        except Exception:
            pass

    def admin_analytics(self, staff_u):
        self.require_cap(staff_u,'business_ops')
        now = time.time()
        since7 = now - 7 * 86400
        total_users = self.row("SELECT COUNT(*) n FROM users WHERE status='active'")['n']
        verified_count = len(self.verified_user_ids())
        avail_products = self.row("SELECT COUNT(*) n FROM products WHERE status='available'")['n']
        sold_products = self.row("SELECT COUNT(*) n FROM products WHERE status='sold'")['n']
        open_wants = self.row("SELECT COUNT(*) n FROM wants WHERE status='open'")['n']
        pending_verifies = self.row("SELECT COUNT(*) n FROM tickets WHERE type='campus_verify' AND status NOT IN ('resolved','rejected')")['n']
        pending_no_shows = self.row("SELECT COUNT(*) n FROM tickets WHERE type='no_show' AND status NOT IN ('resolved','rejected')")['n']
        new_products_7d = self.row('SELECT COUNT(*) n FROM products WHERE created>?', (since7,))['n']
        orders_7d = self.row('SELECT COUNT(*) n FROM orders WHERE created>?', (since7,))['n']
        completed_7d = self.row("SELECT COUNT(*) n FROM orders WHERE status='completed' AND COALESCE(completed_at,created)>?", (since7,))['n']
        unlocks_7d = self.row("SELECT COUNT(*) n FROM audit WHERE type='contact_unlock' AND created>?", (since7,))['n']
        posts_7d = self.row('SELECT COUNT(*) n FROM posts WHERE removed=0 AND created>?', (since7,))['n']
        qa_7d = self.row("SELECT COUNT(*) n FROM notifications WHERE kind='qa_question' AND created>?", (since7,))['n']
        gaps = self._setting_json('search_gaps', {})
        gap_list = []
        if isinstance(gaps, dict):
            for kw, info in gaps.items():
                if isinstance(info, dict):
                    gap_list.append({'keyword': kw, 'count': int(info.get('count') or 0), 'last_at': float(info.get('last_at') or 0)})
            gap_list.sort(key=lambda x: (x['count'], x['last_at']), reverse=True)
        return {
            'overview': {
                'total_users': total_users,
                'verified_users': verified_count,
                'available_products': avail_products,
                'sold_products': sold_products,
                'open_wants': open_wants,
                'pending_verifies': pending_verifies,
                'pending_no_shows': pending_no_shows,
            },
            'last_7d': {
                'new_products': new_products_7d,
                'orders': orders_7d,
                'completed_orders': completed_7d,
                'contact_unlocks': unlocks_7d,
                'posts': posts_7d,
                'qa_questions': qa_7d,
            },
            'search_gaps': gap_list[:15],
            'campaign': self.get_campaign(),
            'verify_queue': self.campus_verify_queue(staff_u),
            'no_show_queue': self.no_show_queue(staff_u),
            'smtp_configured': bool(os.environ.get('HUALI_SMTP_HOST') and os.environ.get('HUALI_SMTP_USER')),
        }

    # --- 交易咨询免加好友临时通行证（解决商品页私聊与好友门禁冲突） --------
    def grant_trade_chat_pass(self, u, peer, product_id):
        pid = int(product_id or 0)
        if not pid:
            return False
        p = self.row("SELECT id,seller_id,title,status FROM products WHERE id=?", (pid,))
        if not p or int(p['seller_id']) != int(peer) or p['status'] != 'available':
            return False
        pair = ':'.join(map(str, sorted([int(u), int(peer)])))
        key = f'tchat:{pair}'
        payload = {'buyer_id': int(u), 'seller_id': int(peer), 'product_id': pid, 'title': str(p['title'] or '')[:40], 'created': time.time()}
        with self.tx() as c:
            self._set_setting_json(c, key, payload)
        return True

    def check_trade_chat_pass(self, u, peer, room_id):
        pair = ':'.join(map(str, sorted([int(u), int(peer)])))
        info = self._setting_json(f'tchat:{pair}', None)
        if not isinstance(info, dict):
            return False
        seller_id = int(info.get('seller_id') or 0)
        if int(u) == seller_id:
            return True
        replied = self.row("SELECT 1 FROM messages WHERE room_id=? AND user_id=? AND removed=0 LIMIT 1", (int(room_id), seller_id))
        if replied:
            return True
        sent = self.row("SELECT COUNT(*) n FROM messages WHERE room_id=? AND user_id=? AND removed=0", (int(room_id), int(u)))['n']
        self.require(int(sent or 0) < 5, '对方回复前最多可发送 5 条交易咨询，也可以发送好友申请', 429)
        return True

    # --- 手动标记已出撤销恢复在售 -------------------------------------------
    def reopen_sold_product(self, u, pid):
        pid = int(pid)
        p = self.row('SELECT * FROM products WHERE id=?', (pid,))
        self.require(p, '商品不存在', 404)
        self.require(p['seller_id'] == u, '只能管理自己发布的商品', 403)
        self.require(p['status'] == 'sold', '只有已出状态的商品可以撤销恢复')
        data = json.loads(p['data'] or '{}')
        self.require(bool(data.get('manual_sold')), '站内正式成交的订单商品不可直接恢复在售', 409)
        self.require(self.profile(u)['score'] >= 60, '信誉分低于 60，暂不能恢复上架', 403)
        data.pop('manual_sold', None)
        data.pop('sold_at', None)
        data['refreshed_at'] = time.time()
        with self.tx() as c:
            c.execute("UPDATE products SET status='available',data=? WHERE id=?", (json.dumps(data, ensure_ascii=False), pid))
        return self.product(pid, u)

    # --- 商品发布后在线编辑（零改旧表，复用 products 与 data） --------------
    def edit_product(self, u, pid, d):
        pid = int(pid)
        p = self.row('SELECT * FROM products WHERE id=?', (pid,))
        self.require(p, '商品不存在', 404)
        self.require(p['seller_id'] == u, '只能编辑自己发布的商品', 403)
        self.require(p['status'] == 'available', '只有在售商品可以编辑信息')
        data = json.loads(p['data'] or '{}')
        title = self.text(d.get('title', p['title']), 80, '标题')
        description = self.text(d.get('description', data.get('description', '')), 3000, '商品介绍')
        category = str(d.get('category', p['category']))
        self.require(category in ['books', 'living', 'sports', 'electronics'], '分类不正确')
        delivery = str(d.get('delivery', p['delivery']))
        self.require(delivery in ['pickup', 'delivery', 'both'], '交付方式不正确')
        region = self.text(d.get('region', p['region']), 80, '自提/送货区域')
        fee = self.cents(int(d['delivery_fee']), '送货费') if 'delivery_fee' in d and d['delivery_fee'] is not None else int(p['delivery_fee'] or 0)
        new_price = self.cents(int(d['price']), '售价') if 'price' in d and d['price'] is not None else int(p['price'] or 0)
        scan_payload = {**data, **d, 'title': title, 'description': description, 'category': category}
        report = scan_product(scan_payload)
        self.require(not report['blocked'], '修改内容包含违规或站外引流信息：' + message_for(report), 422)
        marked = report_of(report)
        if marked:
            data['moderation'] = marked
        data['description'] = description
        for k in ('condition', 'bought', 'edition', 'publisher', 'notes', 'missing', 'accessories', 'course', 'grade_term'):
            if k in d:
                data[k] = str(d.get(k) or '').strip()[:100]
        if 'bundle_tag' in d or 'bundle_note' in d:
            bnote = str(d.get('bundle_note') or '').strip()[:80]
            btag = bool(d.get('bundle_tag')) or bool(bnote)
            data['bundle_tag'] = btag
            data['bundle_note'] = bnote if btag else ''
        if 'swap_enabled' in d or 'swap_want' in d:
            sw = str(d.get('swap_want') or '').strip()[:60]
            se = bool(d.get('swap_enabled')) or bool(sw)
            data['swap_enabled'] = se
            data['swap_want'] = sw if se else ''
        if 'contact_wechat' in d:
            wx = str(d.get('contact_wechat') or '').strip()
            if wx:
                self.require(bool(re.fullmatch(r'^[A-Za-z0-9_.@-]{2,40}$', wx)), '微信号格式不正确')
                data['contact_wechat'] = wx
            else:
                data.pop('contact_wechat', None)
        old_price = int(p['price'] or 0)
        now = time.time()
        if new_price < old_price:
            data['original_price'] = max(int(data.get('original_price') or 0), old_price)
            data['price_dropped_at'] = now
        data['edited_at'] = now
        with self.tx() as c:
            c.execute(
                'UPDATE products SET title=?,category=?,price=?,delivery_fee=?,delivery=?,region=?,data=? WHERE id=?',
                (title, category, new_price, fee, delivery, region, json.dumps(data, ensure_ascii=False), pid),
            )
            if new_price < old_price:
                watchers = c.execute(
                    "SELECT DISTINCT user_id FROM reactions WHERE product_id=? AND kind IN ('favorite','like') AND user_id<>?",
                    (pid, u),
                ).fetchall()
                for w in watchers[:100]:
                    self.notify(c, int(w['user_id']), 'price_drop', f"你收藏/点赞的「{title[:20]}」降价啦，现仅 ¥{new_price/100:.2f}！", product_id=pid)
        return self.product(pid, u)

    # --- 黑名单列表与解除拉黑管理 -------------------------------------------
    def blocked_users(self, u):
        rows = self.rows(
            "SELECT b.target id,u.nickname,u.college FROM blocks b JOIN users u ON u.id=b.target WHERE b.user_id=? ORDER BY b.target DESC",
            (int(u),),
        )
        return rows

    # --- 我的求购管理与手动关闭 ---------------------------------------------
    def my_wants(self, u):
        return self.rows("SELECT * FROM wants WHERE user_id=? ORDER BY id DESC LIMIT 100", (int(u),))

    def close_want(self, u, wid):
        wid = int(wid)
        w = self.row('SELECT * FROM wants WHERE id=?', (wid,))
        self.require(w, '求购单不存在', 404)
        self.require(w['user_id'] == u, '只能关闭自己发布的求购单', 403)
        self.require(w['status'] == 'open', '该求购单已成交或已关闭')
        with self.tx() as c:
            c.execute("UPDATE wants SET status='closed' WHERE id=?", (wid,))
        return {'ok': True, 'id': wid, 'status': 'closed'}

    # --- 爽约报备客服/管理员核实闭环 ---------------------------------------
    def no_show_queue(self, staff_u):
        self.staff(staff_u)
        rows = self.rows(
            "SELECT t.id,t.user_id,t.order_id,t.subject,t.body,t.status,t.created,u.nickname,o.buyer_id,o.seller_id "
            "FROM tickets t JOIN users u ON u.id=t.user_id LEFT JOIN orders o ON o.id=t.order_id "
            "WHERE t.type='no_show' AND t.status NOT IN ('resolved','rejected') ORDER BY t.id ASC LIMIT 100"
        )
        return rows

    def decide_no_show(self, staff_u, ticket_id, confirmed, reason=''):
        self.staff(staff_u)
        tid = int(ticket_id)
        t = self.row("SELECT * FROM tickets WHERE id=? AND type='no_show'", (tid,))
        self.require(t, '爽约报备工单不存在', 404)
        self.require(t['status'] not in ('resolved', 'rejected'), '该爽约报备已处理')
        order = self.row('SELECT * FROM orders WHERE id=?', (t['order_id'],)) if t.get('order_id') else None
        self.require(order, '未找到关联订单，无法判定爽约', 404)
        offender = order['seller_id'] if int(t['user_id']) == int(order['buyer_id']) else order['buyer_id']
        reason_txt = str(reason or ('经核实确属无故放鸽子爽约，已记入近 30 天爽约记录' if confirmed else '双方已协商或证据不足，不计入爽约')).strip()[:200]
        now = time.time()
        with self.tx() as c:
            c.execute(
                'UPDATE tickets SET status=?,assignee=?,outcome=?,reason=? WHERE id=?',
                ('resolved' if confirmed else 'rejected', staff_u, 'no_show_confirmed' if confirmed else 'rejected', reason_txt, tid),
            )
            if confirmed:
                c.execute(
                    'INSERT INTO audit(actor,target,type,reason,ticket_id,created) VALUES(?,?,?,?,?,?)',
                    (staff_u, offender, 'no_show_confirmed', f'订单 #{order["id"]}：{reason_txt}', tid, now),
                )
                self.notify(c, offender, 'no_show_confirmed', f'订单 #{order["id"]} 经核实记入一次爽约记录：{reason_txt}', order_id=order['id'], ticket_id=tid)
                self.notify(c, t['user_id'], 'ticket_resolved', f'你的爽约报备（工单 #{tid}）已核实并记入对方爽约记录。', order_id=order['id'], ticket_id=tid)
            else:
                self.notify(c, t['user_id'], 'ticket_resolved', f'你的爽约报备（工单 #{tid}）未认定爽约：{reason_txt}', order_id=order['id'], ticket_id=tid)
        return {'ok': True, 'confirmed': bool(confirmed), 'offender': int(offender)}

    # --- 热门好物排队候补机制 -----------------------------------------------
    def waitlist_status(self, u, pid):
        arr = self._setting_json(f'wait:{int(pid)}', [])
        ids = [int(x) for x in arr if str(x).isdigit()]
        return {'count': len(ids), 'waitlisted': bool(u and int(u) in ids)}

    def join_waitlist(self, u, pid, on=True):
        pid = int(pid)
        p = self.row('SELECT id,seller_id,status FROM products WHERE id=?', (pid,))
        self.require(p, '商品不存在', 404)
        self.require(p['seller_id'] != u, '不能候补自己发布的商品')
        self.require(p['status'] == 'reserved', '当前商品未被他人预留，无需候补')
        key = f'wait:{pid}'
        arr = [int(x) for x in self._setting_json(key, []) if str(x).isdigit()]
        if on:
            if int(u) not in arr:
                self.require(len(arr) < 50, '该商品候补人数已满')
                arr.append(int(u))
        else:
            arr = [x for x in arr if x != int(u)]
        with self.tx() as c:
            self._set_setting_json(c, key, arr)
        return {'ok': True, 'waitlisted': bool(on), 'count': len(arr)}

    def notify_waitlist_on_release(self, c, pids):
        for pid in pids:
            key = f'wait:{int(pid)}'
            row = c.execute('SELECT value FROM settings WHERE key=?', (key,)).fetchone()
            if not row or not row['value']:
                continue
            try:
                ids = [int(x) for x in json.loads(row['value']) if str(x).isdigit()]
            except (ValueError, TypeError):
                ids = []
            if not ids:
                continue
            p = c.execute('SELECT title FROM products WHERE id=?', (int(pid),)).fetchone()
            title = p['title'][:20] if p else f'商品 #{pid}'
            for uid in ids[:50]:
                self.notify(c, uid, 'waitlist_open', f'你排队候补的「{title}」已重新释放回在售啦，快去抢先预约！', product_id=int(pid))
            c.execute('DELETE FROM settings WHERE key=?', (key,))

    # --- 商品浏览量轻量计数 -------------------------------------------------
    def bump_product_view(self, pid):
        key = str(int(pid))
        views = self._setting_json('product_views', {})
        if not isinstance(views, dict):
            views = {}
        views[key] = int(views.get(key) or 0) + 1
        if len(views) > 600:
            top = sorted(views.items(), key=lambda kv: int(kv[1] or 0), reverse=True)[:500]
            views = dict(top)
        try:
            with self.tx() as c:
                self._set_setting_json(c, 'product_views', views)
        except Exception:
            pass
        return views[key]

    def get_product_views(self, pid):
        views = self._setting_json('product_views', {})
        return int(views.get(str(int(pid))) or 0) if isinstance(views, dict) else 0

    # --- 缺口热词清理与站外提醒偏好预留 -------------------------------------
    def clear_search_gap(self, staff_u, keyword=''):
        self.staff(staff_u)
        kw = str(keyword or '').strip().lower()
        gaps = self._setting_json('search_gaps', {})
        if not isinstance(gaps, dict):
            gaps = {}
        if kw:
            gaps.pop(kw, None)
        else:
            gaps = {}
        with self.tx() as c:
            self._set_setting_json(c, 'search_gaps', gaps)
            note = f'清除缺口热词「{kw[:30]}」' if kw else '全量清空供需缺口热词榜'
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (staff_u, staff_u, 'search_gap_clear', note, time.time()),
            )
        return {'ok': True}

    def get_notify_prefs(self, u):
        saved = self._setting_json(f'npref:{int(u)}', {})
        return {
            'email_enabled': bool(saved.get('email_enabled')),
            'email': str(saved.get('email') or '')[:80],
            'price_drop': saved.get('price_drop', True) is not False,
            'qa_reply': saved.get('qa_reply', True) is not False,
            'handover': saved.get('handover', True) is not False,
        }

    def save_notify_prefs(self, u, d):
        email = str(d.get('email') or '').strip()[:80]
        if email:
            self.require('@' in email and '.' in email.split('@')[-1], '邮箱格式不正确')
        payload = {
            'email_enabled': bool(d.get('email_enabled')) and bool(email),
            'email': email,
            'price_drop': bool(d.get('price_drop', True)),
            'qa_reply': bool(d.get('qa_reply', True)),
            'handover': bool(d.get('handover', True)),
        }
        with self.tx() as c:
            self._set_setting_json(c, f'npref:{int(u)}', payload)
        return payload

    # --- 校园同义词搜索扩展 -------------------------------------------------
    @staticmethod
    def expand_search_terms(word):
        w = str(word or '').strip().lower()
        if not w:
            return []
        terms = {w}
        for group in _CAMPUS_SYNONYMS:
            low = [g.lower() for g in group]
            if w in low or any(w in g for g in low if len(w) >= 2):
                terms.update(low)
        return list(terms)

    # --- 卖家反报价（轻量化双向快捷议价闭环） -------------------------------
    def counter_offer(self, u, offer_id, amount):
        oid = int(offer_id)
        amount = self.cents(amount, '还价金额')
        self.require(amount >= 100, '还价金额至少 1 元')
        now = time.time()
        with self.tx() as c:
            r = c.execute(
                "SELECT o.*,p.seller_id,p.title,p.price product_price,p.status product_status "
                "FROM offers o JOIN products p ON p.id=o.product_id WHERE o.id=?",
                (oid,),
            ).fetchone()
            self.require(r and r['seller_id'] == u, '只能对自己商品的出价发起还价', 403)
            self.require(r['status'] == 'pending', '该出价已处理，不能再还价')
            self.require(r['product_status'] == 'available', '商品已不在售')
            self.require(amount < int(r['product_price'] or 0), '卖家还价需低于商品标价')
            self._set_setting_json(c, f'coffer:{oid}', {
                'offer_id': oid, 'product_id': r['product_id'], 'buyer_id': r['buyer_id'],
                'seller_id': u, 'amount': amount, 'created': now, 'status': 'pending'
            })
            self.notify(
                c, r['buyer_id'], 'offer_counter',
                f"卖家对「{r['title'][:20]}」给出了还价 ¥{amount/100:.2f}，去订单页确认即可按此价预约锁单！",
                product_id=r['product_id'],
            )
        return {'ok': True, 'offer_id': oid, 'counter_amount': amount}

    def accept_counter_offer(self, u, offer_id, accept=True):
        oid = int(offer_id)
        key = f'coffer:{oid}'
        info = self._setting_json(key, None)
        self.require(isinstance(info, dict) and info.get('status') == 'pending', '该卖家还价不存在或已处理', 404)
        self.require(int(info['buyer_id']) == int(u), '只能处理发给自己的还价', 403)
        now = time.time()
        with self.tx() as c:
            r = c.execute("SELECT o.*,p.status product_status,p.title FROM offers o JOIN products p ON p.id=o.product_id WHERE o.id=?", (oid,)).fetchone()
            self.require(r and r['status'] == 'pending', '原出价已失效')
            if accept:
                self.require(r['product_status'] == 'available', '商品已下架或售出')
                amt = int(info['amount'])
                c.execute("UPDATE offers SET status='rejected' WHERE product_id=? AND status='pending' AND id<>?", (r['product_id'], oid))
                c.execute("UPDATE offers SET amount=?,status='accepted',accepted_at=? WHERE id=?", (amt, now, oid))
                info['status'] = 'accepted'
                self._set_setting_json(c, key, info)
                self.notify(c, info['seller_id'], 'offer_result', f"买家已接受你对「{r['title'][:20]}」的还价 ¥{amt/100:.2f}，等待买家预约面交。", product_id=r['product_id'])
            else:
                c.execute("UPDATE offers SET status='rejected' WHERE id=?", (oid,))
                info['status'] = 'rejected'
                self._set_setting_json(c, key, info)
        return {'ok': True, 'accepted': bool(accept)}

    # --- 寻物启事「已找回」撤下公益寻物墙 -----------------------------------
    def resolved_lost_post_ids(self):
        raw = self._setting_json('resolved_lost_posts', [])
        return {int(x) for x in raw if str(x).isdigit()}

    def resolve_lost_post(self, u, post_id):
        pid = int(post_id)
        p = self.row("SELECT id,user_id,topic,removed FROM posts WHERE id=? AND removed=0", (pid,))
        self.require(p, '帖子不存在', 404)
        self.require(p['topic'] == '寻物启事', '仅寻物启事支持标记已找回')
        self.require(p['user_id'] == u or self.is_staff(u), '仅发帖本人或管理员可标记已找回', 403)
        ids = sorted(self.resolved_lost_post_ids() | {pid})
        with self.tx() as c:
            self._set_setting_json(c, 'resolved_lost_posts', ids[-500:])
        return {'ok': True, 'id': pid, 'lost_resolved': True}

    # --- 休眠商品一键唤醒 ---------------------------------------------------
    def wake_stale_products(self, u):
        now = time.time()
        rows = self.rows("SELECT id,created,data FROM products WHERE seller_id=? AND status='available'", (int(u),))
        woke = 0
        with self.tx() as c:
            for r in rows:
                data = json.loads(r['data'] or '{}')
                last_act = max(float(data.get('refreshed_at') or 0), float(r['created'] or 0))
                if now - last_act >= 30 * 86400:
                    data['refreshed_at'] = now
                    c.execute('UPDATE products SET data=? WHERE id=?', (json.dumps(data, ensure_ascii=False), r['id']))
                    woke += 1
        return {'ok': True, 'woke': woke}

    # --- 可插拔站外校园邮箱异步通知引擎 -------------------------------------
    def smtp_ready(self):
        return all(os.environ.get('HUALI_SMTP_'+k,'').strip() for k in ('HOST','USER','PASS'))

    def send_smtp_email(self, address, subject, body):
        if not self.smtp_ready():
            return False
        try:
            user = os.environ['HUALI_SMTP_USER'].strip()
            msg = EmailMessage()
            msg['Subject'] = subject
            msg['From'] = os.environ.get('HUALI_SMTP_FROM','').strip() or user
            msg['To'] = address
            msg.set_content(body)
            port = int(os.environ.get('HUALI_SMTP_PORT','465') or 465)
            import ssl
            with smtplib.SMTP_SSL(os.environ['HUALI_SMTP_HOST'].strip(), port, timeout=10, context=ssl.create_default_context()) as smtp:
                smtp.login(user, os.environ['HUALI_SMTP_PASS'].strip())
                return not smtp.send_message(msg)
        except (OSError, ValueError, smtplib.SMTPException):
            return False

    def dispatch_email_notice(self, user_id, subject, body, pref_key='handover'):
        if not self.smtp_ready():
            return False
        prefs = self.get_notify_prefs(user_id)
        if not prefs.get('email_enabled') or not prefs.get('email') or (pref_key and not prefs.get(pref_key,True)):
            return False
        body += '\n\n（如不希望继续收到邮件提醒，可在转角「我的 → 提醒设置」随时关闭）'
        threading.Thread(target=self.send_smtp_email,args=(prefs['email'],'【转角】'+subject,body),daemon=True).start()
        return True

    # --- 桌宠跨设备偏好同步（补齐阿里云端接口，消灭 404） -------------------
    def get_pet_prefs(self, u):
        saved = self._setting_json(f'pet:{int(u)}', None)
        if not isinstance(saved, dict):
            return {'synced': False}
        return {'synced': True, **saved}

    def save_pet_prefs(self, u, d):
        allowed = {}
        for k in ('skin', 'voice', 'voice_rate', 'holiday', 'muted', 'hidden', 'x', 'y'):
            if k in d:
                v = d[k]
                if isinstance(v, (str, int, float, bool)) or v is None:
                    allowed[k] = v[:80] if isinstance(v, str) else v
        with self.tx() as c:
            self._set_setting_json(c, f'pet:{int(u)}', allowed)
        return {'ok': True, 'synced': True}
