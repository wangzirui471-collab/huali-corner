"""最小权限矩阵（Q7=A 保留五级角色，按职责收敛）。

角色层级（高 -> 低）：owner > developer > admin > support > user。
每个能力列出允许的角色集合，后端所有敏感/运维入口统一经 require_cap 二次校验；
前端只按同一矩阵隐藏入口，不能替代后端校验。
"""

ROLE_ORDER = ('user', 'support', 'admin', 'developer', 'owner')

CAPABILITIES = {
    # 普通登录用户
    'self_service': {'user', 'support', 'admin', 'developer', 'owner'},
    # 客服/售后一线：工单、售后、订单查询与脱敏信息、AI 客服草稿
    'support_ops': {'support', 'admin', 'developer', 'owner'},
    'after_sales_handle': {'support', 'admin', 'owner'},
    # 管理员：业务运营 / 审核 / 报表 / 优惠券活动 / 日常人员管理
    'business_ops': {'admin', 'owner'},
    'batch_ops': {'admin', 'owner'},
    'funds_view': {'admin', 'owner'},
    'sensitive_phone_view': {'admin', 'owner'},
    # 开发者：系统运维 / AI 配置 / 备份 / 开发；不默认看业务资金、批量处置与完整手机号
    'system_ops': {'developer', 'owner'},
    'ai_config': {'developer', 'owner'},
    'backup': {'developer', 'owner'},
    'staff_manage': {'admin', 'developer', 'owner'},
    'audit_view': {'admin', 'developer', 'owner'},
    # 最高敏感确认（危险动作仅所有者可确认）
    'owner_confirm': {'owner'},
}


def allowed(role, capability):
    return str(role or '') in CAPABILITIES.get(capability, set())


def permission_matrix():
    """给后端/前端/测试共用的可读矩阵。"""
    return {
        'roles': list(ROLE_ORDER),
        'capabilities': {cap: sorted(roles, key=ROLE_ORDER.index) for cap, roles in CAPABILITIES.items()},
    }


class PermissionMixin:
    def require_cap(self, u, capability):
        role = self.role_of(u)
        self.require(allowed(role, capability), '当前角色无权执行该操作', 403)
        return role

    def has_cap(self, u, capability):
        try:
            return allowed(self.role_of(u), capability)
        except Exception:
            return False
