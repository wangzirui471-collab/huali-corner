"""全面回归测试：验证 20 项校园增长、信任与交易体验扩展功能（零改旧表兼容）。"""
import io, sys, tempfile, time, unittest
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Backend mission'))
from app.market import Market, DomainError


def make_photo(color):
    im = Image.new('RGB', (120, 120), color)
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    return buf.getvalue()


class GrowthFeaturesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = Market(Path(self.tmp.name), trial=False)
        self.seller = self.m.row("SELECT id FROM users WHERE phone='13800000001'")['id']
        self.buyer = self.m.row("SELECT id FROM users WHERE phone='13800000002'")['id']
        self.admin = self.m.row("SELECT id FROM users WHERE phone='19065322759'")['id']

    def tearDown(self):
        self.tmp.cleanup()

    def _publish(self, uid, title='高等数学第七版教材', price=2000, category='books', region='A3 · 楼下入口', extra=None, seed_bias=0):
        photos = [
            self.m.add_upload(uid, make_photo((10 + seed_bias, 20, 30)), 'front')['id'],
            self.m.add_upload(uid, make_photo((40 + seed_bias, 50, 60)), 'side')['id'],
            self.m.add_upload(uid, make_photo((70 + seed_bias, 80, 90)), 'top')['id'],
        ]
        payload = {
            'title': title,
            'description': '自用九成新，校内面交验货。',
            'category': category,
            'price': price,
            'delivery_fee': 200,
            'delivery': 'both',
            'region': region,
            'photos': photos,
            'edition': '第七版',
            'publisher': '高等教育出版社',
            'notes': '少量笔记',
            'missing': '无缺页',
            'accessories': '无附件',
        }
        if extra:
            payload.update(extra)
        return self.m.publish(uid, payload)['id']

    def test_qa_and_price_drop_notify(self):
        pid = self._publish(self.seller, title='数据结构教材', price=2500)
        # 买家收藏该商品，随后测试降价提醒
        self.m.react(self.buyer, pid, 'favorite', True)
        # 公开提问 + 联系方式拦截
        with self.assertRaises(DomainError):
            self.m.ask_product_qa(self.buyer, pid, '加我微信 13800138000 聊一下')
        res = self.m.ask_product_qa(self.buyer, pid, '请问有课后习题答案吗？')
        qid = res['item']['id']
        self.assertEqual(len(self.m.product_qa(pid)), 1)
        # 非卖家不能回复
        with self.assertRaises(DomainError):
            self.m.answer_product_qa(self.buyer, pid, qid, '冒充回复')
        # 卖家公开回复
        ans = self.m.answer_product_qa(self.seller, pid, qid, '有的，随书附赠完整手写笔记')
        self.assertEqual(ans['item']['answer'], '有的，随书附赠完整手写笔记')
        # 快速降价 -> 自动通知收藏买家
        drop = self.m.update_product_price(self.seller, pid, 1500)
        self.assertTrue(drop['dropped'])
        self.assertEqual(drop['notified'], 1)
        notes = self.m.notifications(self.buyer)['items']
        kinds = {n['kind'] for n in notes}
        self.assertIn('qa_answer', kinds)
        self.assertIn('price_drop', kinds)

    def test_want_match_follow_and_filters(self):
        # 买家发求购并关注卖家
        self.m.create_want(self.buyer, {'keyword': '护眼台灯', 'budget': 3000, 'description': '宿舍用'})
        fres = self.m.toggle_follow(self.buyer, self.seller, True)
        self.assertTrue(fres['following'])
        self.assertEqual(len(self.m.follows(self.buyer)), 1)
        # 卖家发符合求购、带打包标签和学期的新品
        pid1 = self._publish(self.seller, title='宿舍护眼台灯九成新', price=1800, category='living', region='C2 · 宿舍楼下', extra={'bundle_tag': True, 'bundle_note': '两件立减5元'}, seed_bias=1)
        pid2 = self._publish(self.seller, title='概率论与数理统计', price=1200, category='books', region='A1 · 教学楼大厅', extra={'grade_term': '大二上'}, seed_bias=2)
        kinds = {n['kind'] for n in self.m.notifications(self.buyer)['items']}
        self.assertIn('want_match', kinds)
        self.assertIn('seller_new', kinds)
        # 筛选打包、教材学期、同区优先
        bundled = self.m.products(self.buyer, {'bundle': '1'})
        self.assertEqual([p['id'] for p in bundled], [pid1])
        term_books = self.m.products(self.buyer, {'category': 'books', 'grade_term': '大二上'})
        self.assertEqual([p['id'] for p in term_books], [pid2])
        near = self.m.products(self.buyer, {'prefer_region': 'C2'})
        self.assertEqual(near[0]['id'], pid1)
        self.assertTrue(near[0]['same_region'])

    def test_free_limit_and_warm_senior(self):
        p1 = self._publish(self.seller, title='免费台灯1', price=0, category='living', seed_bias=10)
        p2 = self._publish(self.seller, title='免费台灯2', price=0, category='living', seed_bias=11)
        p3 = self._publish(self.seller, title='免费台灯3', price=0, category='living', seed_bias=12)
        appt = time.time() + 3600
        self.m.checkout(self.buyer, {'product_ids': [p1, p2], 'delivery': 'pickup', 'appointment': appt, 'key': 'free-1'})
        # 第 3 件免费好物在 7 天内被拦截
        with self.assertRaises(DomainError) as ctx:
            self.m.checkout(self.buyer, {'product_ids': [p3], 'delivery': 'pickup', 'appointment': appt, 'key': 'free-2'})
        self.assertIn('免费好物每周最多领取 2 件', str(ctx.exception))
        # 标记已出免费商品 -> 获得暖心学长徽章
        self.m.mark_product_sold(self.seller, p3)
        rep = self.m.seller_reputation(self.seller)
        self.assertTrue(rep['warm_senior'])
        self.assertGreaterEqual(rep['free_gifted'], 1)

    def test_campus_verify_and_reputation(self):
        app_res = self.m.apply_campus_verify(self.seller, {'student_hint': '计科23级 尾号0418', 'campus_email': 'test@huali.edu.cn'})
        self.assertTrue(self.m.campus_verify_status(self.seller)['pending'])
        queue = self.m.campus_verify_queue(self.admin)
        self.assertTrue(any(q['id'] == app_res['ticket_id'] for q in queue))
        self.m.review_campus_verify(self.admin, app_res['ticket_id'], True, '核验通过')
        self.assertTrue(self.m.campus_verify_status(self.seller)['verified'])
        self.assertTrue(self.m.seller_reputation(self.seller)['campus_verified'])

    def test_handover_code_reminder_and_no_show(self):
        pid = self._publish(self.seller, title='无线机械键盘', price=9900, category='electronics', seed_bias=20)
        now = time.time()
        order = self.m.checkout(self.buyer, {'product_ids': [pid], 'delivery': 'pickup', 'appointment': now + 1200, 'key': 'hc-1'})
        self.m.order_action(self.buyer, order['id'], 'pay', {})
        # 面交前 30 分钟提醒
        self.m.tick(now=now + 60)
        self.m.tick(now=now + 120)  # 第二次不重复发送
        reminds = [n for n in self.m.notifications(self.buyer)['items'] if n['kind'] == 'handover_remind']
        self.assertEqual(len(reminds), 1)
        # 买家能看到 4 位确认码，卖家看不到
        bcode = self.m.order_handover_code(self.buyer, order['id'])
        scode = self.m.order_handover_code(self.seller, order['id'])
        self.assertEqual(len(bcode['code']), 4)
        self.assertEqual(scode['code'], '')
        # 未到约定时间不可报备爽约
        with self.assertRaises(DomainError):
            self.m.report_no_show(self.buyer, order['id'], '还没到时间')
        # 错码拦截、正码完成交接
        wrong = '0000' if bcode['code'] != '0000' else '9999'
        with self.assertRaises(DomainError):
            self.m.verify_handover_code(self.seller, order['id'], wrong)
        updated = self.m.verify_handover_code(self.seller, order['id'], bcode['code'])
        self.assertEqual(updated['status'], 'awaiting_receipt')

    def test_no_show_after_due(self):
        pid = self._publish(self.seller, title='篮球一个', price=3000, category='sports', seed_bias=25)
        now = time.time()
        order = self.m.checkout(self.buyer, {'product_ids': [pid], 'delivery': 'pickup', 'appointment': now + 120, 'key': 'ns-1'})
        self.m.order_action(self.buyer, order['id'], 'pay', {})
        # 模拟约定时间已过
        with self.m.tx() as c:
            c.execute('UPDATE orders SET appointment=? WHERE id=?', (now - 600, order['id']))
        res = self.m.report_no_show(self.buyer, order['id'], '在图书馆门口等了20分钟未到')
        self.assertTrue(res['ok'])
        self.assertGreater(res['ticket_id'], 0)

    def test_block_isolation_community_topics_and_chat_search(self):
        pid = self._publish(self.seller, title='被拉黑卖家的台灯', price=1000, category='living', seed_bias=30)
        post = self.m.add_post(self.seller, {'topic': '拼车拼单', 'body': '周五下午拼车去地铁站，缺2人'})
        self.m.add_post(self.seller, {'topic': '寻物启事', 'body': '图书馆三楼丢了一张校园卡'})
        self.m.add_post(self.seller, {'topic': '考研资料', 'body': '出408王道全套复习笔记'})
        self.m.comment(self.seller, post['id'], '随时可出发')
        # 拉黑前都能看到
        self.assertTrue(any(p['id'] == pid for p in self.m.products(self.buyer)))
        self.assertTrue(any(x['id'] == post['id'] for x in self.m.posts(u=self.buyer)))
        # 拉黑后全部隔离
        self.m.block(self.buyer, self.seller, True)
        self.assertFalse(any(p['id'] == pid for p in self.m.products(self.buyer)))
        self.assertFalse(any(x['id'] == post['id'] for x in self.m.posts(u=self.buyer)))
        self.assertEqual(len(self.m.comments(post['id'], u=self.buyer)), 0)
        # 解除屏蔽、成为好友并测试聊天关键词搜索
        self.m.block(self.buyer, self.seller, False)
        self.m.friend_request(self.buyer, self.seller, '买书')
        inc = self.m.friends(self.seller)['incoming']
        self.m.friend_decide(self.seller, inc[0]['id'], True)
        room = self.m.private_room(self.buyer, self.seller)
        self.m.send_message(self.buyer, room['id'], '明天下午三点在教学楼一楼交接高数书', 'k-search-1')
        hits = self.m.search_messages(self.buyer, '教学楼一楼')
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]['room_id'], room['id'])

    def test_campaign_search_gaps_and_photo_recognize(self):
        # 搜不到货 -> 记录供需缺口热词
        self.assertEqual(self.m.products(self.buyer, {'q': '复古胶片机'}), [])
        self.assertEqual(self.m.products(self.buyer, {'q': '复古胶片机'}), [])
        # 管理员配置活动专题与查看看盘
        camp = self.m.set_campaign(self.admin, {
            'enabled': True, 'badge': '期末换书节', 'title': '高数线代 5 元起',
            'subtitle': '带学长笔记的教材都在这里', 'category': 'books', 'bundle_only': False
        })
        self.assertTrue(camp['enabled'])
        self.assertEqual(self.m.get_campaign()['title'], '高数线代 5 元起')
        analytics = self.m.admin_analytics(self.admin)
        self.assertTrue(any(g['keyword'] == '复古胶片机' and g['count'] >= 2 for g in analytics['search_gaps']))
        # 拍图智能填表
        rec = self.m.ai_recognize_photo(self.seller, {'filename': 'IMG_高数教材.jpg', 'hint': '高数下册'})
        self.assertEqual(rec['category'], 'books')
        self.assertTrue(rec['title'])
        self.assertGreater(rec['price'], 0)
        # 清理热词
        self.m.clear_search_gap(self.admin, '复古胶片机')
        self.assertFalse(any(g['keyword'] == '复古胶片机' for g in self.m.admin_analytics(self.admin)['search_gaps']))

    def test_trade_chat_bypass_friend_gate_and_strict_stranger_gate(self):
        # 未经过商品页的陌生人私聊仍必须加好友
        room_plain = self.m.private_room(self.buyer, self.seller)
        with self.assertRaises(DomainError):
            self.m.send_message(self.buyer, room_plain['id'], '你好', 'plain-1')
        # 从商品页发起交易咨询私聊：非好友允许发 5 条，第 6 条拦截，卖家回复后畅通
        pid = self._publish(self.seller, title='宿舍折叠桌', price=3500, category='living', seed_bias=40)
        room = self.m.private_room(self.buyer, self.seller, product_id=pid)
        for i in range(5):
            self.m.send_message(self.buyer, room['id'], f'咨询问题{i}', f'tc-{i}')
        with self.assertRaises(DomainError):
            self.m.send_message(self.buyer, room['id'], '第六条', 'tc-6')
        self.m.send_message(self.seller, room['id'], '还在的，随时可看', 'tc-reply')
        self.m.send_message(self.buyer, room['id'], '太好了明天见', 'tc-after-reply')

    def test_light_publish_edit_reopen_waitlist_offer_min_and_reviews(self):
        # 轻量发布：1 张正面实拍即可发布，支持以物换物
        f1 = self.m.add_upload(self.seller, make_photo((155, 88, 33)), 'front')['id']
        pid = self.m.publish(self.seller, {
            'title': '快充数据线', 'description': '闲置全新未拆封，支持换物。',
            'category': 'electronics', 'price': 2000, 'delivery_fee': 0, 'delivery': 'pickup',
            'region': 'A2 · 楼下', 'photos': [f1], 'light_mode': True,
            'swap_enabled': True, 'swap_want': '高数下册',
        })['id']
        self.assertTrue(any(p['id'] == pid for p in self.m.products(self.buyer, {'swap': '1'})))
        # 在线编辑 + 降价进入捡漏区 + 与已接受报价取低价
        of = self.m.offer(self.buyer, pid, 1800)
        self.m.accept_offer(self.seller, of['id'], True)
        edited = self.m.edit_product(self.seller, pid, {'title': '快充数据线降价出', 'price': 1200})
        self.assertEqual(edited['title'], '快充数据线降价出')
        self.assertTrue(any(p['id'] == pid for p in self.m.products(self.buyer, {'dropped': '1'})))
        # 下单取 min(1200, 1800) = 1200，不会按旧的高报价 1800 结算
        order = self.m.checkout(self.buyer, {'product_ids': [pid], 'delivery': 'pickup', 'appointment': time.time() + 3600, 'key': 'min-price-1'})
        self.assertEqual(order['subtotal'], 1200)
        # 另一名同学排队候补 -> 订单取消释放库存后收到候补通知
        self.m.join_waitlist(self.admin, pid, True)
        self.assertEqual(self.m.waitlist_status(self.admin, pid)['count'], 1)
        self.m.order_action(self.buyer, order['id'], 'cancel', {})
        self.assertTrue(any(n['kind'] == 'waitlist_open' for n in self.m.notifications(self.admin)['items']))
        # 手动标记已出 -> 撤销恢复在售
        self.m.mark_product_sold(self.seller, pid)
        reopened = self.m.reopen_sold_product(self.seller, pid)
        self.assertEqual(reopened['status'], 'available')

    def test_blocks_my_wants_no_show_decide_and_notify_prefs(self):
        # 黑名单管理
        self.m.block(self.buyer, self.seller, True)
        self.assertEqual([b['id'] for b in self.m.blocked_users(self.buyer)], [self.seller])
        # 我的求购与手动关闭
        w = self.m.create_want(self.buyer, {'keyword': '静音鼠标', 'budget': 5000})
        self.assertTrue(any(x['id'] == w['id'] for x in self.m.my_wants(self.buyer)))
        self.m.close_want(self.buyer, w['id'])
        self.assertEqual(self.m.row('SELECT status FROM wants WHERE id=?', (w['id'],))['status'], 'closed')
        # 爽约报备 -> 管理员一键核实记入 30 天爽约次数
        pid = self._publish(self.seller, title='羽毛球拍', price=4000, category='sports', seed_bias=50)
        order = self.m.checkout(self.buyer, {'product_ids': [pid], 'delivery': 'pickup', 'appointment': time.time() + 3600, 'key': 'ns-dec-1'})
        self.m.order_action(self.buyer, order['id'], 'pay', {})
        with self.m.tx() as c:
            c.execute('UPDATE orders SET appointment=? WHERE id=?', (time.time() - 600, order['id']))
        rep = self.m.report_no_show(self.buyer, order['id'], '卖家放鸽子没来')
        self.m.decide_no_show(self.admin, rep['ticket_id'], True, '核实属实')
        self.assertEqual(self.m.seller_reputation(self.seller)['no_show_count'], 1)
        # 提醒偏好读写
        saved = self.m.save_notify_prefs(self.buyer, {'email': 'me@huali.edu.cn', 'email_enabled': True, 'price_drop': True})
        self.assertTrue(saved['email_enabled'])
        self.assertEqual(self.m.get_notify_prefs(self.buyer)['email'], 'me@huali.edu.cn')

    def test_synonym_search_counter_offer_lost_resolve_and_wake_stale(self):
        # 同义词搜索：发布「高等数学第七版」，搜简称「高数」能精准命中
        pid = self._publish(self.seller, title='高等数学第七版同济大学', price=3000, category='books', seed_bias=60)
        hits = self.m.products(self.buyer, {'q': '高数'})
        self.assertTrue(any(p['id'] == pid for p in hits))
        # 双向快捷议价：买家出价 20 元 -> 卖家还价 24 元 -> 买家同意还价 -> 下单按 24 元成交
        of = self.m.offer(self.buyer, pid, 2000)
        self.m.counter_offer(self.seller, of['id'], 2400)
        self.m.accept_counter_offer(self.buyer, of['id'], True)
        order = self.m.checkout(self.buyer, {'product_ids': [pid], 'delivery': 'pickup', 'appointment': time.time() + 3600, 'key': 'counter-1'})
        self.assertEqual(order['subtotal'], 2400)
        # 寻物启事标记已找回
        lp = self.m.add_post(self.buyer, {'topic': '寻物启事', 'body': '二饭门口丢了白色蓝牙耳机'})
        self.m.resolve_lost_post(self.buyer, lp['id'])
        posts = self.m.posts(topic='寻物启事', u=self.buyer)
        self.assertTrue(any(x['id'] == lp['id'] and x['lost_resolved'] for x in posts))
        # 休眠商品一键唤醒
        old_pid = self._publish(self.seller, title='旧护眼台灯', price=1500, category='living', seed_bias=61)
        with self.m.tx() as c:
            c.execute('UPDATE products SET created=? WHERE id=?', (time.time() - 65 * 86400, old_pid))
        self.assertTrue(self.m.product(old_pid)['dormant'])
        woke = self.m.wake_stale_products(self.seller)
        self.assertEqual(woke['woke'], 1)
        self.assertFalse(self.m.product(old_pid)['stale'])


if __name__ == '__main__':
    unittest.main()
