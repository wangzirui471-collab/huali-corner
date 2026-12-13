'use strict';
// 页面层 · 取货清单（同卖家合并取货）
import { $, e } from '../core/dom.js';
import { money } from '../core/format.js';
import { state, saveCart } from '../core/state.js';
import { api } from '../core/http.js';
import { shell, heading, empty } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { needLogin } from '../auth/login.js';

// 商品可能没有实拍图（例如 AI 生成的演示商品）：给占位块，别渲染坏图。
function cartThumb(p){
  const url = p.photos?.[0]?.url || '';
  return url ? `<img src="${e(url)}" alt="${e(p.title)}">` : '<span class="cart-thumb-empty">暂无图</span>';
}

export async function cartPage(){
  if(!needLogin())return;
  const products=await Promise.all(state.cart.map(id=>api('/product?id='+id).catch(()=>null)));
  const ps=products.filter(Boolean);
  state.cart=ps.map(p=>p.id);saveCart();
  const validPs=ps.filter(p=>p.status==='available');
  const invalidPs=ps.filter(p=>p.status!=='available');
  const validSum=validPs.reduce((s,p)=>s+p.price,0);
  shell(`${heading('合并取货','取货清单','同一卖家多件合并取货，书籍仍逐本计价。')}${invalidPs.length?`<div class="draft-banner invalid-cart-banner"><span>⚠️ 清单中有 <b>${invalidPs.length}</b> 件商品已售出或已下架，暂无法参与结算。</span><button type="button" class="btn sm secondary" data-action="clean-invalid-cart">一键清理失效商品</button></div>`:''}<div class="cart-layout"><section class="panel">${ps.map(p=>`<div class="cart-item${p.status!=='available'?' is-invalid':''}">${cartThumb(p)}<div><h3>${e(p.title)}${p.status!=='available'?' <span class="tag danger">已失效</span>':''}</h3><p>${e(p.nickname)} · ${e(p.region)}</p><b>¥${money(p.price)}</b></div><button class="text-button" data-action="remove-cart" data-id="${p.id}">移除</button></div>`).join('')||empty('清单还是空的')}</section>${validPs.length?`<form id="checkout-form" class="panel checkout-panel"><h2>约定交付</h2>${state.pendingWant?`<div class="notice">本次结算关联求购 #${state.pendingWant.want}，成交将记 5% 撮合服务费（模拟）。<button class="text-button" data-action="clear-want">取消关联</button></div>`:''}${selectField('交付方式','delivery',[['pickup','自提，不收送货费'],['delivery','卖家送货，合并收一次']])}${field('送货地址（公共收货点）','address','text','','placeholder="如 A2楼下入口，自提无需填写"')}${field('约定日期和时间','appointment','datetime-local','','required')}<div class="order-summary"><p>可结算商品（${validPs.length}件） <b>¥${money(validSum)}</b></p><p>送货费 <b id="delivery-total">¥0</b></p><p class="sum">合计 <b id="checkout-total">¥${money(validSum)}</b></p></div><small>已接受的还价以订单内最终价格为准；只支持同卖家合并。试用无真实付款。</small><button class="btn primary full" type="submit">生成模拟订单</button></form>`:''}</div>`,'orders');
  $('#checkout-form')?.addEventListener('change',()=>{const isDelivery=$('[name=delivery]').value==='delivery';const fee=isDelivery?Math.max(...validPs.map(p=>p.delivery_fee)):0;$('#delivery-total').textContent='¥'+money(fee);$('#checkout-total').textContent='¥'+money(fee+validSum);});
}
