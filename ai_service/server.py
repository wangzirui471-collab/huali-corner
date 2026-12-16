"""本地 AI 客服 HTTP 服务（只绑定 127.0.0.1）。

接口：
  GET  /health   -> 索引、模型后端、显存、排队与降级原因
  GET  /models   -> 本机已安装的模型（Ollama）与建议档位
  POST /reply    -> {"question": "..."} 返回 {answer, action, sources, mode, ...}
  POST /reload   -> 重新载入 index.json（改完知识库后不用重启进程）
  POST /warmup   -> 把模型预先加载进显存（也可由启动参数自动执行）

启动：
  python ai_service/server.py
  HC_AI_PROVIDER=ollama python ai_service/server.py   # 本机开源模型
  HC_AI_MOCK=1 python ai_service/server.py            # 没有 GPU/Ollama 时用摘录模式
"""
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import config
import llm
import rag


class Handler(BaseHTTPRequestHandler):
    server_version = 'HualiAI/1.0'

    def _send(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _auth_ok(self):
        if not config.TOKEN:
            return True
        got = self.headers.get('Authorization', '')
        return got == 'Bearer ' + config.TOKEN

    def _read_json(self):
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 64 * 1024:
            return None
        try:
            return json.loads(self.rfile.read(length).decode('utf-8'))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def _history(self, raw):
        """对话历史：只留最近 4 句，并放行闲聊标签（口径与 Worker 端一致）。

        标签是「上一轮属于哪种闲聊」——「嗯」「是啊」这种接话本身判不出情绪，
        不给标签的话第三轮必断，接话会被当成查询失败。
        """
        out = []
        if not isinstance(raw, list):
            return out
        for h in raw[-4:]:
            if not isinstance(h, dict):
                continue
            role = h.get('role')
            content = str(h.get('content') or '').strip()[:300]
            if role not in ('user', 'assistant') or not content:
                continue
            item = {'role': role, 'content': content}
            if role == 'user':
                soc = h.get('social')
                # rag 的 SOCIAL_REPLIES 随旧版「闲聊分类表」一起删了（rag.py 里已经没有了），
                # 但这里还在按老口径做白名单校验——任何带 history 的请求都会
                # AttributeError: module 'rag' has no attribute 'SOCIAL_REPLIES' 把连接掐断，
                # 前端表现就是第二句发不出去（socket hang up）。
                # 用 getattr 兜底：表不存在时一律放行，行为等同「不贴标签」，不再抛异常。
                if soc in getattr(rag, 'SOCIAL_REPLIES', {}):
                    item['social'] = soc
                depth = h.get('depth')
                if isinstance(depth, int) and 0 < depth < 99:
                    item['depth'] = depth
            out.append(item)
        return out

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/health':
            try:
                idx = rag.load_index()
            except Exception as exc:  # noqa: BLE001
                return self._send({'ok': False, 'error': str(exc)}, 503)
            info = llm.status()
            ready = bool(info['ready'])
            return self._send({
                'ok': True,
                'chunks': len(idx.get('chunks') or []),
                'provider': info['provider'],
                'model': info['model'],
                'local': info['local'],
                'embed_model': idx.get('embed_model'),
                'embed_ok': bool(idx.get('embed_ok')),
                'api_configured': bool(config.API_KEY),
                'mode': 'llm' if ready else 'mock',
                'api': True,
                'model_ready': ready,
                'model_loaded': info['loaded'],
                'model_reason': info['reason'],
                'model_hint': info['hint'],
                'vram_gb': info['vram_gb'],
                'suggested_model': info['suggested_model'],
                'concurrency': info['concurrency'],
                'keep_alive': info['keep_alive'],
                'stats': info['stats'],
                'index_created': idx.get('created'),
            })
        if path == '/models':
            info = llm.status()
            return self._send({
                'provider': info['provider'],
                'current': info['model'],
                'installed': info['installed'],
                'suggested': info['suggested_model'],
                'vram_gb': info['vram_gb'],
                'ready': info['ready'],
                'hint': info['hint'],
            })
        return self._send({'error': 'not found'}, 404)

    def do_POST(self):
        if not self._auth_ok():
            return self._send({'error': 'unauthorized'}, 401)
        path = self.path.split('?', 1)[0]
        if path == '/office/tickets/draft':
            # 独立服务只做草稿编排，没有业务数据库或平台写入凭证。
            if not config.TOKEN:
                return self._send({'error': '办公草稿服务必须配置独立 HC_AI_TOKEN'}, 503)
            data = self._read_json()
            if not isinstance(data, dict):
                return self._send({'error': '请求体必须是 JSON'}, 400)
            try:
                from office_agent import draft_tickets, generate_with_provider
                return self._send(draft_tickets(data.get('tickets'), generate_with_provider))
            except ImportError:
                return self._send({'error': '办公编排依赖未安装，请安装 requirements-office.txt'}, 503)
            except ValueError:
                return self._send({'error': '办公工单输入无效'}, 400)
            except Exception:  # noqa: BLE001 - 不把原文、服务凭证或堆栈发给客户端
                return self._send({'error': '办公草稿服务暂不可用'}, 503)
        if path == '/reload':
            runtime = config.reload_runtime()
            rag.reload_index()
            llm.configure()
            return self._send({'ok': True, 'config': runtime})
        if path == '/warmup':
            return self._send(llm.warmup())
        if path == '/describe':
            data = self._read_json()
            if not isinstance(data, dict):
                return self._send({'error': '请求体必须是 JSON'}, 400)
            title = str(data.get('title') or '').strip()
            if not title:
                return self._send({'error': '缺少 title'}, 400)
            try:
                return self._send(rag.describe(
                    title, str(data.get('category') or '')[:20],
                    str(data.get('condition') or '')[:20], str(data.get('extra') or '')[:300]))
            except Exception as exc:  # noqa: BLE001 - 边界处返回可读错误
                return self._send({'error': f'AI 服务内部错误：{type(exc).__name__}'}, 500)
        if path == '/price':
            data = self._read_json()
            if not isinstance(data, dict):
                return self._send({'error': '请求体必须是 JSON'}, 400)
            title = str(data.get('title') or '').strip()
            if not title:
                return self._send({'error': '缺少 title'}, 400)
            raw = data.get('samples')
            samples = [int(p) for p in raw[:60] if str(p).lstrip('-').isdigit()] if isinstance(raw, list) else []
            try:
                return self._send(rag.price(
                    title, str(data.get('category') or '')[:20],
                    str(data.get('condition') or '')[:20],
                    int(data.get('original_price') or 0), samples))
            except Exception as exc:  # noqa: BLE001 - 边界处返回可读错误
                return self._send({'error': f'AI 服务内部错误：{type(exc).__name__}'}, 500)
        if path == '/plan':
            data = self._read_json()
            if not isinstance(data, dict):
                return self._send({'error': '请求体必须是 JSON'}, 400)
            question = str(data.get('question') or '').strip()
            if not question:
                return self._send({'error': '缺少 question'}, 400)
            try:
                return self._send(rag.plan(question, data.get('tools') or [], data.get('history') or []))
            except Exception:  # noqa: BLE001 - 规划失败由后端退回规则路由
                return self._send({'error': '规划服务暂不可用'}, 503)
        if path != '/reply':
            return self._send({'error': 'not found'}, 404)
        data = self._read_json()
        if not isinstance(data, dict):
            return self._send({'error': '请求体必须是 JSON'}, 400)
        question = str(data.get('question') or '').strip()
        if not question:
            return self._send({'error': '缺少 question'}, 400)
        history = self._history(data.get('history'))
        try:
            return self._send(rag.answer(question, history))
        except Exception as exc:  # noqa: BLE001 - 边界处返回可读错误，不抛堆栈
            return self._send({'error': f'AI 服务内部错误：{type(exc).__name__}'}, 500)

    def log_message(self, fmt, *args):
        # 只记状态行，不记问题正文（客户内容不落日志）
        sys.stderr.write('[ai] %s %s\n' % (self.command, self.path.split('?', 1)[0]))


def main():
    if not config.INDEX.exists() and not config.MOCK:
        print('缺少 index.json：请先运行 python ai_service/ingest.py')
        sys.exit(1)
    httpd = ThreadingHTTPServer(('127.0.0.1', config.PORT), Handler)
    print(f'AI 客服已启动：http://127.0.0.1:{config.PORT}')
    print(f'  模型后端：{llm.describe_backend()}')
    st = llm.status()
    if st['ready']:
        print(f'  并发：{st["concurrency"]}（排队上限 {config.QUEUE}）· 常驻 {st["keep_alive"]}')
        if st['provider'] == llm.OLLAMA and config.WARMUP:
            # 先把权重读进显存：否则第一个客户要等 5–15 秒冷加载。
            print('  正在预加载模型（首次约 5–15 秒）…', flush=True)
            warm = llm.warmup()
            print('  预加载完成：%d ms' % warm['ms'] if warm['ok']
                  else '  预加载未成功：%s（服务仍会启动，首次提问会慢一些）' % warm.get('reason'),
                  flush=True)
    else:
        # 模型不可用不是启动失败：检索 + 摘录仍然能用，客服不会因此打不开。
        print('  [注意] %s' % (st['reason'] or '模型不可用'))
        if st['hint']:
            print('          %s' % st['hint'])
        if st['provider'] == llm.OLLAMA and st['suggested_model']:
            print('          本机显存建议档位：%s' % st['suggested_model'])
    print('按 Ctrl+C 停止。')
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止')
    finally:
        httpd.server_close()


if __name__ == '__main__':
    main()
