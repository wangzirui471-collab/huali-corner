import {fillBulletins} from './operations.js';
import {routePath} from '../core/route-path.js';
'use strict';
// 页面层 · 逛逛（首页）与收藏模板
//
// 逛逛页的身份由地址栏决定：`#home` 是全部好物，`#home/books` 是教材频道，
// `#home/free` 是免费送。这样每个入口都有自己的地址、自己的标题和自己的返回路径，
// 不再是「点哪个都停在同一个页面」。交互和资源清理由 actions/home-feed 负责。
//
// 版面顺序照参考图：主视觉 → 频道条 → 转角发现 → 商品流 → 发布 CTA。
// 频道条紧贴商品流上方，是因为它就是这一屏的筛选器，放在主视觉和列表之间最顺。

import { $, e, icon } from '../core/dom.js';
import { state } from '../core/state.js';
import { api } from '../core/http.js';
import { shell, empty } from '../core/shell.js';
import { money } from '../core/format.js';
import { readSearchHistory, readRecentItems, readMyZone } from '../core/theme.js';
import { createProductFeed } from '../core/product-feed.js';
import { browseCard, card } from '../components/product-card.js';
import { mountHomeFeed } from '../actions/home-feed.js?v=market-carousel-v2';
import { homeHero, mountHomeHero } from '../components/home-hero.js?v=market-carousel-v2';

const PAGE_SIZE=24;

// 频道行的唯一数据源：key 同时是地址段和后端分类值（want 例外，它去论坛求购）。
// 图标走全站同一套线性图标——参考图用的也是细笔画图标，比七张彩色插画更克制。
const channels=[
  {key:'',label:'为你推荐',ic:'home'},
  {key:'books',label:'教材书籍',ic:'book'},
  {key:'living',label:'宿舍生活',ic:'chair'},
  {key:'electronics',label:'电子数码',ic:'device'},
  {key:'sports',label:'运动好物',ic:'ball'},
  {key:'free',label:'免费送',ic:'tag'},
  {key:'want',label:'校园求购',ic:'search',go:'forum/wants'},
  {key:'eco',label:'校园生态',ic:'community',go:'eco/rental'}
];

const CATEGORY_LABEL={books:'教材书籍',living:'宿舍生活',electronics:'电子数码',sports:'运动好物'};

// 地址栏里 `#home/<channel>` 的第二段就是这个页面的频道。
// 收藏页（#favorites）没有频道，返回空串。
function routeChannel(){
  const [route,id='']=routePath().split('/');
  return route==='home'?id:'';
}

function navigation(){
  return `<nav class="home-channels" aria-label="商品频道">${channels.map(channel=>{
    const {key,label,ic,go}=channel;
    const active=key?state.filter.category===key||(key==='free'&&state.freeShelf):(!state.filter.category&&!state.freeShelf);
    // want 是论坛求购，不是商品分类，所以走真正的页面跳转；
    // 其余六个是本站商品的筛选视角，带上地址段，让每个入口都有自己的页面。
    // 求购是真实页面跳转，不该带 aria-pressed；其余六个才是「当前选中哪个频道」。
    const attrs=go?` data-go="${go}"`:` data-action="home-channel" data-value="${key}" aria-pressed="${active}"`;
    return `<button class="home-channel"${attrs}>${icon(ic)}<span>${label}</span></button>`;
  }).join('')}</nav>`;
}

// 首屏商品列表的查询串：home 与 main.js 的空闲预取共用，保证预取命中同一份缓存。
function homeParams(favorite=false){
  const filter={...state.filter};
  const free=state.freeShelf&&!favorite;
  const capped=!favorite&&!free&&Number(state.priceMax)>0;
  const zoned=!favorite&&Boolean(state.zone);
  const myZone=!favorite&&state.preferMyZone?readMyZone():'';
  const params=new URLSearchParams({...filter,...(favorite?{favorite:'1'}:{})});
  if(!favorite&&!free) params.set('include_sold','1');
  if(!favorite&&state.gradeTerm) params.set('grade_term',state.gradeTerm);
  if(!favorite&&state.bundleOnly) params.set('bundle','1');
  if(!favorite&&state.verifiedOnly) params.set('verified','1');
  if(!favorite&&state.droppedOnly) params.set('dropped','1');
  if(!favorite&&state.swapOnly) params.set('swap','1');
  if(!favorite&&state.campus&&state.campus!=='all') params.set('campus',state.campus);
  if(myZone) params.set('prefer_region',myZone);
  if(state.config?.platform_pro){
    if(free||capped) params.set('max_price',free?'0':String(Math.floor(state.priceMax)));
    if(zoned) params.set('zone',state.zone);
  }
  if(state.config?.platform_pro||!(free||favorite||capped||zoned)){params.set('limit',String(PAGE_SIZE));params.set('page','1');}
  return params;
}
export function productsURL(favorite=false){ return '/products?'+homeParams(favorite); }

const HOT_WORDS=['高数','台灯','羽毛球拍','耳机','四六级'];
const PRICE_CAPS=[[0,'全部价格'],[1000,'10元内'],[3000,'30元内']];
const ZONES=[['','全部区域'],['教学综合区','教学综合区'],['A','A区'],['B','B区'],['C','C区'],['D','D区'],['G','G区'],['L','L区']];
const GRADE_TERMS=['','大一上','大一下','大二上','大二下','大三上','大三下','大四/毕业','考研/考公'];
const CAMPUSES=[['gz-huali','广州校区'],['jm-huali','江门校区'],['zc-union','增城高校联盟'],['all','全部校区']];

function gradeRecommendBar(){
  const g = String(state.me?.grade || '');
  if (!g) return '';
  let tip = '按你所在年级为你定制的快捷入口', btns = '';
  if (/大一|2025|2026/.test(g)) {
    tip = '🎓 大一新生专属推荐：直达高数/大英教材、宿舍台灯收纳与开学惊喜盲盒';
    btns = `<button type="button" class="quick-pill" data-action="quick-search" data-value="高数">找大一教材</button><button type="button" class="quick-pill" data-go="home/living">宿舍神器</button><button type="button" class="quick-pill" data-go="eco/charity">新生惊喜盲盒</button>`;
  } else if (/大三|2023/.test(g)) {
    tip = '🎯 大三进阶专属：考研 408 / 四六级资料、面试正装短租与高分笔记';
    btns = `<button type="button" class="quick-pill" data-action="quick-search" data-value="考研">考研资料</button><button type="button" class="quick-pill" data-go="eco/rental">短租面试正装</button><button type="button" class="quick-pill" data-go="eco/note">高分笔记库</button>`;
  } else if (/大四|毕业|2022/.test(g)) {
    tip = '🎉 大四毕业季专属：一键打包清仓、楼下爱心回收与毕业寄件团购';
    btns = `<button type="button" class="quick-pill" data-go="listings">生成清仓九宫格</button><button type="button" class="quick-pill" data-go="eco/charity">预约爱心回收</button><button type="button" class="quick-pill" data-go="eco/services">毕业低价寄件</button>`;
  } else {
    tip = `📚 ${g} 同学专属：专业核心教材、校园技能互助与绿色碳积分兑换`;
    btns = `<button type="button" class="quick-pill" data-go="home/books">专业教材</button><button type="button" class="quick-pill" data-go="eco/skill">校园技能超市</button><button type="button" class="quick-pill" data-go="eco/carbon">领绿色碳积分</button>`;
  }
  return `<section class="grade-rec-bar" aria-label="年级智能推荐"><span class="grade-rec-tip">${e(tip)}</span><div class="grade-rec-btns">${btns}</div></section>`;
}
const COURSE_PACKS=[
  ['高数','高数/微积分'],['线代','线性代数'],['概率论','概统/概率论'],
  ['数据结构','数据结构/算法'],['计组','计组/组成原理'],['操作系统','操作系统'],
  ['计网','计算机网络'],['四六级','四六级英语'],['考研','考研408/政治']
];

function matchZone(region, zone){
  if(!zone) return true;
  const r=String(region||'').toUpperCase();
  if(zone==='教学综合区') return /综合楼|行政楼|仓库|教学|图书馆|文体/.test(r);
  return r.startsWith(zone)||r.includes('· '+zone)||r.includes(' '+zone);
}

function quickBar(){
  const q=String(state.filter.q||'').trim();
  const cap=Number(state.priceMax)||0;
  const zone=String(state.zone||'');
  const myZone=readMyZone();
  const preferZone=Boolean(state.preferMyZone && myZone);
  const bundleOnly=Boolean(state.bundleOnly);
  const verifiedOnly=Boolean(state.verifiedOnly);
  const droppedOnly=Boolean(state.droppedOnly);
  const swapOnly=Boolean(state.swapOnly);
  const gradeTerm=String(state.gradeTerm||'');
  const isBooks=state.filter.category==='books';
  const history=readSearchHistory();
  const campus=String(state.campus||'gz-huali');
  const advancedCount = (cap?1:0) + (zone?1:0) + (verifiedOnly?1:0) + (bundleOnly?1:0) + (gradeTerm?1:0);
  const expanded = Boolean(state.homeFilterOpen || isBooks || advancedCount > 0);
  const hasAny=Boolean(q||cap||zone||preferZone||bundleOnly||verifiedOnly||droppedOnly||swapOnly||gradeTerm);

  const historyRow=history.length
    ? `<div class="quick-group"><span class="quick-label">最近搜索</span>${history.map(word=>`<button type="button" class="quick-pill${q===word?' active':''}" data-action="quick-search" data-value="${e(word)}">${e(word)}</button>`).join('')}<button type="button" class="quick-pill quick-clear" data-action="clear-search-history">清空记录</button></div>`
    : '';
  const termRow=isBooks
    ? `<div class="quick-group"><span class="quick-label">教材学期</span>${GRADE_TERMS.map(t=>`<button type="button" class="quick-pill${gradeTerm===t?' active':''}" data-action="term-filter" data-value="${e(t)}">${e(t||'全部学期')}</button>`).join('')}</div><div class="quick-group"><span class="quick-label">必修课直达</span>${COURSE_PACKS.map(([kw,label])=>`<button type="button" class="quick-pill${q===kw?' active':''}" data-action="quick-search" data-value="${e(kw)}">${e(label)}</button>`).join('')}</div>`
    : '';

  return `<div class="home-quick-bar${expanded?' is-expanded':''}" aria-label="快捷搜索与筛选">
    <div class="quick-bar-primary">
      <div class="quick-group quick-campus-group">
        ${CAMPUSES.map(([val,label])=>`<button type="button" class="quick-pill${campus===val?' active':''}" data-action="campus-switch" data-value="${val}">${label}</button>`).join('')}
      </div>
      <div class="quick-divider" aria-hidden="true"></div>
      <div class="quick-group quick-hot-group">
        <button type="button" class="quick-pill${preferZone?' active':''}" data-action="toggle-prefer-zone">${myZone?`同区·${e(myZone)}`:'同区优先'}</button>
        <button type="button" class="quick-pill${droppedOnly?' active':''}" data-action="toggle-dropped-only">降价捡漏</button>
        <button type="button" class="quick-pill${swapOnly?' active':''}" data-action="toggle-swap-only">以物换物</button>
        ${HOT_WORDS.slice(0,3).map(word=>`<button type="button" class="quick-pill${q===word?' active':''}" data-action="quick-search" data-value="${word}"># ${word}</button>`).join('')}
      </div>
      <div class="quick-bar-right">
        ${hasAny?`<button type="button" class="quick-pill quick-clear" data-action="clear-home-filter">重置</button>`:''}
        <button type="button" class="quick-pill quick-more-btn${expanded?' active':''}" data-action="toggle-home-filters" aria-expanded="${expanded}">${expanded?'收起筛选 ▴':'更多筛选 ▾'}${advancedCount?` <em>${advancedCount}</em>`:''}</button>
      </div>
    </div>
    <div class="quick-bar-drawer"${expanded?'':' hidden'}>
      <div class="quick-group"><span class="quick-label">校园热搜</span>${HOT_WORDS.map(word=>`<button type="button" class="quick-pill${q===word?' active':''}" data-action="quick-search" data-value="${word}">${word}</button>`).join('')}</div>
      ${historyRow}
      <div class="quick-group"><span class="quick-label">精选与服务</span>${myZone?`<button type="button" class="quick-pill" data-action="set-my-zone">更换我的片区（${e(myZone)}）</button>`:''}<button type="button" class="quick-pill${verifiedOnly?' active':''}" data-action="toggle-verified-only">已认证校友</button><button type="button" class="quick-pill${bundleOnly?' active':''}" data-action="toggle-bundle-only">毕业清仓 / 打包</button><button type="button" class="quick-pill" data-go="eco/carbon">绿色碳积分榜</button><button type="button" class="quick-pill" data-go="eco/services">校园严选服务</button></div>
      ${termRow}
      <div class="quick-group"><span class="quick-label">自提片区</span>${ZONES.map(([val,label])=>`<button type="button" class="quick-pill${zone===val?' active':''}" data-action="zone-filter" data-value="${val}">${label}</button>`).join('')}</div>
      <div class="quick-group"><span class="quick-label">预算范围</span>${PRICE_CAPS.map(([val,label])=>`<button type="button" class="quick-pill${cap===val?' active':''}" data-action="price-cap" data-value="${val}">${label}</button>`).join('')}</div>
    </div>
  </div>`;
}

function recentRail(){
  const items=readRecentItems(state.me?.id);
  if(!items.length) return '';
  return `<section class="recent-rail" aria-label="最近看过">
    <div class="recent-rail-head"><span>最近看过</span><button type="button" class="text-button" data-action="clear-recent-items">清空足迹</button></div>
    <div class="recent-rail-list">${items.map(it=>`<a class="recent-chip" href="/item/${it.id}" data-go="item/${it.id}"><span class="recent-title">${e(it.title)}</span><b>${it.price===0?'免费送':'¥'+money(it.price)}</b></a>`).join('')}</div>
  </section>`;
}

function skeletonGrid(count=8){
  return `<section class="home-feed" aria-label="正在加载商品"><p class="home-sr-loading" role="status">正在加载商品…</p><div class="product-grid">${Array.from({length:count},()=>`<div class="home-skeleton-card" aria-hidden="true"><div class="sk-photo"></div><div class="sk-line lg"></div><div class="sk-line sm"></div><div class="sk-price"></div></div>`).join('')}</div></section>`;
}

// 当前页的身份：标题、说明、以及是否处在某个频道里。
function pageIdentity(favorite,free,category){
  if(favorite) return {title:'我的收藏',context:'喜欢的好物，先收藏再慢慢挑',channel:''};
  if(free) return {title:'免费好物',context:'物品免费，送货费请查看详情',channel:'free'};
  if(category) return {title:CATEGORY_LABEL[category],context:`正在看${CATEGORY_LABEL[category]} · 换一个频道看看别的`,channel:category};
  return {title:'同学刚上架',context:'校园自提，见面交接更方便。',channel:''};
}

// 处在频道里时给一条可返回的路径，避免用户被筛选困住。
function crumbBar(channel){
  if(!channel) return '';
  const label=channel==='free'?'免费送':CATEGORY_LABEL[channel];
  return `<div class="home-crumb"><button class="home-crumb-back" data-action="home-channel" data-value="">${icon('arrow')}全部好物</button><span class="home-crumb-sep">/</span><b>${label}</b></div>`;
}

// 排序与筛选：参考图把它们放成标题右边的三个纯文字按钮，
// 选中项加粗并在下方留一条短横线，不用整块胶囊按钮抢视线。
function feedTools(filter){
  return `<div class="home-feed-tools" role="group" aria-label="排序与筛选"><button class="${!filter.sort?'active':''}" data-action="feed-sort" data-value="" aria-pressed="${!filter.sort}">最新上架</button><button class="${filter.sort==='price'?'active':''}" data-action="feed-sort" data-value="price" aria-pressed="${filter.sort==='price'}">价格 ↑</button><button class="feed-filter" data-action="open-filter">${icon('filter')}筛选</button></div>`;
}

// 底部 CTA 的线稿纸箱：不额外请求图片，笔触和全站图标一致。
const CTA_ART = `<svg class="home-cta-art" viewBox="0 0 168 120" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
  <path d="M34 48h78v54H34z"/><path d="M34 48 48 24h78l-14 24"/><path d="M112 48l14-24"/>
  <path d="M73 24v24M34 48h78"/><path d="M48 34h42" opacity=".55"/>
  <path d="M124 82c6-4 12-4 18 0" opacity=".55"/><path d="M130 96h16" opacity=".55"/>
  <path d="M138 16l2.6 6.4 6.4 2.6-6.4 2.6L138 34l-2.6-6.4L129 25l6.4-2.6z" fill="currentColor" stroke="none" opacity=".8"/>
</svg>`;

/** 保留原首页渲染与加载失败重试，兼容 Vue Router 的频道 hash。 */
function liveTicker(box) {
  let items = [], cursor = 0;
  async function next() {
    if (!box.isConnected) return;
    if (!document.hidden && !box.matches(':hover, :focus-within')) {
      if (!cursor) {
        try { items = (await api('/ticker/live?campus='+encodeURIComponent(state.campus||'gz-huali'))).items || []; }
        catch { items = []; }
      }
      if (!box.isConnected) return;
      const event = items[cursor];
      box.hidden = !event;
      if (event) {
        const link = event.product_id ? `<a href="/item/${event.product_id}">${e(event.text)}</a>` : `<span>${e(event.text)}</span>`;
        box.innerHTML = `<b>校园动态</b>${link}`;
        cursor = (cursor + 1) % items.length;
      }
    }
    setTimeout(next, items.length ? 6500 : 30000);
  }
  next();
}

function mountNightBanner(root) {
  const banner = root.querySelector('.night-entry-banner');
  const canvas = banner?.querySelector('.night-entry-sky');
  const ctx = canvas?.getContext?.('2d');
  if (!banner || !canvas || !ctx) return;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ac = new AbortController();
  let w = 0, h = 0, raf = 0, pointer = null, prev = performance.now();
  const stars = Array.from({ length: 38 }, (_, i) => ({
    ox: Math.random(), oy: Math.random(), x: 0, y: 0,
    vx: (Math.random() - .5) * .018, vy: (Math.random() - .5) * .026,
    r: i % 7 === 0 ? 2.1 : .9 + Math.random() * .9, phase: i * 1.9, power: 0,
  }));

  function measure() {
    const rect = banner.getBoundingClientRect?.() || { width: 680, height: 92 };
    w = Math.max(240, Math.round(rect.width || 680));
    h = Math.max(76, Math.round(rect.height || 92));
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const s of stars) {
      if (!s.x && !s.y) { s.x = s.ox * w; s.y = s.oy * h; }
    }
  }

  function cleanup() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    ac.abort();
  }

  function frame(now) {
    if (!canvas.isConnected) { cleanup(); return; }
    const dt = Math.min(40, Math.max(0, now - prev)) / 1000;
    prev = now;
    ctx.clearRect(0, 0, w, h);
    const active = [];
    const radius = 125;
    for (const s of stars) {
      if (!reduce) {
        s.ox = (s.ox + s.vx * dt + 1) % 1;
        s.oy = (s.oy + s.vy * dt + 1) % 1;
      }
      const bx = s.ox * w, by = s.oy * h;
      const dist = pointer ? Math.hypot(pointer.x - bx, pointer.y - by) : Infinity;
      const want = pointer && !reduce ? Math.max(0, 1 - dist / radius) : 0;
      s.power = reduce ? 0 : s.power + (want - s.power) * Math.min(1, dt * 11);
      if (pointer && want > 0 && !reduce) {
        s.x += (bx + (pointer.x - bx) * want * .18 - s.x) * Math.min(1, dt * 9);
        s.y += (by + (pointer.y - by) * want * .18 - s.y) * Math.min(1, dt * 9);
      } else {
        s.x += (bx - s.x) * (reduce ? 1 : Math.min(1, dt * 8));
        s.y += (by - s.y) * (reduce ? 1 : Math.min(1, dt * 8));
      }
      if (s.power > .03) active.push(s);
      ctx.fillStyle = s.power > .2 ? '#f3ff8c' : `rgba(214,232,255,${reduce ? .65 : .45 + .3 * Math.sin(now * .002 + s.phase)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r + s.power * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      if (pointer && a.power > .18) {
        ctx.strokeStyle = `rgba(218,242,255,${a.power * .62})`;
        ctx.lineWidth = .9;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(pointer.x, pointer.y); ctx.stroke();
      }
      for (let j = 0; j < i; j++) {
        const b = active[j], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 92) {
          ctx.strokeStyle = `rgba(218,242,255,${Math.min(a.power, b.power) * (1 - d / 92) * .75})`;
          ctx.lineWidth = .8;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
    }
    if (!reduce && !document.hidden) raf = requestAnimationFrame(frame);
  }

  measure();
  frame(performance.now());
  if (!reduce) {
    banner.addEventListener('pointermove', ev => {
      const r = banner.getBoundingClientRect();
      pointer = { x: ev.clientX - r.left, y: ev.clientY - r.top };
    }, { signal: ac.signal });
    const release = () => { pointer = null; };
    banner.addEventListener('pointerleave', release, { signal: ac.signal });
    banner.addEventListener('pointercancel', release, { signal: ac.signal });
    window.addEventListener('resize', measure, { signal: ac.signal });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !raf && canvas.isConnected) {
        prev = performance.now();
        raf = requestAnimationFrame(frame);
      }
    }, { signal: ac.signal });
  }
}

export async function home(favorite=false){
  const epoch=state.renderId, token=state.token;

  // 地址栏是频道的第一来源：进入 #home/books 就直接落到教材，
  // 从 #home 进来就是全部。排序、筛选只改查询条件，不改频道。
  const channel=favorite?'':routeChannel();
  const free=channel==='free';
  const category=CATEGORY_LABEL[channel]?channel:'';
  state.freeShelf=free;
  state.filter.category=category;

  const filter={...state.filter};
  const params=homeParams(favorite);
  const {title,context,channel:active}=pageIdentity(favorite,free,category);
  // 收藏页没有主视觉和频道条：它不是一个可以换频道的商品流。
  const head=favorite?'':homeHero();
  const renderCard=favorite?card:browseCard;

  const showGuide = !favorite && !readMyZone() && (() => { try { return localStorage.getItem('hc-guide-dismissed') !== '1'; } catch { return false; } })();
  const welcomeStrip = showGuide ? `<section class="welcome-guide-bar is-compact" id="welcome-guide-bar" aria-label="新同学十秒引导">
    <div class="welcome-guide-main">
      <strong>安全面交提示</strong>
      <p>${e(state.config?.trade_notice || '优先选教学楼/图书馆/宿舍楼下公共区交接，数码当面验机后再付款核对确认码。')}</p>
    </div>
    <div class="welcome-guide-actions">
      <button type="button" class="btn primary sm" data-action="set-my-zone">选我的片区</button>
      <button type="button" class="btn secondary sm" data-action="dismiss-welcome">知道了</button>
    </div>
  </section>` : '';

  const nightBanner = (!favorite && state.config?.night_market_enabled !== false)
    ? `<section class="night-entry-banner" aria-label="转角夜市盲袋入口">
        <canvas class="night-entry-sky" aria-hidden="true"></canvas>
        <div class="night-entry-copy">
          <span class="night-entry-badge">✦ 校园夜间互动</span>
          <strong>转角夜市 · 拆开今晚盲袋</strong>
          <p>${e(state.config?.night_market_slogan || '今晚拆个校园盲袋，看看同学刚上架的好物。')}</p>
        </div>
        <a class="night-entry-cta" href="/assets/night-market/index.html">拆盲袋逛夜市 ↗</a>
      </section>`
    : '';

  shell(`<div class="home-page${favorite ? '' : ' mint-browse'}">${!favorite && state.config?.operations_desk ? '<div data-notices></div>' : ''}${head}${nightBanner}${!favorite && state.config?.platform_pro ? '<div class="campus-ticker" hidden></div>' : ''}${welcomeStrip}${favorite?'':gradeRecommendBar()}${favorite?'':'<div data-home-campaign></div>'}${favorite?'':navigation()}${favorite?'':quickBar()}
    <div data-home-catalog aria-busy="true">${skeletonGrid(8)}</div>
    ${favorite?'':recentRail()}
    ${favorite?'':`<section class="home-cta"><div class="home-cta-copy"><small>好物循环 · 校园流转</small><strong>你闲置的，正是别人需要的。</strong><p>发布一本旧书、一盏台灯，让好物在校园里继续传递。</p></div><button class="btn primary" data-go="publish">${icon('plus')}发布我的闲置</button>${CTA_ART}</section>`}
    <button class="home-back-top" data-action="home-top" aria-label="回到顶部" hidden>↑<span>顶部</span></button></div>`,'home');
  const root = $('.home-page');
  const catalog = root.querySelector('[data-home-catalog]');
  mountHomeHero(root);
  mountNightBanner(root);
  const notices=root.querySelector('[data-notices]');
  if(notices) fillBulletins(notices);
  const ticker = root.querySelector('.campus-ticker');
  if (ticker) liveTicker(ticker);
  if (!favorite && !window.HUALI_STATIC_DEMO) {
    api('/campaign').then(camp => {
      const box = root.querySelector('[data-home-campaign]');
      if (!box || !camp?.enabled || !camp.title || !root.isConnected) return;
      box.innerHTML = `<section class="campaign-banner" aria-label="校园运营活动专题">
        <div class="campaign-copy"><span class="campaign-badge">${e(camp.badge || '校园专题')}</span><strong>${e(camp.title)}</strong>${camp.subtitle?`<p>${e(camp.subtitle)}</p>`:''}</div>
        <button type="button" class="btn primary sm" data-action="apply-campaign" data-cat="${e(camp.category||'')}" data-bundle="${camp.bundle_only?'1':'0'}" data-q="${e(camp.keyword||'')}">立即逛专题</button>
      </section>`;
    }).catch(() => {});
  }

  // 商品列表慢或请求失败时，首屏专题和频道仍能浏览。
  let products;
  try {
    products = await api('/products?'+params);
  } catch (error) {
    if (epoch!==state.renderId || token!==state.token || !root.isConnected) return;
    if (favorite) throw error;
    catalog.innerHTML = `<section class="home-feed panel" aria-label="${e(title)}">
      <h2>商品暂时无法加载</h2><p>可以继续浏览校园专题，或稍后重试。</p>
      <button type="button" class="btn secondary" data-go="${e(routePath())}">重新加载商品</button>
    </section>`;
    catalog.setAttribute('aria-busy', 'false');
    return;
  }
  if(epoch!==state.renderId || token!==state.token || !root.isConnected) return;
  if(free) products=products.filter(product=>product.price===0);
  const priceCap=!favorite&&!free&&Number(state.priceMax)>0?Number(state.priceMax):0;
  if(priceCap) products=products.filter(product=>product.price<=priceCap);
  const activeZone=!favorite?String(state.zone||''):'';
  if(activeZone) products=products.filter(product=>matchZone(product.region,activeZone));
  const local=!state.config?.platform_pro&&(free||favorite||Boolean(priceCap)||Boolean(activeZone));
  const initial=local?products.slice(0,PAGE_SIZE):products;
  const feed=createProductFeed({initial,size:PAGE_SIZE,fetchPage:async page=>{
    if(local) return products.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE);
    const query=new URLSearchParams(params);query.set('page',String(page));
    return api('/products?'+query);
  }});

  catalog.innerHTML = `<section class="home-feed" aria-label="${e(title)}">
      ${crumbBar(active)}
      <header class="home-feed-heading"><div class="home-feed-title">${favorite?`<h1>${e(title)}</h1>`:`<h2>${e(title)}</h2>`}<p class="home-feed-sub">${e(context)}<small data-feed-count>已展示 ${initial.length} 件商品</small></p></div>${feedTools(filter)}</header>
      <div class="product-grid" aria-busy="false">${initial.map(renderCard).join('')}</div>
      ${!initial.length?(filter.q && !favorite
        ? `<div class="empty">${icon('search')}<h3>暂时没找到「${e(filter.q)}」</h3><p>别空手而归！一键发个求购单，只要有同学上架「${e(filter.q)}」且在预算内，系统会第一时间提醒你。</p><div class="dialog-actions"><button type="button" class="btn primary" data-action="search-to-want" data-keyword="${e(filter.q)}">一键发布「${e(filter.q)}」求购单</button><button type="button" class="btn secondary" data-action="clear-home-filter">查看全部好物</button></div></div>`
        : empty(free?'暂时没有免费转让的物品':'暂时没有匹配的商品','可以换个关键词，或去社区发布求购需求。')):''}
      <div class="home-feed-end"><p data-feed-status role="status" aria-live="polite">${feed.hasMore?'继续向下，发现更多好物':initial.length?'已经看到全部好物了':''}</p><button class="btn secondary load-more" data-action="load-more" ${feed.hasMore?'':'hidden'}>加载更多好物</button></div>
    </section>`;
  catalog.setAttribute('aria-busy', 'false');
  mountHomeFeed({root,feed,favorite,renderCard});
}
