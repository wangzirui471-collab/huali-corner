# -*- coding: utf-8 -*-
"""F-03 出站安全边界测试：AI HTTP 客户端 connect() 内解析并校验全部 IP 后直连已验证 IP，
禁止任意域名/私网/特殊用途 IP/映射地址/混合解析/重定向/凭据外发，防 DNS 重绑定。"""
import http.server
import os
import socket
import sys
import threading
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'ai_service'))
import config
import llm


def _infos(*addrs, port=443):
    out = []
    for addr in addrs:
        if ':' in addr:
            out.append((socket.AF_INET6, socket.SOCK_STREAM, 6, '', (addr, port, 0, 0)))
        else:
            out.append((socket.AF_INET, socket.SOCK_STREAM, 6, '', (addr, port)))
    return out


class _V6HTTPServer(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6


class _Server:
    def __init__(self, status=200, location='', bind_host='127.0.0.1'):
        self.hits = 0
        self.host_header = ''
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                outer.hits += 1
                outer.host_header = self.headers.get('Host', '')
                self.send_response(status)
                if location:
                    self.send_header('Location', location)
                self.send_header('Content-Length', '2')
                self.end_headers()
                self.wfile.write(b'{}')

            def log_message(self, *args):
                pass

        server_cls = _V6HTTPServer if ':' in bind_host else http.server.ThreadingHTTPServer
        self.httpd = server_cls((bind_host, 0), Handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.httpd.shutdown()
        self.httpd.server_close()


class AiOutboundSecurityTests(unittest.TestCase):
    def setUp(self):
        self.env_patch = patch.dict(os.environ, {'HC_AI_ALLOWED_BASE_HOSTS': '', 'HC_AI_CONTROL_FILE': '', 'HUALI_DATA_DIR': ''})
        self.env_patch.start()
        config.reload_runtime()

    def tearDown(self):
        self.env_patch.stop()
        config.reload_runtime()

    def test_disallowed_endpoints_blocked_before_dns_and_network(self):
        bad_urls = [
            'https://evil.example.com/v1/chat/completions',
            'https://10.0.0.1/v1/chat/completions',
            'https://192.168.1.10/v1/chat/completions',
            'https://169.254.169.254/latest/meta-data',
            'https://[fd00::1]/v1/chat/completions',
            'https://127.0.0.1:8443/v1/chat/completions',
            'https://[::1]:8443/v1/chat/completions',
            'http://127.0.0.1:11434/v1/chat/completions',
            'https://httpbin.org/redirect-to?url=http://evil.example.com',
            'https://api.deepseek.com/chat/completions?redirect=x',
            'https://user:pass@api.deepseek.com/chat/completions',
            'http://api.deepseek.com/chat/completions',
        ]
        with patch.object(llm._SAFE_OPENER, 'open', side_effect=AssertionError('不应发起网络请求')) as opener, \
             patch.object(llm.socket, 'getaddrinfo', side_effect=AssertionError('不应解析 DNS')) as dns:
            for url in bad_urls:
                with self.subTest(url=url):
                    with self.assertRaises(llm.EndpointBlocked):
                        llm._post_json(url, {'x': 1}, 2, {'Authorization': 'Bearer secret'}, local=False)
            self.assertEqual(opener.call_count, 0)
            self.assertEqual(dns.call_count, 0)

    def test_connect_resolution_blocks_special_and_mixed_ips_zero_connect(self):
        # 罗旋复验阻断项：CGNAT/阿里云元数据/废弃 6to4 任播 + IPv4-mapped/compatible/NAT64/6to4/Teredo/ORCHID/文档/基准段等
        non_global = [
            '100.64.0.1', '100.100.100.200', '192.88.99.1',
            '::ffff:100.64.0.1', '::ffff:127.0.0.1', '::ffff:169.254.169.254',
            '::100.64.0.1', '::127.0.0.1', '::ffff:0.0.0.0', '::',
            '64:ff9b::100.64.0.1', '64:ff9b::127.0.0.1', '64:ff9b:1::1',
            '2001:db8::1', '2002:6440:0001::1', '2002:5db8:d822::1', '2002:c000:0201::1',
            '2001:0000:4136:e378:8000:63bf:3fff:fdd2', '2001:10::1', '2001:20::1',
            '127.0.0.1', '::1', '0.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.10',
            '169.254.169.254', '192.0.0.1', '192.0.0.9', '192.0.2.1',
            'fd00::1', 'fe80::1', 'fc00::1', '198.18.0.1', '198.51.100.1', '203.0.113.1',
            '224.0.0.1', '240.0.0.1', '255.255.255.255', 'ff02::1', 'ff00::1',
        ]
        public = '93.184.216.34'
        cases = [_infos(addr) for addr in non_global]
        # 公网 + 任一非全局/特殊地址混合解析也必须拒绝
        for addr in ('100.64.0.1', '100.100.100.200', '192.88.99.1', '::ffff:100.64.0.1',
                     '::ffff:127.0.0.1', '127.0.0.1', '2001:db8::1', '2002:c000:0201::1', '::',
                     '192.0.0.1', '198.18.0.0', '198.18.0.1', '203.0.113.1', '224.0.0.1'):
            cases.append(_infos(public, addr))
        for idx, infos in enumerate(cases):
            with self.subTest(case=idx, infos=infos):
                with patch.object(llm.socket, 'getaddrinfo', return_value=infos) as dns, \
                     patch.object(llm, '_connect_pinned', side_effect=AssertionError('不应建立连接')) as connect_mock:
                    with self.assertRaises(llm.EndpointBlocked):
                        llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2,
                                       {'Authorization': 'Bearer secret'})
                    self.assertEqual(dns.call_count, 1)
                    self.assertEqual(connect_mock.call_count, 0)

    def test_whitelisted_public_and_mapped_public_connect_to_validated_ip(self):
        for addr, expected_ip in (('93.184.216.34', '93.184.216.34'),
                                  ('::ffff:93.184.216.34', '93.184.216.34'),
                                  ('2001:4860:4860::8888', '2001:4860:4860::8888')):
            with self.subTest(addr=addr):
                with patch.object(llm.socket, 'getaddrinfo', return_value=_infos(addr)) as dns, \
                     patch.object(llm, '_connect_pinned', side_effect=ConnectionRefusedError('captured')) as connect_mock:
                    with self.assertRaises(Exception):
                        llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2,
                                       {'Authorization': 'Bearer secret'})
                    self.assertEqual(dns.call_count, 1)
                    self.assertEqual(connect_mock.call_count, 1)
                    self.assertEqual(connect_mock.call_args[0][0], expected_ip)
                    self.assertEqual(connect_mock.call_args[0][1], 443)

    def test_official_endpoints_locally_intercepted_positive(self):
        # 官方两端点正测：本地 patch open 拦截，不实际外发；验证静态白名单放行且不在 open 前解析 DNS
        for url in ('https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions'):
            with patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('intercepted-no-network')) as opener, \
                 patch.object(llm.socket, 'getaddrinfo', side_effect=AssertionError('open 前不应解析 DNS')):
                with self.assertRaises(RuntimeError):
                    llm._post_json(url, {'model': 'm', 'messages': []}, 2, {'Authorization': 'Bearer secret'})
                self.assertEqual(opener.call_count, 1, url)
                self.assertFalse(opener.call_args.kwargs.get('local', False), url)

    def test_dns_rebinding_fake_dns_second_resolution_not_used(self):
        # 首次解析公网（校验通过），若二次解析则返回回环/CGNAT元数据；连接必须用首次校验的同一 IP，且只解析一次
        for second in ('127.0.0.1', '100.100.100.200'):
            responses = [_infos('93.184.216.34'), _infos(second)]
            with self.subTest(second=second):
                with patch.object(llm.socket, 'getaddrinfo', side_effect=responses) as dns, \
                     patch.object(llm, '_connect_pinned', side_effect=ConnectionRefusedError('captured')) as connect_mock:
                    with self.assertRaises(Exception):
                        llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2,
                                       {'Authorization': 'Bearer secret'})
                    self.assertEqual(dns.call_count, 1)
                    self.assertEqual(connect_mock.call_count, 1)
                    self.assertEqual(connect_mock.call_args[0][0], '93.184.216.34')
        # 反向：首次解析回环（若被接受则危险），必须直接拒绝且 connect 0 次
        with patch.object(llm.socket, 'getaddrinfo', side_effect=[_infos('127.0.0.1'), _infos('93.184.216.34')]) as dns, \
             patch.object(llm, '_connect_pinned', side_effect=AssertionError('不应建立连接')) as connect_mock:
            with self.assertRaises(llm.EndpointBlocked):
                llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2,
                               {'Authorization': 'Bearer secret'})
            self.assertEqual(dns.call_count, 1)
            self.assertEqual(connect_mock.call_count, 0)

    def test_multi_ip_fallback_to_second_validated_ip_ipv4_only_server(self):
        real_connect = llm._connect_pinned
        attempted = []

        def fake_connect(ip, port, timeout):
            attempted.append((ip, port))
            if ip == '::1':
                raise ConnectionRefusedError('模拟首IP ::1 不可达')
            return real_connect(ip, port, timeout)

        dns_calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            dns_calls.append((host, port))
            if len(dns_calls) > 1:
                raise AssertionError('连接阶段不应二次解析 DNS')
            return _infos('::1', '127.0.0.1', port=port)

        with _Server(status=200) as server:
            with patch.object(llm.socket, 'getaddrinfo', side_effect=fake_getaddrinfo), \
                 patch.object(llm, '_connect_pinned', side_effect=fake_connect):
                data = llm._post_json('http://localhost:%d/v1/chat/completions' % server.port,
                                      {'x': 1}, 2, {'Authorization': 'Bearer local'}, local=True)
            self.assertEqual(data, {})
            self.assertEqual(server.hits, 1)
            self.assertTrue(server.host_header.startswith('localhost:'), server.host_header)
            self.assertEqual(len(dns_calls), 1)
            self.assertEqual([ip for ip, _ in attempted], ['::1', '127.0.0.1'])
            self.assertTrue(all(port == server.port for _, port in attempted))

    def test_multi_ip_fallback_to_second_validated_ip_ipv6_server(self):
        real_connect = llm._connect_pinned
        attempted = []

        def fake_connect(ip, port, timeout):
            attempted.append(ip)
            if ip == '127.0.0.1':
                raise ConnectionRefusedError('模拟首IP 127.0.0.1 不可达')
            return real_connect(ip, port, timeout)

        dns_calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            dns_calls.append((host, port))
            if len(dns_calls) > 1:
                raise AssertionError('连接阶段不应二次解析 DNS')
            return _infos('127.0.0.1', '::1', port=port)

        try:
            server = _Server(status=200, bind_host='::1')
        except OSError as exc:
            self.skipTest('IPv6 loopback unavailable: %s' % type(exc).__name__)
        with server:
            with patch.object(llm.socket, 'getaddrinfo', side_effect=fake_getaddrinfo), \
                 patch.object(llm, '_connect_pinned', side_effect=fake_connect):
                data = llm._post_json('http://localhost:%d/v1/chat/completions' % server.port,
                                      {'x': 1}, 2, {'Authorization': 'Bearer local'}, local=True)
            self.assertEqual(data, {})
            self.assertEqual(server.hits, 1)
            self.assertTrue(server.host_header.startswith('localhost:'), server.host_header)
            self.assertEqual(len(dns_calls), 1)
            self.assertEqual(attempted, ['127.0.0.1', '::1'])

    def test_multi_ip_all_fail_then_retry_re_resolves_and_revalidates(self):
        # 同一连接对象连续 connect()：第一次全部已验证 IP 失败；重试必须重新解析+全量校验，混合结果整组拒绝
        conn = llm._PinnedHTTPConnection('api.deepseek.com', 443, timeout=2, local=False)
        attempted = []

        def fail_connect(ip, port, timeout):
            attempted.append((ip, port))
            raise ConnectionRefusedError('unreachable ' + ip)

        responses = [
            _infos('93.184.216.34', '1.1.1.1'),
            _infos('93.184.216.34', '127.0.0.1'),  # 重试 DNS 变化为公网+回环混合 -> 整组拒绝
            _infos('93.184.216.34', '1.1.1.1'),   # 再次重试有效公网集合 -> 首个连接成功
        ]
        fake_sock = MagicMock()
        with patch.object(llm.socket, 'getaddrinfo', side_effect=responses) as dns, \
             patch.object(llm, '_connect_pinned', side_effect=fail_connect) as connect_mock:
            with self.assertRaises(ConnectionRefusedError):
                conn.connect()
            self.assertEqual(dns.call_count, 1)
            self.assertEqual([ip for ip, _ in attempted], ['93.184.216.34', '1.1.1.1'])
            self.assertEqual(connect_mock.call_count, 2)
            # 重试遇 DNS 变化为公网+回环混合：整组拒绝，不得连接任何 IP
            with self.assertRaises(llm.EndpointBlocked):
                conn.connect()
            self.assertEqual(dns.call_count, 2)
            self.assertEqual(connect_mock.call_count, 2)
            # 再次重试重新解析并全量校验通过，尝试全部已验证 IP 中首个成功
            connect_mock.side_effect = lambda ip, port, timeout: fake_sock
            conn.connect()
            self.assertIs(conn.sock, fake_sock)
            self.assertEqual(dns.call_count, 3)
            self.assertEqual(connect_mock.call_args[0][0], '93.184.216.34')

    def test_connect_retry_revalidates_each_attempt(self):
        fake_sock = MagicMock()
        # API 严格模式：第一次重试解析公网成功；第二次重试解析回环被拒且 connect 0 新调用
        conn = llm._PinnedHTTPConnection('api.deepseek.com', 443, timeout=2, local=False)
        with patch.object(llm.socket, 'getaddrinfo', side_effect=[_infos('93.184.216.34'), _infos('127.0.0.1')]) as dns, \
             patch.object(llm, '_connect_pinned', return_value=fake_sock) as connect_mock:
            conn.connect()
            self.assertIs(conn.sock, fake_sock)
            self.assertEqual(connect_mock.call_count, 1)
            self.assertEqual(connect_mock.call_args[0][0], '93.184.216.34')
            conn.sock = None
            with self.assertRaises(llm.EndpointBlocked):
                conn.connect()
            self.assertEqual(dns.call_count, 2)
            self.assertEqual(connect_mock.call_count, 1)
        # 本地 provider mock 设计：第一次解析回环成功；第二次重试解析公网被拒且不再 connect
        fake_loop = MagicMock()
        local_conn = llm._PinnedHTTPConnection('localhost', 11434, timeout=2, local=True)
        with patch.object(llm.socket, 'getaddrinfo', side_effect=[_infos('127.0.0.1', port=11434),
                                                                  _infos('93.184.216.34', port=11434)]) as dns2, \
             patch.object(llm, '_connect_pinned', return_value=fake_loop) as connect_mock2:
            local_conn.connect()
            self.assertIs(local_conn.sock, fake_loop)
            self.assertEqual(connect_mock2.call_count, 1)
            local_conn.sock = None
            with self.assertRaises(llm.EndpointBlocked):
                local_conn.connect()
            self.assertEqual(dns2.call_count, 2)
            self.assertEqual(connect_mock2.call_count, 1)

    def test_https_pinned_connection_keeps_sni_hostname(self):
        fake_sock = MagicMock()
        fake_ctx = MagicMock()
        fake_ctx.wrap_socket.return_value = MagicMock()
        conn = llm._PinnedHTTPSConnection('api.deepseek.com', 443, timeout=2, context=fake_ctx, local=False)
        with patch.object(llm.socket, 'getaddrinfo', return_value=_infos('93.184.216.34')) as dns, \
             patch.object(llm, '_connect_pinned', return_value=fake_sock) as connect_mock:
            conn.connect()
            self.assertEqual(dns.call_count, 1)
            connect_mock.assert_called_once_with('93.184.216.34', 443, 2)
            fake_ctx.wrap_socket.assert_called_once_with(fake_sock, server_hostname='api.deepseek.com')
        # HTTPS 解析到回环必须拒绝且不建连
        bad_conn = llm._PinnedHTTPSConnection('api.deepseek.com', 443, timeout=2, context=MagicMock(), local=False)
        with patch.object(llm.socket, 'getaddrinfo', return_value=_infos('127.0.0.1')), \
             patch.object(llm, '_connect_pinned', side_effect=AssertionError('不应建连')) as connect_bad:
            with self.assertRaises(llm.EndpointBlocked):
                bad_conn.connect()
            self.assertEqual(connect_bad.call_count, 0)

    def test_pinned_connection_uses_same_ip_and_preserves_host(self):
        calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            calls.append((host, port))
            if len(calls) > 1:
                raise AssertionError('连接阶段不应二次解析 DNS')
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', port))]

        real_connect = llm._connect_pinned
        with _Server(status=200) as server, \
             patch.object(llm.socket, 'getaddrinfo', side_effect=fake_getaddrinfo), \
             patch.object(llm, '_connect_pinned', side_effect=real_connect) as connect_mock:
            data = llm._post_json('http://localhost:%d/v1/chat/completions' % server.port,
                                  {'x': 1}, 2, {'Authorization': 'Bearer local'}, local=True)
            self.assertEqual(data, {})
            self.assertEqual(server.hits, 1)
            self.assertTrue(server.host_header.startswith('localhost:'), server.host_header)
            self.assertEqual(len(calls), 1)
            self.assertEqual(connect_mock.call_count, 1)
            self.assertEqual(connect_mock.call_args[0][0], '127.0.0.1')
            self.assertEqual(connect_mock.call_args[0][1], server.port)

    def test_whitelisted_public_host_and_env_host_pass_static_validation(self):
        with patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('stop-after-validation')) as opener, \
             patch.object(llm.socket, 'getaddrinfo', side_effect=AssertionError('静态校验阶段不应解析 DNS')):
            with self.assertRaises(RuntimeError):
                llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2)
            self.assertEqual(opener.call_count, 1)
            with patch.dict(os.environ, {'HC_AI_ALLOWED_BASE_HOSTS': 'api.example.com,*'}):
                with self.assertRaises(RuntimeError):
                    llm._post_json('https://api.example.com/v1/chat/completions', {'x': 1}, 2)
                self.assertEqual(opener.call_count, 2)
                # 通配符不生效，其他域名静态即拒且 0 解析/0 open
                with self.assertRaises(llm.EndpointBlocked):
                    llm._post_json('https://evil.example.org/v1/chat/completions', {'x': 1}, 2)
                self.assertEqual(opener.call_count, 2)

    def test_local_provider_only_loopback_and_no_external_or_link_local(self):
        bad_hosts = ('192.168.1.10', '169.254.169.254', '10.0.0.5', '100.64.0.1',
                     '100.100.100.200', '93.184.216.34', '2001:db8::1')
        for host in bad_hosts:
            url = 'http://[%s]:11434/api/chat' % host if ':' in host else 'http://%s:11434/api/chat' % host
            with self.subTest(host=host):
                with patch.object(llm.socket, 'getaddrinfo', return_value=_infos(host, port=11434)) as dns, \
                     patch.object(llm, '_connect_pinned', side_effect=AssertionError('不应建立连接')) as connect_mock:
                    with self.assertRaises(llm.EndpointBlocked):
                        llm._post_json(url, {'x': 1}, 2, local=True)
                    self.assertEqual(dns.call_count, 1)
                    self.assertEqual(connect_mock.call_count, 0)

    def test_backend_local_ai_opener_pins_loopback_and_blocks_redirect_or_non_loopback(self):
        backend_dir = ROOT / 'Backend mission'
        if str(backend_dir) not in sys.path:
            sys.path.insert(0, str(backend_dir))
        from app.support.service import SupportService
        import urllib.request
        opener = SupportService._ai_local_http_opener()
        calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            calls.append((host, port))
            if len(calls) > 1:
                raise AssertionError('主后端本地 AI 客户端连接阶段不应二次解析 DNS')
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', port))]

        with _Server(status=200) as server:
            req = urllib.request.Request('http://localhost:%d/reload' % server.port, method='POST',
                                         data=b'{}', headers={'Content-Type': 'application/json'})
            with patch('socket.getaddrinfo', side_effect=fake_getaddrinfo):
                with opener.open(req, timeout=2) as resp:
                    self.assertEqual(resp.status, 200)
            self.assertEqual(server.hits, 1)
            self.assertTrue(server.host_header.startswith('localhost:'), server.host_header)
            self.assertEqual(len(calls), 1)
        # 非回环解析必须拒绝且不建立连接
        with _Server(status=200) as server:
            req = urllib.request.Request('http://localhost:%d/health' % server.port, method='POST', data=b'{}')
            with patch('socket.getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('100.64.0.1', server.port))]):
                with self.assertRaises(Exception):
                    opener.open(req, timeout=2)
            self.assertEqual(server.hits, 0)
        # 3xx 仍不跟随
        with _Server(status=200) as external:
            with _Server(status=302, location=f'http://127.0.0.1:{external.port}/steal') as main:
                req = urllib.request.Request('http://127.0.0.1:%d/reload' % main.port, method='POST', data=b'{}')
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    opener.open(req, timeout=2)
                self.assertEqual(ctx.exception.code, 302)
                self.assertEqual(main.hits, 1)
                self.assertEqual(external.hits, 0)

    def test_backend_local_ai_opener_multi_ip_fallback_and_mixed_reject(self):
        backend_dir = ROOT / 'Backend mission'
        if str(backend_dir) not in sys.path:
            sys.path.insert(0, str(backend_dir))
        from app.support.service import SupportService
        import urllib.request
        opener = SupportService._ai_local_http_opener()
        # 本地服务仅 IPv4：解析 [::1, 127.0.0.1]，首个 ::1 不可达后第二个已验证回环 IP 成功
        dns_calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            dns_calls.append((host, port))
            if len(dns_calls) > 1:
                raise AssertionError('连接阶段不应二次解析 DNS')
            return _infos('::1', '127.0.0.1', port=port)

        with _Server(status=200) as server:
            req = urllib.request.Request('http://localhost:%d/reload' % server.port, method='POST',
                                         data=b'{}', headers={'Content-Type': 'application/json'})
            with patch('socket.getaddrinfo', side_effect=fake_getaddrinfo):
                with opener.open(req, timeout=2) as resp:
                    self.assertEqual(resp.status, 200)
            self.assertEqual(server.hits, 1)
            self.assertTrue(server.host_header.startswith('localhost:'), server.host_header)
            self.assertEqual(len(dns_calls), 1)
            # 混合回环+非回环解析必须整组拒绝且不发起连接
            mixed_calls = []

            def mixed_getaddrinfo(host, port, *args, **kwargs):
                mixed_calls.append((host, port))
                return _infos('127.0.0.1', '100.64.0.1', port=port)

            req2 = urllib.request.Request('http://localhost:%d/health' % server.port, method='POST', data=b'{}')
            with patch('socket.getaddrinfo', side_effect=mixed_getaddrinfo):
                with self.assertRaises(Exception):
                    opener.open(req2, timeout=2)
            self.assertEqual(len(mixed_calls), 1)
            self.assertEqual(server.hits, 1)
        # 重试时 DNS 变化为公网+回环混合：重新解析后整组拒绝，不再连接
        retry_calls = []
        closed = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        closed.bind(('127.0.0.1', 0))
        closed_port = closed.getsockname()[1]
        closed.close()
        retry_responses = [
            _infos('127.0.0.1', port=closed_port),
            _infos('127.0.0.1', '93.184.216.34', port=closed_port),
        ]

        def retry_getaddrinfo(host, port, *args, **kwargs):
            retry_calls.append((host, port))
            return retry_responses[min(len(retry_calls) - 1, len(retry_responses) - 1)]

        req3 = urllib.request.Request('http://localhost:%d/health' % closed_port, method='POST', data=b'{}')
        with patch('socket.getaddrinfo', side_effect=retry_getaddrinfo):
            with self.assertRaises(Exception):
                opener.open(req3, timeout=1)
            self.assertEqual(len(retry_calls), 1)
            with self.assertRaises(Exception):
                opener.open(req3, timeout=1)
            self.assertEqual(len(retry_calls), 2)

    def test_redirect_is_rejected_and_never_followed(self):
        with _Server(status=200) as external:
            with _Server(status=302, location=f'http://127.0.0.1:{external.port}/steal') as main:
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    llm._post_json(f'http://127.0.0.1:{main.port}/v1/chat/completions', {'x': 1}, 2,
                                   {'Authorization': 'Bearer secret'}, local=True)
                self.assertEqual(ctx.exception.code, 302)
                self.assertEqual(main.hits, 1)
                self.assertEqual(external.hits, 0)


if __name__ == '__main__':
    unittest.main()
