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
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                outer.hits += 1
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
            for bad in ('http://192.168.1.10:11434/v1/chat/completions', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5:11434/v1/chat/completions'):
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
