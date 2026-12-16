'use strict';
// 页面层 · 取货清单（按卖家自动分组，避免跨卖家加购结算冲突）
import { $, e, icon } from '../core/dom.js';
import { money } from '../core/format.js';
import { state, saveCart } from '../core/state.js';
import { api } from '../core/http.js';
import { shell, heading, empty } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { needLogin } from '../auth/login.js';

function cartThumb(p){
  const url = p.photos?.[0]?.url || '';
  return url ? `<img src="${e(url)}" alt="${e(p.title)}">` : '<span class="cart-thumb-empty">暂无图</span>';
}

export async function cartPage(){
  if(!needLogin())return;
  const [products,myCoupons]=await Promise.all([Promise.all(state.cart.map(id=>api('/product?id='+id).catch(()=>null))),api('/my-coupons').catch(()=>({items:[]}))]);
  const usableCoupons=(myCoupons?.items||[]).filter(c=>c.status==='unused');
  const ps=products.filter(Boolean);
  state.cart=ps.map(p=>p.id);saveCart();
  const validPs=ps.filter(p=>p.status==='available');
  const invalidPs=ps.filter(p=>p.status!=='available');

  // 按卖家自动分组：不同卖家的商品可以同时躺在清单里，勾选其中一位卖家即可独立预约结算。
  const sellerMap = new Map();
  for (const p of validPs) {
    if (!sellerMap.has(p.seller_id)) sellerMap.set(p.seller_id, { seller_id: p.seller_id, nickname: p.nickname, items: [] });
    sellerMap.get(p.seller_id).items.push(p);
  }
  const groups = [...sellerMap.values()];
  const activeSellerId = groups[0]?.seller_id || 0;

  const groupHtml = groups.map((g, idx) => {
    const sum = g.items.reduce((s, p) => s + p.price, 0);
    return `<div class="cart-seller-group" data-seller-group="${g.seller_id}">
      <label class="cart-seller-head">
        <input type="radio" name="cart_seller_group" value="${g.seller_id}"${idx === 0 ? ' checked' : ''}>
        <b>卖家：${e(g.nickname)}</b>
        <small>${g.items.length} 件 · 小计 ¥${money(sum)}</small>
      </label>
      ${g.items.map(p => `<div class="cart-item">
        ${cartThumb(p)}
        <div><h3>${e(p.title)}</h3><p>${e(p.region)}</p><b>${p.price===0?'免费送':'¥'+money(p.price)}</b></div>
        <button class="text-button" data-action="remove-cart" data-id="${p.id}">移除</button>
      </div>`).join('')}
    </div>`;
  }).join('');

  const invalidHtml = invalidPs.length
    ? `<div class="cart-invalid-list"><h4>已售出 / 已下架</h4>${invalidPs.map(p => `<div class="cart-item is-invalid">${cartThumb(p)}<div><h3>${e(p.title)} <span class="tag danger">已失效</span></h3><p>${e(p.nickname)} · ${e(p.region)}</p><b>¥${money(p.price)}</b></div><button class="text-button" data-action="remove-cart" data-id="${p.id}">移除</button></div>`).join('')}</div>`
    : '';

  const firstGroup = groups[0]?.items || [];
  const firstSum = firstGroup.reduce((s, p) => s + p.price, 0);

  shell(`${heading('合并取货','取货清单','已自动按卖家分组；不同卖家的商品可分次预约面交，同卖家多件合并只收一次送货费。')}
    ${invalidPs.length?`<div class="draft-banner invalid-cart-banner"><span>⚠️ 清单中有 <b>${invalidPs.length}</b> 件商品已售出或已下架，暂无法参与结算。</span><button type="button" class="btn sm secondary" data-action="clean-invalid-cart">一键清理失效商品</button></div>`:''}
    ${groups.length > 1 ? `<div class="notice">${icon('check')} 清单中共有 <b>${groups.length}</b> 位卖家的商品，已为你自动分组。勾选左侧任意一位卖家即可独立预约结算，其余卖家的商品会保留在清单里。</div>` : ''}
    <div class="cart-layout">
      <section class="panel">${groupHtml}${invalidHtml}${!ps.length?empty('清单还是空的'):''}</section>
      ${groups.length?`<form id="checkout-form" class="panel checkout-panel" data-active-seller="${activeSellerId}">
        <h2>预约面交锁单</h2>
        <p class="muted" id="checkout-seller-tip">当前预约卖家：<b>${e(groups[0].nickname)}</b>（${firstGroup.length} 件）</p>
        <input type="hidden" name="checkout_ids" value="${firstGroup.map(p => p.id).join(',')}">
        ${state.pendingWant?`<div class="notice">本次预约关联求购 #${state.pendingWant.want}，成交将记 5% 撮合服务费（模拟）。<button class="text-button" data-action="clear-want">取消关联</button></div>`:''}
        ${selectField('交付方式','delivery',[['pickup','校园自提（免送货费）'],['delivery','卖家送货（同卖家合并收一次）']])}
        ${field('送货公共地点（自提可不填）','address','text','','placeholder="如 A2楼下入口、图书馆门口"')}
        <div class="safe-spot-row"><span class="quick-label">热门安全交接点</span>${['图书馆正门口（人流高）','本科综合楼一楼大厅','一饭正门广场','A区宿管大厅','C区宿管大厅'].map(sp=>`<button type="button" class="quick-pill" data-action="pick-safe-spot" data-target="address" data-value="${e(sp)}">${e(sp)}</button>`).join('')}</div>
        ${field('约定面交日期和时间','appointment','datetime-local','','required')}
        ${usableCoupons.length?`<label class="field"><span>优惠券（可选，结算时抵扣商品小计）</span><select name="coupon_id" id="checkout-coupon"><option value="">不使用优惠券</option>${usableCoupons.map(c=>`<option value="${c.grant_id}" data-kind="${e(c.kind)}" data-value="${Number(c.discount_value)||0}" data-min="${Number(c.min_spend)||0}">${e(c.title)}（${c.kind==='percent'?`减免 ${c.discount_value}%`:`立减 ¥${money(c.discount_value)}`}，满 ¥${money(c.min_spend)} 可用）</option>`).join('')}</select></label>`:''}
        <div class="order-summary">
          <p>本次预约商品（<span id="checkout-count">${firstGroup.length}</span>件） <b id="checkout-subtotal">¥${money(firstSum)}</b></p>
          <p>送货费 <b id="delivery-total">¥0</b></p>
          <p>优惠券抵扣 <b id="coupon-discount">-¥0</b></p>
          <p class="sum">约定应付 <b id="checkout-total">¥${money(firstSum)}</b></p>
        </div>
        <small>预约锁单不扣线上真实款项，只为锁定商品防抢单并生成 4 位面交确认码；当面验货满意后线下付款并核对确认码即可计入口碑。</small>
        <button class="btn primary full" type="submit">预约面交并锁单</button>
      </form>`:''}
    </div>`,'orders');

  const form = $('#checkout-form');
  if (!form) return;
  const recalc = () => {
    const checked = document.querySelector('input[name="cart_seller_group"]:checked');
    const sid = Number(checked?.value || activeSellerId);
    const grp = groups.find(g => g.seller_id === sid) || groups[0];
    if (!grp) return;
    const sum = grp.items.reduce((s, p) => s + p.price, 0);
    const isDelivery = form.delivery?.value === 'delivery';
    const fee = isDelivery ? Math.max(...grp.items.map(p => p.delivery_fee || 0)) : 0;
    const idsInput = form.querySelector('input[name="checkout_ids"]');
    if (idsInput) idsInput.value = grp.items.map(p => p.id).join(',');
    const tip = $('#checkout-seller-tip');
    if (tip) tip.innerHTML = `当前预约卖家：<b>${e(grp.nickname)}</b>（${grp.items.length} 件）`;
    const cnt = $('#checkout-count'); if (cnt) cnt.textContent = String(grp.items.length);
    const sub = $('#checkout-subtotal'); if (sub) sub.textContent = '¥' + money(sum);
    const del = $('#delivery-total'); if (del) del.textContent = '¥' + money(fee);
    const csel = form.querySelector('#checkout-coupon');
    const opt = csel && csel.selectedOptions ? csel.selectedOptions[0] : null;
    let discount = 0;
    if (opt && opt.value) {
      const val = Number(opt.dataset.value || 0), min = Number(opt.dataset.min || 0);
      if (sum >= min) discount = opt.dataset.kind === 'percent' ? Math.min(sum, Math.floor(sum * val / 100)) : Math.min(sum, val);
    }
    const cd = $('#coupon-discount'); if (cd) cd.textContent = '-¥' + money(discount);
    const tot = $('#checkout-total'); if (tot) tot.textContent = '¥' + money(Math.max(0, sum + fee - discount));
  };
  form.addEventListener('change', recalc);
  document.querySelectorAll('input[name="cart_seller_group"]').forEach(r => r.addEventListener('change', recalc));
}
