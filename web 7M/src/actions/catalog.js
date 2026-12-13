import {routePath} from '../core/route-path.js';
'use strict';
// 事件层 · 逛逛、筛选、收藏、取货清单、出价、上下架

import { toast, $, e } from '../core/dom.js';
import { state, saveCart } from '../core/state.js';
import { api } from '../core/http.js';
import { go, render } from '../core/nav.js';
import { modal, closeModal, confirmDialog } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { needLogin } from '../auth/login.js';
import { compressImage } from '../core/image-compress.js';
import { clearPublishDraft, rememberLastWechat } from '../pages/publish.js';
import { pushSearchHistory, readMyZone, saveMyZone } from '../core/theme.js';
import { openBundleShopPoster } from '../components/share-poster.js';

export const clicks = {
  // 发布页「AI 帮我写」：按标题/分类/成色生成商品介绍，填进介绍框。
  'ai-describe': async b => {
    const form = b.closest('form'); if (!form) return;
    const title = String(form.title?.value || '').trim();
    if (!title){ toast('先填商品标题，AI 才好写介绍'); return; }
    const cat = form.querySelector('input[name=category]:checked')?.value || '';
    const extra = ['edition','publisher','author','notes','course']
      .map(k => form[k]?.value ? k + ':' + form[k].value : '').filter(Boolean).join(' ');
    b.disabled = true; const label = b.textContent; b.textContent = '正在写…';
    try{
      const r = await api('/ai/describe', {title, category: cat, condition: form.condition?.value || '', extra});
      form.description.value = r.text || '';
      toast(r.mode === 'mock' ? 'AI 服务忙，先按模板写了一段，发布前请核对' : '已生成介绍，发布前请核对');
    }catch(err){ toast(err.message || '生成失败，请手动填写'); }
    finally{ b.disabled = false; b.textContent = label; }
  },
  // 发布页「AI 估价」：同类在售价 + 成色给区间，按中位数填入价格。
  'ai-price': async b => {
    const form = b.closest('form'); if (!form) return;
    const title = String(form.title?.value || '').trim();
    if (!title){ toast('先填商品标题'); return; }
    const cat = form.querySelector('input[name=category]:checked')?.value || '';
    const hint = $('#ai-price-hint');
    b.disabled = true; const label = b.textContent; b.textContent = '估价中…';
    try{
      const r = await api('/ai/price', {title, category: cat, condition: form.condition?.value || '',
        original_price: form.original_price?.value ? Math.round(Number(form.original_price.value) * 100) : null});
      if (hint){
        hint.hidden = false;
        hint.textContent = '建议 ¥' + (r.low / 100).toFixed(2) + '—¥' + (r.high / 100).toFixed(2)
          + '（参考 ' + r.samples + ' 件同类在售）：' + (r.reason || '');
      }
      if (form.price && r.suggest) form.price.value = (r.suggest / 100).toFixed(2);
      toast('已按建议价填入，可自行调整');
    }catch(err){ toast(err.message || '估价失败'); }
    finally{ b.disabled = false; b.textContent = label; }
  },
  'ai-recognize-photo': async b => {
    const form = b.closest('form'); if (!form) return;
    const frontFile = form.querySelector('input[name="front"]')?.files?.[0];
    const hintEl = $('#photo-recognize-hint');
    const hint = String(hintEl?.value || form.title?.value || '').trim();
    const cat = form.querySelector('input[name=category]:checked')?.value || '';
    b.disabled = true; const label = b.textContent; b.textContent = '识别中…';
    try {
      const r = await api('/ai/recognize-photo', {
        filename: frontFile?.name || '',
        hint,
        category: cat,
      });
      if (r.category) {
        const radio = form.querySelector(`input[name="category"][value="${r.category}"]`);
        if (radio) radio.checked = true;
      }
      if (form.title && r.title) form.title.value = r.title;
      if (form.description && r.description) form.description.value = r.description;
      if (form.price && r.price !== undefined) form.price.value = (Number(r.price) / 100).toFixed(2);
      if (form.grade_term && r.grade_term) form.grade_term.value = r.grade_term;
      const box = $('#smart-inspect-box');
      if (box) {
        box.hidden = false;
        const quick = r.quick_price ? `¥${(r.quick_price/100).toFixed(2)}` : '';
        const norm = r.normal_price ? `¥${(r.normal_price/100).toFixed(2)}` : '';
        const tips = Array.isArray(r.inspect_tips) ? r.inspect_tips.map(t => `<li>${e(t)}</li>`).join('') : '';
        box.innerHTML = `<strong>✨ 拍图体检与两档估价建议</strong>
          <div class="two-tier-prices">${quick?`<span>急售快出参考：<b>${quick}</b></span>`:''}${norm?`<span>慢慢卖心理价：<b>${norm}</b></span>`:''}</div>
          ${tips?`<ul class="inspect-tips-list">${tips}</ul>`:''}`;
      }
      form.dispatchEvent(new Event('change', { bubbles: true }));
      toast('已完成拍图体检并填好草稿，请核对后再发布');
    } catch (err) {
      toast(err.message || '智能填表失败，请手动填写');
    } finally {
      b.disabled = false; b.textContent = label;
    }
  },
  'apply-campaign': b => {
    const cat = b.dataset.cat || '';
    state.filter.category = cat;
    state.filter.q = b.dataset.q || '';
    state.bundleOnly = b.dataset.bundle === '1';
    state.freeShelf = false;
    state.homeLimit = 40;
    go(cat ? 'home/' + cat : 'home');
  },
  'toggle-prefer-zone': () => {
    const cur = readMyZone();
    if (!cur) {
      clicks['set-my-zone']();
      return;
    }
    state.preferMyZone = !state.preferMyZone;
    if (state.preferMyZone) state.zone = '';
    state.freeShelf = false;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'set-my-zone': () => {
    const cur = readMyZone();
    const options = ['A', 'B', 'C', 'D', 'G', 'L', '教学综合区'];
    modal(`<h2>设置我常住的宿舍/学习片区</h2>
      <p class="muted">设置后，首页开启「同区优先」会把同片区同学的好物置顶显示，楼下就能快速面交。</p>
      <div class="zone-pick-grid">${options.map(z => `<button type="button" class="btn ${cur===z?'primary':'secondary'}" data-action="save-my-zone" data-value="${z}">${z==='教学综合区'?z:z+'区'}</button>`).join('')}
      ${cur?'<button type="button" class="btn ghost" data-action="save-my-zone" data-value="">清除片区设置</button>':''}</div>`);
  },
  'save-my-zone': b => {
    const val = saveMyZone(b.dataset.value || '');
    state.preferMyZone = Boolean(val);
    if (val) state.zone = '';
    closeModal();
    toast(val ? `已设为 ${val==='教学综合区'?val:val+'区'}，同片区商品将优先置顶` : '已清除片区偏好');
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'dismiss-welcome': () => {
    try { localStorage.setItem('hc-guide-dismissed', '1'); } catch {}
    $('#welcome-guide-bar')?.remove();
  },
  'toggle-dropped-only': () => {
    state.droppedOnly = !state.droppedOnly;
    state.freeShelf = false;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'toggle-swap-only': () => {
    state.swapOnly = !state.swapOnly;
    state.freeShelf = false;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'campus-switch': b => {
    state.campus = b.dataset.value || 'gz-huali';
    try { sessionStorage.setItem('hc-campus',state.campus); } catch {}
    state.homeLimit = 40;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'toggle-home-filters': b => {
    state.homeFilterOpen = !state.homeFilterOpen;
    const bar = b.closest('.home-quick-bar');
    const drawer = bar?.querySelector('.quick-bar-drawer');
    if (bar && drawer) {
      bar.classList.toggle('is-expanded', state.homeFilterOpen);
      drawer.hidden = !state.homeFilterOpen;
      b.classList.toggle('active', state.homeFilterOpen);
      b.setAttribute('aria-expanded', String(state.homeFilterOpen));
      const badge = b.querySelector('em');
      b.innerHTML = `${state.homeFilterOpen ? '收起筛选 ▴' : '更多筛选 ▾'}${badge ? ' ' + badge.outerHTML : ''}`;
    } else {
      go(routePath().startsWith('home') ? routePath() : 'home');
    }
  },
  'search-to-want': b => {
    if (!needLogin()) return;
    const kw = b.dataset.keyword || '';
    modal(`<h2>一键发布校园求购单</h2>
      <p class="muted">只要有同学新上架匹配「${e(kw)}」且在预算内的好物，系统会第一时间发通知提醒你！</p>
      <form id="want-form">
        ${field('求购物品名称 *', 'keyword', 'text', kw, 'required maxlength="40"')}
        ${field('心理预算上限（元）*', 'budget', 'number', '30', 'required min="0.01" max="10000" step="0.01"')}
        <label class="field"><span>补充要求（选填）</span><textarea name="description" maxlength="1000" placeholder="写明成色、版本或方便面交的片区…"></textarea></label>
        <button class="btn primary full">发布求购单</button>
      </form>`);
  },
  'isbn-lookup': () => {
    modal(`<h2>📷 扫书背条形码 · 三秒发书</h2>
      <p class="muted">输入书本背面 13 位条形码数字（或点击下方示例书号体验），立即自动带出书名、作者、出版社、版次与本校二手均价！</p>
      <div class="quick-group offer-chips"><span class="quick-label">常见教材示例</span>
        <button type="button" class="quick-pill" data-action="isbn-fill-demo" data-value="9787040396638">同济高数上</button>
        <button type="button" class="quick-pill" data-action="isbn-fill-demo" data-value="9787302257646">严蔚敏数据结构</button>
        <button type="button" class="quick-pill" data-action="isbn-fill-demo" data-value="9787121302954">计算机网络</button>
        <button type="button" class="quick-pill" data-action="isbn-fill-demo" data-value="9787121436901">王道408考研</button>
      </div>
      <form id="isbn-lookup-form">
        ${field('10 位或 13 位书背条形码 *', 'code', 'text', '', 'required maxlength="20" placeholder="如 9787040396638"')}
        <button class="btn primary full">立即查书并自动填表</button>
      </form>`);
  },
  'isbn-fill-demo': b => {
    const inp = document.querySelector('#isbn-lookup-form input[name="code"]');
    if (inp) inp.value = b.dataset.value || '';
  },
  'campus-map-spot': b => {
    const region = b.dataset.region || '校内公共区域';
    const myZone = readMyZone();
    const same = myZone && region.toUpperCase().includes(myZone.toUpperCase());
    const distM = same ? 90 : (myZone ? 340 : 260);
    const mins = Math.max(1, Math.round(distM / 75));
    modal(`<div class="campus-spot-modal">
      <span class="eyebrow">三维校园实景 · 安全交接导航</span>
      <h2>${e(region)}</h2>
      <p class="muted">${myZone ? `距你设置的常住片区（${e(myZone)}）直线约 <b>${distM} 米</b>，校内步行约 <b>${mins} 分钟</b>。` : `校内热门亮灯公共区域，校园步行约 <b>${mins} 分钟</b>可达（在首页设置「我的片区」可精准估算距离）。`}</p>
      <div class="spot-map-preview"><img src="/assets/home-mint/campus-model/axis-overhead.webp" alt="广州华立学院三维校园实景俯瞰" loading="lazy"></div>
      <ul class="handover-checklist">
        <li>推荐在白天或晚间路灯明亮时段，在楼栋一楼大厅或广场人流处交接</li>
        <li>若课表撞期不便见面，下单后可选择「校园共享自提柜」免见面存取</li>
      </ul>
      <div class="dialog-actions"><button type="button" class="btn primary" data-action="close">知道了</button></div>
    </div>`);
  },
  'fill-textbook-bundle': () => {
    const form = $('#publish-form'); if (!form) return;
    const bookRadio = form.querySelector('input[name="category"][value="books"]');
    if (bookRadio) bookRadio.checked = true;
    if (form.title && !form.title.value.trim()) form.title.value = '计科专业整学期必修教材打包（含重点笔记）';
    if (form.description && !form.description.value.trim()) form.description.value = '本学期专业核心必修教材全套打包转让，含考试重点划记和复习提纲，成色良好无缺页，整套打包带走更划算！';
    if (form.bundle_tag) form.bundle_tag.checked = true;
    if (form.bundle_note) form.bundle_note.value = '整套专业教材一起带走更优惠，支持宿舍楼下自提';
    if (form.grade_term && !form.grade_term.value) form.grade_term.value = '大二上';
    form.dispatchEvent(new Event('change', { bubbles: true }));
    toast('已套用专业教材打包模板，请核对书名与价格');
  },
  'toggle-verified-only': () => {
    state.verifiedOnly = !state.verifiedOnly;
    state.freeShelf = false;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'toggle-bundle-only': () => {
    state.bundleOnly = !state.bundleOnly;
    state.freeShelf = false;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'term-filter': b => {
    const t = b.dataset.value || '';
    state.gradeTerm = state.gradeTerm === t ? '' : t;
    go(routePath().startsWith('home') ? routePath() : 'home/books');
  },
  // 点哪个就落到哪个，浏览器返回键能退回上一个频道；
  // 不再像旧版那样所有入口都 go('home')，让用户觉得「点什么都是同一个页面」。
  'home-channel': b => {
    const value = b.dataset.value || '';
    state.filter.q = '';
    state.filter.category = value && value !== 'free' ? value : '';
    state.freeShelf = value === 'free';
    state.homeLimit = 40;
    go(value ? 'home/' + value : 'home');
  },
  category: b => {
    const value = b.dataset.value || '';
    state.filter.category = value;
    state.filter.q = '';
    state.freeShelf = false;
    state.priceMax = 0;
    state.zone = '';
    state.homeLimit = 40;
    go(value ? 'home/' + value : 'home');
  },
  'quick-search': b => {
    const word = b.dataset.value || '';
    state.filter.q = state.filter.q === word ? '' : word;
    state.freeShelf = false;
    state.homeLimit = 40;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'zone-filter': b => {
    const zone = b.dataset.value || '';
    state.zone = state.zone === zone ? '' : zone;
    if (state.zone) state.preferMyZone = false;
    state.freeShelf = false;
    state.homeLimit = 40;
    go(routePath() === 'home/free' ? 'home' : (routePath().startsWith('home') ? routePath() : 'home'));
  },
  'price-cap': b => {
    state.priceMax = Number(b.dataset.value || 0);
    state.freeShelf = false;
    state.homeLimit = 40;
    go(routePath() === 'home/free' ? 'home' : (routePath().startsWith('home') ? routePath() : 'home'));
  },
  'clear-home-filter': () => {
    state.filter.q = '';
    state.priceMax = 0;
    state.zone = '';
    state.gradeTerm = '';
    state.bundleOnly = false;
    state.verifiedOnly = false;
    state.preferMyZone = false;
    state.droppedOnly = false;
    state.swapOnly = false;
    state.homeLimit = 40;
    go(routePath().startsWith('home') ? routePath() : 'home');
  },
  'feed-tab': b => {
    state.filter.sort = '';
    state.filter.q = '';
    state.priceMax = 0;
    state.zone = '';
    state.freeShelf = b.dataset.free === '1';
    state.filter.category = state.freeShelf ? '' : (b.dataset.value || '');
    state.homeLimit = 40;
    go(state.freeShelf ? 'home/free' : (state.filter.category ? 'home/' + state.filter.category : 'home'));
  },
  // 排序只改查询条件，不改频道：留在当前地址上重画，教材频道里排序仍是教材。
  'feed-sort': b => { state.filter.sort = b.dataset.value; state.homeLimit = 40; go(routePath()); },
  'load-more': () => state.homeView?.next(),
  'home-top': () => state.homeView?.top(),

  async favorite(b, id){
    if (!needLogin()) return;
    if (b.disabled) return;
    b.disabled=true;
    const on=b.dataset.on === 'true';
    try{
      await api('/react', {product_id:id, kind:'favorite', on});
      toast('收藏已更新');
      if (state.homeView?.retainFavorite && b.isConnected){
        b.dataset.on=String(!on);
        b.classList.toggle('selected',on);
        b.setAttribute('aria-pressed',String(on));
        b.setAttribute('aria-label',(on?'取消收藏':'收藏')+(b.dataset.title||''));
      }else await render();
    }finally{ b.disabled=false; }
  },
  async like(b, id){
    if (!needLogin()) return;
    await api('/react', {product_id:id, kind:'like', on:b.dataset.on === 'true'});
    toast('点赞已更新');
    await render();
  },

  'add-cart': async (b, id) => {
    if (!needLogin()) return;
    const p = await api('/product?id='+id);
    if (p.seller_id === state.me.id) throw new Error('不能购买自己的商品');
    if (!state.cart.includes(id)) state.cart.push(id);
    saveCart();
    toast('已加入取货清单，可合并同卖家商品');
    await render();
  },
  // 「立即下单」= 加入清单后直达结算页；不新增后端接口，与 add-cart 同一套数据。
  // 求购关联（pendingWant）不在这里动，交给 state.js 的既有清理规则判断。
  'buy-now': async (b, id) => {
    if (!needLogin()) return;
    const p = await api('/product?id='+id);
    if (p.seller_id === state.me.id) throw new Error('不能购买自己的商品');
    if (!state.cart.includes(id)) state.cart.push(id);
    saveCart();
    go('cart');
  },
  'remove-cart': async (b, id) => {
    state.cart = state.cart.filter(x => x !== id);
    saveCart();
    await render();
  },

  offer(b, id){
    if (!needLogin()) return;
    const priceCents = Number(b.dataset.price || 0);
    const chips = priceCents >= 500
      ? [0.9, 0.85, 0.8].map(r => {
          const val = Math.max(100, Math.floor((priceCents * r) / 100) * 100);
          return val < priceCents ? `<button type="button" class="quick-pill" data-action="pick-offer-amount" data-value="${(val/100).toFixed(2)}">${Math.round(r*100)}折（¥${(val/100).toFixed(0)}）</button>` : '';
        }).join('')
      : '';
    modal(`<h2>发起快捷议价</h2><p class="muted">发送意向价后卖家会收到通知，可一键同意成交或向你还个价；双方谈妥后按约定价预约锁单。</p>${chips?`<div class="quick-group offer-chips"><span class="quick-label">快捷意向价</span>${chips}</div>`:''}<form id="offer-form" data-id="${id}">${field('我的意向价（元）','amount','number','','required min="1" max="10000" step="0.01"')}<button class="btn primary full">发送快捷议价</button></form>`);
  },
  'pick-offer-amount': b => {
    const inp = document.querySelector('#offer-form input[name="amount"]');
    if (inp) inp.value = b.dataset.value || '';
  },
  'pick-safe-spot': b => {
    const targetName = b.dataset.target || 'point';
    const form = b.closest('form');
    const inp = form?.elements?.namedItem(targetName);
    if (inp) {
      inp.value = b.dataset.value || '';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      toast('已填入推荐安全交接点');
    }
  },
  'counter-offer': (b, id) => {
    const maxCents = Number(b.dataset.max || 0);
    const maxYuan = maxCents > 100 ? ((maxCents - 100) / 100).toFixed(2) : '9999';
    modal(`<h2>给买家还个价</h2>
      <p class="muted">提交你的心理底价，买家同意后即可按此价格直接预约锁单。</p>
      <form id="counter-offer-form" data-id="${id}">
        ${field('卖家还价金额（元）', 'amount', 'number', '', `required min="1" max="${maxYuan}" step="0.01"`)}
        <button class="btn primary full">发送还价给买家</button>
      </form>`);
  },
  'accept-counter': async (b, id) => {
    const accept = b.dataset.value === 'true';
    await api('/offer/accept-counter', { id, accept });
    toast(accept ? '已同意卖家还价，快去预约锁单吧！' : '已婉拒该还价');
    await render();
  },
  'wake-stale': async () => {
    const r = await api('/products/wake-stale', {});
    toast(r.woke ? `已一键唤醒 ${r.woke} 件休眠商品并刷新活跃状态` : '当前没有超 30 天未活跃的休眠商品');
    if (r.woke) await render();
  },
  'accept-offer': async (b, id) => {
    await api('/offer/accept', {id, accept:b.dataset.value === 'true'});
    toast('报价状态已更新');
    await render();
  },

  delist: async (b, id) => {
    if (!await confirmDialog('下架后买家看不到这件商品，可以随时重新上架。确认下架？', {title:'确认下架商品', okText:'确认下架'})) return;
    await api('/product/status', {id, action:'delist'});
    toast('已下架，可在「我发布的」里重新上架');
    await render();
  },
  relist: async (b, id) => {
    if (!await confirmDialog('重新上架后买家可以再次看到并下单。确认上架？', {title:'确认重新上架', okText:'确认上架'})) return;
    await api('/product/status', {id, action:'relist'});
    toast('已重新上架');
    await render();
  },
  polish: async (b, id) => {
    await api('/product/polish', {id});
    toast('已擦亮！商品活跃度与排序已刷新');
    await render();
  },
  'polish-all': async () => {
    const ps = await api('/my-products?status=available');
    if (!ps.length){ toast('暂无可擦亮的在售商品'); return; }
    let ok = 0, skipped = 0;
    for (const p of ps){
      try { await api('/product/polish', {id: p.id}); ok += 1; }
      catch { skipped += 1; }
    }
    toast(ok ? `已批量擦亮 ${ok} 件商品${skipped ? `（${skipped} 件 24 小时内已擦亮）` : ''}` : '全部在售商品 24 小时内都已擦亮过啦');
    if (ok) await render();
  },
  'clean-invalid-cart': async () => {
    const ps = await Promise.all(state.cart.map(id => api('/product?id=' + id).catch(() => null)));
    const validIds = ps.filter(p => p && p.status === 'available').map(p => p.id);
    const removed = state.cart.length - validIds.length;
    state.cart = validIds;
    saveCart();
    toast(removed ? `已清理 ${removed} 件失效商品` : '清单里没有失效商品');
    await render();
  },
  'mark-sold': async (b, id) => {
    if (!await confirmDialog('确认标记为「已出」？已出商品会保留记录并加盖「已出」印章，如后续需要也可一键撤销恢复在售。', {title:'标记商品已出', okText:'确认标记已出'})) return;
    await api('/product/mark-sold', {id});
    toast('已标记为「已出」');
    await render();
  },
  'reopen-sold': async (b, id) => {
    if (!await confirmDialog('确认撤销「已出」印章并重新恢复在售？商品活跃时间也会同步刷新。', {title:'恢复在售', okText:'确认恢复'})) return;
    await api('/product/reopen-sold', {id});
    toast('已恢复在售状态！');
    await render();
  },
  'edit-product': async (b, id) => {
    const p = await api('/product?id=' + id);
    modal(`<h2>编辑在售商品</h2>
      <p class="muted">修改立即生效；若下调售价，会自动通知所有收藏和点赞过这件商品的同学。</p>
      <form id="edit-product-form" data-id="${id}">
        ${field('商品标题 *', 'title', 'text', p.title || '', 'required maxlength="80"')}
        <div class="form-grid">
          ${selectField('分类', 'category', [['books','二手书'],['living','宿舍生活'],['sports','运动闲置'],['electronics','电子产品']])}
          ${field('售价（元）*', 'price', 'number', ((p.price || 0) / 100).toFixed(2), 'required min="0" max="10000" step="0.01"')}
          ${selectField('交付方式', 'delivery', [['both','自提 / 送货均可'],['pickup','仅自提'],['delivery','仅送货']])}
          ${field('送货费（元）', 'delivery_fee', 'number', ((p.delivery_fee || 0) / 100).toFixed(2), 'min="0" max="10000" step="0.01"')}
        </div>
        ${field('自提 / 交付公共区域 *', 'region', 'text', p.region || '', 'required maxlength="80"')}
        ${field('成色说明', 'condition', 'text', p.condition || '', 'maxlength="40"')}
        <label class="field"><span>商品介绍 *</span><textarea name="description" required maxlength="3000" rows="4">${e(p.description || '')}</textarea></label>
        <div class="bundle-box">
          <label class="bundle-check"><input type="checkbox" name="bundle_tag" value="1"${p.bundle_tag ? ' checked' : ''}><span>毕业清仓 / 多件打包特惠</span></label>
          <input name="bundle_note" type="text" maxlength="80" value="${e(p.bundle_note || '')}" placeholder="打包优惠说明（选填）">
          <label class="bundle-check"><input type="checkbox" name="swap_enabled" value="1"${p.swap_enabled ? ' checked' : ''}><span>支持校园以物换物</span></label>
          <input name="swap_want" type="text" maxlength="60" value="${e(p.swap_want || '')}" placeholder="想换什么（选填）">
        </div>
        <button class="btn primary full">保存修改</button>
      </form>`);
    const f = $('#edit-product-form');
    if (f?.category) f.category.value = p.category || 'living';
    if (f?.delivery) f.delivery.value = p.delivery || 'both';
  },
  'join-waitlist': async (b, id) => {
    if (!needLogin()) return;
    const on = b.dataset.on === 'true';
    const r = await api('/product/waitlist', { id, on });
    toast(r.waitlisted ? '已加入排队候补！若当前订单取消或超时，系统会第一时间通知你' : '已退出排队候补');
    await render();
  },
  'shop-poster': async (b, id) => {
    const sid = id || state.me?.id;
    if (!sid) return;
    const prof = await api('/profile?id=' + sid);
    const items = (prof.products || []).filter(p => p.status === 'available');
    const url = `${location.origin}/profile/${sid}`;
    await openBundleShopPoster({ nickname: prof.user?.nickname, college: prof.user?.college, items, profileUrl: url });
  },
  'quick-price': (b, id) => {
    const curYuan = b.dataset.price || '0';
    modal(`<h2>快速调价</h2>
      <p class="muted">如果下调售价，系统会自动给所有收藏和点赞过这件商品的同学发送降价提醒！</p>
      <form id="quick-price-form" data-id="${id}">
        ${field('新售价（元，填 0 表示免费送）', 'price', 'number', curYuan, 'required min="0" max="10000" step="0.01"')}
        <button class="btn primary full">确认修改价格</button>
      </form>`);
  },
  'toggle-follow': async (b, id) => {
    if (!needLogin()) return;
    const on = b.dataset.on === 'true';
    const r = await api('/follow', { seller_id: id, on });
    toast(r.following ? '已关注该同学，对方上架新闲置会第一时间通知你' : '已取消关注');
    await render();
  },
  'reply-qa': (b, id) => {
    if (!needLogin()) return;
    const qid = b.dataset.qid || '';
    modal(`<h2>公开回复买家提问</h2>
      <p class="muted">回复后所有浏览这件商品的同学都能看到，省去反复私聊解释。</p>
      <form id="qa-answer-form" data-id="${id}" data-qid="${e(qid)}">
        <label class="field"><span>回复内容 *</span><textarea name="answer" required maxlength="300" placeholder="写明成色、配件、交付时间等清晰信息，勿含微信号或外部链接"></textarea></label>
        <button class="btn primary full">发布公开回复</button>
      </form>`);
  },
  'unlock-contact': async (b, id) => {
    if (!needLogin()) return;
    const res = await api('/product/contact?id=' + id);
    const p = await api('/product?id=' + id);
    const title = res.title || p.title || '校园好物';
    if (res.wechat) {
      modal(`<h2>卖家联系方式已解锁</h2>
        <p class="muted">商品：<b>${e(title)}</b></p>
        <div class="contact-unlock-box">
          <small>卖家微信号</small>
          <strong class="contact-wechat-val">${e(res.wechat)}</strong>
          <button type="button" class="btn primary full" data-action="copy-contact" data-wechat="${e(res.wechat)}" data-title="${e(title)}">一键复制微信号并带入商品名</button>
        </div>
        <div class="notice">请在校园公共场所当面验货交接，尽量在站内下单保留交易记录。</div>
        <button type="button" class="btn secondary full" data-action="chat" data-id="${p.seller_id}" data-product="${p.id}">也可以免加好友直接站内咨询卖家</button>`);
    } else {
      const noteText = `你好，我想买你在转角发布的【${title}】，请问还在吗？`;
      modal(`<h2>联系卖家</h2>
        <p class="muted">卖家暂未登记微信，你可以直接复制求购话术或通过站内私聊免加好友咨询对方。</p>
        <div class="contact-unlock-box">
          <small>快捷沟通话术</small>
          <p>${e(noteText)}</p>
          <button type="button" class="btn secondary full" data-action="copy-contact" data-wechat="${e(noteText)}" data-title="${e(title)}" data-note-only="1">复制求购话术</button>
        </div>
        <button type="button" class="btn primary full" data-action="chat" data-id="${p.seller_id}" data-product="${p.id}">去站内免加好友咨询卖家</button>`);
    }
  },
  'copy-contact': async b => {
    const text = b.dataset.wechat || '';
    const title = b.dataset.title || '';
    const noteOnly = b.dataset.noteOnly === '1';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const input = document.createElement('textarea');
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      input.remove();
    }
    toast(noteOnly ? '求购话术已复制，去私聊发给卖家吧' : `已复制，可直接去微信添加并备注：【${title}】`);
  },

  'clear-draft': () => {
    clearPublishDraft(state.me?.id);
    const form = $('#publish-form');
    if (form) {
      form.reset();
    }
    const banner = $('#publish-draft-banner');
    if (banner) banner.remove();
    toast('已清空本地草稿');
  },

  promote(b, id){
    modal(`<h2>置顶推广</h2><p class="muted">付费置顶让你的商品排在「猜你喜欢」和分类顶部。模拟支付，不扣真实款项，到期自动下沉。</p><form id="promote-form" data-id="${id}"><div class="promote-tiers">${[['1d','单日置顶','¥1'],['3d','3天置顶','¥3'],['7d','7天置顶','¥5']].map(([v,l,pr])=>`<label class="tier-option"><input type="radio" name="tier" value="${v}" ${v==='1d'?'checked':''}><span><b>${l}</b><small>${pr} / 次</small></span></label>`).join('')}</div><button class="btn primary full">模拟支付并置顶</button></form>`);
  }
};

export const submits = {
  // 三视图先逐张上传，拿到上传 id 后再随表单一起提交商品。
  'publish-form': async ({ d, fd }) => {
    const uploads = [];
    for (const angle of ['front','side','top','extra']){
      const files = angle === 'extra' ? fd.getAll('extra').filter(f => f.size) : [fd.get(angle)];
      for (const file of files){
        if (!file?.size) continue;
        if (file.size > 20*1024*1024) throw new Error('单张原图不能超过20MB');
        const compressed = await compressImage(file, { maxWidth: 1280, quality: 0.8 });
        if (compressed.compressedSize > 5*1024*1024) throw new Error('压缩后单张图片仍超过5MB，请更换或裁剪');
        let content = compressed.base64;
        if (!content) {
          content = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
            reader.onerror = reject;
            reader.readAsDataURL(compressed.file);
          });
        }
        const r = await api('/upload', {content, angle});
        uploads.push(r.id);
      }
    }
    const contactWechat = String(d.contact_wechat || '').trim();
    const readFileBase64 = file => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    let videoUrl = '';
    const vfile = fd.get('video_file');
    if (vfile && vfile.size > 0) {
      if (vfile.size > 12 * 1024 * 1024) throw new Error('验货短视频需小于 12MB');
      const vres = await api('/upload/media', { content: await readFileBase64(vfile), mime: vfile.type || 'video/mp4', kind: 'video' });
      videoUrl = vres.url || '';
    }
    let voiceUrl = '';
    const afile = fd.get('voice_file');
    if (afile && afile.size > 0) {
      if (afile.size > 12 * 1024 * 1024) throw new Error('语音介绍需小于 12MB');
      const ares = await api('/upload/media', { content: await readFileBase64(afile), mime: afile.type || 'audio/mpeg', kind: 'audio' });
      voiceUrl = ares.url || '';
    }
    const payload = {
      ...d,
      contact_wechat: contactWechat,
      campus: d.campus || 'gz-huali',
      video_url: videoUrl,
      voice_url: voiceUrl,
      light_mode: Boolean(d.light_mode),
      bundle_tag: Boolean(d.bundle_tag),
      bundle_note: String(d.bundle_note || '').trim(),
      swap_enabled: Boolean(d.swap_enabled),
      swap_want: String(d.swap_want || '').trim(),
      grade_term: String(d.grade_term || '').trim(),
      photos:uploads,
      price:Math.round(Number(d.price)*100),
      delivery_fee:Math.round(Number(d.delivery_fee)*100),
      original_price:Math.round(Number(d.original_price || 0)*100),
      region:d.building+' · '+d.point,
      college:state.me.college
    };
    const r = await api('/publish', payload);
    rememberLastWechat(state.me?.id, d.remember_wechat ? contactWechat : '');
    clearPublishDraft(state.me?.id);
    toast(r.moderation ? r.moderation.message : '发布成功');
    go('item/'+r.id);
  },

  'search-form': ({ d }) => {
    const kw = String(d.q || '').trim();
    if (kw) pushSearchHistory(kw);
    state.filter.q = kw;
    state.freeShelf = false;
    state.homeLimit = 40;
    go('home');
  },
  'filter-form': ({ d }) => {
    state.filter.category = d.category;
    state.filter.sort = d.sort;
    state.freeShelf = false;
    state.homeLimit = 40;
    closeModal();
    go(d.category ? 'home/' + d.category : 'home');
  },
  'offer-form': async ({ form, d }) => {
    await api('/offer', {product_id:Number(form.dataset.id), amount:Math.round(Number(d.amount)*100)});
    closeModal();
    toast('快捷议价已发送给卖家，对方回复会第一时间通知你');
  },
  'counter-offer-form': async ({ form, d }) => {
    await api('/offer/counter', { id: Number(form.dataset.id), amount: Math.round(Number(d.amount) * 100) });
    closeModal();
    toast('已向买家发出还价，等待对方确认');
    await render();
  },
  'promote-form': async ({ form, d }) => {
    const r = await api('/product/promote', {id:Number(form.dataset.id), tier:d.tier});
    closeModal();
    toast(`已置顶 ${r.days} 天（模拟支付 ¥${(r.price/100).toFixed(2)}）`);
    await render();
  },
  'quick-price-form': async ({ form, d }) => {
    const r = await api('/product/price', { id: Number(form.dataset.id), price: Math.round(Number(d.price) * 100) });
    closeModal();
    const offerTip = r.active_offers ? '（已有买家还价将按更低价结算）' : '';
    toast((r.dropped && r.notified ? `已降价并通知了 ${r.notified} 位收藏/点赞同学！` : '商品价格已更新') + offerTip);
    await render();
  },
  'edit-product-form': async ({ form, d, fd }) => {
    await api('/product/edit', {
      id: Number(form.dataset.id),
      title: d.title,
      category: d.category,
      price: Math.round(Number(d.price) * 100),
      delivery: d.delivery,
      delivery_fee: Math.round(Number(d.delivery_fee || 0) * 100),
      region: d.region,
      condition: d.condition || '',
      description: d.description,
      bundle_tag: fd.has('bundle_tag'),
      bundle_note: d.bundle_note || '',
      swap_enabled: fd.has('swap_enabled'),
      swap_want: d.swap_want || '',
    });
    closeModal();
    toast('商品信息已更新');
    await render();
  },
  'qa-ask-form': async ({ form, d }) => {
    if (!needLogin()) return;
    await api('/product/qa', { id: Number(form.dataset.id), question: d.question });
    toast('公开提问已发布，卖家回复后会通知你');
    await render();
  },
  'qa-answer-form': async ({ form, d }) => {
    await api('/product/qa/answer', { id: Number(form.dataset.id), qa_id: form.dataset.qid, answer: d.answer });
    closeModal();
    toast('公开回复已发布');
    await render();
  },
  'isbn-lookup-form': async ({ d }) => {
    const r = await api('/books/isbn?code=' + encodeURIComponent(d.code || ''));
    const form = $('#publish-form');
    if (form) {
      const bookRadio = form.querySelector('input[name="category"][value="books"]');
      if (bookRadio) bookRadio.checked = true;
      if (form.isbn) form.isbn.value = r.isbn || '';
      if (form.title && r.title) form.title.value = r.title;
      if (form.author && r.author) form.author.value = r.author;
      if (form.publisher && r.publisher) form.publisher.value = r.publisher;
      if (form.edition && r.edition) form.edition.value = r.edition;
      if (form.grade_term && r.grade_term) form.grade_term.value = r.grade_term;
      if (form.course && r.course) form.course.value = r.course;
      if (form.original_price && r.original_price) form.original_price.value = (r.original_price / 100).toFixed(2);
      if (form.price && r.suggest_price) form.price.value = (r.suggest_price / 100).toFixed(2);
      if (form.description && r.description) form.description.value = r.description;
      form.dispatchEvent(new Event('change', { bubbles: true }));
    }
    closeModal();
    const avgTip = r.campus_avg_price ? `（本校历年二手均价 ¥${(r.campus_avg_price/100).toFixed(2)}）` : '';
    toast(r.found ? `已自动识别「${r.title}」并填好表单${avgTip}` : `已填入书号与建议定价${avgTip}，请补齐书名`);
  }
};
