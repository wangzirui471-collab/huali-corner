"""平台进阶能力全链路测试：清隐私缩略图、防超卖锁、7天回收站、批量管理、比价推荐、实时播报、交易凭证、校内邮箱认证、运营报表导出、批量审核与运维巡检。"""
from unittest.mock import patch
import json
import zipfile
import os, io, sys, tempfile, threading, time, unittest
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Backend mission'))

from app.market import Market
from app.core.errors import DomainError


def make_jpeg_bytes(color=(90, 140, 110)):
    im = Image.new('RGB', (640, 480), color)
    buf = io.BytesIO()
    exif = Image.Exif()
    exif[271] = 'TestPhoneBrand'
    exif[272] = 'SecretModelX'
    im.save(buf, format='JPEG', exif=exif.tobytes())
    return buf.getvalue()


class PlatformProTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = Market(Path(self.tmp.name), trial=False)
        self.u1 = self.m.row("SELECT id FROM users WHERE phone='13800000001'")['id']
        self.u2 = self.m.row("SELECT id FROM users WHERE phone='13800000002'")['id']
        self.admin = self.m.row("SELECT id FROM users WHERE phone='19065322759'")['id']
        # Q7 最小权限：系统运维/备份/平台设置/AI 配置由开发者负责，管理员专注业务运营
        code = self.m.request_code('13900000088')['demo_code']
        self.dev = self.m.login('13900000088', code)['user']['id']
        with self.m.tx() as c:
            c.execute("UPDATE users SET role='developer' WHERE id=?", (self.dev,))

    def tearDown(self):
        self.tmp.cleanup()

    def _publish(self, seller, title, price=2500, cat='books', region='L17楼下入口', c1=(40, 120, 90)):
        f1 = self.m.add_upload(seller, make_jpeg_bytes(c1), 'front')
        return self.m.publish(seller, {
            'title': title,
            'description': '保存完好无缺页，校内当面验货。',
            'category': cat,
            'price': price,
            'delivery': 'pickup',
            'region': region,
            'photos': [f1['id']],
            'light_mode': True,
            'edition': '第八版',
            'publisher': '高等教育出版社',
            'notes': '少量铅笔笔记',
            'missing': '无缺页',
            'accessories': '无附件',
        })['id']

    def test_bulletin_schedule_visibility_and_revoke(self):
        now=int(time.time())
        entry=dict(action='schedule',revision=0,title='图书漂流',body='图书馆门口',link='night',
                   campus='jm-huali',start=now+600,end=now+3600)
        with self.assertRaises(DomainError):
            self.m.bulletin_board(self.u1,entry)
        with self.assertRaises(DomainError):
            self.m.bulletin_board(self.admin,dict(entry,link='invalid'))
        board=self.m.bulletin_board(self.admin,entry)
        self.assertFalse(self.m.public_bulletins('jm-huali')['items'])
        with patch('time.time',return_value=now+610):
            visible=self.m.public_bulletins('jm-huali')['items']
            self.assertEqual(visible[0]['title'],entry['title'])
            self.assertNotIn('author',visible[0])
            self.assertFalse(self.m.public_bulletins('gz-huali')['items'])
        with patch('time.time',return_value=now+3600):
            self.assertFalse(self.m.public_bulletins('jm-huali')['items'])
        for rev in (0,1):
            with self.assertRaises(DomainError) as error:
                self.m.bulletin_board(self.admin,dict(entry,revision=rev))
            self.assertEqual(error.exception.status,409)
        self.m.bulletin_board(self.admin,dict(action='revoke',revision=1,id=board['items'][0]['id']))
        self.assertFalse(self.m.bulletin_board(self.admin)['items'])

    def test_follow_claim_note_remind_and_close(self):
        pid=self._publish(self.u1,'电路书')
        oid=self.m.checkout(self.u2,dict(product_ids=[pid],key='follow',delivery='pickup',appointment=time.time()+4600))['id']
        self.m.order_action(self.u2,oid,'pay',{})
        self.assertEqual(self.m.follow_queue(self.admin,{})['total'],0)
        with self.m.tx() as c:
            c.execute('UPDATE orders SET appointment=? WHERE id=?',(time.time()-60,oid))
        def submit(action,rev,user=None):
            return self.m.follow_order(user or self.admin,dict(id=oid,action=action,revision=rev,note='仅管理端可见'))
        with self.assertRaises(DomainError):
            self.m.follow_queue(self.u1,{})
        with self.assertRaises(DomainError):
            submit('claim',0,self.u1)
        self.assertEqual(self.m.follow_queue(self.admin,dict(scope='unclaimed'))['total'],1)
        submit('claim',0)
        with self.assertRaises(DomainError) as err:
            submit('claim',0)
        self.assertEqual(err.exception.status,409)
        submit('note',1)
        submit('remind',2)
        with self.assertRaises(DomainError) as err:
            submit('remind',3)
        self.assertEqual(err.exception.status,429)
        self.assertEqual(len(self.m.rows("SELECT id FROM notifications WHERE kind='ops_follow'")),2)
        self.assertNotIn('仅管理端可见',str(self.m.order(self.u2,oid)))
        self.assertEqual(len(self.m.follow_queue(self.admin,dict(scope='mine'))['items'][0]['events']),3)
        submit('release',3)
        self.m.order_action(self.u2,oid,'cancel',{})
        with self.assertRaises(DomainError):
            submit('claim',4)
        self.assertEqual(self.m.follow_queue(self.admin,{})['total'],0)
        self.assertEqual(len(self.m.rows("SELECT id FROM audit WHERE type='ops_follow'")),4)

    def test_upload_strips_exif_and_creates_thumb(self):
        res = self.m.add_upload(self.u1, make_jpeg_bytes((120, 80, 60)), 'front')
        self.assertTrue(res['exif_stripped'])
        self.assertIn('?size=thumb', res['thumb_url'])
        full_p = Path(self.tmp.name) / 'uploads' / f"{res['id']}.webp"
        thumb_p = Path(self.tmp.name) / 'uploads' / f"{res['id']}_thumb.webp"
        self.assertTrue(full_p.is_file() and thumb_p.is_file())
        with Image.open(full_p) as im:
            self.assertEqual(len(im.getexif()), 0)
        with Image.open(thumb_p) as im:
            self.assertLessEqual(max(im.size), 480)

    def test_checkout_concurrency_no_oversell(self):
        pid = self._publish(self.u1, '高并发抢购台灯', price=100, cat='living')
        # 再注册第三个用户一起抢同一件商品
        with self.m.tx() as c:
            u3 = c.execute("INSERT INTO users(phone,nickname,role,major) VALUES('13800000003','小王','user','计科')").lastrowid
        results = []
        appt = time.time() + 3600

        def buy(uid, key):
            try:
                o = self.m.checkout(uid, {'product_ids': [pid], 'key': key, 'delivery': 'pickup', 'appointment': appt})
                results.append(('ok', o['id']))
            except DomainError as exc:
                results.append(('err', exc.status))

        t1 = threading.Thread(target=buy, args=(self.u2, 'k-1'))
        t2 = threading.Thread(target=buy, args=(u3, 'k-2'))
        t1.start(); t2.start(); t1.join(); t2.join()
        oks = [r for r in results if r[0] == 'ok']
        errs = [r for r in results if r[0] == 'err']
        self.assertEqual(len(oks), 1)
        self.assertEqual(len(errs), 1)
        self.assertEqual(errs[0][1], 409)

    def test_trash_and_restore(self):
        pid = self._publish(self.u1, '线性代数教材', price=1500)
        self.m.set_product_status(self.u1, pid, 'delist')
        tr = self.m.list_trash(self.u1)['items']
        self.assertTrue(any(x['item_id'] == pid for x in tr))
        tid = next(x['id'] for x in tr if x['item_id'] == pid)
        res = self.m.restore_trash(self.u1, tid)
        self.assertTrue(res['ok'])
        self.assertEqual(self.m.product(pid, self.u1)['status'], 'available')

    def test_batch_manage_products(self):
        p1 = self._publish(self.u1, '批量高数上', price=2000, c1=(10, 20, 30))
        p2 = self._publish(self.u1, '批量高数下', price=3000, c1=(30, 40, 50))
        self.m.react(self.u2, p1, 'favorite', True)
        r_pol = self.m.batch_manage_products(self.u1, [p1, p2], 'polish')
        self.assertEqual(r_pol['affected'], 2)
        r_disc = self.m.batch_manage_products(self.u1, [p1, p2], 'discount', 80)
        self.assertEqual(r_disc['affected'], 2)
        self.assertEqual(self.m.product(p1)['price'], 1600)
        self.assertEqual(self.m.product(p2)['price'], 2400)
        # 收藏者收到降价通知
        notes = self.m.notifications(self.u2)['items']
        self.assertTrue(any(n['kind'] == 'price_drop' and n['product_id'] == p1 for n in notes))
        r_sold = self.m.batch_manage_products(self.u1, [p2], 'sold')
        self.assertEqual(r_sold['affected'], 1)
        self.assertEqual(self.m.product(p2)['status'], 'sold')

    def test_similar_benchmark_and_live_ticker(self):
        p1 = self._publish(self.u1, '计算机网络', price=1800, c1=(11, 22, 33))
        self._publish(self.u1, '操作系统', price=2400, c1=(44, 55, 66))
        self._publish(self.u1, '数据结构', price=3200, c1=(77, 88, 99))
        out = self.m.product_similar_and_benchmark(p1, self.u2)
        self.assertGreaterEqual(len(out['similar']), 2)
        self.assertIsNotNone(out['benchmark'])
        self.assertEqual(out['benchmark']['min'], 2400)
        self.assertEqual(out['benchmark']['max'], 3200)
        tick = self.m.live_campus_ticker()['items']
        self.assertGreaterEqual(len(tick), 3)

    def test_order_receipt_and_campus_email_verify(self):
        pid = self._publish(self.u1, '二手蓝牙耳机', price=8800, cat='electronics')
        o = self.m.checkout(self.u2, {'product_ids': [pid], 'key': 'rec-1', 'delivery': 'pickup', 'appointment': time.time() + 3600})
        up = self.m.add_upload(self.u2, make_jpeg_bytes((200, 180, 120)), 'receipt', private=True)
        rec = self.m.add_order_receipt(self.u2, o['id'], up['id'], '微信当面扫卖家码已付 88 元')
        self.assertTrue(rec['ok'])
        detail = self.m.order(self.u1, o['id'])
        self.assertEqual(len(detail['receipts']), 1)
        self.assertEqual(self.m.orders(self.u1)[0],detail)
        self.assertEqual(self.m.orders(self.u2)[0],detail)

        sent = self.m.send_campus_email_code(self.u2, '20240001@hualixy.edu.cn')
        self.assertTrue(sent['ok'] and sent.get('demo_code'))
        ver = self.m.verify_campus_email_code(self.u2, '20240001@hualixy.edu.cn', sent['demo_code'])
        self.assertTrue(ver['verified'])
        self.assertTrue(self.m.campus_verify_status(self.u2)['verified'])

    def test_batch_failures_filters_and_ticker(self):
        pid = self._publish(self.u1, '计算机导论', price=2600)
        self.assertEqual(self.m.products(self.u2,dict(max_price='2599')),[])
        self.assertEqual(self.m.products(self.u2,dict(zone='L',limit=1))[0]['id'],pid)
        self.assertEqual(self.m.live_campus_ticker('jm-huali',self.u2)['items'],[])
        result = self.m.batch_manage_products(self.u1,[pid,9999],'discount',80)
        self.assertEqual(result['affected'],1)
        self.assertEqual(result['skipped'][0]['id'],9999)
        with patch.dict(os.environ,HUALI_CAMPUS_EMAIL_DOMAINS=''):
            self.assertFalse(self.m._is_campus_email('user@other.edu.cn'))

    def test_mysql_archive_and_failed_dump(self):
        cfg = dict(host='mysql',port=3306,user='test',password='fake-secret',db='market')
        def dump(args,**opts):
            self.assertNotIn(cfg['password'],' '.join(args))
            opts['stdout'].write(b'CREATE TABLE sample(id INT);')
        up = self.m.add_upload(self.u1,make_jpeg_bytes(),'front')
        with patch.object(self.m,'mysql',cfg,create=True), patch('shutil.which',return_value='mysqldump'):
            with patch('subprocess.run',side_effect=dump):
                path = self.m._mysql_backup()
            with zipfile.ZipFile(path) as archive:
                self.assertIn('market.sql',archive.namelist())
                self.assertIn('uploads/'+up['id']+'.webp',archive.namelist())
                self.assertIsNone(archive.testzip())
            with patch('subprocess.run',side_effect=OSError),self.assertRaises(DomainError):
                self.m._mysql_backup()
            self.assertEqual(list(Path(path).parent.iterdir()),[Path(path)])
            trial = Path(self.tmp.name)/'var-trial'
            (trial/'uploads').mkdir(parents=True)
            media = trial.parent/'media'/'seed'
            media.mkdir(parents=True)
            (media/'sample.webp').write_bytes(b'test')
            os.utime(media/'sample.webp',(1,1))
            with patch.object(self.m,'root',trial), patch('subprocess.run',side_effect=dump):
                daily = self.m._mysql_backup(automatic=True)
                with zipfile.ZipFile(daily) as archive:
                    self.assertEqual(archive.read('media/seed/sample.webp'),b'test')
                self.assertEqual(daily,self.m._mysql_backup(automatic=True))
            self.assertTrue(Path(path).is_file())
            self.assertNotEqual(daily,path)

    def test_receipt_quota_counts_only_pending_images(self):
        pid = self._publish(self.u1, '阅读灯')
        order = self.m.checkout(self.u2, dict(product_ids=[pid], key='quota', delivery='pickup', appointment=time.time()+3600))
        raw = make_jpeg_bytes()
        up = self.m.add_upload(self.u2, raw, 'receipt')
        self.assertTrue(up['private'])
        self.m.add_order_receipt(self.u2, order['id'], up['id'])
        with self.m.tx() as c:
            for i in range(39):
                c.execute('INSERT INTO uploads VALUES(?,?,?,?,?,?)',(f'{i:032x}',self.u2,str(i),str(i),'receipt',1))
        self.m.add_upload(self.u2, raw, 'receipt')
        with self.assertRaises(DomainError) as error:
            self.m.add_upload(self.u2, raw, 'receipt')
        self.assertEqual(error.exception.status,429)

    def test_campus_email_limits_and_delivery_failure(self):
        email = 'student@hualixy.edu.cn'
        code = self.m.send_campus_email_code(self.u2,email)['demo_code']
        with self.assertRaises(DomainError) as error:
            self.m.send_campus_email_code(self.u2,email)
        self.assertEqual(error.exception.status,429)
        for _ in range(6):
            with self.assertRaises(DomainError):
                self.m.verify_campus_email_code(self.u2,email,'000000')
        with self.assertRaises(DomainError) as error:
            self.m.verify_campus_email_code(self.u2,email,code)
        self.assertEqual(error.exception.status,429)
        with patch.object(self.m,'trial',True), patch.object(self.m,'send_smtp_email',return_value=False):
            with self.assertRaises(DomainError) as error:
                self.m.send_campus_email_code(self.u1,email)
            self.assertEqual(error.exception.status,503)
            self.assertIsNone(self.m._setting_json(f'campus_email_code:{self.u1}',None))

    def test_cleanup_preserves_registered_recent_and_unrelated_files(self):
        up = self.m.add_upload(self.u1,make_jpeg_bytes(),'receipt')
        folder = Path(self.tmp.name)/'uploads'
        old = time.time()-90000
        for name in (up['id']+'.webp',up['id']+'_thumb.webp','a'*32+'.webp','a'*32+'_thumb.webp','keep.webp'):
            path = folder/name
            path.touch()
            os.utime(path,(old,old))
        recent = folder/('b'*32+'.webp')
        recent.touch()
        self.assertEqual(self.m.ops_cleanup_storage(self.dev)['removed_files'],2)
        for name in (up['id']+'.webp',up['id']+'_thumb.webp','keep.webp',recent.name):
            self.assertTrue((folder/name).exists())
        self.assertEqual(self.m.ops_cleanup_storage(self.dev)['removed_files'],0)

    def test_admin_reports_batch_moderate_and_ops_health(self):
        p1 = self._publish(self.u1, '待批量下架物品', price=5000, cat='living')
        bm = self.m.batch_moderate_products(self.admin, [p1], 'remove', '描述不规范请补充细节')
        self.assertEqual(bm['processed'], 1)
        self.assertEqual(self.m.product(p1, self.admin)['status'], 'removed')

        for kind in ('summary', 'orders', 'colleges', 'staff'):
            raw = self.m.export_admin_report_csv(self.admin, kind)
            self.assertTrue(raw.startswith(b'\xef\xbb\xbf'))

        h = self.m.ops_health_overview(self.dev)
        self.assertIn('disk_percent', h)
        cl = self.m.ops_cleanup_storage(self.dev)
        self.assertTrue(cl['ok'])
        al = self.m.ops_send_alert_test(self.dev)
        self.assertTrue(al['ok'])

    def test_admin_orders_search_filter_and_detail(self):
        p1 = self._publish(self.u1, '高数辅导书', price=1800)
        p2 = self._publish(self.u1, '寝室小风扇', price=2200, cat='living')
        o1 = self.m.checkout(self.u2, {'product_ids': [p1], 'key': 'adm-o1', 'delivery': 'pickup', 'appointment': time.time() + 3600})['id']
        o2 = self.m.checkout(self.u2, {'product_ids': [p2], 'key': 'adm-o2', 'delivery': 'pickup', 'appointment': time.time() + 3600})['id']
        self.m.order_action(self.u2, o1, 'pay', {})

        with self.assertRaises(DomainError) as err:
            self.m.admin_orders_list(self.u1, {})
        self.assertEqual(err.exception.status, 403)
        with self.assertRaises(DomainError) as err:
            self.m.admin_order_detail(self.u2, o1)
        self.assertEqual(err.exception.status, 403)
        with self.assertRaises(DomainError):
            self.m.admin_orders_list(self.admin, {'status': 'unknown'})

        all_res = self.m.admin_orders_list(self.admin, {})
        self.assertEqual(all_res['counts']['total'], 2)
        self.assertEqual(all_res['counts']['paid'], 1)
        self.assertEqual(all_res['counts']['pending'], 1)
        self.assertEqual(len(self.m.admin_orders_list(self.admin, {'status': 'pending'})['items']), 1)
        self.assertEqual(self.m.admin_orders_list(self.admin, {'q': str(o1)})['items'][0]['id'], o1)
        self.assertEqual(len(self.m.admin_orders_list(self.admin, {'q': '林同学'})['items']), 2)

        with self.m.tx() as c:
            c.execute('UPDATE orders SET appointment=? WHERE id=?', (time.time() - 60, o1))
        self.m.follow_order(self.admin, {'id': o1, 'action': 'claim', 'revision': 0})
        self.m.follow_order(self.admin, {'id': o1, 'action': 'note', 'revision': 1, 'note': '已电话核对'})

        detail = self.m.admin_order_detail(self.admin, o1)
        self.assertEqual(detail['id'], o1)
        self.assertEqual(detail['items'][0]['title'], '高数辅导书')
        self.assertTrue(any(x['kind'] == 'payment' for x in detail['ledger']))
        self.assertEqual(detail['follow']['events'][0]['text'], '已电话核对')
        self.assertNotIn('13800000001', str(detail))

    def test_platform_settings_and_manual_backup(self):
        with self.assertRaises(DomainError) as err:
            self.m.admin_platform_settings(self.u1)
        self.assertEqual(err.exception.status, 403)
        with self.assertRaises(DomainError) as err:
            self.m.admin_trigger_backup(self.u2)
        self.assertEqual(err.exception.status, 403)

        init = self.m.admin_platform_settings(self.dev)
        self.assertEqual(init['settings']['revision'], 0)
        with self.assertRaises(DomainError) as err:
            self.m.admin_platform_settings(self.dev, {
                'revision': 99,
                'support_hours': '09:00–21:00',
                'trade_notice': '请在教学楼大厅当面核对。',
                'night_market_enabled': False,
                'night_market_slogan': '暂休调整中',
            })
        self.assertEqual(err.exception.status, 409)

        saved = self.m.admin_platform_settings(self.dev, {
            'revision': 0,
            'support_hours': '09:00–21:00',
            'trade_notice': '请在教学楼大厅当面核对。',
            'night_market_enabled': False,
            'night_market_slogan': '周末夜市加场预告',
        })
        self.assertEqual(saved['settings']['revision'], 1)
        pub = self.m.public_platform_settings()
        self.assertEqual(pub['support_hours'], '09:00–21:00')
        self.assertFalse(pub['night_market_enabled'])
        self.assertEqual(pub['night_market_slogan'], '周末夜市加场预告')

        bk = self.m.admin_trigger_backup(self.dev)
        self.assertTrue(bk['ok'])
        self.assertTrue(bk['name'].endswith('.zip'))
        after = self.m.admin_platform_settings(self.dev)
        self.assertTrue(any(item['name'] == bk['name'] for item in after['backups']))
        self.assertTrue(self.m.rows("SELECT id FROM audit WHERE type='ops_settings'"))
        self.assertTrue(self.m.rows("SELECT id FROM audit WHERE type='ops_backup'"))
        ov = self.m.ops_overview_counts(self.admin)
        self.assertIn('follow_total', ov)
        self.assertIn('live_bulletins', ov)

    def test_admin_products_list_feature_and_ops_overview(self):
        p1 = self._publish(self.u1, '考研数学全书', price=2600, cat='books')
        p2 = self._publish(self.u1, '折叠小台灯', price=1900, cat='living')
        p3 = self._publish(self.u1, '无线降噪耳机', price=9800, cat='electronics')
        with self.m.tx() as c:
            raw_p2 = json.loads(c.execute('SELECT data FROM products WHERE id=?', (p2,)).fetchone()['data'])
            raw_p2['moderation'] = {'verdict': 'review', 'reviewed': False, 'hits': []}
            c.execute('UPDATE products SET data=? WHERE id=?', (json.dumps(raw_p2, ensure_ascii=False), p2))

        o1 = self.m.checkout(self.u2, {'product_ids': [p3], 'key': 'adm-ov-1', 'delivery': 'pickup', 'appointment': time.time() + 3600})['id']
        self.m.order_action(self.u2, o1, 'pay', {})

        with self.assertRaises(DomainError) as err:
            self.m.admin_products_list(self.u1, {})
        self.assertEqual(err.exception.status, 403)
        with self.assertRaises(DomainError) as err:
            self.m.admin_feature_product(self.u2, {'id': p1, 'featured': True, 'days': 3})
        self.assertEqual(err.exception.status, 403)
        with self.assertRaises(DomainError):
            self.m.admin_products_list(self.admin, {'status': 'bad'})

        res = self.m.admin_products_list(self.admin, {})
        self.assertEqual(res['counts']['total'], 3)
        self.assertEqual(res['counts']['available'], 2)
        self.assertEqual(res['counts']['review'], 1)
        self.assertEqual(len(self.m.admin_products_list(self.admin, {'status': 'review'})['items']), 1)
        self.assertEqual(self.m.admin_products_list(self.admin, {'category': 'books'})['items'][0]['id'], p1)
        self.assertEqual(self.m.admin_products_list(self.admin, {'q': str(p2)})['items'][0]['id'], p2)

        for bad_days in (0, 31, '3', True):
            with self.assertRaises(DomainError):
                self.m.admin_feature_product(self.admin, {'id': p1, 'featured': True, 'days': bad_days})

        feat = self.m.admin_feature_product(self.admin, {'id': p1, 'featured': True, 'days': 5})
        self.assertTrue(feat['featured'])
        self.assertGreater(feat['promoted_until'], time.time())
        self.assertEqual(len(self.m.admin_products_list(self.admin, {'status': 'promoted'})['items']), 1)

        with self.assertRaises(DomainError) as err:
            self.m.admin_feature_product(self.admin, {'id': p3, 'featured': True, 'days': 3})
        self.assertEqual(err.exception.status, 409)

        unfeat = self.m.admin_feature_product(self.admin, {'id': p1, 'featured': False})
        self.assertFalse(unfeat['featured'])
        self.assertEqual(unfeat['promoted_until'], 0)
        self.assertEqual(len(self.m.admin_products_list(self.admin, {'status': 'promoted'})['items']), 0)
        self.assertTrue(self.m.rows("SELECT id FROM audit WHERE type='promote'"))

        ov = self.m.ops_overview_counts(self.admin)
        self.assertEqual(ov['orders_total'], 1)
        self.assertEqual(ov['orders_today'], 1)
        self.assertEqual(ov['gmv_total'], 9800)
        self.assertEqual(ov['gmv_today'], 9800)
        self.assertEqual(ov['products_total'], 3)
        self.assertEqual(ov['products_available'], 2)
        self.assertEqual(ov['products_review'], 1)
        self.assertGreaterEqual(ov['users_total'], 3)


if __name__ == '__main__':
    unittest.main()
