import io
import json
import sys
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cloudflare_test_support import CloudCase, Binding
from app.cloudflare.api import Api
from app.cloudflare.catalog_api import CATALOG_ROUTES
from app.cloudflare.http import path_of
from app.market import Market, DomainError
from PIL import Image


class DomainApi(Api):
    async def dispatch(self, request):
        route = CATALOG_ROUTES.get(path_of(request))
        if route and request.method in route[0]:
            return await getattr(self, route[1])(request)
        return await super().dispatch(request)


class CloudExperienceTests(CloudCase):
    def setUp(self):
        super().setUp()
        self.api = DomainApi(SimpleNamespace(DB=Binding(self.db), MEDIA=self.bucket))
        for i, angle in enumerate(('front', 'side', 'top')):
            self.db.execute(
                'INSERT INTO uploads VALUES(?,?,?,?,?,?)',
                (str(i), 2, f'media/upload/2/{i}', f'digest{i}', angle, 0),
            )
        self.db.execute(
            "INSERT INTO products(id,seller_id,title,category,price,status,region,data,created) "
            "VALUES(1,2,'老教材','books',1200,'available','A1','{}',1000),"
            "(2,3,'新台灯','living',2000,'available','C3','{}',2000)"
        )
        self.db.commit()

    async def test_publish_hides_contact_wechat_and_unlock_requires_login(self):
        res = await self.req('/api/publish', 2, method='POST', body={
            'title': '高数下册',
            'description': '九成新带笔记',
            'category': 'books',
            'price': 1500,
            'delivery': 'pickup',
            'region': 'C2 · 楼下',
            'edition': '第八版',
            'publisher': '高等教育出版社',
            'notes': '少量笔记',
            'missing': '无缺页',
            'accessories': '无附件',
            'contact_wechat': 'huali_seller01',
            'photos': ['0', '1', '2'],
        })
        self.assertEqual(res.status, 200, res.body)
        pid = res.body['id']

        # 公开列表与详情均不得泄露 contact_wechat
        lst = await self.req('/api/products', None, method='GET')
        self.assertEqual(lst.status, 200)
        item_in_list = next(x for x in lst.body if x['id'] == pid)
        self.assertNotIn('contact_wechat', item_in_list)
        self.assertTrue(item_in_list['has_contact'])

        detail = await self.req(f'/api/product?id={pid}', None, method='GET')
        self.assertEqual(detail.status, 200)
        self.assertNotIn('contact_wechat', detail.body)
        self.assertTrue(detail.body['has_contact'])

        # 未登录请求联系方式返回 401
        guest = await self.req(f'/api/product/contact?id={pid}', None, method='GET')
        self.assertEqual(guest.status, 401)

        # 登录后可解锁微信号
        authed = await self.req(f'/api/product/contact?id={pid}', 3, method='GET')
        self.assertEqual(authed.status, 200, authed.body)
        self.assertEqual(authed.body['wechat'], 'huali_seller01')

    async def test_polish_24h_limit_and_sorting(self):
        # 他人不能擦亮
        denied = await self.req('/api/product/polish', 3, method='POST', body={'id': 1})
        self.assertEqual(denied.status, 403)

        # 卖家擦亮成功，商品 1 排到商品 2 前面
        ok = await self.req('/api/product/polish', 2, method='POST', body={'id': 1})
        self.assertEqual(ok.status, 200, ok.body)
        self.assertGreater(ok.body['refreshed_at'], 0)

        lst = await self.req('/api/products', None, method='GET')
        ids = [x['id'] for x in lst.body]
        self.assertEqual(ids[:2], [1, 2])

        # 24 小时内重复擦亮被拒绝
        again = await self.req('/api/product/polish', 2, method='POST', body={'id': 1})
        self.assertEqual(again.status, 429)

    async def test_mark_sold_keeps_record_and_include_sold_filter(self):
        res = await self.req('/api/product/mark-sold', 2, method='POST', body={'id': 1})
        self.assertEqual(res.status, 200, res.body)
        self.assertEqual(res.body['status'], 'sold')

        # 默认接口仍只出在售，保持旧契约兼容
        default_lst = await self.req('/api/products', None, method='GET')
        self.assertEqual([x['id'] for x in default_lst.body], [2])

        # 带 include_sold=1 时保留已出商品，且排在在售后方
        with_sold = await self.req('/api/products?include_sold=1', None, method='GET')
        self.assertEqual([x['id'] for x in with_sold.body], [2, 1])
        self.assertEqual(with_sold.body[1]['status'], 'sold')


class LocalMarketExtensionTests(CloudCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = Market(self.tmp.name)
        c1 = self.m.request_code('13800000111')['demo_code']
        c2 = self.m.request_code('13800000112')['demo_code']
        self.seller = self.m.login('13800000111', c1)['user']['id']
        self.buyer = self.m.login('13800000112', c2)['user']['id']
        self.photos = []
        for angle, color in zip(('front', 'side', 'top'), ('red', 'green', 'blue')):
            b = io.BytesIO()
            Image.new('RGB', (16, 16), color).save(b, 'PNG')
            self.photos.append(self.m.add_upload(self.seller, b.getvalue(), angle)['id'])

    def tearDown(self):
        self.tmp.cleanup()

    def test_local_polish_mark_sold_and_contact(self):
        res = self.m.publish(self.seller, {
            'title': '桌边台灯',
            'description': '护眼灯几乎全新',
            'category': 'living',
            'price': 2500,
            'delivery': 'pickup',
            'region': 'B2 · 楼下',
            'contact_wechat': 'dorm_lamp_wx',
            'photos': self.photos,
        })
        pid = res['id']
        self.assertNotIn('contact_wechat', self.m.product(pid))
        self.assertTrue(self.m.product(pid)['has_contact'])
        with self.assertRaises(DomainError):
            self.m.product_contact(None, pid)
        self.assertEqual(self.m.product_contact(self.buyer, pid)['wechat'], 'dorm_lamp_wx')
        polished = self.m.polish_product(self.seller, pid)
        self.assertGreater(polished['refreshed_at'], 0)
        with self.assertRaises(DomainError):
            self.m.polish_product(self.seller, pid)
        sold = self.m.mark_product_sold(self.seller, pid)
        self.assertEqual(sold['status'], 'sold')
        self.assertEqual([x['id'] for x in self.m.products(None, {})], [])
        self.assertEqual([x['id'] for x in self.m.products(None, {'include_sold': '1'})], [pid])
