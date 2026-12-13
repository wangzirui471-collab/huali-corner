'use strict';
// 组件层 · 商品卡片与配图
// 演示商品的配图是一张 4×4 拼图（9 格），用 background-position 裁出对应格；
// 真实上传的照片直接显示，不做裁切。

import { e, icon, initialChar } from '../core/dom.js';
import { money, activeAgo } from '../core/format.js';
import { statusNames } from '../core/state.js';
import { demoPhotoIndex } from './catalog-photo.js';

// 返回拼图序号 0..8，不是演示图则返回 null。
export function demoPhoto(p){
  return demoPhotoIndex(Boolean(p.simulation), p.photos?.[0]?.url || '');
}

// 书籍/宿舍用 AI 生成的拼图，电子产品用维基共享资源实拍 —— 署名要求不同，标注必须分开。
export function demoTag(p){ return demoPhoto(p) !== null ? 'AI演示图' : '演示配图'; }

export function productPicture(p, detail=false){
  const full = p.photos?.[0]?.url || '';
  const url = !detail && /^\/media\/[a-f0-9]{32}$/.test(full) ? full + '?size=thumb' : full;
  // 演示商品可能没有实拍图（例如 AI 批量生成的）：给占位块，别让整页渲染崩掉。
  if (!url){
    return `<div class="photo-placeholder" role="img" aria-label="${e(p.title)}暂无实拍图">${icon('camera')}<span>暂无实拍</span></div>`;
  }
  const n = demoPhoto(p);
  if (n === null) return `<img ${detail?'id="main-photo" fetchpriority="high"':'width="320" height="240" loading="lazy"'} src="${e(url)}" alt="${e(p.title)}" decoding="async">`;
  return `${detail?`<img id="main-photo" class="sprite-source" src="${e(url)}" alt="${e(p.title)}">`:''}<div class="photo-sprite" role="img" aria-label="${e(p.title)}的${demoTag(p)}，非实拍" style="background-position:${(n%4)*100/3}% ${Math.floor(n/4)*100/3}%"></div>`;
}

export function priceLabel(p){
  if (p.delivery === 'both') return `自提 ¥${money(p.price)} <span>／送货 ¥${money(p.price+p.delivery_fee)}</span>`;
  return p.delivery === 'delivery'
    ? `¥${money(p.price+p.delivery_fee)} <span>含送货费 ¥${money(p.delivery_fee)}</span>`
    : `¥${money(p.price)} <span>自提</span>`;
}

export function shipLabel(p){
  return p.delivery === 'pickup' ? '仅自提' : (p.delivery === 'delivery' ? `送货 +¥${money(p.delivery_fee)}` : '自提/送货');
}

// 书籍看版次，其他看成色 —— 买家在列表页最关心的不是同一件事。
export function condBadge(p){
  const t = p.category === 'books' ? (p.edition || '版次待确认') : (p.condition || '正常使用');
  return `<span class="cond-badge">${e(t)}</span>`;
}

export function card(p){ return renderCard(p, false); }

/** 逛逛沿用重构商品卡的免费价签；交付方式、详情与收藏仍走现有组件。 */
export function browseCard(p){ return renderCard(p, true); }

/** 同一份卡片模板服务各入口，仅让逛逛使用新的价签。 */
function renderCard(p, browse){
  const free = browse && p.price === 0;
  const orig = Number(p.original_price) || 0;
  const rate = orig > p.price ? Math.round(p.price/orig*1000)/100 : 0;
  const trusted = p.seller_trusted ? '<span class="trusted-tag">诚信卖家</span>' : '';
  const verified = trusted ? '' : ((p.seller_verified || p.campus_verified)
    ? '<span class="campus-badge is-verified" data-campus-badge>已认证</span>'
    : (p.warm_senior ? '<span class="campus-badge is-warm">暖心学长</span>' : ''));
  const activity = activeAgo(p.refreshed_at || p.created, { recentOnly: true });
  const statusTag = p.status === 'sold'
    ? '<span class="sold-stamp" aria-label="已出">已出</span>'
    : (p.status !== 'available' ? `<span class="sold-tag">${e(statusNames[p.status])}</span>` : '');
  const specialTag = p.price_dropped_amount > 0
    ? `<span class="mini-tag drop-pill">直降 ¥${money(p.price_dropped_amount)}</span>`
    : (p.same_region
      ? '<span class="mini-tag near-pill">就在附近</span>'
      : (p.swap_enabled
        ? '<span class="mini-tag swap-pill">支持换物</span>'
        : (p.bundle_tag
          ? '<span class="mini-tag bundle-pill">打包特惠</span>'
          : (p.grade_term
            ? `<span class="mini-tag term-pill">${e(p.grade_term)}</span>`
            : (p.stale ? '<span class="mini-tag stale-pill">较久未刷新</span>' : '')))));
  const secondPill = specialTag || (activity
    ? `<span class="mini-tag active-pill">${e(activity)}</span>`
    : `<span class="mini-tag">${e(shipLabel(p))}</span>`);
  return `<article class="product-card${p.status==='sold'?' is-sold':''}" data-product-id="${p.id}"><a class="card-photo" href="/item/${p.id}" data-go="item/${p.id}" aria-label="查看${e(p.title)}">${productPicture(p)}${condBadge(p)}${p.under_review?`<span class="review-tag">审核中</span>`:''}${(p.promoted_until||0)>Date.now()/1000&&p.status==='available'?`<span class="promote-tag">置顶</span>`:''}${p.simulation?`<span class="demo-tag">${demoTag(p)}</span>`:''}${statusTag}</a><div class="card-content"><a class="card-title" href="/item/${p.id}" data-go="item/${p.id}">${e(p.title)}</a><div class="book-meta">${e(p.category==='books'?[p.notes,p.missing].filter(Boolean).join(' · '):p.condition||'日常闲置')}</div><div class="price-line"><i class="cur" ${free?'hidden':''}>¥</i><b${free?' class="browse-free-price"':''}>${free?'免费送':money(p.price)}</b>${!free&&orig>p.price?`<s>¥${money(orig)}</s><em>${rate}折</em>`:''}</div><div class="card-tags"><span class="mini-tag ghost zone-pill">${icon('pin')}${e(p.region)}</span>${secondPill}</div><div class="card-user"><a href="/profile/${p.seller_id}" data-go="profile/${p.seller_id}"><span class="avatar">${e(initialChar(p.nickname))}</span><span class="seller-name">${e(p.nickname)}</span>${verified}${trusted}</a><button class="favorite-button ${p.favorited?'selected':''}" aria-label="${p.favorited?'取消收藏':'收藏'}${e(p.title)}" aria-pressed="${!!p.favorited}" data-title="${e(p.title)}" data-action="favorite" data-id="${p.id}" data-on="${!p.favorited}">${icon('heart')}</button></div></div></article>`;
}
