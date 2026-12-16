'use strict';
// 事件层 · 订单流转、付款前改单、结算、改约、评价

import { e, toast, uid } from '../core/dom.js';
import { state, saveCart } from '../core/state.js';
import { api } from '../core/http.js';
import { go, render } from '../core/nav.js';
import { modal, closeModal, confirmDialog } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { orderEditModal } from '../pages/orders.js';
import { ticketModal } from '../pages/support.js';

export const clicks = {
  order: async (b, id) => {
    const action = b.dataset.value;
    // 收货和取消不可逆，先让买家/卖家确认一次。
    if (['receive','cancel'].includes(action) && !await confirmDialog(action === 'receive'
      ? '请先检查实物、版次和缺陷，确认收到后进入模拟结算。'
      : '确认取消此订单？已模拟支付的款项将模拟退款。', {
        title: action === 'receive' ? '确认收到商品' : '确认取消订单',
        okText: action === 'receive' ? '确认收货' : '确认取消',
        danger: action === 'cancel'
      })) return;
    await api('/order/action', {id, action});
    toast('订单已更新 · 模拟交易');
    await render();
  },

  'order-edit': async (b, id) => {
    const o = (await api('/orders')).find(x => x.id === id);
    if (!o) throw new Error('订单不存在');
    orderEditModal(o);
  },

  refund: (b, id) => ticketModal('refund', id),

  reschedule(b, id){
    modal(`<h2>申请改约</h2><p class="muted">对方接受前原约定继续有效，不能变更金额。</p><form id="reschedule-form" data-id="${id}">${field('新的交付时间','appointment','datetime-local','','required')}${field('公共碰面地点','address','text','','required maxlength="150"')}<button class="btn primary">提交给对方确认</button></form>`);
  },

  'respond-change': async (b, id) => {
    await api('/order/change', {id, accept:b.dataset.value === 'true'});
    toast('改约已处理');
    await render();
  },

  review(b, id){
    modal(`<h2>订单评价</h2><form id="review-form" data-id="${id}">${selectField('评分','rating',['5','4','3','2','1'])}<label class="field"><span>评价</span><textarea name="body" required></textarea></label><p class="muted">当前订单为模拟，仅用于验证评价权限，不作真实成交背书。</p><button class="btn primary">提交评价</button></form>`);
  },

  'handover-code': async (b, id) => {
    const r = await api('/order/handover-code?id=' + id);
    modal(`<div class="handover-modal">
      <span class="eyebrow">当面交接核验</span>
      <h2>订单 #${id} 面交确认码</h2>
      <div class="handover-pin-box"><strong>${e(r.code || '----')}</strong><small>请当面验收实物满意后再把这 4 位数字告知卖家</small></div>
      <ul class="handover-checklist">${(r.checklist || []).map(item => `<li>${e(item)}</li>`).join('')}</ul>
    </div>`);
  },

  'verify-handover-code': (b, id) => {
    modal(`<h2>核验买家 4 位面交确认码</h2>
      <p class="muted">请与买家当面核对实物后，输入买家订单页展示的 4 位数字确认码，核验通过即自动完成交接记录。</p>
      <form id="verify-handover-form" data-id="${id}">
        ${field('4 位数字面交确认码', 'code', 'text', '', 'required pattern="\\d{4}" maxlength="4" placeholder="如 3829"')}
        <button class="btn primary full">核验并完成交接</button>
      </form>`);
  },

  'report-no-show': (b, id) => {
    modal(`<h2>报备放鸽子 / 爽约</h2>
      <p class="muted">若对方超过约定交接时间未到场且未提前沟通改约，可在此报备。系统会通知对方并交由客服核实留痕。</p>
      <form id="no-show-form" data-id="${id}">
        <label class="field"><span>情况说明 *</span><textarea name="reason" required maxlength="300" placeholder="说明等待地点、等待时长与联系情况…"></textarea></label>
        <button class="btn danger full">提交爽约报备</button>
      </form>`);
  },

  'locker-deposit': async (b, id) => {
    const stations = await api('/lockers');
    modal(`<h2>存入校内共享自提柜（社恐免见面交接）</h2>
      <p class="muted">把闲置顺路存入合作自提柜，系统自动给买家发送 6 位取件码，双方不用迁就课表也能安心交接。</p>
      <form id="locker-deposit-form" data-id="${id}">
        ${selectField('选择校内自提柜站点', 'station_id', stations.map(s => [s.id, `${s.name}（空余 ${s.free}/${s.total} 格 · ${s.hours}）`]))}
        <button class="btn primary full">确认存件并发送取件码给买家</button>
      </form>`);
  },

  'locker-pickup': async (b, id) => {
    const info = await api('/order/locker?id=' + id);
    if (!info.deposited) {
      modal(`<h2>共享自提柜状态</h2><p class="muted">卖家尚未将该订单存入校内共享自提柜，如需免见面取件可在私聊里请卖家选择「存入共享自提柜」。</p><div class="dialog-actions"><button type="button" class="btn primary" data-action="close">知道了</button></div>`);
      return;
    }
    if (info.status === 'picked') {
      modal(`<h2>已完成自提柜取件</h2><p class="muted">你已从「${e(info.station_name)}」${e(info.cell_no)}取出商品，请在验货无误后确认收货。</p>`);
      return;
    }
    modal(`<h2>校园共享自提柜开柜取件</h2>
      <p class="muted">存放地点：<b>${e(info.station_name)} · ${e(info.cell_no)}</b></p>
      ${info.pickup_code ? `<div class="handover-pin-box"><strong>${e(info.pickup_code)}</strong><small>你的专属 6 位取件码，开柜验货后请在下方确认取件</small></div>` : ''}
      <form id="locker-pickup-form" data-id="${id}">
        ${field('输入 6 位取件码开柜确认', 'code', 'text', info.pickup_code || '', 'required pattern="\\d{6}" maxlength="6"')}
        <button class="btn primary full">验证取件码并完成取件</button>
      </form>`);
  }
};

let pendingCheckout = null;

export const submits = {
  // 卖家只能改交付时间（后端也只放行这一项），所以提交内容必须按角色裁剪，
  // 否则卖家打开弹窗、一个字都不改直接保存，也会被「仅买家可调整订单中的商品」拒掉。
  'order-edit-form': async ({ form, d, fd }) => {
    const payload = {
      id:Number(form.dataset.id),
      appointment:new Date(d.appointment).getTime()/1000
    };
    if (form.dataset.role === 'buyer'){
      const keep = fd.getAll('keep').map(Number);
      if (!keep.length) throw new Error('订单至少要保留一件商品');
      payload.product_ids = keep;
      payload.delivery = d.delivery;
      payload.address = d.address;
    }
    await api('/order/update', payload);
    closeModal();
    toast('订单已修改');
    await render();
  },

  'checkout-form': async ({ d }) => {
    const chosen = String(d.checkout_ids || '')
      .split(',')
      .map(Number)
      .filter(n => Number.isFinite(n) && n > 0);
    const targetIds = chosen.length ? chosen : state.cart;
    const payload = {
      product_ids: targetIds,
      delivery: d.delivery,
      address: d.address,
      appointment: new Date(d.appointment).getTime() / 1000,
      // 同一笔订单重复提交时用它做幂等，避免生成两张单。
      key: null
    };
    // 从「求购撮合」进来的订单带上求购编号，后端据此记 5% 撮合服务费。
    if (state.pendingWant && targetIds.includes(state.pendingWant.product)) payload.want_id = state.pendingWant.want;
    if (d.coupon_id) payload.coupon_id = Number(d.coupon_id);
    const fingerprint = JSON.stringify({ ...payload, buyer: state.me?.id });
    if (!pendingCheckout || pendingCheckout.fingerprint !== fingerprint) {
      pendingCheckout = { fingerprint, key: uid() };
    }
    payload.key = pendingCheckout.key;
    await api('/checkout', payload);
    pendingCheckout = null;
    state.cart = state.cart.filter(id => !targetIds.includes(id));
    if (state.pendingWant && targetIds.includes(state.pendingWant.product)) state.pendingWant = null;
    saveCart();
    go('orders');
    toast('已为你锁定商品并生成面交预约单！');
  },

  'reschedule-form': async ({ form, d }) => {
    await api('/order/action', {
      id:Number(form.dataset.id),
      action:'reschedule',
      appointment:new Date(d.appointment).getTime()/1000,
      address:d.address
    });
    closeModal();
    toast('改约等待对方确认');
    await render();
  },

  'review-form': async ({ form, d }) => {
    await api('/review', {order_id:Number(form.dataset.id), rating:Number(d.rating), body:d.body});
    closeModal();
    toast('模拟订单评价已保存');
  },
  'verify-handover-form': async ({ form, d }) => {
    await api('/order/verify-code', { id: Number(form.dataset.id), code: d.code });
    closeModal();
    toast('4 位确认码核验成功，已完成当面交接！');
    await render();
  },
  'no-show-form': async ({ form, d }) => {
    const r = await api('/order/no-show', { id: Number(form.dataset.id), reason: d.reason });
    closeModal();
    toast(`已提交爽约报备（工单 #${r.ticket_id}），请留意通知`);
    await render();
  },
  'locker-deposit-form': async ({ form, d }) => {
    const r = await api('/order/locker/deposit', { id: Number(form.dataset.id), station_id: d.station_id });
    closeModal();
    toast(`已存入「${r.station_name}」${r.cell_no}，6 位取件码已发给买家`);
    await render();
  },
  'locker-pickup-form': async ({ form, d }) => {
    await api('/order/locker/pickup', { id: Number(form.dataset.id), code: d.code });
    closeModal();
    toast('已成功从共享自提柜取件并开始 24 小时验收！');
    await render();
  }
};
