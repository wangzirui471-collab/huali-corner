'use strict';
// 页面层 · 管理员运营控制中心（#admin）
// 六大一级运营模块（经营工作台、商品中心、交易售后、用户风控、营销运营、系统设置）+ 顶部子标签页，
// 保持全部原有后台路由与客服工作台兼容。

import { e, icon } from '../core/dom.js';
import { date, money } from '../core/format.js';
import { state, statusNames } from '../core/state.js';
import { api } from '../core/http.js';
import { shell, heading } from '../core/shell.js';
import { needLogin } from '../auth/login.js';

import { bulletinDesk, followDesk, ordersDesk, opsCenterDesk, goodsDesk } from './operations.js';

const MAIN_MODULES = [
  {
    key: 'workbench',
    label: '经营工作台',
    ic: 'chart',
    defaultRoute: 'overview',
    tabs: [
      ['overview', '经营总览'],
      ['dashboard', '经营大屏与风控'],
    ],
  },
  {
    key: 'goods',
    label: '商品中心',
    ic: 'box',
    defaultRoute: 'goods',
    tabs: [
      ['goods', '全站商品', 'products_review'],
      ['shops', '整店处置'],
    ],
  },
  {
    key: 'orders',
    label: '交易售后',
    ic: 'orders',
    defaultRoute: 'orders',
    tabs: [
      ['orders', '全站订单'],
      ['after-sales', '售后处置'],
      ['follow', '逾期与争议', 'follow_total'],
      ['tickets', '售后工单', 'open_tickets'],
      ['funds', '资金对账'],
    ],
  },
  {
    key: 'users',
    label: '用户风控',
    ic: 'users',
    defaultRoute: 'people',
    tabs: [
      ['people', '账号与权限'],
      ['verify', '认证与爽约', 'verify_total'],
      ['content', '内容治理'],
    ],
  },
  {
    key: 'marketing',
    label: '营销运营',
    ic: 'megaphone',
    defaultRoute: 'bulletins',
    tabs: [
      ['bulletins', '首页公告', 'live_bulletins'],
      ['coupons', '优惠券活动'],
      ['growth', '活动专题与缺口'],
    ],
  },
  {
    key: 'ops',
    label: '系统设置',
    ic: 'sliders',
    defaultRoute: 'ops',
    tabs: [
      ['ops', '运维配置'],
      ['words', '敏感词库'],
      ['ai', '智能客服'],
      ['audit', '操作审计'],
    ],
  },
];

const OPS_ONLY_SECTIONS = new Set(['goods', 'follow', 'bulletins', 'orders', 'ops']);
const ROUTE_ALIASES = { workbench: 'overview', users: 'people', marketing: 'bulletins' };
const VALID_SECTIONS = new Set([
  'overview', 'dashboard', 'goods', 'shops',
  'orders', 'after-sales', 'follow', 'tickets', 'funds',
  'people', 'verify', 'content',
  'bulletins', 'coupons', 'growth',
  'ops', 'words', 'ai', 'audit',
]);

/** 解析后台路由与运营工作台总开关守卫：开关关闭时同步拦截直达受控分区及指向受控分区的别名。 */
export function resolveAdminSection(rawSection = '', opsEnabled = false) {
  const raw = String(rawSection || '').trim();
  const normalized = ROUTE_ALIASES[raw] || raw;
  const blocked = !opsEnabled && (OPS_ONLY_SECTIONS.has(normalized) || raw === 'marketing');
  const key = VALID_SECTIONS.has(normalized) ? normalized : 'overview';
  return { raw, normalized, key, blocked };
}

const TITLES = {
  overview: '经营总览',
  dashboard: '经营大屏与风控',
  goods: '全站商品管理',
  shops: '整店处置',
  orders: '全站订单查询',
  'after-sales': '独立售后处置台',
  follow: '逾期与争议跟进',
  tickets: '售后工单总览',
  funds: '模拟资金对账',
  people: '账号与权限管理',
  verify: '在校生认证与爽约核验',
  content: '内容审核治理',
  bulletins: '首页公告排期',
  coupons: '优惠券 / 活动中心',
  growth: '活动专题与缺口洞察',
  ops: '平台运维配置',
  words: '敏感词库',
  ai: '智能客服配置',
  audit: '全站操作审计',
};

const BLURBS = {
  overview: '一屏掌握全站成交额、商品审核与推荐、逾期争议、售后待办及最近管理审计。',
  dashboard: '实时可视化经营趋势大屏、各学院交易热力、全链路反欺诈风控雷达与节日专题自动排期。',
  goods: '统一检索在售、待人工复核、官方置顶推荐与已下架商品，支持批量复核/下架及官方置顶推荐。',
  shops: '整店导流的处置入口：一次下架该卖家全部在售商品，只留一条审计和一条通知。',
  orders: '按状态或关键词查询全站订单，核对商品明细、账本流水、工单与内部跟进记录。',
  'after-sales': '独立售后/退货退款处置台：审核申请、登记退货物流与验收、模拟退款入账并自动退回优惠券；全流程留审计。',
  follow: '认领逾期和争议订单，记录进展。内部记录仅管理员可见，不改变订单状态或资金。',
  tickets: '统一查看退款售后、违规举报、申诉与改约工单进度，一键直达工单详情处置。',
  funds: '查看平台托管模拟资金流水与平账情况，异常账目高亮提醒。',
  people: '管理运营团队与全站注册账号：新建、调整角色、停用、重置密码与强制下线。',
  verify: '集中审批在校生身份认证申请，并核实交易爽约放鸽子报备记录。',
  content: '集中处置自动审核送审的聊天消息与社区帖子，支持软删除与误判恢复。',
  bulletins: '按校区安排首页公告与夜市入口，到期自动下线。',
  coupons: '配置满减/折扣优惠券模板、发放总量与每人限领；查看领取/核销统计与领取明细。',
  growth: '一键配置首页活动专题横幅、查看搜不到货的供需缺口热词榜与提醒通道状态。',
  ops: '调整客服值班时段、首页安全面交提示语与夜市入口，并管理数据归档与过期清理。',
  words: '改词条立即生效，无需改代码或重启。改动写在数据目录，不污染仓库。',
  ai: '智能客服总开关、每日额度、权限矩阵与近 7 天调用统计。',
  audit: '管理员可按操作类型、操作人及日期筛选全站处置留痕并导出表格。',
};

const ROLE_TONE = { support: 'info', admin: 'violet', developer: 'warn', owner: 'ok' };
const ROLE_NAMES = { support: '客服', admin: '平台管理员', developer: '开发者', owner: '平台所有者' };
const ROLE_RANK = { user: 0, support: 1, admin: 2, developer: 3, owner: 4 };
const isDeveloper = () => ['developer', 'owner'].includes(state.me?.role);
const ACTION_NAMES = { block: '拦截', review: '送审', report: '仅记录' };
const ACTION_TONE = { block: 'danger', review: 'warn', report: 'mute' };

const TICKET_TYPES = { refund: '售后', report: '举报', appeal: '申诉', reschedule: '改约', campus_verify: '身份认证', no_show: '爽约报备', other: '咨询' };
const TICKET_TONE = { refund: 'violet', report: 'danger', appeal: 'warn', reschedule: 'info', campus_verify: 'info', no_show: 'danger', other: 'mute' };
const STATUS_TONE = { open: 'warn', processing: 'info', review: 'violet', resolved: 'ok', rejected: 'mute' };

const AUDIT_LABELS = {
  credit: '信誉调整', ban: '封禁账号', unban: '解封账号', promote: '推荐置顶',
  moderation: '内容处置', appointment: '任命群管理员', ticket_claim: '认领工单',
  ticket_refund: '同意退款', ticket_reject: '驳回工单', ticket_resolved: '结案',
  ticket_review: '提交复核', dossier_view: '查阅用户档案',
  ops_follow: '订单跟进', ops_bulletin: '公告管理', ops_settings: '平台配置调整', ops_backup: '手动数据归档', ops_cleanup: '清理过期数据',
  ops_report_export: '导出运营报表', audit_export: '导出审计流水', ops_alert_test: '运维巡检提醒测试',
  campaign_schedule_update: '更新节日专题排期', search_gap_clear: '清理缺口热词', sensitive_phone_view: '查看完整手机号',
  product_moderate: '平台处置商品', product_review: '审核商品',
  role_change: '角色变更', operator_password_reset: '重置密码', ai_config: 'AI 客服设置',
  staff_create: '新建运营账号', staff_disable: '停用账号', staff_enable: '启用账号',
  staff_password_reset: '重置运营密码', session_revoke: '强制下线',
  seller_moderate: '整店下架', content_remove: '移除内容', content_restore: '恢复内容',
  wordlist_add: '新增词条', wordlist_remove: '停用词条', wordlist_restore: '启用词条',
};

const AUDIT_TONES = {
  staff_create: 'violet', staff_disable: 'danger', staff_enable: 'ok',
  staff_password_reset: 'warn', session_revoke: 'warn', seller_moderate: 'danger',
  content_remove: 'danger', content_restore: 'ok', wordlist_add: 'info',
  wordlist_remove: 'warn', wordlist_restore: 'ok', role_change: 'violet', promote: 'info',
};

const AUDIT_GLYPHS = {
  staff_create: 'plus', staff_disable: 'close', staff_enable: 'check',
  staff_password_reset: 'refresh', session_revoke: 'logout', seller_moderate: 'trash',
  content_remove: 'trash', content_restore: 'check', wordlist_add: 'plus',
  wordlist_remove: 'close', wordlist_restore: 'check', promote: 'tag',
};

const statePill = (label, tone = 'mute') =>
  `<span class="state-pill" data-tone="${tone}"><i aria-hidden="true"></i>${e(label)}</span>`;

const sepDot = '<span class="sep-dot" aria-hidden="true"></span>';

function maskAccount(value) {
  const text = String(value || '');
  if (text.includes('@')) {
    const [name, domain] = text.split('@');
    if (!domain) return text;
    return (name.length > 2 ? name.slice(0, 2) : name.slice(0, 1)) + '***@' + domain;
  }
  return text.length >= 7 ? text.slice(0, 3) + '****' + text.slice(-4) : text;
}

function visibleTabs(mod) {
  const opsOn = Boolean(state.config?.operations_desk);
  const role = state.me?.role;
  let tabs = mod.tabs.filter(([key]) => opsOn || !OPS_ONLY_SECTIONS.has(key));
  // 最小权限矩阵（前端只隐藏入口，后端仍二次校验）：
  // 开发者只保留系统运维/AI/审计；管理员不展示系统运维与 AI 配置。
  if (role === 'developer') tabs = tabs.filter(([key]) => ['ops', 'ai', 'audit'].includes(key));
  else if (role === 'admin') tabs = tabs.filter(([key]) => !['ops', 'ai'].includes(key));
  return tabs;
}

function moduleForSection(sectionKey) {
  for (const mod of MAIN_MODULES) {
    if (mod.tabs.some(([k]) => k === sectionKey)) return mod;
  }
  return MAIN_MODULES[0];
}

function subtabsBar(mod, activeKey, badgeMap) {
  const tabs = visibleTabs(mod);
  if (tabs.length <= 1) return '';
  return `<nav class="console-subtabs" role="tablist" aria-label="${e(mod.label)}子页面">${tabs.map(([key, label, badgeKey]) => {
    const n = badgeKey ? Number(badgeMap[badgeKey] || 0) : 0;
    return `<button type="button" class="console-subtab${key === activeKey ? ' active' : ''}" data-go="admin/${key}">${e(label)}${n > 0 ? `<span class="console-subtab-badge">${n}</span>` : ''}</button>`;
  }).join('')}</nav>`;
}

function deskNav(activeKey) {
  const activeMod = moduleForSection(activeKey);
  const role = state.me?.role;
  const mods = role === 'developer' ? MAIN_MODULES.filter(mod => mod.key === 'ops') : MAIN_MODULES;
  return `<nav class="desk-nav" aria-label="管理员工作台六大运营模块"><span class="desk-nav-label">${role === 'developer' ? '系统运维' : '运营中心'}</span>${mods.map(mod => {
    const tabs = visibleTabs(mod);
    if (!tabs.length) return '';
    const target = tabs[0][0];
    return `<button type="button" class="desk-tab ${mod.key === activeMod.key ? 'active' : ''}" data-go="admin/${target}">${icon(mod.ic)}<span>${mod.label}</span></button>`;
  }).join('')}</nav>`;
}

function deskShell(section, title, desc, body, badgeMap = {}) {
  const mod = moduleForSection(section);
  return shell(
    `${heading('平台管理台', title, desc)}<div class="desk">${deskNav(section)}<div class="desk-main">${identityBar()}${subtabsBar(mod, section, badgeMap)}${body}</div></div>`,
    'admin'
  );
}

function identityBar() {
  const me = state.me || {};
  const role = ROLE_NAMES[me.role] || '平台管理员';
  const tone = ROLE_TONE[me.role] || 'violet';
  return `<div class="desk-id">
    <span class="avatar role-avatar" data-tone="${tone}">${e((me.nickname || '?')[0])}</span>
    <div class="desk-id-main"><b>${e(me.nickname || role)}</b>
      <small>${me.role === 'owner'
        ? '以平台所有者身份登录：拥有全站治理、商品置顶、资金风控及成员授权全部权限。'
        : ['developer', 'owner'].includes(me.role)
          ? '以开发者身份登录：可任命管理员、配置智能客服及维护全站系统与风控策略。'
          : '以平台管理员身份登录：负责商品管控、交易售后介入、成员风控与营销排期。'}</small></div>
    ${statePill(role, tone)}
  </div>`;
}

function kpiCard([label, value, hint, tone, glyph, to]) {
  const inner = `<span class="kpi-glyph" data-tone="${tone}">${icon(glyph)}</span>
    <span class="kpi-body">
      <span class="kpi-label">${e(label)}</span>
      <b class="kpi-value">${e(String(value))}</b>
      <small class="kpi-hint">${e(hint)}</small>
    </span>
    ${to ? `<span class="kpi-arrow" aria-hidden="true">${icon('arrow')}</span>` : ''}`;
  return to
    ? `<button type="button" class="kpi" data-tone="${tone}" data-empty="${value ? 0 : 1}" data-go="${to}">${inner}</button>`
    : `<div class="kpi" data-tone="${tone}" data-empty="${value ? 0 : 1}">${inner}</div>`;
}

function chips(scope, options) {
  return `<div class="desk-chips" data-chips="${scope}">` +
    `<button type="button" class="chip active" data-action="desk-filter" data-group="${scope}" data-value="">全部</button>` +
    options.map(([value, label]) =>
      `<button type="button" class="chip" data-action="desk-filter" data-group="${scope}" data-value="${e(value)}">${e(label)}</button>`
    ).join('') +
    `</div>`;
}

const deskEmpty = (text, hint = '') =>
  `<p class="desk-empty">${e(text)}${hint ? `<small>${e(hint)}</small>` : ''}</p>`;

const panelHead = (title, action = '') =>
  `<header class="desk-panel-head"><h2>${e(title)}</h2>${action}</header>`;

function row(tags, search, inner, opts = {}) {
  const go = opts.go ? ` data-go="${e(opts.go)}" role="link" tabindex="0"` : '';
  return `<div class="desk-row${opts.go ? ' is-clickable' : ''}"${go} data-group="${e(search.group)}" data-tags="${e(tags.join(' '))}" data-search="${e(search.text)}">${inner}</div>`;
}

// --- 1. 经营总览 ----------------------------------------------------------

function overviewSection({ content, staff, sellers, audit, opsOverview }) {
  const ops = opsOverview || {};
  const flagged = [...(content.messages || []), ...(content.posts || [])];
  const pending = flagged.filter(x => !x.removed).length;
  const online = staff.filter(a => a.online).length;
  const shops = sellers.filter(s => s.available > 0).length;

  const kpis = [
    ['累计成交总额', `¥${money(ops.gmv_total || 0)}`, `今日新增成交 ¥${money(ops.gmv_today || 0)}`, 'ok', 'wallet', state.config?.operations_desk ? 'admin/orders' : ''],
    ['今日与累计订单', `${ops.orders_today || 0} / ${ops.orders_total || 0}`, `当前售后争议 ${ops.orders_disputed || 0} 笔`, (ops.orders_disputed || 0) ? 'warn' : 'info', 'orders', state.config?.operations_desk ? 'admin/orders' : ''],
    ['在售与官方推荐', `${ops.products_available || 0} 件`, `推荐置顶 ${ops.products_promoted || 0} · 待复核 ${ops.products_review || 0}`, (ops.products_review || 0) ? 'warn' : 'ok', 'box', state.config?.operations_desk ? 'admin/goods' : 'admin/shops'],
    ['待跟进订单', ops.follow_total || 0, (ops.follow_total || 0) ? '逾期或争议待认领跟进' : '暂无逾期与争议订单', (ops.follow_total || 0) ? 'warn' : 'ok', 'clock', state.config?.operations_desk ? 'admin/follow' : ''],
    ['售后与风控待办', (ops.open_tickets || 0) + (ops.pending_verifies || 0) + (ops.pending_no_shows || 0), `工单 ${ops.open_tickets || 0} · 认证 ${ops.pending_verifies || 0} · 爽约 ${ops.pending_no_shows || 0}`, ((ops.open_tickets || 0) + (ops.pending_verifies || 0) + (ops.pending_no_shows || 0)) ? 'warn' : 'ok', 'shield', 'admin/tickets'],
    ['内容与运营状态', `${pending} 条待判`, `运营 ${online}/${staff.length} 在线 · 店铺 ${shops} · 公告 ${ops.live_bulletins || 0}`, pending ? 'warn' : 'violet', 'users', 'admin/content'],
  ];

  const quickEntries = [
    state.config?.operations_desk ? ['admin/goods', 'box', '全站商品管控', `官方置顶 · 审核与批量处置（在售 ${ops.products_available || 0}）`] : null,
    state.config?.operations_desk ? ['admin/follow', 'orders', '逾期与争议跟进', `认领异常订单并提醒双方（${ops.follow_total || 0} 待办）`] : null,
    ['admin/verify', 'shield', '身份与爽约核验', `认证 ${ops.pending_verifies || 0} 待审 · 爽约 ${ops.pending_no_shows || 0} 待核`] ,
    state.config?.operations_desk ? ['admin/bulletins', 'megaphone', '首页公告排期', `当前展示 ${ops.live_bulletins || 0} 条校园公告`] : null,
    ['admin/dashboard', 'chart', '经营大屏与报表', '近 7 天交易趋势 · 导出业务表格与系统巡检'],
    state.config?.operations_desk ? ['admin/ops', 'sliders', '参数与数据归档', '值班时段 · 安全提示 · 夜市开关与手动备份'] : null,
  ].filter(Boolean);

  const names = Object.fromEntries(staff.map(a => [a.id, a.nickname]));
  return `<div class="kpi-grid">${kpis.map(kpiCard).join('')}</div>
    <section class="panel desk-panel">
      ${panelHead('常用运营快捷入口')}
      <div class="console-quick-grid">
        ${quickEntries.map(([to, glyph, title, sub]) => `
          <button type="button" class="console-quick-btn" data-go="${to}">
            ${icon(glyph)}
            <span><strong>${e(title)}</strong><small>${e(sub)}</small></span>
          </button>`).join('')}
      </div>
    </section>
    <section class="panel desk-panel">
      ${panelHead('最近处置审计', `<button type="button" class="text-button" data-go="admin/audit">全部审计${icon('arrow')}</button>`)}
      ${audit.length
        ? `<div class="desk-list">${audit.map(a => auditRow(a, names)).join('')}</div>`
        : deskEmpty('还没有处置记录')}
    </section>`;
}

// --- 2. 人员与权限 --------------------------------------------------------

const OPS_ROLES = ['support', 'admin', 'developer', 'owner'];
const USER_STATUS_LABEL = { active: '正常', banned: '已封禁', disabled: '已停用', deactivated: '已注销', deleted: '已清除' };
const USER_STATUS_TONE = { active: 'ok', banned: 'danger', disabled: 'mute', deactivated: 'mute', deleted: 'mute' };

function personRow(a) {
  const isOps = OPS_ROLES.includes(a.role);
  const disabled = a.status === 'disabled';
  const self = a.id === state.me.id;
  const tone = disabled ? 'mute' : a.online ? 'ok' : 'info';
  const pill = a.status !== 'active'
    ? statePill(USER_STATUS_LABEL[a.status] || a.status, USER_STATUS_TONE[a.status] || 'mute')
    : a.online ? statePill(`在线 ${a.sessions}`, 'ok') : statePill('离线', 'mute');
  const acts = self
    ? '<span class="tag">当前登录</span>'
    : `<button type="button" class="btn secondary" data-go="dossier/${a.id}">用户档案</button>` +
      `<button type="button" class="btn secondary" data-action="change-role" data-id="${a.id}">改身份</button>` +
      (isOps
        ? `<button type="button" class="btn secondary" data-action="staff-status" data-id="${a.id}" data-value="${disabled ? 'active' : 'disabled'}">${disabled ? '启用' : '停用'}</button>` +
          `<button type="button" class="btn secondary" data-action="staff-reset" data-id="${a.id}">重置密码</button>`
        : '') +
      (a.online ? `<button type="button" class="text-button danger" data-action="staff-revoke" data-id="${a.id}">强制下线</button>` : '');
  return row(
    [a.role, a.status],
    { group: 'people', text: `#${a.id} ${a.nickname} ${a.phone} ${a.role_name}` },
    `<span class="avatar role-avatar" data-tone="${ROLE_TONE[a.role] || 'mute'}">${e((a.nickname || '?')[0])}</span>
     <div class="desk-row-main">
       <b>${e(a.nickname)}</b>
       <small><span class="mono">#${a.id}</span>${sepDot}${e(a.role_name)}${sepDot}${e(maskAccount(a.phone))}${a.college ? sepDot + e(a.college) : ''}${sepDot}最近登录 ${a.last_login ? date(a.last_login) : '从未'}</small>
     </div>
     ${pill}
     ${acts}`,
    { glyph: 'user', tone, go: self ? '' : `dossier/${a.id}` }
  );
}

function peopleSection({ staff, scope = 'staff', q = '' }) {
  const all = scope === 'all';
  const disabled = staff.filter(a => a.status === 'disabled').length;
  const roleChips = all
    ? [['user', '普通用户'], ['support', '客服'], ['admin', '管理员'], ['developer', '开发者'], ['owner', '所有者'], ['banned', '已封禁'], ['deleted', '已清除']]
    : [['owner', '所有者'], ['developer', '开发者'], ['admin', '管理员'], ['support', '客服'], ['disabled', '已停用']];
  return `<section class="panel desk-panel">
    ${panelHead(all ? '全部注册账号' : '运营账号',
      all
        ? '<button type="button" class="btn secondary" data-go="admin/people">返回运营账号</button>'
        : '<button type="button" class="btn primary" data-action="staff-create">新建账号</button>')}
    <div class="desk-view-switch">
      <button type="button" class="desk-tab ${all ? '' : 'active'}" data-go="admin/people">运营账号</button>
      <button type="button" class="desk-tab ${all ? 'active' : ''}" data-go="admin/people?scope=all">全部用户</button>
    </div>
    <p class="desk-lead">${all
      ? '所有在平台注册过的账号，包括普通同学。点「改身份」可快速授撤权限，改权立即踢掉对方会话，全程留痕。点整行可进入用户档案。'
      : '平台工作团队账号管理（客服、管理员、开发者）。支持建号、停用、重置密码及强制下线。点整行可进入用户档案。'}</p>
    ${all ? `<form class="desk-search" id="people-search-form">${icon('search')}<input type="search" name="q" value="${e(q)}" placeholder="搜昵称或手机号" aria-label="搜索账号"><button type="submit" class="btn secondary">搜索</button></form>` : ''}
    <div class="desk-summary">
      <span>共 <b>${staff.length}</b> 个账号</span>
      <span><b>${staff.filter(a => a.online).length}</b> 个在线</span>
      ${disabled ? `<span class="desk-summary-flag">已停用 <b>${disabled}</b></span>` : ''}
    </div>
    ${chips('people', roleChips)}
    ${staff.length
      ? `<div class="desk-list">${staff.map(personRow).join('')}</div>`
      : deskEmpty(all ? (q ? '没有匹配的账号，换个关键词试试' : '还没有注册账号') : '还没有运营账号')}
  </section>`;
}

// --- 3. 店铺处置 ----------------------------------------------------------

function shopRow(s) {
  const tone = s.available > 0 ? 'info' : 'mute';
  return row(
    [s.available > 0 ? 'active' : 'empty'],
    { group: 'shops', text: `#${s.id} ${s.nickname}` },
    `<div class="desk-row-main">
       <b>${e(s.nickname)}</b>
       <small><span class="mono">#${s.id}</span>${sepDot}在售 ${s.available} 件${sepDot}已下架 ${s.removed} 件${sepDot}信誉 ${s.score}/100</small>
     </div>
     <button type="button" class="btn secondary" data-go="dossier/${s.id}">用户档案</button>
     ${s.available > 0
       ? `<button type="button" class="btn secondary danger" data-action="seller-delist" data-id="${s.id}">批量下架 ${s.available} 件</button>`
       : statePill('无在售', 'mute')}`,
    { glyph: 'tag', tone }
  );
}

function shopsSection({ sellers }) {
  const live = sellers.filter(s => s.available > 0);
  return `<section class="panel desk-panel">
    ${panelHead('卖家在售商品批量处置列表')}
    <p class="desk-lead">批量下架一次处理该卖家全部<strong>在售</strong>商品，只写一条审计并发送一条通知；已预留或已售出的商品不受影响。</p>
    <div class="desk-summary">
      <span>共 <b>${sellers.length}</b> 个有商品的卖家</span>
      <span>其中 <b>${live.length}</b> 个还有在售</span>
    </div>
    ${chips('shops', [['active', `有在售 ${live.length}`]])}
    ${sellers.length ? `<div class="desk-list">${sellers.map(shopRow).join('')}</div>`
      : deskEmpty('还没有卖家发布过商品')}
  </section>`;
}

// --- 4. 售后工单与资金对账 ------------------------------------------------

function ticketsSection({ tickets }) {
  const list = Array.isArray(tickets) ? tickets : [];
  const open = list.filter(t => t.status === 'open').length;
  const busy = list.filter(t => ['processing', 'review'].includes(t.status)).length;
  const overdue = list.filter(t => t.sla && t.sla.overdue).length;
  const rows = list.map(t => {
    const tLabel = TICKET_TYPES[t.type] || t.type;
    const tTone = TICKET_TONE[t.type] || 'mute';
    const isOverdue = Boolean(t.sla && t.sla.overdue);
    const tags = [t.status, t.type];
    if (isOverdue) tags.push('overdue');
    return row(
      tags,
      { group: 'tickets', text: `#${t.id} ${t.subject} ${t.nickname || ''}` },
      `<div class="desk-row-main">
         <b>${e(t.subject)}</b>
         <small><span class="mono">#${t.id}</span>${sepDot}${e(t.nickname || ('用户 #' + t.user_id))}${sepDot}${date(t.created)}${t.assignee ? `${sepDot}<span class="claimed">已认领</span>` : ''}</small>
       </div>
       <span class="type-chip" data-tone="${tTone}">${e(tLabel)}</span>
       ${isOverdue ? '<span class="tag danger">已超时</span>' : ''}
       ${statePill(statusNames[t.status] || t.status, STATUS_TONE[t.status] || 'mute')}
       <button type="button" class="btn secondary" data-go="ticket/${t.id}">处理工单</button>`,
      { glyph: 'clipboard', tone: tTone }
    );
  }).join('');

  return `<div class="kpi-grid">${[
    ['待认领工单', open, open ? '等待分配或认领' : '队列为空', open ? 'warn' : 'ok', 'clipboard'],
    ['处理与复核中', busy, busy ? '需尽快跟进结案' : '无积压工单', 'info', 'clock'],
    ['超时预警工单', overdue, overdue ? '已超出响应时限' : '全部时效正常', overdue ? 'danger' : 'ok', 'alert'],
  ].map(kpiCard).join('')}</div>
  <section class="panel desk-panel">
    ${panelHead('全站工单队列', '<button type="button" class="text-button" data-action="ops-refresh">刷新</button>')}
    ${chips('tickets', [['open', '待处理'], ['processing', '处理中'], ['review', '待复核'], ['resolved', '已解决'], ['overdue', '超时']])}
    ${list.length ? `<div class="desk-list">${rows}</div>` : deskEmpty('当前没有工单记录')}
  </section>`;
}

function fundsSection({ rows }) {
  const list = Array.isArray(rows) ? rows : [];
  const off = list.filter(r => !r.consistent);
  const held = list.reduce((s, r) => s + (r.held || 0), 0);
  const kpis = [
    ['对账订单数', list.length, '全部为平台托管模拟账本', 'info', 'list'],
    ['待结算托管合计', `¥${money(held)}`, '交易未最终完结的托管总额', 'warn', 'wallet'],
    ['账目不一致', off.length, off.length ? '请人工核查关联订单' : '全部平账一致', off.length ? 'danger' : 'ok', off.length ? 'alert' : 'check'],
  ];
  const cell = (label, value) => `<span><small>${label}</small><b>¥${money(value)}</b></span>`;
  return `<div class="kpi-grid">${kpis.map(kpiCard).join('')}</div>
    <section class="panel desk-panel">
      ${panelHead('模拟资金对账明细')}
      <p class="desk-lead">核对公式：支付金额 ＝ 退款金额 ＋ 净结算 ＋ 待结算。所有数值以服务端账本为准。</p>
      ${list.length ? `<div class="desk-table">${list.map(r => `
        <div class="desk-row recon-row">
          <span class="row-glyph" data-tone="${r.consistent ? 'ok' : 'danger'}">${icon(r.consistent ? 'check' : 'alert')}</span>
          <div class="desk-row-main">
            <b>订单 <span class="mono">#${r.id}</span></b>
            <small>${e(statusNames[r.status] || r.status)}</small>
          </div>
          <div class="recon-amounts">
            ${cell('支付', r.payment)}${cell('退款', r.refund)}${cell('净结算', r.net_settlement)}${cell('待结算', r.held)}
          </div>
          ${statePill(r.consistent ? '账目一致' : '需要核查', r.consistent ? 'ok' : 'danger')}
        </div>`).join('')}</div>` : deskEmpty('暂无资金对账流水')}
    </section>`;
}

// --- 5. 在校生认证、爽约核验与内容治理 ------------------------------------

function verifySection(data) {
  const ov = data.overview || {};
  const queue = Array.isArray(data.verify_queue) ? data.verify_queue : [];
  const noShowQueue = Array.isArray(data.no_show_queue) ? data.no_show_queue : [];

  const kpis = [
    ['待审身份认证', queue.length, `全站已认证在校生 ${ov.verified_users || 0} / ${ov.total_users || 0} 人`, queue.length ? 'warn' : 'ok', 'shield'],
    ['待核实爽约报备', noShowQueue.length, noShowQueue.length ? '核实无故爽约将记入近 30 天信用档案' : '近期无待判爽约争议', noShowQueue.length ? 'danger' : 'ok', 'alert'],
  ];

  const verifyRows = queue.length
    ? queue.map(item => `<div class="desk-row">
        <div class="desk-row-main">
          <b>${e(item.nickname)}（#${item.user_id}）</b>
          <small>${e(item.college || '')} ${e(item.major || '')} · 说明：${e(item.detail?.student_hint || item.subject)}</small>
          ${item.detail?.campus_email ? `<small>校园邮箱：${e(item.detail.campus_email)}</small>` : ''}
          <small>申请时间：${date(item.created)}</small>
        </div>
        <div class="desk-row-actions">
          ${item.detail?.proof_upload_id ? `<button type="button" class="btn ghost sm" data-action="preview-verify-proof" data-proof="${e(item.detail.proof_upload_id)}">查看证件图</button>` : ''}
          <button type="button" class="btn primary sm" data-action="verify-campus-decide" data-id="${item.id}" data-approved="1">通过认证</button>
          <button type="button" class="btn secondary sm" data-action="verify-campus-decide" data-id="${item.id}" data-approved="0">驳回</button>
        </div>
      </div>`).join('')
    : deskEmpty('当前没有待审核的在校生身份认证申请');

  const noShowRows = noShowQueue.length
    ? noShowQueue.map(item => `<div class="desk-row">
        <div class="desk-row-main">
          <b>${e(item.subject)}（报备人：${e(item.nickname)}）</b>
          <small>说明：${e(item.body || '')}</small>
          <small>报备时间：${date(item.created)}</small>
        </div>
        <div class="desk-row-actions">
          <button type="button" class="btn danger sm" data-action="no-show-decide" data-id="${item.id}" data-confirmed="1">核实爽约</button>
          <button type="button" class="btn secondary sm" data-action="no-show-decide" data-id="${item.id}" data-confirmed="0">驳回</button>
        </div>
      </div>`).join('')
    : deskEmpty('当前没有待处理的放鸽子爽约报备');

  return `<div class="kpi-grid">${kpis.map(kpiCard).join('')}</div>
    <section class="panel desk-panel">
      ${panelHead(`待审核在校生认证（${queue.length}）`)}
      ${verifyRows}
    </section>
    <section class="panel desk-panel">
      ${panelHead(`待核实放鸽子爽约报备（${noShowQueue.length}）`)}
      ${noShowRows}
    </section>`;
}

function contentSection({ messages, posts }) {
  const all = [
    ...(messages || []).map(m => ['message', m]),
    ...(posts || []).map(p => ['post', p]),
  ].sort((a, b) => (b[1].created || 0) - (a[1].created || 0));
  const removed = all.filter(([, it]) => it.removed).length;
  const rowsHtml = all.map(([kind, item]) => {
    const label = kind === 'message' ? '聊天消息' : '社区帖子';
    const verdict = item.moderation?.verdict || item.moderation?.level || 'review';
    const tone = verdict === 'report' ? 'danger' : 'warn';
    const hits = (item.moderation?.hits || []).map(h => h.word || h).filter(Boolean);
    const flat = String(item.body || '').replace(/\s+/g, ' ');
    const excerpt = flat.length > 90 ? flat.slice(0, 90) + '…' : flat;
    const where = kind === 'message'
      ? `${e(item.nickname)} · ${e(item.room_name || '私聊')}`
      : `${e(item.nickname)} · ${e(item.topic || '无标题')}`;
    const tags = [kind, item.removed ? 'removed' : 'live', verdict];
    return row(
      tags,
      { group: 'content', text: `#${item.id} ${item.body || ''} ${item.nickname} ${hits.join(' ')}` },
      `<div class="desk-row-main"><b>${e(excerpt || '(空内容)')}</b>
         <small><span class="mono">${label} #${item.id}</span>${sepDot}${where}${sepDot}${date(item.created)}</small>
         ${hits.length ? `<small class="audit-reason">命中：${e(hits.slice(0, 6).join('、'))}</small>` : ''}</div>
       ${statePill(item.removed ? '已移除' : '展示中', item.removed ? 'mute' : 'ok')}
       ${item.removed
         ? `<button type="button" class="btn secondary sm" data-action="content-restore" data-kind="${kind}" data-id="${item.id}">恢复</button>`
         : `<button type="button" class="btn secondary sm danger" data-action="content-remove" data-kind="${kind}" data-id="${item.id}">移除</button>`}`,
      { glyph: kind === 'message' ? 'message' : 'community', tone }
    );
  }).join('');

  return `<section class="panel desk-panel">
    ${panelHead('待人工复核内容', '<button type="button" class="btn secondary sm" data-go="staff/content">进入客服处理台</button>')}
    <p class="desk-lead">自动审核标记为「送审」的聊天消息与帖子会进入此处。移除采用软删除，核实无误可随时恢复。</p>
    <div class="desk-summary">
      <span>共 <b>${all.length}</b> 条待判内容</span>
      ${removed ? `<span class="desk-summary-flag">已移除 <b>${removed}</b></span>` : '<span class="muted">全部仍在展示</span>'}
    </div>
    ${chips('content', [['live', '展示中'], ['removed', '已移除'], ['message', '聊天消息'], ['post', '社区帖子']])}
    ${all.length ? `<div class="desk-list">${rowsHtml}</div>` : deskEmpty('近期没有需要人工复核的聊天或帖子')}
  </section>`;
}

// --- 6. 敏感词库 ----------------------------------------------------------

function wordRow(w) {
  const tone = ACTION_TONE[w.action] || 'mute';
  return row(
    [w.action, w.custom ? 'custom' : 'builtin'],
    { group: 'words', text: `${w.word} ${w.category}` },
    `<div class="desk-row-main">
       <b>${e(w.word)}</b>
       <small>${e(w.category)}${sepDot}${e(ACTION_NAMES[w.action] || w.action)}${sepDot}来源 ${e(w.source)}</small>
     </div>
     ${statePill(ACTION_NAMES[w.action] || w.action, tone)}
     <button type="button" class="text-button danger" data-action="word-remove" data-word="${e(w.word)}">停用</button>`,
    { glyph: 'shield', tone }
  );
}

function wordsSection({ data }) {
  const words = data.words || [];
  const disabled = data.disabled || [];
  return `<div class="kpi-grid">${[
    ['启用中词条', data.total, '参与实时扫描', 'info', 'shield'],
    ['运营自定义', data.custom_count, '随时可停用', 'violet', 'plus'],
    ['已停用', disabled.length, '不参与扫描', disabled.length ? 'warn' : 'ok', 'close'],
  ].map(kpiCard).join('')}</div>
  <section class="panel desk-panel">
    ${panelHead('新增词条')}
    <p class="desk-lead">词条至少 2 个字符，避免单字大面积误伤。保存后立即生效，无需重启服务。</p>
    <form id="word-add-form" class="desk-form-row" data-group="words">
      <label class="field"><span>词条</span><input name="word" required minlength="2" maxlength="40" placeholder="如：代跑体测"></label>
      <label class="field"><span>分类</span><input name="category" maxlength="20" placeholder="如：校园违规"></label>
      <label class="field"><span>处置</span>
        <select name="action">
          <option value="block">拦截（直接拒绝发送）</option>
          <option value="review">送审（放行但进队列）</option>
          <option value="report">仅记录</option>
        </select>
      </label>
      <button type="submit" class="btn primary">新增</button>
    </form>
  </section>
  <section class="panel desk-panel">
    ${panelHead('词条列表', `<span class="desk-hint">共 ${words.length} 条</span>`)}
    <form id="desk-search-form" data-group="words" class="desk-search">
      ${icon('search')}<input name="q" type="search" placeholder="搜词条或分类" aria-label="搜索词条">
      <button type="submit" class="btn secondary">搜索</button>
    </form>
    ${chips('words', [['block', '拦截'], ['review', '送审'], ['report', '仅记录'], ['custom', '运营自定义']])}
    ${words.length ? `<div class="desk-list">${words.map(wordRow).join('')}</div>` : deskEmpty('词表是空的')}
  </section>
  ${disabled.length ? `<section class="panel desk-panel">
    ${panelHead('已停用的词条', `<span class="desk-hint">共 ${disabled.length} 条</span>`)}
    <p class="desk-lead">停用只记录在数据目录，不修改仓库内置词表，随时可恢复启用。</p>
    <div class="desk-list">${disabled.map(w => `<div class="desk-row">
      <div class="desk-row-main"><b>${e(w)}</b><small>当前不参与扫描</small></div>
      <button type="button" class="btn secondary" data-action="word-restore" data-word="${e(w)}">启用</button>
    </div>`).join('')}</div>
  </section>` : ''}`;
}

// --- 7. 操作审计 ----------------------------------------------------------

function auditRow(a, names) {
  const label = AUDIT_LABELS[a.type] || a.type;
  const tone = AUDIT_TONES[a.type] || 'info';
  const glyph = AUDIT_GLYPHS[a.type] || 'list';
  const who = id => names[id] || (a.actor_name && id === a.actor ? a.actor_name : `#${id}`);
  const meta = [
    `<span class="mono">#${a.id}</span>`,
    `操作人 ${e(who(a.actor))}`,
    a.target ? `对象 ${e(who(a.target))}` : '',
    date(a.created),
  ].filter(Boolean).join(sepDot);
  return `<div class="desk-row audit-row" data-group="audit" data-tags="${e(a.type)}" data-search="${e(`${a.type} ${label} ${a.reason || ''} #${a.id}`)}">
    <span class="audit-dot" data-tone="${tone}">${icon(glyph)}</span>
    <div class="desk-row-main">
      <b>${e(label)}</b>
      <small>${meta}</small>
      ${a.reason ? `<p class="audit-reason">${e(a.reason)}</p>` : ''}
    </div>
    ${a.delta ? statePill(`${a.delta > 0 ? '+' : ''}${a.delta} 分`, a.delta < 0 ? 'danger' : 'ok') : ''}
    ${a.ticket_id ? `<button type="button" class="btn secondary" data-go="ticket/${a.ticket_id}">工单 #${a.ticket_id}</button>` : ''}
  </div>`;
}

function auditSection({ rows, params }) {
  const type = params.get('type') || '';
  const actor = params.get('actor') || '';
  const since = params.get('since') || '';
  const until = params.get('until') || '';
  const names = {};
  return `<section class="panel desk-panel">
    ${panelHead('审计处置流水记录', '<button type="button" class="btn secondary" data-action="audit-export">导出表格</button>')}
    <p class="desk-lead">按操作类型、操作人编号与时间范围检索全站管理记录并导出备份表格。</p>
    <form id="audit-filter-form" class="desk-form-row">
      <label class="field"><span>类型</span>
        <select name="type">
          <option value="">全部类型</option>
          ${Object.entries(AUDIT_LABELS).map(([k, v]) =>
            `<option value="${k}" ${type === k ? 'selected' : ''}>${e(v)}</option>`).join('')}
        </select>
      </label>
      <label class="field"><span>操作人用户编号</span><input name="actor" inputmode="numeric" placeholder="留空=全部" value="${e(actor)}"></label>
      <label class="field"><span>起始日期</span><input name="since" type="date" value="${e(since)}"></label>
      <label class="field"><span>截止日期</span><input name="until" type="date" value="${e(until)}"></label>
      <button type="submit" class="btn primary">筛选</button>
    </form>
    ${rows.length
      ? `<div class="desk-list audit-list">${rows.map(a => auditRow(a, names)).join('')}</div>`
      : deskEmpty('没有符合条件的记录')}
  </section>`;
}

// --- 8. 智能客服、经营大屏与营销生长 --------------------------------------

const NEWROUND_LABELS = { active: '进行中', inactive: '已停用', expired: '已过期', unused: '未使用', used: '已使用', pending: '待审核', approved: '已通过', returning: '退货运输中', received: '已验收待退款', refunded: '已退款', rejected: '已驳回', cancelled: '已撤销' };

function afterSalesSection(data, role, activeStatus = '') {
  const items = data.items || [], counts = data.counts || {};
  const canHandle = ['support', 'admin', 'owner'].includes(role);
  const canRefund = ['admin', 'owner'].includes(role);
  const statuses = ['', 'pending', 'approved', 'returning', 'received', 'refunded', 'rejected', 'cancelled'];
  const chips = `<div class="desk-chips" role="tablist" aria-label="售后状态筛选">${statuses.map(s => `<button type="button" class="chip ${activeStatus === s ? 'active' : ''}" data-go="admin/after-sales${s ? '?status=' + s : ''}">${s ? e(NEWROUND_LABELS[s] || s) : '全部'}${s ? ` <small>${counts[s] || 0}</small>` : ` <small>${Object.values(counts).reduce((a, b) => a + Number(b || 0), 0)}</small>`}</button>`).join('')}</div>`;
  const cards = items.length ? items.map(c => `<section class="panel desk-panel after-sale-admin-card" data-case="${c.id}">
      <header class="desk-panel-head"><div><h2>售后 #${c.id} · 订单 #${c.order_id} <span class="state-pill ${c.status === 'refunded' ? 'ok' : c.status === 'rejected' || c.status === 'cancelled' ? 'mute' : 'warn'}">${e(c.status_label || NEWROUND_LABELS[c.status] || c.status)}</span></h2>
      <p class="muted">买家 ${e(c.buyer || '')} · 卖家 ${e(c.seller || '')} · ${c.kind === 'return_refund' ? '退货退款' : '仅退款'} · 申请退款 ¥${money(c.amount)}</p></div><span class="tag">${c.kind === 'return_refund' ? '退货退款' : '仅退款'}</span></header>
      <p><b>原因：</b>${e(c.reason)}${c.description ? ` · ${e(c.description)}` : ''}</p>
      ${(c.evidence || []).length ? `<div class="after-sale-evidence">${c.evidence.map(id => `<a href="/media/${e(id)}" target="_blank" rel="noopener"><img src="/media/${e(id)}?size=thumb" alt="售后凭证" loading="lazy"></a>`).join('')}</div>` : ''}
      ${c.return_tracking ? `<p class="muted">退货物流：${e(c.return_tracking)} ${e(c.return_note || '')}</p>` : ''}
      ${c.review_note ? `<p class="muted">处理备注：${e(c.review_note)}</p>` : ''}
      ${c.refund_ref ? `<p class="muted">模拟退款凭证：${e(c.refund_ref)}</p>` : ''}
      <div class="order-actions">
        ${canHandle && c.status === 'pending' ? `<button type="button" class="btn primary sm" data-action="admin-after-sale-review" data-id="${c.id}">审核申请</button>` : ''}
        ${canHandle && c.kind === 'return_refund' && c.status === 'returning' ? `<button type="button" class="btn primary sm" data-action="admin-after-sale-receive" data-id="${c.id}">确认验收</button>` : ''}
        ${canRefund && ((c.kind === 'refund_only' && c.status === 'approved') || (c.kind === 'return_refund' && c.status === 'received')) ? `<button type="button" class="btn primary sm" data-action="admin-after-sale-refund" data-id="${c.id}">执行模拟退款</button>` : ''}
        <button type="button" class="btn secondary sm" data-action="ask-ai">问问 codex龙娘</button>
      </div>
    </section>`).join('') : '<p class="muted desk-empty">当前没有符合条件的售后单。</p>';
  return `<section class="desk-panel after-sales-admin"><div class="desk-panel-head"><div><h2>售后处置台</h2><p class="muted">状态机：待审核 → 已通过 →（退货退款）退货运输中 → 已验收 → 已退款；退款入账仅管理员/所有者，全流程写审计并自动退回优惠券。</p></div></div>${chips}${cards}</section>`;
}

function couponsSection(data, role) {
  const templates = data.templates || [], grants = data.grants || [], s = data.summary || {};
  const fmtValue = t => t.kind === 'percent' ? `减免 ${t.discount_value}%` : `立减 ¥${money(t.discount_value)}`;
  return `<section class="desk-panel coupons-admin">
    <div class="desk-panel-head"><div><h2>优惠券 / 活动中心</h2><p class="muted">配置券模板与活动位：满减/折扣、发放总量、每人限领、有效期；用户领取/下单核销、取消或退款自动退回并留审计。</p></div>
    <div class="listing-head-btns"><button type="button" class="btn secondary sm" data-action="ask-ai">问问 codex龙娘</button><button type="button" class="btn primary sm" data-action="coupon-admin-new">新建优惠券模板</button></div></div>
    <div class="kpi-grid coupons-kpis">
      <div class="kpi"><span class="kpi-body"><span class="kpi-label">券模板 / 活动位</span><b class="kpi-value">${s.templates || 0}</b><small class="kpi-hint">含启用与停用</small></span></div>
      <div class="kpi"><span class="kpi-body"><span class="kpi-label">已领取</span><b class="kpi-value">${s.claimed_total || 0}</b><small class="kpi-hint">累计领取张数</small></span></div>
      <div class="kpi"><span class="kpi-body"><span class="kpi-label">已核销</span><b class="kpi-value">${s.used || 0}</b><small class="kpi-hint">已随订单使用</small></span></div>
    </div>
    <div class="desk-table-wrap"><table class="desk-table"><thead><tr><th>模板</th><th>类型/额度</th><th>门槛</th><th>领取/总量</th><th>核销</th><th>限领</th><th>有效期</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${templates.map(t => `<tr><td><b>${e(t.title)}</b><small>${e(t.description || '')}</small></td><td>${e(fmtValue(t))}</td><td>满 ¥${money(t.min_spend)}</td><td>${t.claimed_count}/${t.total_stock}<small>剩 ${t.remaining}</small></td><td>${t.used_count}</td><td>${t.per_user_limit}</td><td>${t.valid_from ? date(t.valid_from) : '—'}<small>至 ${t.valid_until ? date(t.valid_until) : '长期'}</small></td><td><span class="state-pill ${t.state === 'active' ? 'ok' : 'mute'}">${e(NEWROUND_LABELS[t.state] || t.state)}</span></td><td class="desk-actions"><button type="button" class="btn secondary sm" data-action="coupon-admin-edit" data-id="${t.id}">编辑</button><button type="button" class="btn secondary sm" data-action="coupon-admin-toggle" data-id="${t.id}" data-active="${t.active ? '1' : '0'}">${t.active ? '停用' : '启用'}</button></td></tr>`).join('') || '<tr><td colspan="9" class="muted">暂无优惠券模板，点击右上角“新建优惠券模板”。</td></tr>'}
    </tbody></table></div>
    <h3 class="ai-matrix-title">最近领取记录</h3>
    <div class="desk-table-wrap"><table class="desk-table"><thead><tr><th>领取 #</th><th>用户</th><th>优惠券</th><th>状态</th><th>领取时间</th><th>使用订单</th></tr></thead><tbody>
      ${grants.map(g => `<tr><td>${g.grant_id}</td><td>${e(g.nickname || ('#' + g.user_id))}</td><td>${e(g.title || '')}</td><td>${e(NEWROUND_LABELS[g.status] || g.status)}</td><td>${date(g.claimed_at)}</td><td>${g.order_id ? `#${g.order_id}` : '—'}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">暂无领取记录</td></tr>'}
    </tbody></table></div>
  </section>`;
}

function aiSection(data, tools = [], logs = []) {
  const s = data.settings || {}, u = data.usage || {}, k = data.knowledge || {};
  const perm = data.permissions || [];
  const cell = v => v ? '<span class="state-pill ok">可</span>' : '<span class="state-pill mute">—</span>';
  const rows = perm.map(p => `<tr><td>${e(p.cap)}</td><td>${cell(p.user)}</td><td>${cell(p.support)}</td><td>${cell(p.admin)}</td><td>${cell(p.developer)}</td></tr>`).join('');
  const days = (u.days || []).map(d => `<span class="ai-usage-day"><b>${Number(d.count) || 0}</b><small>${e(String(d.day).slice(5))}</small></span>`).join('')
    || '<span class="muted">最近 7 天还没有调用</span>';
  const top = (u.top || []).map(x => `<li><span>${e(x.nickname || ('#' + x.user_id))}</span><b>${Number(x.count) || 0}</b></li>`).join('')
    || '<li class="muted">暂无</li>';
  return `<section class="desk-panel ai-admin">
    <div class="desk-panel-head">
      <div><h2>智能客服</h2><p>${e(data.provider || '服务接口')} · ${e(data.model || '默认模型')} · ${data.key_configured ? '密钥已配置' : '未配置密钥（使用内置知识库摘录）'}</p></div>
      <span class="state-pill ${s.enabled ? 'ok' : 'mute'}">${s.enabled ? '已启用' : '已关闭'}</span>
    </div>
    <form id="ai-settings-form" class="ai-settings-form">
      <label class="checkbox"><input type="checkbox" name="enabled" ${s.enabled ? 'checked' : ''}> 启用智能客服（关闭后客服页宠物、工单建议均暂停）</label>
      <div class="ai-limit-grid">
        <label class="field"><span>普通用户每日次数</span><input type="number" name="daily_limit" min="1" max="500" value="${Number(s.daily_limit) || 30}"></label>
        <label class="field"><span>客服 / 管理员每日次数</span><input type="number" name="staff_daily_limit" min="1" max="500" value="${Number(s.staff_daily_limit) || 100}"></label>
      </div>
      <button type="submit" class="btn primary">保存设置</button>
    </form>
    <div class="ai-admin-grid">
      <section class="ai-admin-card"><h3>最近 7 天用量</h3><p class="ai-big">${Number(u.total) || 0}<small>次</small></p><div class="ai-usage-days">${days}</div></section>
      <section class="ai-admin-card"><h3>调用最多</h3><ol class="ai-top">${top}</ol></section>
      <section class="ai-admin-card"><h3>知识库</h3><p class="ai-big">${Number(k.chunks) || 0}<small>条片段</small></p><p class="muted">${k.vector ? '向量检索' : '关键词检索'} · ${e(k.source || '')}</p>${data.reload_supported ? '<button type="button" class="btn secondary" data-action="ai-reload">重新载入知识库</button>' : '<p class="muted">线上知识库随部署更新。</p>'}</section>
    </div>
    <div class="ai-admin-grid newround-ai-model">
      <section class="ai-admin-card"><h3>模型配置（DeepSeek V4.1 Flash 1214）</h3>
        <p class="ai-big">${e(data.model_display || 'DeepSeek V4.1 Flash 1214')}</p>
        <p class="muted">模型 slug：<code>${e(data.model_slug || data.model || '')}</code></p>
        <p class="muted">提供方：${e(data.provider || 'api')} · 端点：<code>${e(data.base_url || '')}</code></p>
        <p class="muted">API Key：${data.key_configured ? '已配置（****）' : '未配置（保留 mock/规则降级）'}${data.api_key_storage === 'memory' ? ' · 仅当前进程内存（未落盘，重启失效）' : ''}${data.api_key_env ? ` · 凭据引用 <code>${e(data.api_key_env)}</code>` : ''} · mock 模式：${data.mock_mode ? '是' : '否'}</p>
        <p class="muted">slug 来源：${e(data.model_slug_source || '')}${data.model_slug_verified ? '' : '（模型标识可配置，未经核实不宣称已核实；正式 slug 待主人确认）'}</p>
        <form id="ai-config-form" class="ai-config-form">
          <div class="ai-config-grid">
            <label class="field"><span>提供方</span><select name="provider">${[['api','api · OpenAI 兼容（DeepSeek 等）'],['openai_compatible','openai_compatible · 兼容端点'],['ollama','ollama · 本机 Ollama'],['mock','mock · 规则/摘录降级']].map(([v,t])=>`<option value="${v}" ${(data.provider||'api')===v?'selected':''}>${t}</option>`).join('')}</select></label>
            <label class="field"><span>接口地址 base_url（仅官方 DeepSeek/服务器白名单 HTTPS；本机回环 mock 仅 mock 模式且仅 http）</span><input type="url" name="base_url" value="${e(data.base_url || '')}" maxlength="300" placeholder="https://api.deepseek.com/chat/completions"></label>
            <label class="field"><span>模型 slug（可配置占位，正式 slug 待主人确认）</span><input type="text" name="model" value="${e(data.model_slug || data.model || '')}" maxlength="120" required></label>
            <label class="field"><span>API Key（仅写不读；直接写入仅存当前进程内存，不落盘）</span><input type="password" name="api_key" value="" autocomplete="new-password" maxlength="512" placeholder="${data.key_configured ? '已配置（留空保持不变）' : '未配置（留空不变）'}"></label>
            <label class="field"><span>密钥环境变量引用 api_key_env（持久化，仅引用名、无明文）</span><select name="api_key_env"><option value="">保持当前引用（${e(data.api_key_env || '未设置')}）</option><option value="HC_AI_API_KEY">HC_AI_API_KEY</option><option value="DEEPSEEK_API_KEY">DEEPSEEK_API_KEY</option><option value="HC_AI_API_KEY_OWNER">HC_AI_API_KEY_OWNER</option></select></label>
          </div>
          <div class="ai-config-actions">
            <label class="checkbox"><input type="checkbox" name="clear_api_key"> 清除已保存的 API Key</label>
            <button type="submit" class="btn primary sm">保存模型 / 接口 / 密钥</button>
            <button type="button" class="btn secondary sm" data-action="ai-probe">探测模型配置 / 连通 / 额度</button>
          </div>
        </form>
        <p class="muted ai-footnote">受控写接口 /api/admin/ai/config 仅 developer/owner 可用（后端二次校验）；配置文件 private/ai-provider.json 仅保存 provider/base_url/model/api_key_env 引用与更新时间，<b>不保存明文 API Key</b>；后台直接写入的 Key 仅保存在当前进程内存、不落盘（重启失效并提示），持久化请使用 api_key_env 环境变量/服务器密钥引用；接口与页面只回显固定掩码 **** 与是否已配置，不写入业务库/审计/日志/前端存储。</p>
      </section>
      <section class="ai-admin-card"><h3>额度与降级</h3><p class="muted">普通用户每日 ${Number(s.daily_limit) || 0} 次 · 客服/管理员每日 ${Number(s.staff_daily_limit) || 0} 次。</p><p class="muted">未配置云端 Key 或本地 ai_service 不可达时，客服问答自动走内置知识库/规则降级，页面持续可用。</p></section>
    </div>
    <h3 class="ai-matrix-title">AI 权限矩阵（旧版能力）</h3>
    <div class="ai-matrix-wrap"><table class="ai-matrix"><thead><tr><th>能力</th><th>普通用户</th><th>客服</th><th>管理员</th><th>开发者</th></tr></thead><tbody>${rows}</tbody></table></div>
    <h3 class="ai-matrix-title">AI 工具权限矩阵（统一 Tool Registry）</h3>
    <div class="ai-matrix-wrap"><table class="ai-matrix newround-tool-matrix"><thead><tr><th>工具</th><th>模块</th><th>风险</th><th>最低角色</th><th>允许角色</th></tr></thead><tbody>
      ${tools.map(t => `<tr><td><b>${e(t.title || t.name)}</b><small>${e(t.name)}</small></td><td>${e(t.module || '')}</td><td><span class="state-pill ${t.risk === 'read' ? 'ok' : t.risk === 'danger' ? 'danger' : 'warn'}">${e(t.risk || '')}</span></td><td>${e(t.min_role || '')}</td><td>${e((t.roles || []).join(', '))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">暂无已注册工具</td></tr>'}
    </tbody></table></div>
    <h3 class="ai-matrix-title">最近 AI 工具调用日志</h3>
    <div class="ai-matrix-wrap"><table class="ai-matrix newround-tool-logs"><thead><tr><th>时间</th><th>操作者</th><th>工具</th><th>模块</th><th>风险</th><th>状态</th><th>参数摘要</th><th>幂等键</th></tr></thead><tbody>
      ${logs.map(l => `<tr><td>${date(l.created)}</td><td>#${l.actor}</td><td>${e(l.tool || '')}</td><td>${e(l.module || '')}</td><td>${e(l.risk || '')}</td><td><span class="state-pill ${l.status === 'executed' || l.status === 'read' ? 'ok' : l.status === 'proposed' ? 'warn' : 'mute'}">${e(l.status || '')}</span></td><td><code>${e(l.args_summary || '')}</code></td><td>${e(l.idempotency_key || '—')}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">暂无 AI 工具调用记录</td></tr>'}
    </tbody></table></div>
    <p class="muted ai-footnote">模型/接口/Key 由受控写接口（/api/admin/ai/config，仅 developer/owner，后端二次校验）管理并保存到数据目录受限权限文件 private/ai-provider.json；API Key 仅写不读、不落业务库/审计/日志，仅回显掩码与是否已配置。环境变量 HC_AI_PROVIDER / HC_AI_API_URL / HC_AI_MODEL / HC_AI_API_KEY 仍作为默认回退；启动 ai_service 时将 HC_AI_CONTROL_FILE 指向同一文件即可热加载。</p>
  </section>`;
}

function dashboardSection(d) {
  const days = d.days || [];
  const cats = d.categories || [];
  const colleges = d.colleges || [];
  const risks = d.risk_radar || [];
  const schedules = d.schedules || [];
  const eco = d.eco_counts || {};
  const charity = d.charity || {};
  const maxDay = Math.max(1, ...days.map(x => (x.products || 0) + (x.orders || 0) + (x.unlocks || 0)));
  const maxCat = Math.max(1, ...cats.map(x => (x.available || 0) + (x.sold || 0)));
  const maxCol = Math.max(1, ...colleges.map(x => Number(x.items || 0)));

  const kpis = [
    ['生态在架条目', (eco.rental || 0) + (eco.skill || 0) + (eco.note || 0) + (eco.group || 0), `短租 ${eco.rental || 0} · 技能 ${eco.skill || 0} · 资料 ${eco.note || 0} · 拼团 ${eco.group || 0}`, 'ok', 'community', 'eco/rental'],
    ['风控雷达预警', risks.length, risks.length ? '发现疑似高频倒爷/爽约/敏感告警' : '全校账号健康，暂无高危告警', risks.length ? 'danger' : 'ok', 'shield', ''],
    ['公益回收 / 盲盒', (charity.recycle_total || 0) + (charity.blindbox_total || 0), `毕业回收 ${charity.recycle_total || 0} 寝 · 新生盲盒 ${charity.blindbox_total || 0} 份`, 'violet', 'heart', 'eco/charity'],
    ['节日自动排期', schedules.filter(s => s.enabled).length, `已启用 ${schedules.filter(s => s.enabled).length}/${schedules.length} 个黄金节点自动上下线`, 'info', 'clock', ''],
  ];

  const trendBars = `<div class="dash-trend">${days.map(x => {
    const tot = (x.products || 0) + (x.orders || 0) + (x.unlocks || 0);
    const h = Math.max(10, Math.round(tot * 100 / maxDay));
    return `<div class="dash-col" title="${e(x.day)}：上架 ${x.products} / 下单 ${x.orders} / 解锁 ${x.unlocks}"><span class="dash-val">${tot}</span><div class="dash-bar-wrap"><i style="height:${h}%"></i></div><small>${e(x.day)}</small></div>`;
  }).join('')}</div>`;

  const catBars = `<div class="chart-bars">${cats.map(c => `<div class="chart-bar-row"><span class="bar-label">${e(c.label)}</span><div class="bar-track"><i style="width:${Math.max(8, Math.round(((c.available||0)+(c.sold||0)) * 100 / maxCat))}%"></i></div><b>在售 ${c.available} / 已出 ${c.sold}</b></div>`).join('')}</div>`;
  const colBars = `<div class="chart-bars">${colleges.slice(0, 6).map(c => `<div class="chart-bar-row"><span class="bar-label">${e(c.college)}</span><div class="bar-track"><i style="width:${Math.max(8, Math.round((c.items||0) * 100 / maxCol))}%"></i></div><b>${c.items} 件 · 减碳 ${c.carbon_kg}kg</b></div>`).join('') || '<p class="muted">暂无学院交易数据</p>'}</div>`;

  const riskRows = risks.length
    ? risks.map(r => `<div class="desk-row">
        <div class="desk-row-main">
          <b>${e(r.nickname)}（#${r.user_id}）<span class="tag ${r.level === '高危' ? 'danger' : ''}">${e(r.level)} · 风险分 ${r.risk_score}</span></b>
          <small>${e(r.college || '')} · 信誉 ${r.credit}/100 · 状态：${e(r.status)}</small>
          <small>触发规则：${e((r.reasons || []).join('；'))}</small>
        </div>
        <div class="desk-row-actions">
          <button type="button" class="btn secondary sm" data-go="dossier/${r.user_id}">查档案</button>
        </div>
      </div>`).join('')
    : deskEmpty('风控雷达实时巡检正常', '未发现高频刷解锁、疑似职业倒爷或异常爽约账号');

  const scheduleRows = schedules.map((s, idx) => `<div class="schedule-row" data-sch-idx="${idx}">
    <label class="bundle-check"><input type="checkbox" name="sch_enabled_${idx}" value="1"${s.enabled ? ' checked' : ''}><b>${e(s.name)}</b><small>（每年 ${e(s.start)} 至 ${e(s.end)} 自动生效）</small></label>
    <div class="form-grid">
      <input type="hidden" name="sch_id_${idx}" value="${e(s.id)}">
      <input type="hidden" name="sch_name_${idx}" value="${e(s.name)}">
      <input type="hidden" name="sch_cat_${idx}" value="${e(s.category || '')}">
      <input type="hidden" name="sch_bundle_${idx}" value="${s.bundle_only ? '1' : '0'}">
      <label class="field"><span>角标</span><input type="text" name="sch_badge_${idx}" value="${e(s.badge)}" maxlength="12"></label>
      <label class="field"><span>标题</span><input type="text" name="sch_title_${idx}" value="${e(s.title)}" maxlength="40"></label>
      <label class="field"><span>开始月日 (MM-DD)</span><input type="text" name="sch_start_${idx}" value="${e(s.start)}" maxlength="5"></label>
      <label class="field"><span>结束月日 (MM-DD)</span><input type="text" name="sch_end_${idx}" value="${e(s.end)}" maxlength="5"></label>
    </div>
  </div>`).join('');

  return `<div class="kpi-grid">${kpis.map(kpiCard).join('')}</div>
    <section class="desk-panel">${panelHead('近 7 天全站活跃与交易走势（上架 + 下单 + 解锁联系）')}${trendBars}</section>
    <div class="eco-charity-grid">
      <section class="desk-panel">${panelHead('四大商品分类库存与成交')}${catBars}</section>
      <section class="desk-panel">${panelHead('各学院环保流转排行')}${colBars}</section>
    </div>
    <section class="desk-panel">${panelHead('全链路校园反欺诈与防倒爷风控雷达')}${riskRows}</section>
    <section class="desk-panel">
      ${panelHead('节日黄金节点专题自动排期（到日期首页自动开启）')}
      <form id="campaign-schedules-form" data-count="${schedules.length}" class="growth-campaign-form">
        ${scheduleRows}
        <button type="submit" class="btn primary">保存全部节日定时排期</button>
      </form>
    </section>`;
}

function growthSection(data) {
  const ov = data.overview || {};
  const w7 = data.last_7d || {};
  const camp = data.campaign || {};
  const gaps = Array.isArray(data.search_gaps) ? data.search_gaps : [];
  const kpis = [
    ['活跃用户', ov.total_users || 0, `已认证在校生 ${ov.verified_users || 0} 人`, 'ok', 'user', 'admin/people'],
    ['近7天上架', w7.new_products || 0, `当前在售 ${ov.available_products || 0} 件 · 已出 ${ov.sold_products || 0} 件`, 'info', 'tag', 'admin/goods'],
    ['近7天互动', (w7.contact_unlocks || 0) + (w7.qa_questions || 0), `解锁联系 ${w7.contact_unlocks || 0} 次 · 公开提问 ${w7.qa_questions || 0} 条`, 'violet', 'message', ''],
    ['待审认证 / 爽约', (ov.pending_verifies || 0) + (ov.pending_no_shows || 0), `认证 ${ov.pending_verifies || 0} · 爽约 ${ov.pending_no_shows || 0} · 求购 ${ov.open_wants || 0}`, (ov.pending_verifies || ov.pending_no_shows) ? 'warn' : 'ok', 'shield', 'admin/verify'],
  ];
  const gapRows = gaps.length
    ? `<div class="gap-tag-list">${gaps.map(g => `<span class="gap-tag"><b>${e(g.keyword)}</b><em>${g.count} 次</em><button type="button" class="text-button" data-action="gap-to-campaign" data-keyword="${e(g.keyword)}">建征集专题</button><button type="button" class="text-button" data-action="clear-search-gap" data-keyword="${e(g.keyword)}" aria-label="清除热词">×</button></span>`).join('')}</div>`
    : deskEmpty('近期暂无搜不到货的缺口热词', '当同学搜索关键词返回 0 件商品时，会自动汇总到这里');
  return `<div class="kpi-grid">${kpis.map(kpiCard).join('')}</div>
    <section class="desk-panel">
      ${panelHead('校园运营活动专题横幅（首页即时生效）')}
      <form id="campaign-settings-form" class="growth-campaign-form">
        <label class="bundle-check"><input type="checkbox" name="enabled" value="1"${camp.enabled ? ' checked' : ''}><span>在首页频道上方开启校园活动专题横幅</span></label>
        <div class="form-grid">
          <label class="field"><span>专题角标（最多12字）</span><input name="badge" type="text" maxlength="12" value="${e(camp.badge || '校园专题')}" placeholder="如 毕业季清仓"></label>
          <label class="field"><span>专题标题（最多40字）</span><input name="title" type="text" maxlength="40" value="${e(camp.title || '')}" placeholder="如：期末教材大换血，高数线代 5 元起"></label>
          <label class="field"><span>副标题说明（最多80字）</span><input name="subtitle" type="text" maxlength="80" value="${e(camp.subtitle || '')}" placeholder="如：学长学姐带笔记教材与宿舍神器集中转让"></label>
          <label class="field"><span>点击跳转分类</span><select name="category">${[['','全部好物'],['books','教材书籍'],['living','宿舍生活'],['electronics','电子数码'],['sports','运动好物']].map(([v,l])=>`<option value="${v}"${(camp.category||'')===v?' selected':''}>${l}</option>`).join('')}</select></label>
          <label class="field"><span>预设筛选关键词（选填）</span><input name="keyword" type="text" maxlength="24" value="${e(camp.keyword || '')}" placeholder="如：高数 / 台灯"></label>
        </div>
        <label class="bundle-check"><input type="checkbox" name="bundle_only" value="1"${camp.bundle_only ? ' checked' : ''}><span>点击专题时仅看「毕业清仓 / 多件打包特惠」商品</span></label>
        <button type="submit" class="btn primary">保存活动专题设置</button>
      </form>
    </section>
    <section class="desk-panel">
      ${panelHead('供需缺口热词榜（同学们想买但还没人卖）', gaps.length ? '<button type="button" class="btn ghost sm" data-action="clear-search-gap" data-keyword="">清空全部热词</button>' : '')}
      ${gapRows}
    </section>
    <section class="desk-panel">
      ${panelHead('站外提醒通道状态')}
      <p class="muted">${data.smtp_configured ? '✅ 已接入站外校园邮件发信服务：降价、问答、候补释放与面交提醒将自动发送邮件。' : 'ℹ️ 站内实时通知已全线生效；在服务器环境变量配置校园发信账号后，即可自动开启站外邮件异步推送。'}</p>
    </section>`;
}

export async function adminDesk(raw = '') {
  if (!needLogin()) return;
  if (!['admin', 'developer', 'owner'].includes(state.me.role)) {
    shell(heading('权限提示', '这里只对平台管理员或开发者开放',
      '客服的日常工作在「客服工作台」，成员授权、商品置顶、词库与全站运维由管理员负责。') +
      `<section class="panel"><p>如果你是客服，请点顶栏的「客服治理后台」。</p>
       <div class="error-actions">
         <button type="button" class="btn primary" data-go="staff">去客服工作台</button>
         <button type="button" class="btn secondary" data-go="home">回到首页</button>
       </div></section>`, 'staff');
    return;
  }

  const [rawSection, qs] = String(raw || '').split('?');
  const params = new URLSearchParams(qs || '');
  const opsOn = Boolean(state.config?.operations_desk);
  const resolved = resolveAdminSection(rawSection, opsOn);
  if (resolved.blocked) {
    const blockedBody = `<section class="panel desk-panel">
      ${panelHead('该运营分区当前未开放')}
      <p class="desk-lead">当前环境已关闭运营工作台扩展开关，此分区及对应受控接口暂不可访问。</p>
      <div class="error-actions">
        <button type="button" class="btn primary" data-go="admin/overview">返回经营总览</button>
        <button type="button" class="btn secondary" data-go="admin/growth">查看活动专题与缺口</button>
      </div>
    </section>`;
    deskShell('overview', '该运营分区当前未开放', '当前环境已关闭运营工作台扩展开关，此分区及对应接口暂不可访问。', blockedBody, {});
    return;
  }
  const key = resolved.key;
  const currentRole = state.me.role;
  const outOfScope = (currentRole === 'developer' && !['ops', 'ai', 'audit'].includes(key))
    || (currentRole === 'admin' && ['ops', 'ai'].includes(key));
  if (outOfScope) {
    const deniedText = currentRole === 'developer'
      ? '开发者专管系统运维、AI 配置、备份与开发；业务运营、资金与批量处置分区由管理员/所有者负责。'
      : '系统运维与 AI 配置分区由开发者/所有者负责；管理员负责业务运营、审核与报表。';
    const deniedBody = `<section class="panel desk-panel">${panelHead('当前角色无权访问该分区')}<p class="desk-lead">${e(deniedText)}</p><div class="error-actions"><button type="button" class="btn primary" data-go="admin/${currentRole === 'developer' ? 'ops' : 'overview'}">返回可访问分区</button></div></section>`;
    deskShell('overview', '权限范围外', deniedText, deniedBody, {});
    return;
  }

  const opsPromise = opsOn ? api('/admin/ops-overview').catch(() => null) : Promise.resolve(null);

  let body;
  let opsOverview = null;
  if (key === 'overview') {
    const [content, staff, sellers, audit, ov] = await Promise.all([
      api('/admin/content'), api('/admin/staff'), api('/admin/sellers'), api('/audit?limit=6'), opsPromise,
    ]);
    opsOverview = ov;
    body = overviewSection({ content, staff, sellers, audit, opsOverview: ov });
  } else if (key === 'goods') {
    const q = new URLSearchParams({
      status: params.get('status') || 'all',
      category: params.get('category') || '',
      q: params.get('q') || '',
      page: params.get('page') || '1',
    });
    const [data, ov] = await Promise.all([api('/admin/products?' + q.toString()), opsPromise]);
    opsOverview = ov;
    body = goodsDesk(data);
  } else if (key === 'orders') {
    const q = new URLSearchParams({
      status: params.get('status') || 'all',
      q: params.get('q') || '',
      page: params.get('page') || '1',
    });
    const [data, ov] = await Promise.all([api('/admin/orders?' + q.toString()), opsPromise]);
    opsOverview = ov;
    body = ordersDesk(data);
  } else if (key === 'after-sales') {
    const qs2 = params.get('status') ? '?status=' + encodeURIComponent(params.get('status')) : '';
    const [data, ov] = await Promise.all([api('/admin/after-sales' + qs2), opsPromise]);
    opsOverview = ov;
    body = afterSalesSection(data, currentRole, params.get('status') || '');
  } else if (key === 'follow') {
    const q = new URLSearchParams({ scope: params.get('scope') || 'all', page: params.get('page') || '1' });
    const [data, ov] = await Promise.all([api('/admin/follow?' + q.toString()), opsPromise]);
    opsOverview = ov;
    body = followDesk(data);
  } else if (key === 'tickets') {
    const [tickets, ov] = await Promise.all([api('/tickets'), opsPromise]);
    opsOverview = ov;
    body = ticketsSection({ tickets });
  } else if (key === 'funds') {
    const [rows, ov] = await Promise.all([api('/reconcile'), opsPromise]);
    opsOverview = ov;
    body = fundsSection({ rows });
  } else if (key === 'ops') {
    const [data, ov] = await Promise.all([api('/admin/platform-settings'), opsPromise]);
    opsOverview = ov;
    body = opsCenterDesk(data);
  } else if (key === 'bulletins') {
    const [data, ov] = await Promise.all([api('/admin/bulletins'), opsPromise]);
    opsOverview = ov;
    body = bulletinDesk(data);
  } else if (key === 'dashboard') {
    const tools = state.config?.platform_pro ? `<div class="ops-tools listing-tools">
      <strong>导出表格</strong>
      ${[['summary', '运营汇总'], ['orders', '最近 2000 笔订单'], ['colleges', '学院统计'], ['staff', '客服统计']].map(([k, label]) =>
        `<button type="button" class="btn secondary sm" data-action="export-csv" data-value="${k}">${label}</button>`).join('')}
      <button type="button" class="btn primary sm" data-action="ops-health">系统巡检</button>
    </div>` : '';
    const [dashData, ov] = await Promise.all([api('/admin/dashboard'), opsPromise]);
    opsOverview = ov;
    body = tools + dashboardSection(dashData);
  } else if (key === 'coupons') {
    const [data, ov] = await Promise.all([api('/admin/coupons/stats'), opsPromise]);
    opsOverview = ov;
    body = couponsSection(data, currentRole);
  } else if (key === 'growth') {
    const [data, ov] = await Promise.all([api('/admin/analytics'), opsPromise]);
    opsOverview = ov;
    body = growthSection(data);
  } else if (key === 'verify') {
    const [data, ov] = await Promise.all([api('/admin/analytics'), opsPromise]);
    opsOverview = ov;
    body = verifySection(data);
  } else if (key === 'content') {
    const [data, ov] = await Promise.all([api('/admin/content'), opsPromise]);
    opsOverview = ov;
    body = contentSection(data);
  } else if (key === 'people') {
    const scope = params.get('scope') === 'all' ? 'all' : 'staff';
    const q = params.get('q') || '';
    const [staff, ov] = await Promise.all([
      scope === 'all' ? api('/admin/accounts?q=' + encodeURIComponent(q)) : api('/admin/staff'),
      opsPromise,
    ]);
    opsOverview = ov;
    body = peopleSection({ staff, scope, q });
  } else if (key === 'shops') {
    const [sellers, ov] = await Promise.all([api('/admin/sellers'), opsPromise]);
    opsOverview = ov;
    body = shopsSection({ sellers });
  } else if (key === 'words') {
    const [data, ov] = await Promise.all([api('/moderation/words'), opsPromise]);
    opsOverview = ov;
    body = wordsSection({ data });
  } else if (key === 'ai') {
    const [data, toolsData, logsData, ov] = await Promise.all([
      api('/admin/ai'), api('/ai/tools').catch(() => ({ tools: [] })), api('/admin/ai/tool-calls').catch(() => ({ items: [] })), opsPromise,
    ]);
    opsOverview = ov;
    body = aiSection(data, toolsData.tools || [], logsData.items || []);
  } else {
    const query = new URLSearchParams();
    if (params.get('type')) query.set('type', params.get('type'));
    if (params.get('actor')) query.set('actor', params.get('actor'));
    if (params.get('since')) query.set('since', toEpoch(params.get('since')));
    if (params.get('until')) query.set('until', toEpoch(params.get('until'), true));
    query.set('limit', '300');
    const [rows, ov] = await Promise.all([api('/audit?' + query.toString()), opsPromise]);
    opsOverview = ov;
    body = auditSection({ rows, params });
  }

  const badgeMap = {
    ...(opsOverview || {}),
    verify_total: ((opsOverview?.pending_verifies || 0) + (opsOverview?.pending_no_shows || 0)),
  };
  deskShell(key, TITLES[key] || '管理员工作台', BLURBS[key], body, badgeMap);
}

function toEpoch(value, endOfDay = false) {
  if (!value) return '';
  const stamp = new Date(`${value}T${endOfDay ? '23:59:59' : '00:00:00'}`).getTime() / 1000;
  return Number.isFinite(stamp) ? String(Math.floor(stamp)) : '';
}
