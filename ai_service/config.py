"""本地 AI 客服的配置。默认外接 DeepSeek API，全部可用环境变量覆盖。"""
import ipaddress
import json
import os
import re
from pathlib import Path

BASE = Path(__file__).resolve().parent
ROOT = BASE.parent


def _int(name, default):
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def _float(name, default):
    try:
        return float(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


# provider: api（外接 DeepSeek）| ollama（本机开源模型）| openai_local（自建 OpenAI
# 兼容端点：llama.cpp / vLLM / LM Studio）| mock（只摘录知识库）
# 别名 local / selfhost 等价于 ollama。详见 docs/AI-LOCAL-MODEL.md。
PROVIDER = os.environ.get('HC_AI_PROVIDER', 'api').strip().lower()

# DeepSeek 官方 OpenAI 兼容接口；模型名 deepseek-flash 即 DeepSeek-V4.1-Flash
API_URL = os.environ.get('HC_AI_API_URL', 'https://api.deepseek.com/chat/completions')
API_KEY = os.environ.get('HC_AI_API_KEY') or os.environ.get('DEEPSEEK_API_KEY', '')
# 主人指定：DeepSeek V4.1 Flash 1214。准确 slug 由 HC_AI_MODEL / HC_AI_MODEL_SLUG 配置；
# 默认仅作占位（待主人/官方确认精确 slug 后改环境变量即可，无需改代码）。
MODEL_DISPLAY = 'DeepSeek V4.1 Flash 1214'
MODEL_SLUG_DEFAULT = 'deepseek-v4.1-flash-1214'
CHAT_MODEL = os.environ.get('HC_AI_MODEL') or os.environ.get('HC_AI_MODEL_SLUG') or MODEL_SLUG_DEFAULT
OWNER_MODEL = os.environ.get('HC_AI_MODEL_OWNER') or CHAT_MODEL
OWNER_API_URL = os.environ.get('HC_AI_API_URL_OWNER') or API_URL
OWNER_API_KEY = os.environ.get('HC_AI_API_KEY_OWNER') or API_KEY
# L1 办公助手可以单独走后端：客户问答跑本机小模型，批量草稿走云端强模型。
# 留空 = 跟主后端一致。
OWNER_PROVIDER = os.environ.get('HC_AI_OWNER_PROVIDER', '').strip().lower()

# 可选：本地 Ollama 模式（deepseek-r1:7b = DeepSeek-R1-Distill-Qwen-7B 的 Q4_K_M）
OLLAMA = os.environ.get('HC_AI_OLLAMA', 'http://127.0.0.1:11434').rstrip('/')
OLLAMA_MODEL = os.environ.get('HC_AI_OLLAMA_MODEL', 'deepseek-r1:7b')
EMBED_MODEL = os.environ.get('HC_AI_EMBED_MODEL', 'nomic-embed-text')
# 按显存自动选模型（12G+ → 14b，6G+ → 7b，其余 → 1.5b）
AUTO_MODEL = os.environ.get('HC_AI_AUTO_MODEL', '1') != '0'
# 模型常驻显存：不设的话每个问题前都要重新加载 5–15 秒
KEEP_ALIVE = os.environ.get('HC_AI_KEEP_ALIVE', '30m')

# 自建 OpenAI 兼容端点（llama.cpp / vLLM / LM Studio），可无 Key
LOCAL_URL = os.environ.get('HC_AI_LOCAL_URL', 'http://127.0.0.1:8080/v1/chat/completions')
LOCAL_KEY = os.environ.get('HC_AI_LOCAL_KEY', '')
LOCAL_MODEL = os.environ.get('HC_AI_LOCAL_MODEL', '')

# 并发与排队：8G 显存跑 7B，并发 >1 只会互相拖慢，默认串行。
# 排满 QUEUE 个后立刻返回「忙」（Retry-After），不把请求堆到超时。
MAX_CONCURRENCY = _int('HC_AI_MAX_CONCURRENCY', 1)
QUEUE = _int('HC_AI_QUEUE', 3)
QUEUE_TIMEOUT = _float('HC_AI_QUEUE_TIMEOUT', 45)
QUEUE_RETRY_AFTER = _int('HC_AI_QUEUE_RETRY_AFTER', 5)
# 本地小模型的输出上限：给太大只会拖到超时，回答也被 trim 截断
LOCAL_MAX_PREDICT = _int('HC_AI_LOCAL_MAX_PREDICT', 700)
WARMUP = os.environ.get('HC_AI_WARMUP', '1') != '0'

# 检索
TOP_K = _int('HC_AI_TOP_K', 4)
MIN_SCORE = _float('HC_AI_MIN_SCORE', 0.12)
MAX_QUESTION = _int('HC_AI_MAX_QUESTION', 800)
# 默认关键词检索（40 条 FAQ 足够）；要向量检索再开 HC_AI_EMBED=1
EMBED = os.environ.get('HC_AI_EMBED', '0') != '0'

# 生成
NUM_CTX = _int('HC_AI_NUM_CTX', 4096)
NUM_PREDICT = _int('HC_AI_NUM_PREDICT', 360)
TIMEOUT = _float('HC_AI_TIMEOUT', 60)

# 运行
MOCK = os.environ.get('HC_AI_MOCK', '0') == '1'
TOKEN = os.environ.get('HC_AI_TOKEN', '')
PORT = _int('HC_AI_PORT', 8093)
INDEX = Path(os.environ.get('HC_AI_INDEX', str(BASE / 'index.json')))

# —— 受控运行时配置（R-04）：只从非仓库受限权限文件读取，不落业务库、不写日志 ——
# 文件由控制台后端写入（/api/admin/ai/config，仅 developer/owner），格式：
# {"provider":"api","base_url":"https://...","model":"...","api_key_env":"HC_AI_API_KEY",...}
# 凭据引用方案：配置文件不保存明文密钥；api_key 仅来自该环境变量引用或直接进程环境。
# 进程启动时自动加载；POST /reload 会重新读取并应用（不重启也可生效）。
MODEL_SLUG_DEFAULT_SLUG = MODEL_SLUG_DEFAULT
BASE_URL_ALLOWLIST = ('https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions')
KEY_ENV_ALLOWLIST = ('HC_AI_API_KEY', 'DEEPSEEK_API_KEY', 'HC_AI_API_KEY_OWNER')
_RUNTIME_DEFAULTS = {}


def allowed_base_hosts():
    """官方 api.deepseek.com + 服务器级 HC_AI_ALLOWED_BASE_HOSTS 精确主机名白名单。"""
    hosts = {'api.deepseek.com'}
    raw = os.environ.get('HC_AI_ALLOWED_BASE_HOSTS', '')
    for part in str(raw or '').split(','):
        h = part.strip().lower()
        if not h or h == '*' or any(ch in h for ch in '/:@[]*'):
            continue
        try:
            ipaddress.ip_address(h)
            continue
        except ValueError:
            pass
        if h == 'localhost' or h.endswith(('.localhost', '.local')):
            continue
        if not re.fullmatch(r'(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+', h):
            continue
        hosts.add(h)
    return hosts


def valid_base_url(url, provider='api'):
    """与后端一致的 base_url 白名单校验；非法返回 None，合法返回规范化 URL。"""
    import urllib.parse
    raw = str(url or '').strip()
    if not raw:
        return '' if provider in ('mock', 'ollama', 'local', 'selfhost', 'self-hosted') else None
    if len(raw) > 300 or any(ch.isspace() for ch in raw):
        return None
    parsed = urllib.parse.urlparse(raw)
    if parsed.username is not None or parsed.password is not None or parsed.query or parsed.fragment:
        return None
    try:
        port = parsed.port
    except ValueError:
        return None
    host = (parsed.hostname or '').lower()
    path = parsed.path or ''
    if '\\' in path or '//' in path or '..' in path or '%' in path or len(path) > 200:
        return None
    clean_path = bool(re.fullmatch(r'/[A-Za-z0-9._~!$&\'()*+,;=:@/-]*', path)) if path else False
    if provider == 'mock' and parsed.scheme == 'http' and host in ('127.0.0.1', 'localhost', '::1'):
        if not (port is None or 1 <= port <= 65535):
            return None
        if path and not clean_path:
            return None
        host_fmt = '[::1]' if host == '::1' else host
        return 'http://' + host_fmt + ((':' + str(port)) if port else '') + path
    if parsed.scheme != 'https' or port not in (None, 443):
        return None
    try:
        ipaddress.ip_address(host)
        return None
    except ValueError:
        pass
    if host not in allowed_base_hosts() or not clean_path:
        return None
    if host == 'api.deepseek.com' and path not in ('/chat/completions', '/v1/chat/completions'):
        return None
    return 'https://' + host + path


def _runtime_file():
    explicit = (os.environ.get('HC_AI_CONTROL_FILE') or '').strip()
    if explicit:
        return Path(explicit)
    data_dir = (os.environ.get('HUALI_DATA_DIR') or '').strip()
    if data_dir:
        return Path(data_dir) / 'private' / 'ai-provider.json'
    return None


def _base_snapshot():
    if not _RUNTIME_DEFAULTS:
        _RUNTIME_DEFAULTS.update({
            'PROVIDER': PROVIDER, 'API_URL': API_URL, 'API_KEY': API_KEY,
            'CHAT_MODEL': CHAT_MODEL, 'OWNER_MODEL': OWNER_MODEL,
            'OWNER_API_URL': OWNER_API_URL, 'OWNER_API_KEY': OWNER_API_KEY,
        })
    return dict(_RUNTIME_DEFAULTS)


def reload_runtime():
    """重新加载受控运行时配置并应用到模块全局变量；损坏/缺失文件静默回落环境变量。"""
    global PROVIDER, API_URL, API_KEY, CHAT_MODEL, OWNER_MODEL, OWNER_API_URL, OWNER_API_KEY, MODEL_SLUG_SOURCE
    env_provider = os.environ.get('HC_AI_PROVIDER', 'api').strip().lower()
    env_api_url = os.environ.get('HC_AI_API_URL', 'https://api.deepseek.com/chat/completions')
    env_api_key = os.environ.get('HC_AI_API_KEY') or os.environ.get('DEEPSEEK_API_KEY', '')
    env_model = os.environ.get('HC_AI_MODEL') or os.environ.get('HC_AI_MODEL_SLUG') or MODEL_SLUG_DEFAULT_SLUG
    PROVIDER = env_provider
    API_URL = env_api_url
    API_KEY = env_api_key
    CHAT_MODEL = env_model
    OWNER_MODEL = os.environ.get('HC_AI_MODEL_OWNER') or env_model
    OWNER_API_URL = os.environ.get('HC_AI_API_URL_OWNER') or env_api_url
    OWNER_API_KEY = os.environ.get('HC_AI_API_KEY_OWNER') or env_api_key
    MODEL_SLUG_SOURCE = 'configurable' if (os.environ.get('HC_AI_MODEL') or os.environ.get('HC_AI_MODEL_SLUG')) else 'placeholder-default'
    path = _runtime_file()
    if not path:
        return {'applied': False, 'source': 'env'}
    try:
        if not path.exists():
            return {'applied': False, 'source': 'env', 'file': str(path)}
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {'applied': False, 'source': 'env', 'error': 'unreadable'}
    if not isinstance(data, dict):
        return {'applied': False, 'source': 'env', 'error': 'invalid'}
    if data.get('provider'):
        PROVIDER = str(data['provider']).strip().lower()
    if data.get('base_url'):
        prov = str(data.get('provider') or env_provider).strip().lower()
        candidate = valid_base_url(str(data['base_url']).strip(), prov)
        if candidate:
            API_URL = candidate
    if data.get('model'):
        CHAT_MODEL = str(data['model']).strip()
        MODEL_SLUG_SOURCE = 'placeholder-default' if CHAT_MODEL == MODEL_SLUG_DEFAULT_SLUG else 'configurable'
    # 凭据引用方案：只接受白名单环境变量名作为 api_key_env；忽略任何历史/意外的明文 api_key 字段
    ref = str(data.get('api_key_env') or '').strip()
    if ref and ref in KEY_ENV_ALLOWLIST:
        API_KEY = str(os.environ.get(ref) or '').strip()
    # owner 通道默认跟随受控配置（除非显式配置了独立 owner 环境变量）
    if not os.environ.get('HC_AI_MODEL_OWNER'):
        OWNER_MODEL = CHAT_MODEL
    if not os.environ.get('HC_AI_API_URL_OWNER'):
        OWNER_API_URL = API_URL
    if not os.environ.get('HC_AI_API_KEY_OWNER'):
        OWNER_API_KEY = API_KEY
    return {'applied': True, 'source': 'runtime-config'}


MODEL_SLUG_SOURCE = 'env' if (os.environ.get('HC_AI_MODEL') or os.environ.get('HC_AI_MODEL_SLUG')) else 'placeholder-default'
reload_runtime()
