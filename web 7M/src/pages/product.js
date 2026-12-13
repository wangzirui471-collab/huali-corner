'use strict';
// 页面层 · 商品详情
// 2026-10-18 可读性重排 + 买家动线调整：主按钮改「立即下单」、补卖家/同类推荐位。
// 业务规则不变：金额整数分、状态名、演示图标注、审核提示、管理下架入口都保持原样。

import { $, e, icon, initialChar } from '../core/dom.js';
import { money, activeAgo, date } from '../core/format.js';
import { state, statusNames } from '../core/state.js';
import { api } from '../core/http.js';
import { shell } from '../core/shell.js';
import { pushRecentItem } from '../core/theme.js';
import { priceLabel, productPicture, demoPhoto, demoTag, card } from '../components/product-card.js';
import { moderationButton } from '../components/product-moderation.js';

// 版本/出版信息只在「看起来是真实内容」时展示。
// 历史数据里 publisher/author 被填成 "1"，直接拼会渲染出「版本待确认 1」这种乱码。
function readable(text){
  const t = String(text || '').trim();
  return t && !/^\d+$/.test(t) ? t : '';
}

function editionLine(p){
  return [readable(p.edition) || p.condition || '', readable(p.publisher)].filter(Boolean).join(' · ');
}

// 卖家自述和成色自选字段可能矛盾（介绍写「全新」，成色选「正常使用痕迹」）。
// 不替卖家改口，也不下架，只提醒买家交付时当面核对。
function mismatchNotice(p){
  const desc = String(p.description || '');
  const cond = String(p.condition || '');
  if (!/全新|未使用|没用过|没有使用/.test(desc)) return '';
  if (/近乎全新|全新/.test(cond)) return '';
  return `<div class="notice warn">${icon('alert')}<span><b>卖家介绍与成色可能不一致</b><p>介绍中提到「全新」，成色标注为「${e(cond)}」。交付时请当面核对实物与描述。</p></span></div>`;
}

function benchmark(b) {
  if (!b || !b.current) return '';
  return `<div class="campus-range">
    <div><strong>同类标价中位数 ¥${money(b.median)}</strong><span>${b.count} 件标价</span></div>
    <div class="range-track" aria-hidden="true"><i style="left:${b.percent}%"></i></div>
    <div><span>¥${money(b.min)}</span><span>当前 ¥${money(b.current)}</span><span>¥${money(b.max)}</span></div>
    <small>${e(b.verdict)}。仅参考其他在售商品，未计入免费送和示例商品。</small>
  </div>`;
}

async function recommendations(p){
  const pick = list => (list || []).filter(x => x.id !== p.id && x.status === 'available').slice(0, 4);
  const [sameSeller, related] = await Promise.all([
    api('/products?seller=' + p.seller_id).catch(() => []),
    state.config?.platform_pro ? api('/product/similar?id=' + p.id).catch(() => null) : null,
  ]);
  const sameCategory = related?.similar || await api('/products?category=' + p.category).catch(() => []);
  const others = pick(sameCategory);
  const sections = [
    ['该卖家的其他闲置', pick(sameSeller.filter(x => !others.some(y => y.id === x.id)))],
    [related ? '同校相似好物' : '同类的其他闲置', others],
  ];
  const html = sections.filter(([, items]) => items.length)
    .map(([title, items]) => `<section class="panel"><div class="section-heading"><h2>${e(title)}</h2></div><div class="product-grid">${items.map(card).join('')}</div></section>`)
    .join('');
  return {html,range:benchmark(related?.benchmark)};
}

export async function product(id){
  const epoch = state.renderId;
  const token = state.token;
  const p = await api('/product?id='+id);
  pushRecentItem(state.me?.id, p);
  const priceText = p.price === 0 ? '免费送' : '¥' + money(p.price);
  document.title = `【${priceText}】${p.title} - 转角校园二手`;
  const thumbs = (p.photos || []).filter(x => x && x.url);
  const available = p.status === 'available';
  const sold = p.status === 'sold';
  const isSeller = Boolean(state.me && state.me.id === p.seller_id);
  const isDemoSprite = demoPhoto(p) !== null;
  const activity = activeAgo(p.refreshed_at || p.created, { recentOnly: true });
  const verifiedBadge = (p.seller_verified || p.campus_verified)
    ? '<span class="campus-badge is-verified" data-campus-badge>已认证在校生</span>'
    : '<span class="campus-badge" data-campus-badge>未认证</span>';
  const warmBadge = p.warm_senior ? '<span class="campus-badge is-warm">暖心学长</span>' : '';
  const rep = p.reputation || {};
  const repParts = [
    `已成交 ${Number(rep.sold_count || 0)} 件`,
    rep.good_rate != null ? `好评率 ${rep.good_rate}%` : '新晋卖家',
    rep.avg_reply_min ? `平均 ${rep.avg_reply_min} 分钟内回复` : '',
    Number(rep.no_show_count || 0) > 0 ? `近30天爽约 ${rep.no_show_count} 次` : '',
  ].filter(Boolean).join(' · ');
  const recentReviews = Array.isArray(rep.recent_reviews) ? rep.recent_reviews : [];
  const reviewSection = recentReviews.length ? `<section class="panel seller-reviews-box" aria-label="买家历史好评">
    <div class="section-heading"><h2>卖家真实买家评价 <small>${recentReviews.length} 条</small></h2><span class="muted">来自已完成订单的同学真实反馈</span></div>
    <div class="review-cards">${recentReviews.slice(0, 4).map(rv => `<div class="review-card"><div class="review-head"><b>${e(rv.nickname || '同学')}</b><span class="review-stars">${'★'.repeat(Math.max(1, Math.min(5, Number(rv.rating)||5)))}</span><small>${date(rv.created)}</small></div><p>${e(rv.body)}</p></div>`).join('')}</div>
  </section>` : '';
  const qaList = Array.isArray(p.qa) ? p.qa : [];
  const qaSection = `<section class="panel qa-section" aria-label="商品公开问答">
    <div class="section-heading"><h2>商品公开问答 <small>${qaList.length} 条</small></h2><span class="muted">问过的问题公开展示，大家不用反复私聊</span></div>
    ${qaList.length ? `<div class="qa-list">${qaList.map(q => `<article class="qa-item">
      <div class="qa-q"><span class="qa-tag q">问</span><div class="qa-body"><b>${e(q.nickname || '同学')}</b><p>${e(q.question)}</p><small>${date(q.created)}</small></div></div>
      ${q.answer
        ? `<div class="qa-a"><span class="qa-tag a">答</span><div class="qa-body"><b>卖家公开回复</b><p>${e(q.answer)}</p><small>${date(q.answered_at || q.created)}</small></div></div>`
        : (isSeller ? `<div class="qa-reply-bar"><button type="button" class="btn secondary sm" data-action="reply-qa" data-id="${p.id}" data-qid="${e(q.id)}">公开回复此提问</button></div>` : '<p class="qa-wait muted">等待卖家回复中…</p>')}
    </article>`).join('')}</div>` : '<p class="muted qa-empty">还没有同学提问，关于成色、配件或面交时间都可以公开问卖家。</p>'}
    ${!isSeller && available ? `<form id="qa-ask-form" class="qa-form" data-id="${p.id}"><input type="text" name="question" required minlength="2" maxlength="200" placeholder="问问卖家：比如还有没有配件？哪栋楼方便面交？"><button type="submit" class="btn primary sm">公开提问</button></form>` : ''}
  </section>`;
  const zoomData = !isDemoSprite && thumbs.length ? ` data-action="zoom-photo" data-title="${e(p.title)}" data-photos="${e(JSON.stringify(thumbs.map(x => x.url)))}" data-current-index="0"` : '';
  const angleName = x => ({front:'正面', side:'侧面', top:'顶部', extra:'细节'}[x.angle] || '细节');
  const statusLabel = statusNames[p.status] || '不可购买';
  const closedBuyLabel = sold ? '该好物已出' : statusLabel;
  const closedMobileLabel = sold ? '已出' : statusLabel;
  const contactBtnLabel = available
    ? (p.has_contact ? '想要 · 获取联系方式' : '想要 · 联系卖家')
    : (sold ? '已出 · 停止联系' : `${statusLabel} · 暂不可联系`);
  shell(`<button type="button" class="back" data-action="go-back">← 返回上一页</button>
<div class="detail-grid">
  <section>
    <div class="detail-photo${zoomData ? ' is-zoomable' : ''}"${zoomData}>${productPicture(p, true)}${p.simulation ? `<span class="photo-tag">${demoTag(p)} · 非真实商品实拍</span>` : ''}${sold ? '<span class="sold-stamp" aria-label="已出">已出</span>' : (!available ? `<span class="sold-tag">${e(statusNames[p.status] || '')}</span>` : '')}${zoomData ? `<span class="zoom-hint">${icon('search')}点击高清放大</span>` : ''}</div>
    <div class="thumbnails">${thumbs.map((x, idx) => `<button data-action="photo" data-index="${idx}" data-url="${e(x.url)}" aria-label="${p.simulation ? demoTag(p) : angleName(x)}">${isDemoSprite ? productPicture(p) : `<img src="${e(x.url)}" width="72" height="72" loading="lazy" decoding="async" alt="${angleName(x)}">`}</button>`).join('')}</div>
    ${p.video_url ? `<div class="detail-media-card"><span class="eyebrow">实拍验货短视频</span><video class="detail-video" controls preload="metadata" playsinline src="${e(p.video_url)}"></video></div>` : ''}
    ${p.voice_url ? `<div class="detail-media-card"><span class="eyebrow">卖家语音介绍</span><audio class="detail-audio" controls preload="metadata" src="${e(p.voice_url)}"></audio></div>` : ''}
  </section>
  <section class="detail-info">
    <div class="detail-status-row"><span class="tag${sold ? ' danger' : ''}">${e(sold ? '已出' : statusNames[p.status])} · ${e(({'gz-huali':'广州校区','jm-huali':'江门校区','zc-union':'增城高校联盟'})[p.campus] || '广州校区')}</span>${activity ? `<span class="active-pill detail-active">${e(activity)}</span>` : ''}${p.multi_angle ? '<span class="mini-tag near-pill">多图实拍</span>' : ''}<span class="detail-heat muted">已有 ${Math.max(0, Number(p.views || 0))} 人浏览 · ${Number(p.favorites || 0)} 人收藏</span></div>
    <h1>${e(p.title)}</h1>
    <p class="muted">${e(editionLine(p))}</p>
    <div class="detail-price">${priceLabel(p)}</div>
    <div data-campus-range></div>
    <div class="seller-row-wrap">
      <a class="seller-box" href="/profile/${p.seller_id}" data-go="profile/${p.seller_id}"><span class="avatar large">${e(initialChar(p.nickname))}</span><span><b>${e(p.nickname)}${verifiedBadge}${warmBadge}${p.seller_trusted ? '<span class="trusted-tag">诚信卖家</span>' : ''}</b><small>${e(p.seller_college)} · 信誉 ${p.score}/100</small><small class="seller-rep-line">${e(repParts)}</small></span>${icon('arrow')}</a>
      ${!isSeller ? `<button type="button" class="btn ${p.following ? 'secondary' : 'primary'} sm seller-follow-btn" data-action="toggle-follow" data-id="${p.seller_id}" data-on="${!p.following}">${p.following ? '已关注' : '+ 关注卖家'}</button>` : ''}
    </div>
    <div class="facts">
      <div><span>自提 / 交付区域</span><b class="fact-region">${icon('pin')}${e(p.region)} <button type="button" class="text-button spot-map-btn" data-action="campus-map-spot" data-region="${e(p.region)}">查看地点与步行估算</button></b></div>
      <div><span>所属校区</span><b>${e({ 'gz-huali': '广州华立学院 · 广州校区', 'jm-huali': '广州华立学院 · 江门校区', 'zc-union': '增城高教园联盟（支持跨校）' }[p.campus] || '广州华立学院 · 广州校区')}</b></div>
      <div><span>购买时间</span><b>${e(p.bought || '未确认')}</b></div>
      <div><span>成色</span><b>${e(p.condition || '见实拍与介绍')}</b></div>
      ${p.grade_term ? `<div><span>适用学期</span><b>${e(p.grade_term)}</b></div>` : ''}
      ${p.bundle_tag ? `<div><span>打包/清仓</span><b>${e(p.bundle_note || '支持同卖家多件打包带走')}</b></div>` : ''}
      ${p.swap_enabled ? `<div><span>以物换物</span><b>${e(p.swap_want ? '可交换：' + p.swap_want : '支持校园以物换物，欢迎私聊商量')}</b></div>` : ''}
      ${p.category === 'books' ? `<div><span>笔记</span><b>${e(p.notes)}</b></div><div><span>缺页</span><b>${e(p.missing)}</b></div><div><span>附件</span><b>${e(p.accessories)}</b></div>` : ''}
    </div>
    <h3>卖家介绍</h3>
    <p class="description">${e(p.description)}</p>
    ${mismatchNotice(p)}
    ${p.stale ? `<div class="notice warn">${icon('clock')}<span><b>该商品已超过 30 天未刷新</b><p>建议预约前先点击下方公开提问或私聊，确认卖家是否还在校、物品是否仍在。</p></span></div>` : ''}
    <div class="notice">${icon('check')} 交付时请核对版次、笔记、缺页和附件。三视图不等于正版鉴定；本平台不承诺包赔。</div>
    ${p.under_review ? `<div class="notice review">${icon('clock')}<span><b>该商品正在人工复核</b><p>复核期间可以正常浏览，但建议先联系客服确认后再下单；若确认违规将被下架。</p></span></div>` : ''}
    ${p.original_price ? `<div class="estimate">原价折旧估算 ¥${money(Math.round(p.original_price*.15))}—${money(Math.round(p.original_price*.5))}<small>按原价的 15% 至 50% 估算，实际价格取决于成色和需求。</small></div>` : ''}
    ${isSeller && available ? `<div class="detail-actions seller-quick-bar"><button class="btn primary" data-action="polish" data-id="${p.id}">${icon('refresh')}一键擦亮</button><button class="btn secondary" data-action="edit-product" data-id="${p.id}">编辑商品</button><button class="btn secondary" data-action="quick-price" data-id="${p.id}" data-price="${(p.price/100).toFixed(2)}">快速调价</button><button class="btn secondary" data-action="mark-sold" data-id="${p.id}">${icon('check')}标记已出</button><button class="btn secondary" data-action="delist" data-id="${p.id}">${icon('down')}下架</button></div>` : ''}
    ${isSeller && sold && p.manual_sold ? `<div class="detail-actions seller-quick-bar"><button class="btn primary" data-action="reopen-sold" data-id="${p.id}">${icon('refresh')}撤销已出 · 恢复在售</button></div>` : ''}
    ${!isSeller ? `<div class="detail-primary-cta">
      <button class="btn primary buy-now${available ? '' : ' is-sold-disabled'}" data-action="unlock-contact" data-id="${p.id}" ${available ? '' : 'disabled'}>${icon('message')}${e(contactBtnLabel)}</button>
      ${p.status === 'reserved'
        ? `<button class="btn secondary buy-order-btn" data-action="join-waitlist" data-id="${p.id}" data-on="${!p.waitlisted}">${p.waitlisted ? `已排队候补（${p.waitlist_count || 1}人）` : `排队候补 · 释放通知我${p.waitlist_count ? `（${p.waitlist_count}人）` : ''}`}</button>`
        : `<button class="btn secondary buy-order-btn${available ? '' : ' is-sold-disabled'}" data-action="buy-now" data-id="${p.id}" ${available ? '' : 'disabled'}>${available ? '预约面交锁单' : e(closedBuyLabel)}</button>`}
    </div>` : `<div class="detail-primary-cta"><button class="btn secondary full" disabled>自己发布的商品</button></div>`}
    <div class="detail-social-row">
      <button class="detail-chip-btn${p.favorited ? ' is-active' : ''}" data-action="favorite" data-id="${p.id}" data-on="${!p.favorited}">${icon('heart')}<span>${p.favorited ? '已收藏' : '收藏'}</span></button>
      <button class="detail-chip-btn${p.liked ? ' is-active' : ''}" data-action="like" data-id="${p.id}" data-on="${!p.liked}"><span>赞 ${p.likes}</span></button>
      <button class="detail-chip-btn" data-action="share-poster" data-title="${e(p.title)}" data-price="${e(priceText)}" data-region="${e(p.region)}" data-condition="${e(p.condition || '正常使用')}" data-photo="${e(!isDemoSprite && thumbs[0] ? thumbs[0].url : '')}">${icon('camera')}<span>生成海报</span></button>
      <button class="detail-chip-btn" data-action="share">${icon('share')}<span>复制链接</span></button>
      ${!isSeller && available && p.price > 100 ? `<button class="detail-chip-btn" data-action="offer" data-id="${p.id}" data-price="${p.price}">${icon('tag')}<span>快捷议价</span></button>` : ''}
      ${!isSeller ? `<button class="detail-chip-btn" data-action="chat" data-id="${p.seller_id}" data-product="${p.id}" ${available ? '' : 'disabled'}>${icon('message')}<span>免加好友咨询</span></button>` : ''}
    </div>
    <div class="detail-sub-tools">
      ${!isSeller ? `<button class="text-button" data-action="add-cart" data-id="${p.id}" ${available ? '' : 'disabled'}>加入取货清单</button><button class="text-button" data-action="offer" data-id="${p.id}" ${available ? '' : 'disabled'}>我来出价</button>` : ''}
      ${moderationButton(p, state.me)}
      <button class="text-button" data-action="report" data-id="${p.id}">举报商品</button>
    </div>
  </section>
</div>
${reviewSection}
${qaSection}
<div data-product-recommendations></div>
<div class="product-mobile-bar" role="region" aria-label="快捷交易操作">
  ${isSeller && available ? `
    <button type="button" class="btn secondary mob-bar-cart" data-action="mark-sold" data-id="${p.id}">标记已出</button>
    <button type="button" class="btn primary mob-bar-buy" data-action="polish" data-id="${p.id}">一键擦亮</button>
  ` : `
    <button type="button" class="mob-bar-ico" data-action="chat" data-id="${p.seller_id}" data-product="${p.id}" ${available && !isSeller ? '' : 'disabled'}>${icon('message')}<span>咨询</span></button>
    <button type="button" class="mob-bar-ico${p.favorited ? ' selected' : ''}" data-action="favorite" data-id="${p.id}" data-on="${!p.favorited}">${icon('heart')}<span>${p.favorited ? '已藏' : '收藏'}</span></button>
    <button type="button" class="btn secondary mob-bar-cart" data-action="unlock-contact" data-id="${p.id}" ${available && !isSeller ? '' : 'disabled'}>${available ? '联系方式' : e(closedMobileLabel)}</button>
    ${p.status === 'reserved' && !isSeller
      ? `<button type="button" class="btn primary mob-bar-buy" data-action="join-waitlist" data-id="${p.id}" data-on="${!p.waitlisted}">${p.waitlisted ? '已候补' : '排队候补'}</button>`
      : `<button type="button" class="btn primary mob-bar-buy" data-action="buy-now" data-id="${p.id}" ${available && !isSeller ? '' : 'disabled'}>${available ? '预约锁单' : e(closedMobileLabel)}</button>`}
  `}
</div>`, 'product');
  // 推荐位异步后补，避免拖慢商品详情主内容首屏渲染。
  const recSlot = document.querySelector('[data-product-recommendations]');
  recommendations(p).then(extras => {
    if (!recSlot || !recSlot.isConnected || epoch !== state.renderId || token !== state.token) return;
    recSlot.innerHTML = extras.html;
    if (extras.range) {
      document.querySelector('[data-campus-range]').innerHTML = extras.range;
      document.querySelector('.detail-info .estimate')?.remove();
    }
  }).catch(() => {});
}
