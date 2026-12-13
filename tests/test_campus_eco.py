"""全覆盖回归测试：验证校园超级生态、扫码查书、小视频、自提柜、碳积分、裂变、风控雷达与大屏排期。"""
import io, sys, tempfile, time, unittest
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Backend mission'))
from app.market import Market, DomainError


def make_photo(color):
    im = Image.new('RGB', (100, 100), color)
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    return buf.getvalue()


class CampusEcoTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = Market(Path(self.tmp.name), trial=False)
        self.seller = self.m.row("SELECT id FROM users WHERE phone='13800000001'")['id']
        self.buyer = self.m.row("SELECT id FROM users WHERE phone='13800000002'")['id']
        self.admin = self.m.row("SELECT id FROM users WHERE phone='19065322759'")['id']

    def tearDown(self):
        self.tmp.cleanup()

    def test_isbn_lookup_and_media_clip_upload(self):
        # 扫同济高数标准书号
        r = self.m.lookup_book_isbn('978-7-04-039663-8')
        self.assertTrue(r['found'])
        self.assertIn('高等数学', r['title'])
        self.assertGreater(r['suggest_price'], 0)
        # 验货小视频（含合法 MP4 ftyp 头）与语音上传读取
        fake_mp4 = b'\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom'
        clip = self.m.add_media_clip(self.seller, fake_mp4, 'video/mp4', 'video')
        self.assertTrue(clip['url'].startswith('/media/av_'))
        raw, mime = self.m.read_media_clip(clip['id'])
        self.assertEqual(raw, fake_mp4)
        self.assertEqual(mime, 'video/mp4')
        # 伪装文本脚本被拒绝
        with self.assertRaises(DomainError):
            self.m.add_media_clip(self.seller, b'<script>alert(1)</script>', 'video/mp4', 'video')

    def test_locker_deposit_and_pickup_flow(self):
        f1 = self.m.add_upload(self.seller, make_photo((10, 80, 120)), 'front')['id']
        pid = self.m.publish(self.seller, {
            'title': '社恐自提柜耳机', 'description': '支持免见面共享自提柜交接',
            'category': 'electronics', 'price': 6000, 'delivery_fee': 0, 'delivery': 'pickup',
            'region': '图书馆西门', 'photos': [f1], 'light_mode': True, 'campus': 'jm-huali',
        })['id']
        # 多校区过滤验证
        self.assertTrue(any(p['id'] == pid for p in self.m.products(self.buyer, {'campus': 'jm-huali'})))
        self.assertFalse(any(p['id'] == pid for p in self.m.products(self.buyer, {'campus': 'gz-huali'})))
        order = self.m.checkout(self.buyer, {'product_ids': [pid], 'delivery': 'pickup', 'appointment': time.time() + 3600, 'key': 'lk-1'})
        self.m.order_action(self.buyer, order['id'], 'pay', {})
        # 卖家存入自提柜
        dep = self.m.locker_deposit(self.seller, order['id'], 'lib-west')
        self.assertIn('图书馆', dep['station_name'])
        # 买家能看到 6 位取件码，卖家看不到
        bstat = self.m.locker_order_status(self.buyer, order['id'])
        sstat = self.m.locker_order_status(self.seller, order['id'])
        self.assertEqual(len(bstat['pickup_code']), 6)
        self.assertEqual(sstat['pickup_code'], '')
        # 买家输入取件码开柜验货
        updated = self.m.locker_pickup(self.buyer, order['id'], bstat['pickup_code'])
        self.assertEqual(updated['status'], 'awaiting_receipt')

    def test_eco_channels_carbon_invite_charity_and_verified_services(self):
        # 邀请码裂变：双方各加 30 积分和 1 张置顶券（初始 20 + 30 = 50 积分）
        code = self.m.carbon_profile(self.seller)['invite_code']
        self.m.claim_invite_code(self.buyer, code)
        self.assertGreaterEqual(self.m.carbon_profile(self.buyer)['points'], 50)
        self.assertGreaterEqual(self.m.carbon_profile(self.seller)['vouchers'], 1)
        # 短租 / 技能 / 资料（花 10 积分）/ 拼团创建与加入
        r_item = self.m.eco_create(self.seller, {'kind': 'rental', 'title': '毕业学士服短租', 'desc': '成色很新', 'price': 1500, 'deposit': 5000})
        self.m.eco_join(self.buyer, 'rental', r_item['id'], '周六借用一天')
        n_item = self.m.eco_create(self.seller, {'kind': 'note', 'title': '数据结构高分笔记', 'desc': '手写思维导图', 'course': '数据结构', 'points': 10})
        self.m.eco_join(self.buyer, 'note', n_item['id'])
        # 剩余 40 积分兑换 30 积分打印券成功
        after = self.m.redeem_carbon_reward(self.buyer, 'print_10')
        self.assertTrue(any(r['key'] == 'print_10' for r in after['rewards']))
        g_item = self.m.eco_create(self.seller, {'kind': 'group', 'title': '周五拼车去高铁站', 'desc': '还差1人', 'target': 2, 'price': 1800})
        joined = self.m.eco_join(self.buyer, 'group', g_item['id'])
        self.assertEqual(joined['item']['status'], 'formed')
        # 毕业爱心回收 + 严选服务避坑评价
        self.m.charity_apply(self.seller, {'kind': 'recycle', 'building': 'A3栋宿管大厅', 'note': '台灯和教材一箱'})
        self.assertEqual(self.m.charity_summary(self.seller)['recycle_total'], 1)
        self.m.review_verified_service(self.buyer, 'svc-express', 5, '便宜靠谱不宰客')
        svcs = self.m.verified_services()
        self.assertTrue(any(s['id'] == 'svc-express' and len(s['reviews']) >= 2 for s in svcs))

    def test_risk_radar_dashboard_and_campaign_schedules(self):
        # 节日定时专题排期命中今天日期 -> 自动生效
        today = time.strftime('%m-%d', time.localtime())
        self.m.save_campaign_schedules(self.admin, [{
            'id': 'sch-now', 'name': '当日测试专题', 'badge': '自动生效',
            'title': '校园期末换书节已自动开启', 'subtitle': '定时排期验证',
            'category': 'books', 'bundle_only': False, 'start': today, 'end': today, 'enabled': True,
        }])
        camp = self.m.get_campaign()
        self.assertTrue(camp['enabled'])
        self.assertEqual(camp['title'], '校园期末换书节已自动开启')
        # 可视化经营大屏与风控雷达
        dash = self.m.admin_dashboard_metrics(self.admin)
        self.assertEqual(len(dash['days']), 7)
        self.assertEqual(len(dash['categories']), 4)
        self.assertIsInstance(dash['risk_radar'], list)


if __name__ == '__main__':
    unittest.main()
