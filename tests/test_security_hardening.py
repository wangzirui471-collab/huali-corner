"""最高优紧急安全修复、脱敏、审计留痕与数据库异常收口全链路单测。"""
import http.client
import json
import re
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Backend mission'))

from app.core.database import Store
from app.market import Market, DomainError
import server as srv_mod


class SecurityHardeningTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.m = Market(self.tmp.name, trial=True)
        self.owner = self.reg('13800001001', '所有者', 'owner')
        self.dev = self.reg('13800001002', '开发者', 'developer')
        self.admin = self.reg('13800001003', '管理员', 'admin')
        self.sup = self.reg('13800001004', '值班客服', 'support')
        self.user = self.reg('13800001005', '普通同学', 'user')

        self.tokens = {
            'owner': self.m.login_password('13800001001', 'Passw0rd!123')['token'],
            'developer': self.m.login_password('13800001002', 'Passw0rd!123')['token'],
            'admin': self.m.login_password('13800001003', 'Passw0rd!123')['token'],
            'support': self.m.login_password('13800001004', 'Passw0rd!123')['token'],
            'user': self.m.login_password('13800001005', 'Passw0rd!123')['token'],
        }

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

    def http_req(self, method, path, role=None, body=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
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
        hdrs = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        return resp.status, hdrs, raw

    def test_audit_and_dashboard_privilege_boundaries(self):
        """操作审计与经营大屏仅限 admin/developer/owner 访问，客服与普通用户全部 403，未登录 401。"""
        admin_only_gets = [
            '/api/audit',
            '/api/audit/export',
            '/api/admin/dashboard',
            '/api/admin/export-report?type=summary',
            '/api/admin/staff',
            '/api/admin/accounts',
        ]
        for path in admin_only_gets:
            with self.subTest(path=path, role='anon'):
                st, _, _ = self.http_req('GET', path, role=None)
                self.assertEqual(st, 401)
            for forbidden_role in ('user', 'support'):
                with self.subTest(path=path, role=forbidden_role):
                    st, _, _ = self.http_req('GET', path, role=forbidden_role)
                    self.assertEqual(st, 403, f'{forbidden_role} 不应越权访问 {path}')
            # Q7 最小权限：业务经营大屏/报表仅 admin/owner；开发者不再默认接触经营数据与资金
            business_report = path in ('/api/admin/dashboard', '/api/admin/export-report?type=summary')
            if business_report:
                with self.subTest(path=path, role='developer'):
                    st, _, _ = self.http_req('GET', path, role='developer')
                    self.assertEqual(st, 403, f'developer 不应访问经营数据 {path}')
            allowed_roles = ('admin', 'owner') if business_report else ('admin', 'developer', 'owner')
            for allowed_role in allowed_roles:
                with self.subTest(path=path, role=allowed_role):
                    st, _, _ = self.http_req('GET', path, role=allowed_role)
                    self.assertEqual(st, 200, f'{allowed_role} 应允许访问 {path}')

        # 客服访问 /api/admin 概览时不应返回审计流水
        st, _, raw = self.http_req('GET', '/api/admin', role='support')
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(raw)['audit'], [])

    def test_phone_default_masked_and_explicit_reveal_audited(self):
        """员工列表与全站账号默认脱敏手机号，显式查看完整手机号须管理员权限且落库敏感查看审计。"""
        phone_re = re.compile(r'(?<!\d)1[3-9]\d{9}(?!\d)')
        for path in ('/api/admin/staff', '/api/admin/accounts'):
            st, _, raw = self.http_req('GET', path, role='admin')
            self.assertEqual(st, 200)
            text = raw.decode('utf-8')
            self.assertIsNone(phone_re.search(text), f'{path} 不得泄露 11 位明文手机号：{text}')
            rows = json.loads(text)
            self.assertTrue(rows)
            self.assertTrue(all(r.get('phone_masked') is True for r in rows))
            self.assertTrue(all('****' in r['phone'] for r in rows))

        # 客服与普通用户严禁调用显式查看完整手机号接口
        for bad_role in ('user', 'support'):
            st, _, _ = self.http_req('POST', '/api/admin/account/phone', role=bad_role, body={'id': self.user, 'reason': '试图越权'})
            self.assertEqual(st, 403)

        # 管理员显式查看完整手机号并校验审计落库（审计理由本身不存明文手机号）
        st, _, raw = self.http_req('POST', '/api/admin/account/phone', role='admin', body={'id': self.user, 'reason': '处理交易争议核实联系'})
        self.assertEqual(st, 200)
        res = json.loads(raw)
        self.assertEqual(res['phone'], '13800001005')
        self.assertEqual(res['masked_phone'], '138****1005')
        self.assertTrue(res['audited'])

        logs = self.m.audit_log(self.admin, kind='sensitive_phone_view', limit=20)
        self.assertEqual(len(logs), 1)
        self.assertEqual(logs[0]['actor'], self.admin)
        self.assertEqual(logs[0]['target'], self.user)
        self.assertIn('138****1005', logs[0]['reason'])
        self.assertNotIn('13800001005', logs[0]['reason'])

    def test_report_and_audit_export_headers_formula_and_pii_redaction(self):
        """导出报表与审计 CSV 具备下载头与禁止缓存头，转义公式注入、脱敏手机号/邮箱并写入审计。"""
        with self.m.tx() as c:
            c.execute("UPDATE users SET college=? WHERE id=?", ("=cmd|' /C calc'!A0", self.user))
            c.execute("UPDATE users SET nickname=? WHERE id=?", ("\t+SUM(1,2)", self.sup))
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (self.admin, self.user, 'credit', '\t=1+1 联系 13800001005 或 ops@example.com', time.time()),
            )

        for kind in ('summary', 'orders', 'colleges', 'staff'):
            st, hdrs, raw = self.http_req('GET', f'/api/admin/export-report?type={kind}', role='admin')
            self.assertEqual(st, 200)
            self.assertIn('attachment;', hdrs.get('content-disposition', ''))
            self.assertIn('no-store', hdrs.get('cache-control', ''))
            text = raw.decode('utf-8-sig')
            self.assertNotRegex(text, r'(?<!\d)1[3-9]\d{9}(?!\d)')
            if kind == 'colleges':
                self.assertIn("'=cmd|", text)
            if kind == 'staff':
                self.assertIn("'\t+SUM(1,2)", text)

        st, hdrs, raw = self.http_req('GET', '/api/audit/export', role='admin')
        self.assertEqual(st, 200)
        self.assertIn('attachment;', hdrs.get('content-disposition', ''))
        self.assertIn('no-store', hdrs.get('cache-control', ''))
        audit_text = raw.decode('utf-8-sig')
        self.assertIn("'\t=1+1", audit_text)
        self.assertNotIn('13800001005', audit_text)
        self.assertIn('138****1005', audit_text)
        self.assertNotIn('ops@example.com', audit_text)
        self.assertIn('op***@example.com', audit_text)

        export_logs = [a['type'] for a in self.m.audit_log(self.admin, limit=50)]
        self.assertIn('ops_report_export', export_logs)
        self.assertIn('audit_export', export_logs)

    def test_ops_write_endpoints_audit_and_masking(self):
        """运维巡检告警测试脱敏、数据备份、清理、排期与热词清理全部落审计，越权拦截。"""
        # 越权：普通用户与客服不能触发运维巡检、清理、备份
        for path in ('/api/admin/ops-alert-test', '/api/admin/ops-cleanup', '/api/backup'):
            for role in ('user', 'support'):
                st, _, _ = self.http_req('POST', path, role=role, body={})
                self.assertEqual(st, 403, f'{role} 不应调用 {path}')

        with patch.dict('os.environ', {'HUALI_ALERT_EMAIL': 'ops-secret@example.com'}):
            # Q7：系统运维/备份属开发者/所有者，admin 不再受理系统配置
            st, _, raw = self.http_req('POST', '/api/admin/ops-alert-test', role='developer', body={})
            self.assertEqual(st, 200)
            res = json.loads(raw)
            self.assertNotIn('ops-secret@example.com', json.dumps(res, ensure_ascii=False))
            self.assertEqual(res['target'], 'op***@example.com')

        st, _, raw = self.http_req('POST', '/api/admin/ops-cleanup', role='developer', body={})
        self.assertEqual(st, 200)
        self.assertIn('skipped_files', json.loads(raw))

        st, _, _ = self.http_req('POST', '/api/backup', role='developer', body={})
        self.assertEqual(st, 200)

        st, _, _ = self.http_req('POST', '/api/admin/campaign/schedules', role='admin', body={'schedules': [{'name': '春季书展', 'title': '开学书展', 'enabled': True}]})
        self.assertEqual(st, 200)

        st, _, _ = self.http_req('POST', '/api/admin/search-gaps/clear', role='admin', body={'keyword': '线代'})
        self.assertEqual(st, 200)

        logs = self.m.audit_log(self.admin, limit=50)
        types = {a['type'] for a in logs}
        for required in ('ops_alert_test', 'ops_cleanup', 'ops_backup', 'campaign_schedule_update', 'search_gap_clear'):
            self.assertIn(required, types)
        alert_log = next(a for a in logs if a['type'] == 'ops_alert_test')
        self.assertNotIn('ops-secret@example.com', alert_log['reason'])
        self.assertIn('op***@example.com', alert_log['reason'])

    def test_mysql_column_migration_error_handling(self):
        """database.py 补列仅跳过已存在列或错误码 1060，权限错误 1142 与断连 2006 必须抛出。"""
        class FakeErr(Exception):
            pass

        class FakeCursor:
            def __init__(self, exists=False, err=None):
                self.exists = exists
                self.err = err
                self.altered = False

            def execute(self, sql, args=()):
                if 'INFORMATION_SCHEMA.COLUMNS' in sql:
                    return self
                if self.err is not None:
                    raise self.err
                self.altered = True
                return self

            def fetchone(self):
                return (1,) if self.exists else None

        # 已存在列不执行 ALTER
        c_exist = FakeCursor(exists=True)
        self.assertFalse(Store._ensure_mysql_column(c_exist, 'users', 'grade', 'ALTER TABLE users ADD COLUMN grade VARCHAR(16)'))
        self.assertFalse(c_exist.altered)

        # 并发冲突 1060 允许优雅跳过
        c_dup = FakeCursor(exists=False, err=FakeErr(1060, "Duplicate column name 'grade'"))
        self.assertFalse(Store._ensure_mysql_column(c_dup, 'users', 'grade', 'ALTER TABLE users ADD COLUMN grade VARCHAR(16)'))

        # 权限不足 1142 与连接断开 2006 绝不能静默吞掉
        for code, msg in ((1142, 'ALTER command denied'), (2006, 'MySQL server has gone away')):
            c_fail = FakeCursor(exists=False, err=FakeErr(code, msg))
            with self.assertRaises(FakeErr):
                Store._ensure_mysql_column(c_fail, 'users', 'grade', 'ALTER TABLE users ADD COLUMN grade VARCHAR(16)')


    def test_staff_role_hierarchy_blocks_peer_and_owner_management(self):
        """管理员/开发者不得停用、重置或强制下线同级与上级，owner 一律受保护；保留审计与正向用例。"""
        admin2 = self.reg('13800001006', '管理员二号', 'admin')
        self.tokens['admin2'] = self.m.login_password('13800001006', 'Passw0rd!123')['token']
        dev2 = self.reg('13800001007', '开发者二号', 'developer')
        self.tokens['dev2'] = self.m.login_password('13800001007', 'Passw0rd!123')['token']

        # 反向：admin 不能操作 developer / owner / 同级 admin2；developer 不能操作 owner / 同级 dev2
        forbidden = (
            ('admin', (self.dev, self.owner, admin2)),
            ('developer', (self.owner, dev2)),
        )
        for actor, targets in forbidden:
            for target in targets:
                with self.subTest(actor=actor, target=target, action='reset'):
                    st, _, _ = self.http_req('POST', '/api/admin/staff/password', role=actor, body={'id': target})
                    self.assertEqual(st, 403)
                with self.subTest(actor=actor, target=target, action='status'):
                    st, _, _ = self.http_req('POST', '/api/admin/staff/status', role=actor, body={'id': target, 'status': 'disabled'})
                    self.assertEqual(st, 403)
                with self.subTest(actor=actor, target=target, action='revoke'):
                    st, _, _ = self.http_req('POST', '/api/admin/session/revoke', role=actor, body={'id': target})
                    self.assertEqual(st, 403)

        # 目标账号与会话未被改动：owner/developer/admin2 原密码仍可登录、原令牌仍有效
        for phone, token_key in (('13800001001', 'owner'), ('13800001002', 'developer'), ('13800001006', 'admin2')):
            self.m.login_password(phone, 'Passw0rd!123')
            self.assertTrue(self.m.user(self.tokens[token_key]))
        self.assertEqual(self.m.row('SELECT status FROM users WHERE id=?', (self.dev,))['status'], 'active')
        self.assertEqual(self.m.row('SELECT status FROM users WHERE id=?', (self.owner,))['status'], 'active')

        # 正向：support 可强制下线普通用户；developer 可停用/启用/重置/下线 admin2；owner 可重置 developer（严格低于自己）
        st, _, _ = self.http_req('POST', '/api/admin/session/revoke', role='support', body={'id': self.user})
        self.assertEqual(st, 200)
        st, _, _ = self.http_req('POST', '/api/admin/staff/status', role='developer', body={'id': admin2, 'status': 'disabled'})
        self.assertEqual(st, 200)
        st, _, _ = self.http_req('POST', '/api/admin/staff/status', role='developer', body={'id': admin2, 'status': 'active'})
        self.assertEqual(st, 200)
        st, _, raw = self.http_req('POST', '/api/admin/staff/password', role='developer', body={'id': admin2})
        self.assertEqual(st, 200)
        self.assertIn('password', json.loads(raw))
        st, _, _ = self.http_req('POST', '/api/admin/session/revoke', role='developer', body={'id': admin2})
        self.assertEqual(st, 200)
        st, _, raw = self.http_req('POST', '/api/admin/staff/password', role='owner', body={'id': self.dev})
        self.assertEqual(st, 200)
        self.assertIn('password', json.loads(raw))

        logs = [a['type'] for a in self.m.audit_log(self.admin, limit=200)]
        for required in ('staff_password_reset', 'staff_disable', 'staff_enable', 'session_revoke'):
            self.assertIn(required, logs)

    def test_developer_cannot_create_owner_account(self):
        """创建账号角色白名单不含 owner；管理员只能建客服；开发者可建管理员/开发者。"""
        for role in ('developer', 'admin', 'owner'):
            phone = {'developer': '13800001009', 'admin': '13800001010', 'owner': '13800001011'}[role]
            st, _, _ = self.http_req('POST', '/api/admin/staff', role=role, body={
                'phone': phone, 'password': 'Passw0rd!123', 'nickname': '越级所有者', 'role': 'owner'})
            self.assertIn(st, (400, 403), f'{role} 不应能创建 owner')
            self.assertIsNone(self.m.row('SELECT id FROM users WHERE phone=?', (phone,)), '被拒的 owner 账号不得落库')

        st, _, raw = self.http_req('POST', '/api/admin/staff', role='developer', body={
            'phone': '13800001012', 'password': 'Passw0rd!123', 'nickname': '新管理员', 'role': 'admin'})
        self.assertEqual(st, 200, raw)
        self.assertEqual(json.loads(raw)['role'], 'admin')
        st, _, raw = self.http_req('POST', '/api/admin/staff', role='developer', body={
            'phone': '13800001013', 'password': 'Passw0rd!123', 'nickname': '新开发者', 'role': 'developer'})
        self.assertEqual(st, 200, raw)
        self.assertEqual(json.loads(raw)['role'], 'developer')
        st, _, _ = self.http_req('POST', '/api/admin/staff', role='admin', body={
            'phone': '13800001014', 'password': 'Passw0rd!123', 'nickname': '越级管理员', 'role': 'admin'})
        self.assertEqual(st, 403)
        st, _, raw = self.http_req('POST', '/api/admin/staff', role='admin', body={
            'phone': '13800001015', 'password': 'Passw0rd!123', 'nickname': '新客服', 'role': 'support'})
        self.assertEqual(st, 200, raw)

    def test_account_search_ignores_phone_and_escapes_wildcards(self):
        """全站账号检索只匹配昵称：手机号子串不再命中（杜绝无审计查询旁路），%/_ 通配符按字面处理。"""
        from urllib.parse import quote
        for q in ('13800001005', '1380000', '%', '_'):
            st, _, raw = self.http_req('GET', '/api/admin/accounts?q=' + quote(q, safe=''), role='admin')
            self.assertEqual(st, 200, raw)
            self.assertEqual(json.loads(raw), [], f'q={q} 不应命中任何账号')
        st, _, raw = self.http_req('GET', '/api/admin/accounts?q=' + quote('普通', safe=''), role='admin')
        self.assertEqual(st, 200, raw)
        rows = json.loads(raw)
        self.assertEqual([r['id'] for r in rows], [self.user])
        self.assertTrue(rows[0]['phone_masked'])
        self.assertIn('****', rows[0]['phone'])
        st, _, raw = self.http_req('GET', '/api/admin/accounts', role='admin')
        all_rows = json.loads(raw)
        self.assertEqual(len(all_rows), 5)
        self.assertTrue(all(r.get('phone_masked') is True and '****' in r['phone'] for r in all_rows))
        # 普通检索不产生敏感查看审计；显式查看仍是唯一带审计的明文出口
        self.assertFalse(any(a['type'] == 'sensitive_phone_view' for a in self.m.audit_log(self.admin, limit=50)))

    def test_admin_analytics_requires_admin_role(self):
        """运营分析接口仅限 admin/owner（Q7 最小权限，开发者不默认看经营数据）；未登录 401，其他角色 403。"""
        st, _, _ = self.http_req('GET', '/api/admin/analytics', role=None)
        self.assertEqual(st, 401)
        for role in ('user', 'support', 'developer'):
            st, _, _ = self.http_req('GET', '/api/admin/analytics', role=role)
            self.assertEqual(st, 403, f'{role} 不应读取运营分析')
        for role in ('admin', 'owner'):
            st, _, raw = self.http_req('GET', '/api/admin/analytics', role=role)
            self.assertEqual(st, 200, raw)
            self.assertIn('overview', json.loads(raw))


if __name__ == '__main__':
    unittest.main()
