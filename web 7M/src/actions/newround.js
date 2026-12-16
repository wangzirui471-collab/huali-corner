'use strict';
// 首批优化交互：售后/退货工作流、优惠券中心、后台 AI 配置探测与工具调用中心。
// 所有写动作都由后端二次校验角色/状态机；前端只负责呈现流程与人工确认。
import { e, toast } from '../core/dom.js';
import { api } from '../core/http.js';
import { render } from '../core/nav.js';
import { modal, closeModal, confirmDialog } from '../core/shell.js';
import { state } from '../core/state.js';
import { field, selectField } from '../components/forms.js';
import { compressImage } from '../core/image-compress.js';
import { money, date } from '../core/format.js';

const ks = ['refund_only', 'return_refund'];
const kindLabel = k => k === 'return_refund' ? '退货退款' : '仅退款';
const statusLabel = {
  pending: '待审核', approved: '已通过', returning: '退货运输中', received: '已验收待退款',
  refunded: '已退款', rejected: '已驳回', cancelled: '已撤销', unused: '未使用', used: '已使用', expired: '已过期', inactive: '已停用', active: '进行中',
};
const dtLocal = sec => {
  if (!sec) return '';
  const d = new Date(Number(sec) * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const toSec = v => v ? Math.floor(new Date(v).getTime() / 1000) : undefined;
const couponText = (kind, val) => kind === 'percent' ? `减免 ${val}%` : `立减 ¥${money(val)}`;

async function uploadEvidence(file) {
  if (!file || !file.size) return '';
  const compressed = await compressImage(file, { maxWidth: 1280, quality: 0.78 });
  let content = compressed.base64;
  if (!content) {
    content = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(compressed.file);
    });
  }
  const up = await api('/upload', { content, angle: 'proof', private: true });
  return up.id || '';
}

function afterSaleDetailHtml(c) {
  const owner = c.user_id === state.me?.id;
  const canCancel = owner && ['pending', 'approved', 'returning'].includes(c.status);
  const canReturn = owner && c.kind === 'return_refund' && c.status === 'approved';
  return `<h2>售后单 #${c.id} <small>${e(statusLabel[c.status] || c.status)}</small></h2>
    <p class="muted">关联订单 #${c.order_id} · ${e(kindLabel(c.kind))} · 申请退款 ¥${money(c.amount)}</p>
    <div class="notice">原因：${e(c.reason)}${c.description ? ` · ${e(c.description)}` : ''}${c.return_tracking ? ` · 退货物流：${e(c.return_tracking)}` : ''}${c.review_note ? ` · 备注：${e(c.review_note)}` : ''}${c.refund_ref ? ` · 退款凭证：${e(c.refund_ref)}` : ''}</div>
    ${(c.evidence || []).length ? `<div class="after-sale-evidence">${c.evidence.map(id => `<a href="/media/${e(id)}" target="_blank" rel="noopener"><img src="/media/${e(id)}?size=thumb" alt="售后凭证" loading="lazy"></a>`).join('')}</div>` : ''}
    <ol class="after-sale-timeline">${(c.events || []).map(ev => `<li><b>${e(statusLabel[ev.verb] || ({apply:'提交申请',cancel:'撤销申请',return:'填写退货物流',approve:'审核通过',reject:'驳回',receive:'验收通过',refund:'退款完成'}[ev.verb] || ev.verb))}</b> · ${e(String(ev.note || ''))} <small>${date(ev.created)}</small></li>`).join('')}</ol>
    <div class="dialog-actions">${canCancel ? `<button type="button" class="btn secondary" data-action="after-sale-cancel" data-id="${c.id}">撤销申请</button>` : ''}${canReturn ? `<button type="button" class="btn primary" data-action="after-sale-return-open" data-id="${c.id}">填写退货物流</button>` : ''}<button type="button" class="btn secondary" data-action="close">关闭</button></div>`;
}

export const clicks = {
  'coupon-center': async () => {
    const [av, mine] = await Promise.all([api('/coupons'), api('/my-coupons')]);
    const use = (mine.items || []).filter(x => x.status === 'unused');
    modal(`<h2>优惠券中心 <small>可用 ${use.length} 张</small></h2>
      <p class="muted">先领券，在取货清单结算时抵扣；订单取消或售后退款后优惠券自动退回。</p>
      <h3>可领取活动</h3>
      ${(av.items || []).length ? (av.items || []).map(t => `<div class="coupon-row"><div><b>${e(t.title)}</b> <span class="tag">${e(couponText(t.kind, t.discount_value))}</span><small>满 ¥${money(t.min_spend)} 可用 · 剩余 ${t.remaining}/${t.total_stock} · 每人限 ${t.per_user_limit} 张${t.description ? ' · ' + e(t.description) : ''}</small></div>${t.can_claim ? `<button class="btn primary sm" data-action="claim-coupon" data-id="${t.id}">领取</button>` : `<span class="tag">${t.claimed_by_me >= t.per_user_limit ? '已领满' : '已领完'}</span>`}</div>`).join('') : '<p class="muted">当前没有可领取的优惠券活动。</p>'}
      <h3>我的优惠券</h3>
      ${(mine.items || []).length ? (mine.items || []).map(g => `<div class="coupon-row"><div><b>${e(g.title)}</b> <span class="tag">${e(statusLabel[g.status] || g.status)}</span><small>${e(couponText(g.kind, g.discount_value))} · 满 ¥${money(g.min_spend)} 可用 · 有效期至 ${g.valid_until ? date(g.valid_until) : '长期'}${g.order_id ? ` · 订单 #${g.order_id}` : ''}</small></div></div>`).join('') : '<p class="muted">还没有优惠券，先领取一张吧。</p>'}
      <div class="dialog-actions"><button type="button" class="btn secondary" data-action="close">关闭</button></div>`);
  },

  'claim-coupon': async (b, id) => {
    const r = await api('/coupons/claim', { template_id: id });
    toast(`已领取「${r.title}」，结算时可抵扣`);
    await clicks['coupon-center']();
  },

  'after-sale-open': (b, id) => {
    modal(`<h2>申请售后 / 退款</h2>
      <p class="muted">独立售后单：提交后由客服审核；退货退款需先寄回并验收；退款走模拟账本，退款成功后自动退回所用优惠券。</p>
      <form id="after-sale-form" data-id="${id}">
        ${selectField('售后类型', 'kind', [['refund_only', '仅退款（无需退货）'], ['return_refund', '退货退款（需寄回商品）']])}
        ${field('申请原因', 'reason', 'text', '', 'required maxlength="60" placeholder="如：与描述不符 / 七天无理由 / 商品破损"')}
        <label class="field"><span>补充说明（选填）</span><textarea name="description" maxlength="500" placeholder="说明具体情况，便于客服核对"></textarea></label>
        <label class="field"><span>凭证图片（选填，最多 1 张）</span><input type="file" name="evidence" accept="image/jpeg,image/png,image/webp"></label>
        <button class="btn primary full" type="submit">提交售后申请</button>
      </form>`);
  },

  'after-sale-detail': async (b, id) => {
    const c = await api('/after-sales/case?id=' + id);
    modal(afterSaleDetailHtml(c));
  },

  'after-sale-cancel': async (b, id) => {
    if (!await confirmDialog('确认撤销售后申请？撤销后可重新发起。', { title: '撤销售后申请', okText: '确认撤销' })) return;
    await api('/after-sales/cancel', { id });
    toast('售后申请已撤销');
    closeModal();
    await render();
  },

  'after-sale-return-open': (b, id) => {
    modal(`<h2>填写退货物流</h2><p class="muted">请将商品寄回/交回卖家或按约定方式退回，并填写物流单号或交接说明，商家验收后由管理员退款。</p>
      <form id="after-sale-return-form" data-id="${id}">
        ${field('退货物流单号 / 交接编号', 'tracking', 'text', '', 'required maxlength="64"')}
        <label class="field"><span>备注（选填）</span><textarea name="note" maxlength="255"></textarea></label>
        <button class="btn primary full" type="submit">提交退货信息</button>
      </form>`);
  },

  'admin-after-sale-review': (b, id) => {
    modal(`<h2>审核售后单 #${id}</h2>
      <form id="after-sale-review-form" data-id="${id}">
        ${selectField('审核结果', 'decision', [['approve', '通过（进入退货/退款流程）'], ['reject', '驳回申请']])}
        <label class="field"><span>审核备注（驳回必填）</span><textarea name="note" maxlength="255"></textarea></label>
        <button class="btn primary full" type="submit">提交审核</button>
      </form>`);
  },

  'admin-after-sale-receive': (b, id) => {
    modal(`<h2>退货验收 #${id}</h2><form id="after-sale-receive-form" data-id="${id}"><label class="field"><span>验收备注（选填）</span><textarea name="note" maxlength="255" placeholder="如：实物完好，与订单一致"></textarea></label><button class="btn primary full" type="submit">确认验收通过</button></form>`);
  },

  'admin-after-sale-refund': async (b, id) => {
    if (!await confirmDialog('确认执行模拟退款？将写入模拟账本退款流水、退回优惠券并把订单标记为已退款；该操作会留审计记录。', { title: '确认售后退款', okText: '确认退款' })) return;
    const r = await api('/admin/after-sales/refund', { id });
    toast(`售后单 #${r.id} 已退款（凭证 ${r.refund_ref}）`);
    await render();
  },

  'coupon-admin-new': () => openCouponForm(null),
  'coupon-admin-edit': async (b, id) => {
    const list = await api('/admin/coupons');
    openCouponForm((list || []).find(x => Number(x.id) === Number(id)) || null);
  },
  'coupon-admin-toggle': async (b, id) => {
    const active = b.dataset.active !== '1';
    const r = await api('/admin/coupons/toggle', { id, active });
    toast(`优惠券「${r.title}」已${active ? '启用' : '停用'}`);
    await render();
  },

  'ai-probe': async () => {
    const p = await api('/admin/ai/probe', {});
    modal(`<h2>模型连通与配置探测</h2>
      <div class="notice">显示模型：${e(p.model_display)}<br>模型 slug：<code>${e(p.model)}</code><br>提供方：${e(p.provider)} · 端点：<code>${e(p.base_url)}</code><br>密钥：${p.key_configured ? '已配置（脱敏显示）' : '未配置'} · mock：${p.mock_mode ? '是' : '否'}<br>当前模式：${e(p.mode)}<br>说明：${e(p.detail)}</div>
      <p class="muted">本地 ai_service：${p.service?.reachable ? `可达（${e(p.service.provider || '')} / ${e(p.service.model || '')}）` : e(p.service?.detail || '不可达')}</p>
      <div class="dialog-actions"><button type="button" class="btn secondary" data-action="close">关闭</button><button type="button" class="btn primary" data-action="ai-reload">重载知识库</button></div>`);
  },

  'ask-ai': () => {
    const body = document.querySelector('#ai-pet-body');
    if (body) body.click(); else toast('codex龙娘在首页右下角随时待命');
  },
};

function openCouponForm(t) {
  const now = Math.floor(Date.now() / 1000);
  modal(`<h2>${t ? '编辑优惠券模板 #' + t.id : '新建优惠券 / 活动模板'}</h2>
    <p class="muted">券模板即活动位：active 控制上下架；fixed=立减（分），percent=按订单商品小计的百分比减免（1-99）。</p>
    <form id="coupon-template-form" data-id="${t?.id || ''}">
      ${field('活动/优惠券标题', 'title', 'text', t?.title || '', 'required maxlength="60"')}
      ${field('说明（选填）', 'description', 'text', t?.description || '', 'maxlength="200"')}
      ${selectField('优惠类型', 'kind', [['fixed', '立减金额（分）'], ['percent', '按比例减免（1-99）']])}
      ${field('优惠额度（立减分 / 百分比）', 'discount_value', 'number', t?.discount_value ?? 500, 'required min="1"')}
      ${field('使用门槛（分，0 为无门槛）', 'min_spend', 'number', t?.min_spend ?? 0, 'min="0"')}
      ${field('发放总量', 'total_stock', 'number', t?.total_stock ?? 50, 'required min="1" max="100000"')}
      ${field('每人限领', 'per_user_limit', 'number', t?.per_user_limit ?? 1, 'required min="1"')}
      <div class="ai-limit-grid">${field('开始时间（选填，默认现在）', 'valid_from', 'datetime-local', t ? dtLocal(t.valid_from) : '')}${field('结束时间（选填，默认 30 天后）', 'valid_until', 'datetime-local', t ? dtLocal(t.valid_until) : dtLocal(now + 30 * 86400))}</div>
      <label class="checkbox"><input type="checkbox" name="active" ${!t || t.active ? 'checked' : ''}> 启用（上架为活动位）</label>
      <button class="btn primary full" type="submit">保存模板</button>
    </form>`);
  const sel = document.querySelector('#coupon-template-form [name=kind]');
  if (sel && t) sel.value = t.kind;
}

export const submits = {
  'after-sale-form': async ({ form, d, fd }) => {
    const id = Number(form.dataset.id);
    let evidence = [];
    const file = fd.get('evidence');
    if (file && file.size > 0) {
      const uploadId = await uploadEvidence(file);
      if (uploadId) evidence = [uploadId];
    }
    const r = await api('/after-sales', { order_id: id, kind: d.kind, reason: d.reason, description: d.description || '', evidence });
    closeModal();
    toast(`售后申请 #${r.id} 已提交，等待客服审核`);
    await render();
  },
  'after-sale-return-form': async ({ form, d }) => {
    await api('/after-sales/return', { id: Number(form.dataset.id), tracking: d.tracking, note: d.note || '' });
    closeModal();
    toast('退货物流已提交，等待商家验收');
    await render();
  },
  'after-sale-review-form': async ({ form, d }) => {
    await api('/admin/after-sales/review', { id: Number(form.dataset.id), approve: d.decision !== 'reject', note: d.note || '' });
    closeModal();
    toast(d.decision === 'reject' ? '已驳回售后申请' : '售后审核已通过');
    await render();
  },
  'after-sale-receive-form': async ({ form, d }) => {
    await api('/admin/after-sales/receive', { id: Number(form.dataset.id), note: d.note || '' });
    closeModal();
    toast('已确认退货验收，待管理员退款');
    await render();
  },
  'coupon-template-form': async ({ form, d, fd }) => {
    const payload = {
      title: d.title, description: d.description || '', kind: d.kind,
      discount_value: Number(d.discount_value), min_spend: Number(d.min_spend || 0),
      total_stock: Number(d.total_stock), per_user_limit: Number(d.per_user_limit || 1),
      active: fd.has('active'),
    };
    if (form.dataset.id) payload.id = Number(form.dataset.id);
    const vf = toSec(d.valid_from), vu = toSec(d.valid_until);
    if (vf !== undefined) payload.valid_from = vf;
    if (vu !== undefined) payload.valid_until = vu;
    const r = await api('/admin/coupons', payload);
    closeModal();
    toast(`优惠券模板「${r.title}」已保存`);
    await render();
  },
  'ai-config-form': async ({ form, d, fd }) => {
    const payload = { provider: d.provider, base_url: String(d.base_url || '').trim(), model: String(d.model || '').trim() };
    const key = String(d.api_key || '').trim();
    if (key) payload.api_key = key;
    if (d.api_key_env) payload.api_key_env = d.api_key_env;
    if (fd.has('clear_api_key')) payload.clear_api_key = true;
    await api('/admin/ai/config', payload);
    toast(key ? 'AI 配置已保存（API Key 仅存当前进程内存，不落盘、不回显）' : 'AI 配置已保存');
    await render();
  },
};
