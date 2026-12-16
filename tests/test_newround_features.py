"""首批优化新增能力测试：售后/退货工作流、优惠券中心、RBAC 最小权限矩阵。

全部使用临时目录 + 合成账号/商品，不触碰真实数据目录；HTTP 层走真实 server.Handler。
"""
import http.client
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Backend mission'))

from app.market import Market, DomainError
import server as srv_mod


class NewRoundCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = Market(self.tmp.name, trial=True)
        self.owner = self.reg('13800002001', '所有者', 'owner')
        self.dev = self.reg('13800002002', '开发者', 'developer')
        self.admin = self.reg('13800002003', '管理员', 'admin')
        self.sup = self.reg('13800002004', '值班客服', 'support')
        self.user = self.reg('13800002005', '买家同学', 'user')
        self.user2 = self.reg('13800002006', '买家二号', 'user')
        self.user3 = self.reg('13800002007', '买家三号', 'user')
        self.seller = self.reg('13800002008', '卖家同学', 'user')
        self.tokens = {role: self.m.login_password(phone, 'Passw0rd!123')['token'] for role, phone in (
            ('owner', '13800002001'), ('developer', '13800002002'), ('admin', '13800002003'),
            ('support', '13800002004'), ('user', '13800002005'), ('user2', '13800002006'),
            ('user3', '13800002007'), ('seller', '13800002008'))}
        self.httpd = srv_mod.Server(('127.0.0.1', 0), srv_mod.Handler)
        self.httpd.market = self.m
        self.httpd.web = ROOT / 'web 7M'
        self.httpd.public_origin = ''
        self.httpd.trust_proxy = False
        self.httpd.buckets = {}
        self.httpd.limit = lambda *args, **kwargs: None
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def reg(self, phone, nickname, role):
        uid = self.m.register_password(phone, 'Passw0rd!123', nickname)['user']['id']
        if role != 'user':
            self.m.set_role_operator(phone, role)
        return uid

    def req(self, method, path, role=None, body=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=15)
        headers = {}
        if role:
            headers['Authorization'] = 'Bearer ' + self.tokens[role]
        payload = None
        if body is not None:
            payload = json.dumps(body).encode('utf-8')
            headers['Content-Type'] = 'application/json'
            headers['Content-Length'] = str(len(payload))
        conn.request(method, path, body=payload, headers=headers)
        resp = conn.getresponse()
        raw = resp.read()
        conn.close()
        try:
            data = json.loads(raw.decode('utf-8')) if raw else None
        except ValueError:
            data = raw
        return resp.status, data

    def product(self, title='高数教材', price=5000, seller=None):
        seller = seller or self.seller
        data = {'description': '九成新', 'photos': [{'url': '/media/demo'}], 'edition': '第七版'}
        with self.m.tx() as c:
            return c.execute(
                'INSERT INTO products(seller_id,title,category,price,delivery_fee,delivery,region,status,data,created) VALUES(?,?,?,?,?,?,?,?,?,?)',
                (seller, title, 'books', price, 0, 'pickup', 'A区', 'available', json.dumps(data, ensure_ascii=False), time.time())).lastrowid

    def create_coupon(self, role='admin', **over):
        payload = {'title': '满50减5', 'kind': 'fixed', 'discount_value': 500, 'min_spend': 1000,
                   'total_stock': 3, 'per_user_limit': 1, 'valid_from': time.time() - 10,
                   'valid_until': time.time() + 3600, 'active': True}
        payload.update(over)
        return self.req('POST', '/api/admin/coupons', role, payload)

    def checkout(self, role, pid, coupon_id=None, key=None, appointment=None):
        body = {'product_ids': [pid], 'key': key or f'k-{pid}-{time.time_ns()}', 'delivery': 'pickup',
                'appointment': appointment or time.time() + 3600}
        if coupon_id:
            body['coupon_id'] = coupon_id
        return self.req('POST', '/api/checkout', role, body)

    def pay(self, role, oid):
        return self.req('POST', '/api/order/action', role, {'id': oid, 'action': 'pay'})


class AfterSalesAndCouponTests(NewRoundCase):
    def test_coupon_create_claim_checkout_and_refund_only_closure(self):
        # RBAC：只有 admin/owner 能配置券模板；客服/开发者/用户均 403
        for role in ('support', 'developer', 'user'):
            st, _ = self.create_coupon(role)
            self.assertEqual(st, 403, role)
        st, tpl = self.create_coupon('admin', total_stock=2)
        self.assertEqual(st, 200, tpl)
        tid = tpl['id']
        self.assertEqual(tpl['state'], 'active')

        # 领取：每人限领 1、总量 2；用户只能看到有效活动
        st, listed = self.req('GET', '/api/coupons', 'user')
        self.assertEqual(st, 200)
        self.assertEqual([x['id'] for x in listed['items']], [tid])
        self.assertTrue(listed['items'][0]['can_claim'])
        st, claim = self.req('POST', '/api/coupons/claim', 'user', {'template_id': tid})
        self.assertEqual(st, 200, claim)
        grant = claim['grant_id']
        self.assertEqual(self.req('POST', '/api/coupons/claim', 'user', {'template_id': tid})[0], 409)
        st, claim2 = self.req('POST', '/api/coupons/claim', 'user2', {'template_id': tid})
        self.assertEqual(st, 200, claim2)
        self.assertEqual(self.req('POST', '/api/coupons/claim', 'user3', {'template_id': tid})[0], 409)

        # 下单核销：5000 分订单用满减 500 券 → 实付 4500，账本记 coupon_discount，库存/核销计数正确
        pid = self.product('优惠券教材', 5000)
        st, order = self.checkout('user', pid, grant)
        self.assertEqual(st, 200, order)
        oid = order['id']
        self.assertEqual(order['total'], 4500)
        self.assertEqual(order['coupon']['discount'], 500)
        ledger = {x['kind']: x['amount'] for x in order['ledger']}
        self.assertEqual(ledger['coupon_discount'], 500)
        grant_row = self.m.row('SELECT * FROM coupon_grants WHERE id=?', (grant,))
        self.assertEqual((grant_row['status'], grant_row['order_id']), ('used', oid))
        self.assertEqual(self.m.row('SELECT used_count FROM coupon_templates WHERE id=?', (tid,))['used_count'], 1)
        # 已使用券不能重复核销
        pid_b = self.product('第二本教材', 5000)
        st, _ = self.checkout('user2', pid_b, grant)
        self.assertIn(st, (403, 404, 409), '他人已用券不得再次核销')

        # 支付 → 发起仅退款 → 审核 → 退款（仅 admin/owner；support 能审核但不能入账退款；developer 不能审核/资金）
        self.assertEqual(self.pay('user', oid)[0], 200)
        st, case = self.req('POST', '/api/after-sales', 'user', {'order_id': oid, 'kind': 'refund_only', 'reason': '质量问题', 'description': '与描述不符'})
        self.assertEqual(st, 200, case)
        cid = case['id']
        self.assertEqual(case['status'], 'pending')
        self.assertEqual(self.req('POST', '/api/after-sales', 'user', {'order_id': oid, 'kind': 'refund_only', 'reason': '重复申请'})[0], 409)
        self.assertEqual(self.req('GET', '/api/after-sales/case?id=' + str(cid), 'user2')[0], 403)
        self.assertEqual(self.req('POST', '/api/after-sales/return', 'user', {'id': cid, 'tracking': 'SF123'})[0], 409)
        for role in ('developer', 'user'):
            self.assertEqual(self.req('POST', '/api/admin/after-sales/review', role, {'id': cid, 'approve': True})[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/after-sales/review', 'support', {'id': cid, 'approve': True, 'note': '同意仅退款'})[0], 200)
        self.assertEqual(self.req('POST', '/api/admin/after-sales/refund', 'support', {'id': cid})[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/after-sales/refund', 'developer', {'id': cid})[0], 403)
        st, done = self.req('POST', '/api/admin/after-sales/refund', 'admin', {'id': cid, 'refund_ref': 'AS-TEST-001'})
        self.assertEqual(st, 200, done)
        self.assertEqual(done['status'], 'refunded')
        self.assertEqual(done['refund_ref'], 'AS-TEST-001')
        self.assertTrue(any(e['verb'] == 'refund' for e in done['events']))
        order_row = self.m.row('SELECT status FROM orders WHERE id=?', (oid,))
        self.assertEqual(order_row['status'], 'refunded')
        # 优惠券退回 + 账本退款 + 不重复退款
        grant_row = self.m.row('SELECT * FROM coupon_grants WHERE id=?', (grant,))
        self.assertEqual((grant_row['status'], grant_row['order_id']), ('unused', 0))
        self.assertEqual(self.m.row('SELECT used_count FROM coupon_templates WHERE id=?', (tid,))['used_count'], 0)
        led = {x['kind']: x['amount'] for x in self.m.rows('SELECT kind,amount FROM ledger WHERE order_id=?', (oid,))}
        self.assertEqual(led['refund'], 4500)
        self.assertEqual(self.req('POST', '/api/admin/after-sales/refund', 'admin', {'id': cid})[0], 409)
        # 对账口径：已退款订单 held=0 且 consistent=True
        st, rec = self.req('GET', '/api/reconcile', 'admin')
        self.assertEqual(st, 200)
        mine = next(x for x in rec if x['id'] == oid)
        self.assertEqual(mine['refund'], 4500)
        self.assertTrue(mine['consistent'], mine)
        # 审计留痕
        types = {a['type'] for a in self.m.audit_log(self.admin, limit=200)}
        for required in ('coupon_template_create', 'coupon_claim', 'coupon_redeem', 'after_sale_create', 'after_sale_review', 'after_sale_refund', 'coupon_return'):
            self.assertIn(required, types)
        # 我的优惠券状态已退回可用
        st, mine = self.req('GET', '/api/my-coupons', 'user')
        self.assertEqual(st, 200)
        row = next(x for x in mine['items'] if x['grant_id'] == grant)
        self.assertEqual(row['status'], 'unused')

    def test_return_refund_workflow_and_cancel_returns_coupon(self):
        st, tpl = self.create_coupon('owner', title='退货券', total_stock=2, discount_value=300)
        self.assertEqual(st, 200, tpl)
        tid = tpl['id']
        st, claim = self.req('POST', '/api/coupons/claim', 'user', {'template_id': tid})
        self.assertEqual(st, 200, claim)
        pid = self.product('退货教材', 4000)
        st, order = self.checkout('user', pid, claim['grant_id'])
        self.assertEqual(st, 200, order)
        oid = order['id']
        self.assertEqual(order['total'], 3700)
        # 未支付取消：优惠券立即退回
        self.assertEqual(self.req('POST', '/api/order/action', 'user', {'id': oid, 'action': 'cancel'})[0], 200)
        self.assertEqual(self.m.row('SELECT status FROM coupon_grants WHERE id=?', (claim['grant_id'],))['status'], 'unused')
        self.assertEqual(self.m.row('SELECT used_count FROM coupon_templates WHERE id=?', (tid,))['used_count'], 0)
        # 重新用同一张券下单并支付
        pid2 = self.product('退货教材二', 4000)
        st, order = self.checkout('user', pid2, claim['grant_id'])
        self.assertEqual(st, 200, order)
        oid = order['id']
        self.assertEqual(self.pay('user', oid)[0], 200)
        # 退货退款：申请 → 审核 → 用户寄回 → 验收 → 退款
        st, case = self.req('POST', '/api/after-sales', 'user', {'order_id': oid, 'kind': 'return_refund', 'reason': '七天无理由', 'description': '不想要了'})
        self.assertEqual(st, 200, case)
        cid = case['id']
        self.assertEqual(self.req('POST', '/api/admin/after-sales/refund', 'admin', {'id': cid})[0], 409, '未审核不可退款')
        self.assertEqual(self.req('POST', '/api/admin/after-sales/review', 'support', {'id': cid, 'approve': True, 'note': '同意退货'})[0], 200)
        self.assertEqual(self.req('POST', '/api/admin/after-sales/refund', 'admin', {'id': cid})[0], 409, '未寄回不可退款')
        self.assertEqual(self.req('POST', '/api/admin/after-sales/receive', 'support', {'id': cid, 'note': '未寄回'})[0], 409)
        st, ret = self.req('POST', '/api/after-sales/return', 'user', {'id': cid, 'tracking': 'SF-RETURN-01', 'note': '已寄回'})
        self.assertEqual(st, 200, ret)
        self.assertEqual(ret['status'], 'returning')
        self.assertEqual(self.req('POST', '/api/admin/after-sales/receive', 'support', {'id': cid, 'note': '实物完好'})[0], 200)
        st, done = self.req('POST', '/api/admin/after-sales/refund', 'admin', {'id': cid})
        self.assertEqual(st, 200, done)
        self.assertEqual(done['status'], 'refunded')
        self.assertEqual(self.m.row('SELECT status FROM orders WHERE id=?', (oid,))['status'], 'refunded')
        self.assertEqual(self.m.row('SELECT status FROM coupon_grants WHERE id=?', (claim['grant_id'],))['status'], 'unused')
        # 撤销：新订单申请后用户可撤销，撤销后订单仍可重新申请
        pid3 = self.product('撤销教材', 2000)
        st, o3 = self.checkout('user2', pid3)
        self.assertEqual(st, 200, o3)
        self.pay('user2', o3['id'])
        st, c3 = self.req('POST', '/api/after-sales', 'user2', {'order_id': o3['id'], 'kind': 'refund_only', 'reason': '拍错了'})
        self.assertEqual(st, 200, c3)
        self.assertEqual(self.req('POST', '/api/after-sales/cancel', 'user', {'id': c3['id']})[0], 403)
        st, cancelled = self.req('POST', '/api/after-sales/cancel', 'user2', {'id': c3['id']})
        self.assertEqual(st, 200, cancelled)
        self.assertEqual(cancelled['status'], 'cancelled')
        self.assertEqual(self.req('POST', '/api/after-sales', 'user2', {'order_id': o3['id'], 'kind': 'refund_only', 'reason': '重新申请'})[0], 200)

    def test_after_sales_and_coupon_validation_boundaries(self):
        # 券模板校验
        for bad in ({'kind': 'bogus'}, {'discount_value': 0}, {'kind': 'percent', 'discount_value': 100}, {'total_stock': 0},
                    {'per_user_limit': 5, 'total_stock': 2}, {'valid_until': time.time() - 100, 'valid_from': time.time() + 100}):
            self.assertEqual(self.create_coupon('admin', **bad)[0], 400, bad)
        st, tpl = self.create_coupon('admin', kind='percent', discount_value=10, min_spend=2000, total_stock=5, per_user_limit=2, title='9折')
        self.assertEqual(st, 200, tpl)
        tid = tpl['id']
        # 未达门槛不得核销
        st, claim = self.req('POST', '/api/coupons/claim', 'user', {'template_id': tid})
        self.assertEqual(st, 200)
        pid = self.product('小额教材', 1500)
        st, body = self.checkout('user', pid, claim['grant_id'])
        self.assertEqual(st, 400, body)
        # 商品仍为 available（失败事务已回滚）
        self.assertEqual(self.m.row('SELECT status FROM products WHERE id=?', (pid,))['status'], 'available')
        # 百分比抵扣：3000*10% = 300
        pid2 = self.product('折扣教材', 3000)
        st, order = self.checkout('user', pid2, claim['grant_id'])
        self.assertEqual(st, 200, order)
        self.assertEqual(order['total'], 2700)
        self.assertEqual(order['coupon']['discount'], 300)
        # 非本人订单不可申请售后；不存在/非法类型 400/404；未支付不可售后
        self.assertEqual(self.req('POST', '/api/after-sales', 'user2', {'order_id': order['id'], 'kind': 'refund_only', 'reason': '越权'})[0], 403)
        self.assertEqual(self.req('POST', '/api/after-sales', 'user', {'order_id': order['id'], 'kind': 'bogus', 'reason': '类型'})[0], 400)
        self.assertEqual(self.req('POST', '/api/after-sales', 'user', {'order_id': 999999, 'kind': 'refund_only', 'reason': '不存在'})[0], 404)
        # 后台列表权限：support/admin/owner 可看；developer 不可看售后处置台；未登录 401
        for role in ('support', 'admin', 'owner'):
            self.assertEqual(self.req('GET', '/api/admin/after-sales', role)[0], 200)
        self.assertEqual(self.req('GET', '/api/admin/after-sales', 'developer')[0], 403)
        self.assertEqual(self.req('GET', '/api/admin/after-sales', None)[0], 401)
        self.assertEqual(self.req('GET', '/api/admin/coupons', 'support')[0], 403)
        self.assertEqual(self.req('GET', '/api/admin/coupons/stats', 'developer')[0], 403)
        self.assertEqual(self.req('GET', '/api/admin/coupons/stats', 'admin')[0], 200)
        # 库存耗尽的券不可领取
        self.req('POST', '/api/coupons/claim', 'user2', {'template_id': tid})
        st, soldout = self.create_coupon('admin', title='售罄券', total_stock=1, per_user_limit=1)
        self.assertEqual(st, 200)
        self.assertEqual(self.req('POST', '/api/coupons/claim', 'user2', {'template_id': soldout['id']})[0], 200)
        self.assertEqual(self.req('POST', '/api/coupons/claim', 'user3', {'template_id': soldout['id']})[0], 409)


class RbacMatrixTests(NewRoundCase):
    def test_minimal_permission_matrix_positive_and_negative(self):
        # 系统运维 / AI 配置 / 备份：仅 developer/owner；admin 与下级 403；未登录 401
        system_calls = [
            ('GET', '/api/admin/platform-settings', None),
            ('GET', '/api/admin/ops-health', None),
            ('GET', '/api/admin/ai', None),
        ]
        for method, path, body in system_calls:
            self.assertEqual(self.req(method, path, None)[0], 401, path)
            for role in ('user', 'support', 'admin'):
                self.assertEqual(self.req(method, path, role)[0], 403, f'{role} 不应访问 {path}')
            for role in ('developer', 'owner'):
                self.assertEqual(self.req(method, path, role)[0], 200, f'{role} 应能访问 {path}')
        for role in ('admin', 'support', 'user'):
            self.assertEqual(self.req('POST', '/api/admin/ai/reload', role, {})[0], 403)
            self.assertEqual(self.req('POST', '/api/backup', role, {})[0], 403)
            self.assertEqual(self.req('POST', '/api/admin/ops-cleanup', role, {})[0], 403)
        # developer 通过 RBAC 鉴权（未起本地 ai_service 时重载接口可能 502/503，但不应再是 401/403）
        self.assertIn(self.req('POST', '/api/admin/ai/reload', 'developer', {})[0], (200, 502, 503))

        # 业务运营 / 审核 / 报表 / 资金 / 批量处置：admin/owner；developer 不再继承
        business_calls = [
            ('GET', '/api/admin/analytics', None),
            ('GET', '/api/admin/dashboard', None),
            ('GET', '/api/admin/export-report?type=summary', None),
            ('GET', '/api/admin/ops-overview', None),
            ('GET', '/api/reconcile', None),
            ('GET', '/api/admin/after-sales', None),
        ]
        for method, path, body in business_calls:
            self.assertEqual(self.req(method, path, 'developer')[0], 403, f'developer 不应访问 {path}')
            self.assertEqual(self.req(method, path, 'support')[0], 403 if path not in ('/api/admin/after-sales',) else 200, path)
            for role in ('admin', 'owner'):
                self.assertEqual(self.req(method, path, role)[0], 200, f'{role} 应能访问 {path}')
        # developer 不得批量下架/封禁/调分/看完整手机号；admin 可（原有层级仍生效）
        self.assertEqual(self.req('POST', '/api/admin/sellers/moderate', 'developer', {'seller_id': self.seller, 'reason': '越权'})[0] if False else self.req('POST', '/api/admin/seller/delist', 'developer', {'seller_id': self.seller, 'reason': '越权'})[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/ban', 'developer', {'target': self.user, 'reason': '越权'})[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/account/phone', 'developer', {'id': self.user, 'reason': '越权'})[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/account/phone', 'admin', {'id': self.user, 'reason': '核验'})[0], 200)
        # 员工列表仍脱敏
        st, rows = self.req('GET', '/api/admin/staff', 'admin')
        self.assertEqual(st, 200)
        self.assertTrue(all(x.get('phone_masked') is True for x in rows))
        # 角色创建白名单与层级保护不回退
        self.assertEqual(self.req('POST', '/api/admin/staff', 'developer', {'phone': '13800002999', 'password': 'Passw0rd!123', 'nickname': '假所有者', 'role': 'owner'})[0], 400)
        self.assertEqual(self.req('POST', '/api/admin/staff/password', 'admin', {'id': self.dev})[0], 403)

    def test_staff_creation_matrix_and_ticket_refund_boundaries(self):
        # R-02：admin 只能建客服；developer/owner 可建客服/管理员/开发者；support 不能建号
        st, made = self.req('POST', '/api/admin/staff', 'admin', {'phone': '13800002011', 'password': 'Passw0rd!123', 'nickname': '新客服', 'role': 'support'})
        self.assertEqual(st, 200, made)
        self.assertEqual(self.req('POST', '/api/admin/staff', 'admin', {'phone': '13800002012', 'password': 'Passw0rd!123', 'nickname': '越权管理', 'role': 'admin'})[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/staff', 'support', {'phone': '13800002013', 'password': 'Passw0rd!123', 'nickname': '越权客服', 'role': 'support'})[0], 403)
        for role, phone in (('developer', '13800002014'), ('owner', '13800002015')):
            st, made = self.req('POST', '/api/admin/staff', role, {'phone': phone, 'password': 'Passw0rd!123', 'nickname': '新管理员', 'role': 'admin'})
            self.assertEqual(st, 200, (role, made))
            self.assertEqual(made['role'], 'admin')
        # R-05：工单退款仅 admin/owner；客服/开发者不能落退款
        pid = self.product('退款边界测试教材', 5000)
        st, order = self.checkout('user', pid)
        self.assertEqual(st, 200, order)
        oid = order['id']
        self.assertEqual(self.pay('user', oid)[0], 200)
        with self.m.tx() as c:
            c.execute("UPDATE orders SET status='disputed' WHERE id=?", (oid,))
            tid = c.execute("INSERT INTO tickets(user_id,order_id,type,subject,body,status,created) VALUES(?,?,'refund','退款测试','商品与描述不符','open',?)", (self.user, oid, time.time())).lastrowid
        for role in ('support', 'developer'):
            st, res = self.req('POST', '/api/ticket/resolve', role, {'id': tid, 'outcome': 'refund', 'reason': '越权退款', 'amount': 5000})
            self.assertEqual(st, 403, (role, res))
        st, res = self.req('POST', '/api/ticket/resolve', 'admin', {'id': tid, 'outcome': 'refund', 'reason': '核实后退款', 'amount': 5000})
        self.assertEqual(st, 200, res)
        self.assertEqual(self.m.row('SELECT status FROM orders WHERE id=?', (oid,))['status'], 'refunded')

    def test_permission_matrix_module_is_complete_and_roles_are_five(self):
        from app.account.permissions import CAPABILITIES, ROLE_ORDER, permission_matrix
        self.assertEqual(list(ROLE_ORDER), ['user', 'support', 'admin', 'developer', 'owner'])
        m = permission_matrix()
        self.assertEqual(m['roles'], list(ROLE_ORDER))
        for cap, roles in m['capabilities'].items():
            self.assertTrue(set(roles) <= set(ROLE_ORDER), cap)
            self.assertTrue(roles, cap)
        # 核心不变量：系统运维不给 admin，业务运营/资金/敏感查看不给 developer，危险确认仅 owner
        self.assertEqual(set(CAPABILITIES['system_ops']), {'developer', 'owner'})
        self.assertEqual(set(CAPABILITIES['ai_config']), {'developer', 'owner'})
        self.assertEqual(set(CAPABILITIES['backup']), {'developer', 'owner'})
        self.assertEqual(set(CAPABILITIES['business_ops']), {'admin', 'owner'})
        self.assertEqual(set(CAPABILITIES['sensitive_phone_view']), {'admin', 'owner'})
        self.assertEqual(set(CAPABILITIES['owner_confirm']), {'owner'})
        self.assertEqual(set(CAPABILITIES['after_sales_handle']), {'support', 'admin', 'owner'})


class AiToolRegistryTests(NewRoundCase):
    def paid_case(self):
        pid = self.product('AI售后教材', 5000)
        st, order = self.checkout('user', pid)
        self.assertEqual(st, 200, order)
        self.assertEqual(self.pay('user', order['id'])[0], 200)
        st, case = self.req('POST', '/api/after-sales', 'user', {'order_id': order['id'], 'kind': 'refund_only', 'reason': 'AI测试'})
        self.assertEqual(st, 200, case)
        return order['id'], case['id']

    def tool_call(self, role, tool, args=None, token=None, key=''):
        body = {'tool': tool, 'args': args or {}}
        if token:
            body['token'] = token
        if key:
            body['idempotency_key'] = key
        return self.req('POST', '/api/ai/tools/call', role, body)

    def test_catalog_role_filtering_and_read_tools(self):
        st, u = self.req('GET', '/api/ai/tools', 'user')
        self.assertEqual(st, 200)
        names = {t['name'] for t in u['tools']}
        self.assertTrue({'after_sales_my', 'after_sales_create', 'coupons_available', 'coupons_mine', 'coupon_claim'} <= names)
        self.assertFalse({'after_sales_list', 'after_sales_review', 'after_sales_refund', 'coupon_admin_save', 'coupons_stats'} & names)
        st, sup = self.req('GET', '/api/ai/tools', 'support')
        self.assertTrue({'after_sales_list', 'after_sales_review', 'after_sales_my'} <= {t['name'] for t in sup['tools']})
        self.assertNotIn('after_sales_refund', {t['name'] for t in sup['tools']})
        st, admin = self.req('GET', '/api/ai/tools', 'admin')
        self.assertTrue({'coupon_admin_save', 'coupons_admin_list', 'coupons_stats', 'after_sales_list'} <= {t['name'] for t in admin['tools']})
        self.assertNotIn('after_sales_refund', {t['name'] for t in admin['tools']})
        st, owner = self.req('GET', '/api/ai/tools', 'owner')
        self.assertIn('after_sales_refund', {t['name'] for t in owner['tools']})
        self.assertEqual(self.req('GET', '/api/ai/tools', None)[0], 401)
        # 元数据：module/risk/min_role/params_schema 齐全
        for t in admin['tools']:
            self.assertTrue(t['module'] and t['risk'] in ('read', 'write', 'danger') and t['min_role'] and t['params_schema'])
        # 读工具按角色直通；无权限 403
        _, cid = self.paid_case()
        st, res = self.tool_call('support', 'after_sales_list', {'status': 'pending'})
        self.assertEqual(st, 200, res)
        self.assertTrue(res['ok'] and res['risk'] == 'read')
        self.assertTrue(any(x['id'] == cid for x in res['result']['items']))
        self.assertEqual(self.tool_call('developer', 'after_sales_list', {})[0], 403)
        self.assertEqual(self.tool_call('user', 'after_sales_list', {})[0], 403)
        self.assertEqual(self.tool_call('support', 'coupons_admin_list', {})[0], 403)
        st, res = self.tool_call('admin', 'coupons_admin_list', {})
        self.assertEqual(st, 200); self.assertTrue(res['ok'])
        st, res = self.tool_call('user', 'after_sales_my', {})
        self.assertEqual(st, 200); self.assertEqual(len(res['result']['items']), 1)
        # 参数校验
        self.assertEqual(self.tool_call('support', 'after_sales_detail', {})[0], 400)
        self.assertEqual(self.tool_call('support', 'after_sales_detail', {'id': cid, 'extra': 1})[0], 400)
        self.assertEqual(self.tool_call('support', 'nope', {})[0], 404)

    def test_write_and_danger_require_confirm_token_audit_and_idempotency(self):
        _, cid = self.paid_case()
        # 无 token：只返回提议 + 一次性 token，不执行、不落 ai_tool_execute 审计
        st, prop = self.tool_call('support', 'after_sales_review', {'id': cid, 'approve': True, 'note': 'AI建议通过'}, key='idem-review-1')
        self.assertEqual(st, 200, prop)
        self.assertFalse(prop['ok']); self.assertTrue(prop['token']); self.assertEqual(prop['risk'], 'write')
        self.assertEqual(self.m.row('SELECT status FROM after_sales_cases WHERE id=?', (cid,))['status'], 'pending')
        self.assertEqual(self.m.audit_log(self.admin, kind='ai_tool_execute'), [])
        # 篡改参数不得执行
        self.assertEqual(self.tool_call('support', 'after_sales_review', {'id': cid, 'approve': False, 'note': '篡改'}, token=prop['token'])[0], 403)
        # 他人 token 不可用
        self.assertEqual(self.tool_call('admin', 'after_sales_review', {'id': cid, 'approve': True, 'note': 'AI建议通过'}, token=prop['token'])[0], 403)
        # 正确确认：执行 + 审计 + 幂等键
        st, done = self.tool_call('support', 'after_sales_review', {'id': cid, 'approve': True, 'note': 'AI建议通过'}, token=prop['token'], key='idem-review-1')
        self.assertEqual(st, 200, done)
        self.assertTrue(done['ok'] and done['result']['status'] == 'approved')
        self.assertEqual(self.m.row('SELECT status FROM after_sales_cases WHERE id=?', (cid,))['status'], 'approved')
        audits = self.m.audit_log(self.admin, kind='ai_tool_execute')
        self.assertEqual(len(audits), 1); self.assertEqual(audits[0]['actor'], self.sup)
        self.assertIn('after_sales_review', audits[0]['reason'])
        # 幂等重放：同 key 再调用不再执行、不重复写审计
        st, replay = self.tool_call('support', 'after_sales_review', {'id': cid, 'approve': True, 'note': 'AI建议通过'}, key='idem-review-1')
        self.assertEqual(st, 200); self.assertTrue(replay.get('idempotent_replay')); self.assertEqual(replay['result']['status'], 'approved')
        self.assertEqual(len(self.m.audit_log(self.admin, kind='ai_tool_execute')), 1)
        # 同一 token 换新 key 重放：已被使用 → 409
        self.assertEqual(self.tool_call('support', 'after_sales_review', {'id': cid, 'approve': True, 'note': 'AI建议通过'}, token=prop['token'], key='other-key')[0], 409)
        # 危险动作：admin/support/developer 均不可使用；仅 owner 可用且仍要 token
        for role in ('user', 'support', 'admin', 'developer'):
            self.assertEqual(self.tool_call(role, 'after_sales_refund', {'id': cid})[0], 403, role)
        st, prop2 = self.tool_call('owner', 'after_sales_refund', {'id': cid}, key='idem-refund-1')
        self.assertEqual(st, 200, prop2); self.assertFalse(prop2['ok']); self.assertEqual(prop2['risk'], 'danger')
        st, refund = self.tool_call('owner', 'after_sales_refund', {'id': cid}, token=prop2['token'], key='idem-refund-1')
        self.assertEqual(st, 200, refund); self.assertTrue(refund['ok']); self.assertEqual(refund['result']['status'], 'refunded')
        self.assertEqual(self.m.row('SELECT status FROM orders WHERE id=?', (refund['result']['order_id'],))['status'], 'refunded')
        st, replay2 = self.tool_call('owner', 'after_sales_refund', {'id': cid}, key='idem-refund-1')
        self.assertEqual(st, 200); self.assertTrue(replay2.get('idempotent_replay'))
        # 优惠券写工具：用户领券需确认，幂等键不重复发券
        st, tpl = self.create_coupon('admin', title='AI券', total_stock=3)
        tid = tpl['id']
        st, p3 = self.tool_call('user', 'coupon_claim', {'template_id': tid}, key='idem-claim-1')
        self.assertEqual(st, 200, p3); self.assertFalse(p3['ok']); self.assertTrue(p3['token'])
        self.assertEqual(self.m.row('SELECT COUNT(*) n FROM coupon_grants WHERE user_id=?', (self.user,))['n'], 0)
        st, claimed = self.tool_call('user', 'coupon_claim', {'template_id': tid}, token=p3['token'], key='idem-claim-1')
        self.assertEqual(st, 200, claimed); self.assertTrue(claimed['ok']); gid = claimed['result']['grant_id']
        st, replay3 = self.tool_call('user', 'coupon_claim', {'template_id': tid}, key='idem-claim-1')
        self.assertEqual(st, 200); self.assertTrue(replay3.get('idempotent_replay')); self.assertEqual(replay3['result']['grant_id'], gid)
        self.assertEqual(self.m.row('SELECT COUNT(*) n FROM coupon_grants WHERE user_id=?', (self.user,))['n'], 1)
        # 管理员写工具：普通用户不可用；管理员可提议并确认建券
        self.assertEqual(self.tool_call('user', 'coupon_admin_save', {'title': '越权券', 'kind': 'fixed', 'discount_value': 100, 'total_stock': 1})[0], 403)
        args = {'title': 'AI 建券', 'kind': 'fixed', 'discount_value': 200, 'min_spend': 500, 'total_stock': 2, 'per_user_limit': 1}
        st, p4 = self.tool_call('admin', 'coupon_admin_save', args, key='idem-save-1')
        self.assertEqual(st, 200, p4); self.assertFalse(p4['ok'])
        st, saved = self.tool_call('admin', 'coupon_admin_save', args, token=p4['token'], key='idem-save-1')
        self.assertEqual(st, 200, saved); self.assertTrue(saved['ok']); self.assertEqual(saved['result']['title'], 'AI 建券')
        # 日志接口与 AI 配置接口权限（ai_config = developer/owner）
        self.assertEqual(self.req('GET', '/api/admin/ai/tool-calls', 'admin')[0], 403)
        st, logs = self.req('GET', '/api/admin/ai/tool-calls', 'developer')
        self.assertEqual(st, 200)
        self.assertTrue(any(x['tool'] == 'after_sales_refund' and x['status'] == 'executed' for x in logs['items']))
        # 旧工作模式仍 owner-only 兼容
        self.assertEqual(self.req('GET', '/api/ai/work/tools', 'owner')[0], 200)
        self.assertEqual(self.req('GET', '/api/ai/work/tools', 'admin')[0], 403)

    def test_ai_config_model_fields_probe_and_secret_masking(self):
        # admin 不再拥有 AI 系统配置（developer/owner 才可）
        self.assertEqual(self.req('GET', '/api/admin/ai', 'admin')[0], 403)
        self.assertEqual(self.req('POST', '/api/admin/ai/probe', 'admin', {})[0], 403)
        import os
        with patch.dict(os.environ, {'HC_AI_API_KEY': 'sk-test-super-secret-123456', 'HC_AI_MODEL': '', 'HC_AI_MODEL_SLUG': ''}):
            st, conf = self.req('GET', '/api/admin/ai', 'developer')
            self.assertEqual(st, 200, conf)
            self.assertEqual(conf['model_display'], 'DeepSeek V4.1 Flash 1214')
            self.assertEqual(conf['model'], 'deepseek-v4.1-flash-1214')
            self.assertTrue(conf['key_configured'])
            self.assertNotIn('sk-test-super-secret-123456', json.dumps(conf, ensure_ascii=False))
            self.assertIn('****', conf['api_key_masked'])
            self.assertIn('provider', conf); self.assertIn('base_url', conf)
            self.assertIn('permission_matrix', conf)
            st, probe = self.req('POST', '/api/admin/ai/probe', 'developer', {})
            self.assertEqual(st, 200, probe)
            self.assertEqual(probe['model'], 'deepseek-v4.1-flash-1214')
            self.assertEqual(probe['mode'], 'configured_provider_key_present')
            self.assertNotIn('sk-test-super-secret-123456', json.dumps(probe, ensure_ascii=False))
            self.assertIn('quota', probe); self.assertIn('service', probe)
        with patch.dict(os.environ, {'HC_AI_API_KEY': '', 'DEEPSEEK_API_KEY': '', 'HC_AI_MOCK': '1'}):
            st, probe = self.req('POST', '/api/admin/ai/probe', 'owner', {})
            self.assertEqual(st, 200)
            self.assertEqual(probe['mode'], 'mock'); self.assertFalse(probe['key_configured'])
        with patch.dict(os.environ, {'HC_AI_API_KEY': '', 'DEEPSEEK_API_KEY': '', 'HC_AI_MOCK': '0'}):
            st, probe = self.req('POST', '/api/admin/ai/probe', 'developer', {})
            self.assertEqual(probe['mode'], 'rule_fallback_unconfigured')

    def test_ai_config_controlled_write_key_write_only_and_restart_probe(self):
        import os
        with patch.dict(os.environ, {'HC_AI_API_KEY': '', 'DEEPSEEK_API_KEY': '', 'HC_AI_MODEL': '', 'HC_AI_MODEL_SLUG': '', 'HC_AI_MOCK': '0', 'HC_AI_ALLOWED_BASE_HOSTS': ''}):
            body = {'provider': 'api', 'base_url': 'https://api.deepseek.com/chat/completions', 'model': 'deepseek-v4.1-flash-1214', 'api_key': 'sk-live-secret-ABCDEF1234567890'}
            for role in ('user', 'support', 'admin'):
                self.assertEqual(self.req('POST', '/api/admin/ai/config', role, body)[0], 403, role)
            self.assertEqual(self.req('POST', '/api/admin/ai/config', None, body)[0], 401)
            # base_url 安全边界负测：非白名单域名/私网或回环 IP/非 HTTPS/带凭据/查询参数(重定向)/非白名单路径/非 443 端口 一律 400
            bad_urls = [
                'http://api.deepseek.com/chat/completions',
                'http://evil.example.com/v1',
                'https://api.example.com/v1/chat/completions',
                'https://evil.example.com/chat/completions',
                'https://api.deepseek.com.evil.com/chat/completions',
                'https://127.0.0.1/v1/chat/completions',
                'https://10.0.0.1/v1/chat/completions',
                'https://172.16.0.1/v1/chat/completions',
                'https://192.168.1.10/v1/chat/completions',
                'https://169.254.169.254/latest/meta-data',
                'https://[::1]/v1/chat/completions',
                'https://user:pass@api.deepseek.com/chat/completions',
                'https://api.deepseek.com/chat/completions?redirect=http://evil.example.com',
                'https://api.deepseek.com/redirect?url=http://evil.example.com',
                'https://api.deepseek.com:8443/chat/completions',
                'https://api.deepseek.com/chat/completions/',
                'https://api.deepseek.com/v1/chat/completions?next=https://evil.example.com',
                'https://attacker.invalid/v1/chat/completions',
                'https://[fd00::1]/v1/chat/completions',
                'https://127.0.0.1:8443/v1/chat/completions',
                'https://[::1]:8443/v1/chat/completions',
                'http://127.0.0.1:11434/v1/chat/completions',
                'https://httpbin.org/redirect-to?url=http://evil.example.com',
                'https://bit.ly/3AbCdEf',
                'https://localhost:8443/v1/chat/completions',
                'https://localhost/v1/chat/completions',
            ]
            for bad in bad_urls:
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': bad})[0], 400, bad)
            # 服务器级 HC_AI_ALLOWED_BASE_HOSTS 精确主机名白名单正/负测（通配符/IP/本地名不生效）
            with patch.dict(os.environ, {'HC_AI_ALLOWED_BASE_HOSTS': 'api.example.com, *.evil.com, 10.0.0.1, localhost'}):
                st, env_allowed = self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': 'https://api.example.com/v1/chat/completions'})
                self.assertEqual(st, 200, env_allowed)
                self.assertEqual(env_allowed['base_url'], 'https://api.example.com/v1/chat/completions')
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': 'https://evil.com/v1/chat/completions'})[0], 400)
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': 'https://x.evil.com/v1/chat/completions'})[0], 400)
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': 'https://10.0.0.1/v1/chat/completions'})[0], 400)
            with patch.dict(os.environ, {'HC_AI_ALLOWED_BASE_HOSTS': '*'}):
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': 'https://api.example.com/v1/chat/completions'})[0], 400)
            # 校验：未知 provider、非法 model、空 body 均应 400
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'provider': 'unknown'})[0], 400)
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'model': 'bad model!'})[0], 400)
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {})[0], 400)
            # 官方兼容端点白名单正测：/v1/chat/completions 允许
            st, v1conf = self.req('POST', '/api/admin/ai/config', 'developer', {'base_url': 'https://api.deepseek.com/v1/chat/completions'})
            self.assertEqual(st, 200, v1conf)
            self.assertEqual(v1conf['base_url'], 'https://api.deepseek.com/v1/chat/completions')
            # 本地 mock 回环正测（仅显式 provider=mock 且 http 回环；https 回环/外部仍拒绝）
            st, mock_lb = self.req('POST', '/api/admin/ai/config', 'developer', {'provider': 'mock', 'base_url': 'http://127.0.0.1:11434/v1/chat/completions'})
            self.assertEqual(st, 200, mock_lb)
            self.assertEqual(mock_lb['base_url'], 'http://127.0.0.1:11434/v1/chat/completions')
            self.assertTrue(mock_lb['mock_mode'])
            st, mock_lb2 = self.req('POST', '/api/admin/ai/config', 'developer', {'provider': 'mock', 'base_url': 'http://localhost:11434'})
            self.assertEqual(st, 200, mock_lb2)
            self.assertEqual(mock_lb2['base_url'], 'http://localhost:11434')
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'provider': 'mock', 'base_url': 'https://localhost:8443/v1/chat/completions'})[0], 400)
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'provider': 'mock', 'base_url': 'http://127.0.0.1.evil.com/v1/chat/completions'})[0], 400)
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'provider': 'mock', 'base_url': 'http://10.0.0.1:11434/v1/chat/completions'})[0], 400)
            # 默认 slug 必须显式标注为可配置占位 placeholder-default
            st, conf0 = self.req('GET', '/api/admin/ai', 'developer')
            self.assertEqual(st, 200, conf0)
            self.assertEqual(conf0['model_slug_source'], 'placeholder-default')
            self.assertTrue(conf0['model_slug_placeholder'])
            self.assertFalse(conf0['model_slug_verified'])
            self.assertTrue(conf0['api_key_write_only'])
            # developer 受控写入 provider/base_url/model/api_key：
            # 凭据引用方案：明文 api_key 仅保存在当前进程内存，绝不写盘
            st, out = self.req('POST', '/api/admin/ai/config', 'developer', body)
            self.assertEqual(st, 200, out)
            self.assertNotIn(body['api_key'], json.dumps(out, ensure_ascii=False))
            self.assertTrue(out['key_configured'])
            self.assertEqual(out['api_key_masked'], '****')
            self.assertEqual(out['api_key_storage'], 'memory')
            self.assertFalse(out['api_key_persisted'])
            self.assertTrue(out['runtime_config_active'])
            self.assertEqual(out['model_slug_source'], 'placeholder-default')
            self.assertEqual(out['base_url'], body['base_url'])
            # GET 不回显明文，固定掩码不含任何前后缀
            st, got = self.req('GET', '/api/admin/ai', 'owner')
            self.assertEqual(st, 200)
            self.assertNotIn(body['api_key'], json.dumps(got, ensure_ascii=False))
            self.assertEqual(got['api_key_masked'], '****')
            self.assertEqual(got['api_key_storage'], 'memory')
            self.assertEqual(got['provider'], 'api')
            self.assertEqual(got['base_url'], body['base_url'])
            # 磁盘文件：不存在明文 api_key、不存在原密钥字节，仅非敏感配置
            cfg_path = self.m._ai_runtime_path()
            self.assertTrue(cfg_path.exists())
            self.assertNotIn(str(ROOT.resolve()).lower(), str(cfg_path.resolve()).lower())
            if os.name == 'posix':
                self.assertEqual(cfg_path.stat().st_mode & 0o777, 0o600)
            cfg_raw = cfg_path.read_bytes()
            self.assertNotIn(body['api_key'].encode('utf-8'), cfg_raw)
            cfg_json = json.loads(cfg_raw.decode('utf-8'))
            self.assertNotIn('api_key', cfg_json)
            self.assertEqual(cfg_json.get('model'), 'deepseek-v4.1-flash-1214')
            # 审计 / 业务库 settings / ai_settings 均无明文
            with self.m.tx() as c:
                audit_text = ' '.join((r['reason'] or '') for r in c.execute("SELECT reason FROM audit WHERE type='ai_config'").fetchall())
                settings_text = json.dumps([dict(r) for r in c.execute('SELECT * FROM settings').fetchall()], ensure_ascii=False, default=str)
                ai_settings_text = json.dumps([dict(r) for r in c.execute('SELECT * FROM ai_settings').fetchall()], ensure_ascii=False, default=str)
            self.assertNotIn(body['api_key'], audit_text)
            self.assertIn('仅写入当前进程内存', audit_text)
            self.assertNotIn(body['api_key'], settings_text)
            self.assertNotIn(body['api_key'], ai_settings_text)
            # 密钥轮换正测（直接写入仅内存）：新 Key 立即替换旧 Key，磁盘/审计/响应仍无明文
            rotated = 'sk-live-secret-ROTATED-9999'
            st, out_rot = self.req('POST', '/api/admin/ai/config', 'developer', {'api_key': rotated})
            self.assertEqual(st, 200, out_rot)
            self.assertEqual(out_rot['api_key_masked'], '****')
            self.assertEqual(out_rot['api_key_storage'], 'memory')
            self.assertEqual(self.m._ai_effective()['key'], rotated)
            self.assertNotIn(rotated, json.dumps(out_rot, ensure_ascii=False))
            self.assertNotIn(rotated.encode('utf-8'), cfg_path.read_bytes())
            self.assertNotIn(body['api_key'].encode('utf-8'), cfg_path.read_bytes())
            with self.m.tx() as c:
                audit_text_rot = ' '.join((r['reason'] or '') for r in c.execute("SELECT reason FROM audit WHERE type='ai_config'").fetchall())
            self.assertNotIn(rotated, audit_text_rot)
            # 轮换负测：非法 Key（过短）400、未授权 admin 403，且原 Key 状态不被破坏
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'api_key': 'x'})[0], 400)
            self.assertEqual(self.req('POST', '/api/admin/ai/config', 'admin', {'api_key': 'sk-hijack-secret-0000'})[0], 403)
            self.assertEqual(self.m._ai_effective()['key'], rotated)
            self.assertEqual(self.req('GET', '/api/admin/ai', 'developer')[1]['api_key_masked'], '****')
            # 健康探测不回显密钥，配置生效且明确提示内存态不落盘
            st, probe = self.req('POST', '/api/admin/ai/probe', 'developer', {})
            self.assertEqual(st, 200, probe)
            self.assertNotIn(body['api_key'], json.dumps(probe, ensure_ascii=False))
            self.assertEqual(probe['base_url'], body['base_url'])
            self.assertEqual(probe['provider'], 'api')
            self.assertEqual(probe['model_slug_source'], 'placeholder-default')
            self.assertFalse(probe['model_slug_verified'])
            self.assertTrue(probe['key_configured'])
            self.assertEqual(probe['api_key_storage'], 'memory')
            self.assertFalse(probe['api_key_persisted'])
            self.assertEqual(probe['mode'], 'configured_provider_key_present')
            self.assertIn('未写入磁盘', probe['detail'])
            # 仅更新 model，内存 key 保持；非占位 slug 仅标为 configurable，不假称已核实
            st, out2 = self.req('POST', '/api/admin/ai/config', 'owner', {'model': 'deepseek-chat'})
            self.assertEqual(st, 200, out2)
            self.assertEqual(out2['model'], 'deepseek-chat')
            self.assertEqual(out2['model_slug_source'], 'configurable')
            self.assertFalse(out2['model_slug_placeholder'])
            self.assertFalse(out2['model_slug_verified'])
            self.assertIn('未经核实不宣称已核实', out2['model_slug_note'])
            self.assertEqual(out2['model_display'], 'deepseek-chat')
            self.assertTrue(out2['key_configured'])
            # 模拟进程重启：内存 key 不持久（新 Market 实例不再有 key），非敏感配置仍在
            m2 = Market(self.tmp.name, trial=True)
            conf_after = m2.ai_admin_get(self.owner)
            self.assertEqual(conf_after['model'], 'deepseek-chat')
            self.assertEqual(conf_after['base_url'], body['base_url'])
            self.assertFalse(conf_after['key_configured'])
            self.assertEqual(conf_after['api_key_masked'], '')
            self.assertEqual(conf_after['api_key_storage'], 'none')
            # 凭据引用持久化：api_key_env 只保存环境变量名（允许清单），磁盘无任何密钥明文
            env_secret = 'sk-env-ref-secret-ENVREF99'
            with patch.dict(os.environ, {'HC_AI_API_KEY': env_secret}):
                st, out_ref = self.req('POST', '/api/admin/ai/config', 'developer', {'api_key_env': 'HC_AI_API_KEY'})
                self.assertEqual(st, 200, out_ref)
                self.assertTrue(out_ref['key_configured'])
                self.assertEqual(out_ref['api_key_masked'], '****')
                self.assertEqual(out_ref['api_key_env'], 'HC_AI_API_KEY')
                self.assertEqual(out_ref['api_key_storage'], 'env-ref')
                self.assertTrue(out_ref['api_key_persisted'])
                self.assertNotIn(env_secret, json.dumps(out_ref, ensure_ascii=False))
                cfg_raw2 = cfg_path.read_bytes()
                self.assertNotIn(env_secret.encode('utf-8'), cfg_raw2)
                self.assertNotIn(body['api_key'].encode('utf-8'), cfg_raw2)
                self.assertNotIn('"api_key"', cfg_raw2.decode('utf-8'))
                self.assertIn('"api_key_env"', cfg_raw2.decode('utf-8'))
                with self.m.tx() as c:
                    audit_text2 = ' '.join((r['reason'] or '') for r in c.execute("SELECT reason FROM audit WHERE type='ai_config'").fetchall())
                self.assertNotIn(env_secret, audit_text2)
                self.assertNotIn(body['api_key'], audit_text2)
                self.assertIn('api_key_env=HC_AI_API_KEY', audit_text2)
                # 拒绝非白名单环境变量引用（含别名 api_key_ref）/ 明文与引用混用
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'api_key_env': 'PATH'})[0], 400)
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'api_key_ref': 'PATH'})[0], 400)
                self.assertEqual(self.req('POST', '/api/admin/ai/config', 'developer', {'api_key': 'sk-other-secret-1234', 'api_key_env': 'HC_AI_API_KEY'})[0], 400)
                # 引用密钥轮换正测：同一 api_key_env 引用，环境变量值变化后立即生效，响应/磁盘仍无明文
                env_secret2 = 'sk-env-ref-secret-ROTATED-2222'
                with patch.dict(os.environ, {'HC_AI_API_KEY': env_secret2}):
                    st, got_env_rot = self.req('GET', '/api/admin/ai', 'developer')
                    self.assertEqual(st, 200, got_env_rot)
                    self.assertTrue(got_env_rot['key_configured'])
                    self.assertEqual(got_env_rot['api_key_masked'], '****')
                    self.assertEqual(got_env_rot['api_key_env'], 'HC_AI_API_KEY')
                    self.assertEqual(self.m._ai_effective()['key'], env_secret2)
                    self.assertNotIn(env_secret2, json.dumps(got_env_rot, ensure_ascii=False))
                    self.assertNotIn(env_secret2.encode('utf-8'), cfg_path.read_bytes())
                # 引用缺失负测：指针存在但环境变量为空时 key_configured=false，掩码空，不回落遗留明文
                with patch.dict(os.environ, {'HC_AI_API_KEY': '', 'DEEPSEEK_API_KEY': ''}):
                    st, got_env_missing = self.req('GET', '/api/admin/ai', 'developer')
                    self.assertEqual(st, 200, got_env_missing)
                    self.assertFalse(got_env_missing['key_configured'])
                    self.assertEqual(got_env_missing['api_key_masked'], '')
                    self.assertEqual(got_env_missing['api_key_storage'], 'env-ref')
                    self.assertNotIn(env_secret, json.dumps(got_env_missing, ensure_ascii=False))
                # 重启模拟：同数据目录新 Market 实例通过凭据引用从环境变量取得密钥（无明文落盘），掩码固定 ****
                m3 = Market(self.tmp.name, trial=True)
                conf3 = m3.ai_admin_get(self.owner)
                self.assertEqual(conf3['model'], 'deepseek-chat')
                self.assertTrue(conf3['key_configured'])
                self.assertEqual(conf3['api_key_masked'], '****')
                self.assertEqual(conf3['api_key_env'], 'HC_AI_API_KEY')
                self.assertEqual(conf3['api_key_storage'], 'env-ref')
                self.assertNotIn(env_secret, json.dumps(conf3, ensure_ascii=False))
                st, probe3 = self.req('POST', '/api/admin/ai/probe', 'owner', {})
                self.assertEqual(st, 200, probe3)
                self.assertEqual(probe3['mode'], 'configured_provider_key_present')
                self.assertNotIn(env_secret, json.dumps(probe3, ensure_ascii=False))
                self.assertEqual(probe3['api_key_storage'], 'env-ref')
            # 仅写不读：清除密钥（含引用）后回显为空，再次 GET 不复活
            st, out3 = self.req('POST', '/api/admin/ai/config', 'developer', {'clear_api_key': True})
            self.assertEqual(st, 200, out3)
            self.assertFalse(out3['key_configured'])
            self.assertEqual(out3['api_key_masked'], '')
            self.assertEqual(out3['api_key_env'], '')
            self.assertEqual(out3['api_key_storage'], 'none')
            # 旧版/意外明文 api_key 字段：读取时忽略并清洗，不声明已配置，不回显不落盘
            legacy_secret = 'sk-legacy-plaintext-LEGACY77'
            cfg_path.write_text(json.dumps({'provider': 'api', 'base_url': body['base_url'], 'model': 'deepseek-chat', 'api_key': legacy_secret}), encoding='utf-8')
            st, legacy = self.req('GET', '/api/admin/ai', 'developer')
            self.assertEqual(st, 200, legacy)
            self.assertNotIn(legacy_secret, json.dumps(legacy, ensure_ascii=False))
            self.assertFalse(legacy['key_configured'])
            self.assertEqual(legacy['api_key_masked'], '')
            self.assertNotIn(legacy_secret, cfg_path.read_text(encoding='utf-8'))
            self.assertNotIn('"api_key"', cfg_path.read_text(encoding='utf-8'))
            # 配置文件被篡改安全边界：非白名单 api_key_env（如 PATH）与非白名单 base_url 一律忽略，不当作已配置密钥/不用于外发
            cfg_path.write_text(json.dumps({'provider': 'api', 'base_url': 'https://evil.example.com/v1/chat/completions', 'model': 'deepseek-chat', 'api_key_env': 'PATH'}), encoding='utf-8')
            st, tampered = self.req('GET', '/api/admin/ai', 'developer')
            self.assertEqual(st, 200, tampered)
            self.assertFalse(tampered['key_configured'])
            self.assertEqual(tampered['api_key_masked'], '')
            self.assertEqual(tampered['api_key_env'], '')
            self.assertEqual(tampered['base_url'], 'https://api.deepseek.com/chat/completions')
            self.assertEqual(self.m._ai_effective()['key'], '')
            # 旧开关/额度接口仍可用，并兼容在同一 POST 中同时提交受控模型配置
            st, upd = self.req('POST', '/api/admin/ai', 'developer', {'enabled': True, 'daily_limit': 40, 'staff_daily_limit': 120, 'provider': 'mock', 'base_url': '', 'model': 'deepseek-chat'})
            self.assertEqual(st, 200, upd)
            self.assertEqual(upd['settings']['daily_limit'], 40)
            self.assertEqual(upd['provider'], 'mock')
            self.assertTrue(upd['mock_mode'])
            self.assertEqual(upd['model'], 'deepseek-chat')


if __name__ == '__main__':
    unittest.main()
