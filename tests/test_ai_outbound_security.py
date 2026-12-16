# -*- coding: utf-8 -*-
"""F-03 出站安全边界测试：AI HTTP 客户端禁止任意域名/私网IP/重定向/凭据外发，DNS 解析 IP 校验与零外发请求。"""
import http.server
import os
import socket
import sys
import threading
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'ai_service'))
import config
import llm


class _Server:
    def __init__(self, status=200, location=''):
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

        self.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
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

    def test_whitelisted_host_dns_private_or_mixed_is_blocked_zero_network(self):
        infos_private = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('10.0.0.5', 443))]
        infos_mixed = [
            (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', 443)),
            (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('192.168.1.10', 443)),
        ]
        for infos in (infos_private, infos_mixed):
            with patch.object(llm.socket, 'getaddrinfo', return_value=infos), \
                 patch.object(llm._SAFE_OPENER, 'open', side_effect=AssertionError('不应发起外发请求')) as opener:
                with self.assertRaises(llm.EndpointBlocked):
                    llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2, {'Authorization': 'Bearer secret'})
                self.assertEqual(opener.call_count, 0)

    def test_special_purpose_and_mapped_ips_blocked_with_zero_open(self):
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
        cases = [[(socket.AF_INET, socket.SOCK_STREAM, 6, '', (addr, 443))] for addr in non_global]
        # 公网 + 任一非全局/特殊地址混合解析也必须拒绝
        cases += [
            [
                (socket.AF_INET, socket.SOCK_STREAM, 6, '', (public, 443)),
                (socket.AF_INET, socket.SOCK_STREAM, 6, '', (addr, 443)),
            ]
            for addr in ('100.64.0.1', '100.100.100.200', '192.88.99.1', '::ffff:100.64.0.1',
                         '::ffff:127.0.0.1', '2001:db8::1', '2002:c000:0201::1', '::',
                         '192.0.0.1', '198.18.0.1', '203.0.113.1', '224.0.0.1')
        ]
        blocked = []
        for infos in cases:
            with patch.object(llm.socket, 'getaddrinfo', return_value=infos), \
                 patch.object(llm._SAFE_OPENER, 'open', side_effect=AssertionError('不应发起外发请求')) as opener:
                with self.assertRaises(llm.EndpointBlocked):
                    llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2,
                                   {'Authorization': 'Bearer secret'})
                self.assertEqual(opener.call_count, 0)
                blocked.append(infos[0][4][0])
        self.assertEqual(len(blocked), len(cases))
        # IPv4-mapped 公网地址归一化为公网后允许到达 open（仅校验逻辑放行，不发起真实请求）
        mapped_public = [(socket.AF_INET6, socket.SOCK_STREAM, 6, '', ('::ffff:93.184.216.34', 443, 0, 0))]
        with patch.object(llm.socket, 'getaddrinfo', return_value=mapped_public), \
             patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('stop-after-validation')) as opener:
            with self.assertRaises(RuntimeError):
                llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2)
            self.assertEqual(opener.call_count, 1)

    def test_whitelisted_public_ipv6_reaches_open(self):
        public_v6 = [(socket.AF_INET6, socket.SOCK_STREAM, 6, '', ('2001:4860:4860::8888', 443, 0, 0))]
        with patch.object(llm.socket, 'getaddrinfo', return_value=public_v6), \
             patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('stop-after-validation')) as opener:
            with self.assertRaises(RuntimeError):
                llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2)
            self.assertEqual(opener.call_count, 1)

    def test_official_endpoints_locally_intercepted_positive(self):
        # 官方两端点正测：DNS 解析公网后进入本地拦截（patch open 不实际外发），且传入同一 pinned_ip
        public = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', 443))]
        for url in ('https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions'):
            with patch.object(llm.socket, 'getaddrinfo', return_value=public), \
                 patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('intercepted-no-network')) as opener:
                with self.assertRaises(RuntimeError):
                    llm._post_json(url, {'model': 'm', 'messages': []}, 2, {'Authorization': 'Bearer secret'})
                self.assertEqual(opener.call_count, 1, url)
                self.assertEqual(opener.call_args.kwargs.get('pinned_ip'), '93.184.216.34', url)

    def test_pinned_connection_uses_same_ip_without_second_dns(self):
        calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            calls.append((host, port))
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', port))]

        with _Server(status=200) as server:
            with patch.object(llm.socket, 'getaddrinfo', side_effect=fake_getaddrinfo):
                data = llm._post_json('http://localhost:%d/v1/chat/completions' % server.port,
                                      {'x': 1}, 2, {'Authorization': 'Bearer local'}, local=True)
            self.assertEqual(data, {})
            self.assertEqual(server.hits, 1)
            self.assertTrue(server.host_header.startswith('localhost:'), server.host_header)
            # 校验时解析 1 次，连接阶段直连已验证 IP，不再解析 DNS
            self.assertEqual(len(calls), 1)

    def test_dns_rebinding_second_resolution_not_used(self):
        # 第一次解析返回公网（校验通过），若连接阶段再次解析则返回回环；必须只解析一次并使用 pinned_ip
        responses = [
            [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', 443))],
            [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', 443))],
        ]
        calls = []

        def fake_getaddrinfo(host, port, *args, **kwargs):
            calls.append(host)
            return responses[min(len(calls) - 1, len(responses) - 1)]

        with patch.object(llm.socket, 'getaddrinfo', side_effect=fake_getaddrinfo), \
             patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('intercepted-no-network')) as opener:
            with self.assertRaises(RuntimeError):
                llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2,
                               {'Authorization': 'Bearer secret'})
            self.assertEqual(len(calls), 1)
            self.assertEqual(opener.call_count, 1)
            self.assertEqual(opener.call_args.kwargs.get('pinned_ip'), '93.184.216.34')

    def test_https_pinned_connection_keeps_sni_hostname(self):
        from unittest.mock import MagicMock
        fake_sock = MagicMock()
        fake_ctx = MagicMock()
        fake_ctx.wrap_socket.return_value = MagicMock()
        conn = llm._PinnedHTTPSConnection('api.deepseek.com', 443, timeout=2, context=fake_ctx,
                                          resolved_ip='93.184.216.34')
        with patch.object(llm, '_connect_pinned', return_value=fake_sock) as connect_mock:
            conn.connect()
        connect_mock.assert_called_once_with('93.184.216.34', 443, 2)
        fake_ctx.wrap_socket.assert_called_once_with(fake_sock, server_hostname='api.deepseek.com')

    def test_whitelisted_public_host_and_env_host_reach_open_after_validation(self):
        public = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', 443))]
        with patch.object(llm.socket, 'getaddrinfo', return_value=public), \
             patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('stop-after-validation')) as opener:
            with self.assertRaises(RuntimeError):
                llm._post_json('https://api.deepseek.com/chat/completions', {'x': 1}, 2)
            self.assertEqual(opener.call_count, 1)
        with patch.dict(os.environ, {'HC_AI_ALLOWED_BASE_HOSTS': 'api.example.com,*'}):
            with patch.object(llm.socket, 'getaddrinfo', return_value=public), \
                 patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('stop-after-validation')) as opener:
                with self.assertRaises(RuntimeError):
                    llm._post_json('https://api.example.com/v1/chat/completions', {'x': 1}, 2)
                self.assertEqual(opener.call_count, 1)
            # 通配符不生效，其他域名仍被拒
            with patch.object(llm.socket, 'getaddrinfo', side_effect=AssertionError('不应解析 DNS')):
                with self.assertRaises(llm.EndpointBlocked):
                    llm._post_json('https://evil.example.org/v1/chat/completions', {'x': 1}, 2)

    def test_local_provider_only_loopback_and_no_external_or_link_local(self):
        with patch.object(llm._SAFE_OPENER, 'open', side_effect=AssertionError('不应发起网络请求')) as opener:
            for bad in ('http://192.168.1.10:11434/v1/chat/completions', 'http://169.254.169.254/latest/meta-data',
                        'http://10.0.0.5:11434/v1/chat/completions', 'http://100.64.0.1:11434/v1/chat/completions',
                        'http://100.100.100.200:11434/v1/chat/completions', 'http://93.184.216.34:11434/v1/chat/completions',
                        'http://[2001:db8::1]:11434/v1/chat/completions'):
                private = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (urllib_parse_host(bad), 11434))]
                with patch.object(llm.socket, 'getaddrinfo', return_value=private):
                    with self.assertRaises(llm.EndpointBlocked):
                        llm._post_json(bad, {'x': 1}, 2, local=True)
            self.assertEqual(opener.call_count, 0)
        # 显式本地回环 http（本地 Ollama/mock）通过校验并到达 open
        loop = [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', 11434))]
        with patch.object(llm.socket, 'getaddrinfo', return_value=loop), \
             patch.object(llm._SAFE_OPENER, 'open', side_effect=RuntimeError('stop-after-validation')) as opener:
            with self.assertRaises(RuntimeError):
                llm._post_json('http://127.0.0.1:11434/api/chat', {'x': 1}, 2, local=True)
            self.assertEqual(opener.call_count, 1)

    def test_redirect_is_rejected_and_never_followed(self):
        with _Server(status=200) as external:
            with _Server(status=302, location=f'http://127.0.0.1:{external.port}/steal') as main:
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    llm._post_json(f'http://127.0.0.1:{main.port}/v1/chat/completions', {'x': 1}, 2,
                                   {'Authorization': 'Bearer secret'}, local=True)
                self.assertEqual(ctx.exception.code, 302)
                self.assertEqual(main.hits, 1)
                self.assertEqual(external.hits, 0)


def urllib_parse_host(url):
    import urllib.parse
    return urllib.parse.urlsplit(url).hostname


if __name__ == '__main__':
    unittest.main()
