"""统一 AI Tool Registry（骨架 + 首批售后/优惠券工具）。

设计约束（Q6=A / Q7=A）：
- 每个工具登记 name/module/risk(read|write|danger)/min_role/roles/params_schema/desc；
- 后端是唯一权限边界：每次调用按当前账号真实角色复核 roles，不信任前端隐藏或模型输出；
- read 直接执行并只返回该角色可见的脱敏数据（底层服务自身仍做权限校验）；
- write 必须「AI 提议 -> 人工确认 token -> 执行」：无 token 只返回 proposal + 一次性签名 token；
- danger 仅 owner 可用且仍走确认 token；
- 执行写操作落 audit(ai_tool_execute) 与 ai_tool_calls（参数摘要/结果摘要/操作者/工具/风险/幂等键）；
- idempotency_key 相同且已执行的请求直接回放上次结果，不重复执行；同一 token 不可二次使用。

现有 /api/ai/work/* 工作模式保持原样（owner-only 兼容），本注册表用于新统一入口 /api/ai/tools*。
"""
import hashlib
import json
import time

from ..core.errors import DomainError
from ..account.permissions import ROLE_ORDER
from . import work

ALL_ROLES = set(ROLE_ORDER)
SUPPORT_BIZ = {'support', 'admin', 'owner'}
BIZ = {'admin', 'owner'}


def _schema(properties, required=()):
    return {'type': 'object', 'properties': properties, 'required': list(required), 'additionalProperties': False}


def _enum(values, desc=''):
    return {'type': 'string', 'enum': list(values), 'description': desc}


def _int(desc=''):
    return {'type': 'integer', 'description': desc}


def _bool(desc=''):
    return {'type': 'boolean', 'description': desc}


def _str(desc='', max_length=255):
    return {'type': 'string', 'maxLength': max_length, 'description': desc}


# ---- 工具处理器（全部调用带后端权限校验的服务方法） -----------------------------
def _after_sales_list(m, u, a):
    return m.admin_after_sales(u, a.get('status', ''))


def _after_sales_my(m, u, a):
    return m.my_after_sales(u)


def _after_sales_detail(m, u, a):
    return m.after_sale_detail(u, int(a['id']))


def _after_sales_create(m, u, a):
    return m.create_after_sale(u, a)


def _after_sales_review(m, u, a):
    return m.review_after_sale(u, int(a['id']), bool(a['approve']), a.get('note', ''))


def _after_sales_refund(m, u, a):
    return m.refund_after_sale(u, int(a['id']), a.get('refund_ref', ''))


def _coupons_available(m, u, a):
    return m.list_coupons(u)


def _coupons_mine(m, u, a):
    return m.my_coupons(u)


def _coupon_claim(m, u, a):
    return m.claim_coupon(u, int(a['template_id']))


def _coupons_admin_list(m, u, a):
    return {'items': m.coupon_templates(u)}


def _coupon_admin_save(m, u, a):
    return m.save_coupon_template(u, a)


def _coupons_stats(m, u, a):
    return m.coupon_stats(u)


def _platform_analytics(m, u, a):
    return m.admin_analytics(u)


_ONLY = ['refund_ref']
_SAVE_PROPS = {
    'id': _int('更新时传模板 id；新建省略'), 'title': _str('优惠券标题', 60), 'description': _str('说明', 200),
    'kind': _enum(['fixed', 'percent'], 'fixed=立减；percent=按比例减免'),
    'discount_value': _int('立减分或减免百分比(1-99)'), 'min_spend': _int('使用门槛（分）'),
    'total_stock': _int('发放总量'), 'per_user_limit': _int('每人限领'), 'valid_from': _str('开始时间(Unix 秒)', 24),
    'valid_until': _str('结束时间(Unix 秒)', 24), 'active': _bool('是否启用'),
}

SPECS = [
    {'name': 'platform_analytics', 'title': '经营分析概览', 'module': 'analytics', 'risk': 'read', 'roles': BIZ,
     'desc': '读取平台经营分析摘要（用户/商品/订单/搜索缺口/队列）', 'params': {}, 'params_schema': _schema({}), 'handler': _platform_analytics},
    {'name': 'after_sales_list', 'title': '售后处置列表', 'module': 'after_sales', 'risk': 'read', 'roles': SUPPORT_BIZ,
     'desc': '查看售后申请队列，可按状态筛选', 'params': {'status': 'pending/approved/returning/received/refunded/rejected/cancelled'},
     'params_schema': _schema({'status': _enum(['pending', 'approved', 'returning', 'received', 'refunded', 'rejected', 'cancelled'])}, []), 'handler': _after_sales_list},
    {'name': 'after_sales_my', 'title': '我的售后进度', 'module': 'after_sales', 'risk': 'read', 'roles': ALL_ROLES,
     'desc': '查看当前账号本人发起的售后单与状态', 'params': {}, 'params_schema': _schema({}), 'handler': _after_sales_my},
    {'name': 'after_sales_detail', 'title': '售后单详情', 'module': 'after_sales', 'risk': 'read', 'roles': ALL_ROLES,
     'desc': '查看售后单与事件进度（用户仅本人，客服及以上可查）', 'params': {'id': '售后单 id'},
     'params_schema': _schema({'id': _int('售后单 id')}, ['id']), 'handler': _after_sales_detail},
    {'name': 'after_sales_create', 'title': '发起售后申请', 'module': 'after_sales', 'risk': 'write', 'roles': ALL_ROLES,
     'desc': '对本人已支付订单发起仅退款/退货退款申请（需人工确认）',
     'params': {'order_id': '订单 id', 'kind': 'refund_only/return_refund', 'reason': '原因', 'description': '说明(可选)', 'evidence': '凭证 upload id 数组(可选)'},
     'params_schema': _schema({'order_id': _int('订单 id'), 'kind': _enum(['refund_only', 'return_refund']), 'reason': _str('原因', 60),
                               'description': _str('说明', 500), 'evidence': {'type': 'array', 'description': '凭证 upload id 数组'}},
                              ['order_id', 'kind', 'reason']), 'handler': _after_sales_create},
    {'name': 'after_sales_review', 'title': '审核售后申请', 'module': 'after_sales', 'risk': 'write', 'roles': SUPPORT_BIZ,
     'desc': '审核通过或驳回待审核售后单（需人工确认）', 'params': {'id': '售后单 id', 'approve': 'true=通过 false=驳回', 'note': '备注（驳回必填）'},
     'params_schema': _schema({'id': _int('售后单 id'), 'approve': _bool(), 'note': _str('备注', 255)}, ['id', 'approve']), 'handler': _after_sales_review},
    {'name': 'after_sales_refund', 'title': '执行售后退款', 'module': 'after_sales', 'risk': 'danger', 'roles': {'owner'},
     'desc': '对已审核/已验收售后单执行模拟退款并退回优惠券（危险动作，仅所有者，需二次确认）',
     'params': {'id': '售后单 id', 'refund_ref': '退款凭证号(可选)'},
     'params_schema': _schema({'id': _int('售后单 id'), 'refund_ref': _str('退款凭证号', 64)}, ['id']), 'handler': _after_sales_refund},
    {'name': 'coupons_available', 'title': '可领优惠券', 'module': 'coupons', 'risk': 'read', 'roles': ALL_ROLES,
     'desc': '查看当前可领取的优惠券活动与个人剩余可领额度', 'params': {}, 'params_schema': _schema({}), 'handler': _coupons_available},
    {'name': 'coupons_mine', 'title': '我的优惠券', 'module': 'coupons', 'risk': 'read', 'roles': ALL_ROLES,
     'desc': '查看当前账号已领取的优惠券及状态', 'params': {}, 'params_schema': _schema({}), 'handler': _coupons_mine},
    {'name': 'coupon_claim', 'title': '领取优惠券', 'module': 'coupons', 'risk': 'write', 'roles': ALL_ROLES,
     'desc': '为当前账号领取一张优惠券（需人工确认）', 'params': {'template_id': '券模板 id'},
     'params_schema': _schema({'template_id': _int('券模板 id')}, ['template_id']), 'handler': _coupon_claim},
    {'name': 'coupons_admin_list', 'title': '优惠券模板列表', 'module': 'coupons', 'risk': 'read', 'roles': BIZ,
     'desc': '后台查看券模板与领取/核销统计', 'params': {}, 'params_schema': _schema({}), 'handler': _coupons_admin_list},
    {'name': 'coupon_admin_save', 'title': '保存优惠券模板', 'module': 'coupons', 'risk': 'write', 'roles': BIZ,
     'desc': '新建或更新优惠券/活动模板（需人工确认）', 'params': list(_SAVE_PROPS.keys()),
     'params_schema': _schema(_SAVE_PROPS, ['title', 'kind', 'discount_value', 'total_stock']), 'handler': _coupon_admin_save},
    {'name': 'coupons_stats', 'title': '优惠券核销统计', 'module': 'coupons', 'risk': 'read', 'roles': BIZ,
     'desc': '查看优惠券领取/核销统计与明细', 'params': {}, 'params_schema': _schema({}), 'handler': _coupons_stats},
]
TOOLS = {s['name']: s for s in SPECS}


def _min_role(roles):
    return min(roles, key=ROLE_ORDER.index)


def catalog(m, u):
    """按当前账号角色裁剪后的工具目录（前端/模型只看见可用工具）。"""
    role = m.role_of(u)
    out = []
    for s in SPECS:
        if role not in s['roles']:
            continue
        out.append({'name': s['name'], 'title': s['title'], 'module': s['module'], 'risk': s['risk'],
                    'min_role': _min_role(s['roles']), 'roles': [r for r in ROLE_ORDER if r in s['roles']],
                    'desc': s['desc'], 'params': s['params'], 'params_schema': s['params_schema']})
    return out


def _validate(spec, args):
    if not isinstance(args, dict):
        raise DomainError('工具参数必须为对象', 400)
    schema = spec['params_schema']
    props = schema['properties']
    for key in args:
        if key not in props:
            raise DomainError(f'不支持的参数：{key}', 400)
    for key in schema['required']:
        if key not in args or args[key] in (None, ''):
            raise DomainError(f'缺少必填参数：{key}', 400)
    for key, value in args.items():
        meta = props[key]
        typ = meta.get('type')
        if value is None:
            continue
        if typ == 'integer':
            if isinstance(value, bool) or not str(value).lstrip('-').isdigit():
                raise DomainError(f'参数 {key} 需为整数', 400)
        elif typ == 'boolean':
            if not isinstance(value, bool):
                raise DomainError(f'参数 {key} 需为布尔值', 400)
        elif typ == 'string':
            if not isinstance(value, str):
                raise DomainError(f'参数 {key} 需为字符串', 400)
            if len(value) > int(meta.get('maxLength') or 500):
                raise DomainError(f'参数 {key} 过长', 400)
        elif typ == 'array':
            if not isinstance(value, list) or len(value) > 10:
                raise DomainError(f'参数 {key} 需为数组且最多 10 项', 400)
        if 'enum' in meta and value not in meta['enum']:
            raise DomainError(f'参数 {key} 取值不在允许范围', 400)


def _summary(args):
    """参数摘要：只保留键名与短预览，避免把长文本/敏感内容写入日志。"""
    try:
        items = []
        for k in sorted(args):
            v = args[k]
            s = json.dumps(v, ensure_ascii=False) if not isinstance(v, str) else v
            items.append(f'{k}={s[:40]}')
        return ', '.join(items)[:240]
    except Exception:
        return ''


def _token_ref(token):
    return hashlib.sha256(str(token).encode('utf-8')).hexdigest()[:24]


def _log(m, u, spec, status, **kw):
    now = time.time()
    with m.tx() as c:
        c.execute('INSERT INTO ai_tool_calls(actor,tool,module,risk,args_summary,status,token_ref,idempotency_key,result_summary,created,confirmed_at,executed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                  (u, spec['name'], spec['module'], spec['risk'], kw.get('args_summary', ''), status,
                   kw.get('token_ref', ''), kw.get('idempotency_key', ''), kw.get('result_summary', ''),
                   kw.get('created', now), kw.get('confirmed_at'), kw.get('executed_at')))


def call(m, u, name, args=None, token=None, idempotency_key=''):
    spec = TOOLS.get(str(name or ''))
    m.require(spec, '未知的 AI 工具', 404)
    role = m.role_of(u)
    m.require(role in spec['roles'], '当前角色无权使用该 AI 工具', 403)
    m.require(spec['risk'] != 'danger' or role == 'owner', '危险工具仅平台所有者可使用', 403)
    args = args if isinstance(args, dict) else {}
    _validate(spec, args)
    key = str(idempotency_key or '').strip()[:100]
    if spec['risk'] == 'read':
        result = spec['handler'](m, u, args)
        _log(m, u, spec, 'read', args_summary=_summary(args))
        return {'ok': True, 'tool': spec['name'], 'module': spec['module'], 'risk': 'read', 'result': result}
    if key:
        old = m.row("SELECT result_summary FROM ai_tool_calls WHERE actor=? AND tool=? AND idempotency_key=? AND status='executed' ORDER BY id DESC LIMIT 1",
                    (u, spec['name'], key))
        if old:
            try:
                cached = json.loads(old['result_summary'] or '{}')
            except ValueError:
                cached = {}
            return {'ok': True, 'tool': spec['name'], 'module': spec['module'], 'risk': spec['risk'], 'idempotent_replay': True, 'result': cached}
    if not token:
        payload = {'u': u, 'name': spec['name'], 'args': args, 'idem': key, 'exp': int(time.time()) + work.TOKEN_TTL}
        signed = work._sign(payload)
        _log(m, u, spec, 'proposed', args_summary=_summary(args), token_ref=_token_ref(signed), idempotency_key=key)
        return {'ok': False, 'tool': spec['name'], 'module': spec['module'], 'risk': spec['risk'],
                'proposal': {'tool': spec['name'], 'title': spec['title'], 'summary': _summary(args), 'risk': spec['risk'],
                             'module': spec['module'], 'min_role': _min_role(spec['roles']), 'args': args},
                'token': signed, 'notice': '写操作需人工确认：请携带 token 再次调用执行'}
    payload = work._verify(token)
    if payload.get('u') != u or payload.get('name') != spec['name']:
        raise DomainError('确认令牌与当前账号或工具不匹配', 403)
    if payload.get('args') != args:
        raise DomainError('确认令牌与本次参数不一致，请重新发起提议', 403)
    ref = _token_ref(token)
    if m.row("SELECT 1 FROM ai_tool_calls WHERE token_ref=? AND status='executed'", (ref,)):
        raise DomainError('该确认令牌已使用，请重新发起提议', 409)
    # 执行前后端再次确认角色（服务方法内部还有各模块的 require_cap 二次校验）
    m.require(m.role_of(u) in spec['roles'], '当前角色无权使用该 AI 工具', 403)
    result = spec['handler'](m, u, args)
    now = time.time()
    result_text = json.dumps(result, ensure_ascii=False, default=str)[:4000]
    body = {'result': result_text}
    status = 'executed'
    _log(m, u, spec, status, args_summary=_summary(args), token_ref=ref, idempotency_key=key,
         result_summary=result_text, confirmed_at=now, executed_at=now)
    with m.tx() as c:
        cur = c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                        (u, 0, 'ai_tool_execute', f'AI 工具 {spec["name"]}（{spec["module"]}/{spec["risk"]}）执行：{_summary(args)}'[:480], now))
        audit_id = cur.lastrowid
    return {'ok': True, 'tool': spec['name'], 'module': spec['module'], 'risk': spec['risk'], 'result': result, 'audit_id': audit_id}
