'use strict';
// 页面层 · 我发布的（下架 / 重新上架）
import { e, icon } from '../core/dom.js';
import { money, date, activeAgo } from '../core/format.js';
import { state, statusNames } from '../core/state.js';
import { api } from '../core/http.js';
import { shell, heading, empty } from '../core/shell.js';
import { productPicture, shipLabel } from '../components/product-card.js';
import { needLogin } from '../auth/login.js';

function listingTools(count) {
  if (!state.config?.platform_pro) return '';
  return `<div class="ops-tools listing-tools">
    <button class="btn secondary sm" data-action="trash-list">回收站</button>
    ${count ? `<strong>批量管理</strong>
      <button class="btn secondary sm" data-action="manage-selection" data-value="polish">擦亮</button>
      <select id="batch-rate" aria-label="按当前售价打折">${[95,90,85,80,75,70,60,50,40,30,20,10].map(rate => `<option value="${rate}" ${rate===80?'selected':''}>${rate/10} 折</option>`).join('')}</select>
      <button class="btn secondary sm" data-action="manage-selection" data-value="discount">打折</button>
      <button class="btn secondary sm" data-action="manage-selection" data-value="sold">标记已出</button>
      <button class="btn secondary sm" data-action="manage-selection" data-value="delist">下架</button>
      <small>最多选 30 件，每件商品每天可擦亮一次</small>` : ''}
  </div>`;
}

export async function myProducts(){if(!needLogin())return;const ps=await api('/my-products');const groups=[['available','在售'],['removed','已下架'],['reserved','已预留'],['sold','已出 / 已售']];const st=Object.fromEntries(groups.map(x=>[x[0],ps.filter(p=>p.status===x[0]).length]));shell(`${heading('我的发布','我发布的','每件商品每天可擦亮一次。已售出时请标记「已出」。')}${listingTools(st.available)}<div class="mine-stats">${groups.map(([k,t])=>`<div class="stat-cell"><b>${st[k]}</b><span>${t}</span></div>`).join('')}</div>${ps.length?groups.map(([k,t])=>{const list=ps.filter(p=>p.status===k);if(!list.length)return '';return `<section class="panel listing-group"><div class="section-heading"><h2>${t} <small>${list.length} 件</small></h2></div><div class="listing-list">${list.map(p=>`<div class="listing-row"><button class="listing-photo" data-go="item/${p.id}" aria-label="查看${e(p.title)}">${productPicture(p)}${p.status==='sold'?'<span class="sold-stamp">已出</span>':''}</button><div class="listing-info"><button class="listing-title" data-go="item/${p.id}">${e(p.title)}</button><div class="price-line"><i class="cur">¥</i><b>${money(p.price)}</b></div><small>${e(p.region)} · ${shipLabel(p)}${activeAgo(p.refreshed_at||p.created)?' · '+e(activeAgo(p.refreshed_at||p.created)):''}</small></div><div class="listing-actions">${state.config?.platform_pro && k==='available' ? `<label class="batch-pick"><input type="checkbox" name="listing-id" value="${p.id}" aria-label="选择${e(p.title)}">选择</label>` : ''}${k==='available'?`${p.promoted_until>Date.now()/1000?`<span class="tag">置顶至 ${date(p.promoted_until)}</span>`:''}<button class="btn primary sm" data-action="polish" data-id="${p.id}">${icon('refresh')}一键擦亮</button><button class="btn secondary sm" data-action="mark-sold" data-id="${p.id}">${icon('check')}标记已出</button><button class="btn secondary sm" data-action="promote" data-id="${p.id}">${icon('pin')}${p.promoted_until>Date.now()/1000?'续期置顶':'置顶'}</button><button class="btn secondary sm" data-action="delist" data-id="${p.id}">${icon('down')}下架</button>`:''}${k==='removed'?(p.relist_locked?`<span class="tag danger">${e(p.lock_reason||'需客服复核')}</span><button class="btn secondary sm" data-action="relist-appeal" data-id="${p.id}">${icon('message')}申请客服复核</button>`:`<button class="btn primary sm" data-action="relist" data-id="${p.id}">${icon('refresh')}重新上架</button>`):''}${k==='sold'?'<span class="tag">已出</span>':(k==='reserved'?`<span class="tag">${e(statusNames[k])}</span>`:'')}</div></div>`).join('')}</div></section>`;}).join(''):empty('还没有发布过商品','给闲置找一个新主人，从发布第一件开始。')}<div class="submit-row"><button class="btn primary" data-go="publish">${icon('plus')}发布新商品</button><button class="btn secondary" data-go="orders">${icon('bag')}我卖出的订单</button></div>`,'me');}
