'use strict';
// 视觉动效组件：深邃星空零依赖原生 Canvas 背景引擎、首页盲袋托盘、轻量微交互

import { e } from '../core/dom.js';
import { api } from '../core/http.js';
import { money } from '../core/format.js';
import { demoPhotoIndex } from './catalog-photo.js';

const CATEGORY_NAMES = {
  books: '教材书籍',
  living: '宿舍生活',
  electronics: '电子数码',
  sports: '运动好物',
};

const FALLBACK_LOOT = [
  { href: '/home/books', tag: '好物频道', title: '二手教材与学霸笔记', priceText: '去逛逛 ↗', accent: '#94A3B8', go: 'home/books' },
  { href: '/home/electronics', tag: '好物频道', title: '校园数码与蓝牙耳机', priceText: '去逛逛 ↗', accent: '#64748B', go: 'home/electronics' },
  { href: '/home/living', tag: '好物频道', title: '宿舍台灯与收纳好物', priceText: '去逛逛 ↗', accent: '#CBD5E1', go: 'home/living' },
  { href: '/home/sports', tag: '好物频道', title: '球拍跑鞋与运动装备', priceText: '去逛逛 ↗', accent: '#94A3B8', go: 'home/sports' },
];

const LOOT_ACCENTS = ['#94A3B8', '#64748B', '#CBD5E1', '#94A3B8'];

function prefersReducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement?.getAttribute('data-motion') === 'calm') {
    return true;
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isFinePointer() {
  return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function drawFourPointStar(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const k = i % 2 ? r * 0.28 : r;
    ctx.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  ctx.closePath();
  ctx.fill();
}

function formatItemPrice(cents) {
  const n = Number(cents) || 0;
  if (n <= 0) return '免费送';
  return '¥' + money(n);
}

let cosmosSingleton = null;

/**
 * 0. 深邃星空零依赖原生 Canvas 动态背景引擎（全局单实例常驻）：
 *    - 仅在 data-theme="starry" 且未关闭星空背景时激活，纯净白天模式零分配零渲染；
 *    - 桌面端：约 120 颗分层银白/冷月灰/极简深蓝灰星点，指针柔和阻尼聚拢与星轨连线，
 *      高速滑动（>900 px/s）触发自然断连回轨（快速甩脱），手感清脆利落；
 *    - 手机端：星点减半（48 颗），彻底关闭指针连线与复杂计算，仅保留柔和呼吸漂移；
 *    - 运营后台（data-surface="console"）：自动关闭指针连线保持数据界面沉静；
 *    - 标签页隐藏（visibilitychange）立即暂停渲染帧，系统减弱动效时静绘一帧定格；
 *    - 全程 pointer-events: none，绝不拦截任何页面业务点击。
 */
export function mountGlobalCosmos() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return () => {};
  }
  if (cosmosSingleton) return cosmosSingleton.release;

  const isCalm = () => prefersReducedMotion();
  const ac = new AbortController();
  const { signal } = ac;

  let container = document.getElementById('huali-cosmos');
  if (!container) {
    container = document.createElement('div');
    container.id = 'huali-cosmos';
    container.className = 'huali-cosmos';
    container.setAttribute('aria-hidden', 'true');
    container.innerHTML = '<canvas class="cosmos-sky"></canvas>';
    document.body.prepend(container);
  }

  const canvas = container.querySelector('.cosmos-sky');
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) {
    return () => {};
  }

  const tints = ['#E8EEF7', '#CBD5E1', '#94A3B8', '#64748B', '#E2E8F0'];
  let w = 0, h = 0, raf = 0, disposed = false;
  let mobileMode = false;
  let pointer = null;
  let lastPointer = null;
  let detachUntil = 0;
  let prev = performance.now();
  let stars = [];

  const isActive = () =>
    document.documentElement?.getAttribute('data-theme') === 'starry' &&
    document.documentElement?.getAttribute('data-starry-canvas') !== 'off';

  const isConsole = () => document.body?.dataset?.surface === 'console';
  const interactiveEnabled = () => !mobileMode && isFinePointer() && !isConsole() && !isCalm();

  function buildStars() {
    mobileMode = w < 760 || !isFinePointer();
    const count = mobileMode ? 48 : 120;
    stars = Array.from({ length: count }, (_, i) => {
      const layer = i % 3;
      const ox = Math.random() * w;
      const oy = Math.random() * h;
      const angle = i * 2.17 + Math.random();
      const speed = (0.2 + layer * 0.18) * (5 + Math.random() * 8);
      return {
        ox, oy, x: ox, y: oy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        ix: 0, iy: 0, // 快速甩脱瞬时脉冲位移
        r: layer === 2 ? (i % 10 === 0 ? 2.2 : 1.4) : (0.65 + layer * 0.35 + Math.random() * 0.35),
        phase: i * 1.63,
        power: 0,
        layer,
        tint: tints[i % tints.length],
      };
    });
  }

  function measure() {
    if (disposed || !isActive()) return;
    const nw = Math.max(320, Math.round(window.innerWidth || document.documentElement.clientWidth || 1280));
    const nh = Math.max(320, Math.round(window.innerHeight || document.documentElement.clientHeight || 800));
    if (nw === w && nh === h && stars.length) return;
    w = nw; h = nh;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    buildStars();
    if (isCalm()) drawFrame(performance.now(), false);
  }

  function drawFrame(now, scheduleNext) {
    if (disposed || !canvas.isConnected) return;
    if (!isActive()) { raf = 0; return; }
    if (!stars.length) measure();
    const calm = isCalm();
    const canInteract = interactiveEnabled();
    const dt = Math.min(40, Math.max(0, now - prev)) / 1000;
    prev = now;
    ctx.clearRect(0, 0, w, h);

    const radius = Math.min(185, Math.max(135, w * 0.13));
    const ease = Math.min(1, dt * 7.5);
    const impulseDecay = Math.pow(0.06, dt);
    const detached = now < detachUntil;
    const focus = canInteract && !detached ? pointer : null;
    const active = [];

    for (const s of stars) {
      if (!calm) {
        s.ox += s.vx * dt;
        s.oy += s.vy * dt;
        if (s.ox < -16) s.ox = w + 16;
        else if (s.ox > w + 16) s.ox = -16;
        if (s.oy < -16) s.oy = h + 16;
        else if (s.oy > h + 16) s.oy = -16;
      }

      if (Math.abs(s.ix) > 0.05 || Math.abs(s.iy) > 0.05) {
        s.ix *= impulseDecay;
        s.iy *= impulseDecay;
      } else {
        s.ix = 0;
        s.iy = 0;
      }

      let want = 0;
      if (focus) {
        const dist = Math.hypot(focus.x - s.ox, focus.y - s.oy);
        if (dist < radius) want = 1 - dist / radius;
      }
      s.power = calm || !canInteract ? 0 : s.power + (want - s.power) * Math.min(1, dt * (detached ? 16 : 10));

      if (focus && want > 0) {
        const pull = want * (0.14 + s.layer * 0.04);
        const tx = s.ox + (focus.x - s.ox) * pull + s.ix;
        const ty = s.oy + (focus.y - s.oy) * pull + s.iy;
        s.x += (tx - s.x) * ease;
        s.y += (ty - s.y) * ease;
      } else {
        const tx = s.ox + s.ix;
        const ty = s.oy + s.iy;
        s.x += (tx - s.x) * (calm ? 1 : ease);
        s.y += (ty - s.y) * (calm ? 1 : ease);
      }

      if (canInteract && s.power > 0.04) active.push(s);

      const breathe = calm ? 0.62 : 0.34 + 0.38 * (0.5 + 0.5 * Math.sin(now * 0.0015 + s.phase));
      ctx.fillStyle = s.power > 0.25 ? '#F8FAFC' : s.tint;
      ctx.globalAlpha = s.power > 0.25 ? Math.min(0.95, 0.72 + s.power * 0.24) : breathe;
      const sr = s.r + s.power * 1.4;
      if (sr > 2.0) {
        drawFourPointStar(ctx, s.x, s.y, sr);
      } else {
        ctx.beginPath();
        ctx.arc(s.x, s.y, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    if (canInteract && active.length) {
      const linkDist = radius * 0.68;
      for (let i = 0; i < active.length; i++) {
        const a = active[i];
        if (focus && a.power > 0.16) {
          ctx.strokeStyle = `rgba(203, 213, 225, ${(a.power * 0.36).toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(focus.x, focus.y);
          ctx.stroke();
        }
        for (let j = 0; j < i; j++) {
          const b = active[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < linkDist) {
            const alpha = Math.min(a.power, b.power) * (1 - d / linkDist) * 0.42;
            ctx.strokeStyle = `rgba(148, 163, 184, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
    }

    if (scheduleNext && !calm && !document.hidden && isActive()) {
      raf = requestAnimationFrame(t => drawFrame(t, true));
    } else {
      raf = 0;
    }
  }

  function kick() {
    if (disposed || !isActive()) return;
    measure();
    if (isCalm()) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      drawFrame(performance.now(), false);
      return;
    }
    if (!raf && !document.hidden) {
      prev = performance.now();
      raf = requestAnimationFrame(t => drawFrame(t, true));
    }
  }

  const stopRender = () => {
    pointer = null;
    lastPointer = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (w && h) ctx.clearRect(0, 0, w, h);
  };

  if (isActive()) kick();

  const stateObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(() => {
        if (!isActive()) stopRender();
        else kick();
      })
    : null;
  stateObserver?.observe(document.body, { attributes: true, attributeFilter: ['data-surface'] });
  stateObserver?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-motion', 'data-starry-canvas'],
  });

  window.addEventListener('pointermove', ev => {
    if (!isActive() || !interactiveEnabled()) return;
    const now = performance.now();
    const pt = { x: ev.clientX, y: ev.clientY, t: now };
    if (lastPointer) {
      const dtSec = Math.max(0.008, (now - lastPointer.t) / 1000);
      const dx = pt.x - lastPointer.x;
      const dy = pt.y - lastPointer.y;
      const speed = Math.hypot(dx, dy) / dtSec;
      // 高速滑动超过 900 px/s：触发快速甩脱（切向微脉冲 + 瞬时断连平滑回轨）
      if (speed > 900) {
        detachUntil = now + 260;
        const inv = 1 / Math.max(1, Math.hypot(dx, dy));
        const ux = dx * inv, uy = dy * inv;
        const tx = -uy, ty = ux;
        const radius = Math.min(185, Math.max(135, w * 0.13));
        for (const s of stars) {
          const dist = Math.hypot(pt.x - s.x, pt.y - s.y);
          if (dist < radius) {
            const factor = (1 - dist / radius) * Math.min(26, speed / 95);
            const side = ((s.x - pt.x) * tx + (s.y - pt.y) * ty) >= 0 ? 1 : -1;
            s.ix += (ux * 0.45 + tx * side * 0.85) * factor;
            s.iy += (uy * 0.45 + ty * side * 0.85) * factor;
          }
        }
      }
    }
    pointer = pt;
    lastPointer = pt;
  }, { passive: true, signal });

  const clearPointer = () => { pointer = null; lastPointer = null; };
  window.addEventListener('blur', clearPointer, { signal });
  document.addEventListener('mouseleave', clearPointer, { signal });
  window.addEventListener('pointercancel', clearPointer, { signal });
  window.addEventListener('resize', () => { if (isActive()) { w = 0; h = 0; measure(); } }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    } else if (isActive()) {
      prev = performance.now();
      kick();
    }
  }, { signal });

  const release = () => {
    disposed = true;
    stopRender();
    stars = [];
    stateObserver?.disconnect();
    ac.abort();
    cosmosSingleton = null;
  };
  cosmosSingleton = { release };
  return release;
}

/**
 * 1. 首屏剧场挂接：确保全站深邃星空单例已就绪。
 */
export function mountHeroTheater(root) {
  if (!root || typeof window === 'undefined') return;
  mountGlobalCosmos();
  const hero = root.querySelector('.theater-hero');
  const canvas = hero?.querySelector('.theater-sky');
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * 2. 剧场内盲袋系统：通过统一 api() 缓存预热在售好物池，支持随机拆袋与连击重抽。
 */
export function mountHeroBurst(root) {
  if (!root || typeof window === 'undefined') return;
  const hero = root.querySelector('.theater-hero');
  const canvas = hero?.querySelector('.theater-burst');
  const ctx = canvas?.getContext?.('2d');
  const tray = hero?.querySelector('.theater-loot-tray');
  const grid = hero?.querySelector('.theater-loot-grid');
  const statusEl = hero?.querySelector('[data-theater-status]');
  const burstBtn = hero?.querySelector('[data-theater-burst]');
  const rerollBtn = hero?.querySelector('[data-theater-reroll]');
  const closeBtn = hero?.querySelector('[data-theater-close]');
  if (!hero || !tray || !grid || !burstBtn) return;

  const isCalm = () => prefersReducedMotion();
  const ac = new AbortController();
  const { signal } = ac;
  const palette = ['#CBD5E1', '#94A3B8', '#64748B', '#F59E0B', '#38BDF8', '#E2E8F0'];

  let w = 0, h = 0, raf = 0, prev = performance.now();
  let pieces = [];
  let pool = [];
  let lastIds = new Set();
  let combo = 0;
  let loaded = false;

  async function ensurePool() {
    if (loaded || window.HUALI_STATIC_DEMO) return;
    loaded = true;
    try {
      const list = await api('/products?limit=24');
      if (Array.isArray(list)) {
        pool = list.filter(item => item && item.id && item.status === 'available');
      }
    } catch { /* 静默回退默认频道卡片 */ }
  }

  function measureCanvas() {
    if (!canvas) return;
    const rect = hero.getBoundingClientRect?.() || { width: 960, height: 420 };
    w = Math.max(280, Math.round(rect.width || 960));
    h = Math.max(240, Math.round(rect.height || 420));
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function tick(now) {
    if (!canvas || !ctx || !canvas.isConnected) { raf = 0; return; }
    const dt = Math.min(40, Math.max(0, now - prev)) / 1000;
    prev = now;
    ctx.clearRect(0, 0, w, h);

    for (const p of pieces) {
      p.life -= dt;
      const drag = Math.pow(p.drag, dt);
      p.vx *= drag;
      p.vy = p.vy * drag + p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.a += p.spin * dt;
      if (p.life <= 0) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.a);
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 2.1));
      ctx.fillStyle = p.color;
      if (p.kind === 0) drawFourPointStar(ctx, 0, 0, 7.5);
      else if (p.kind === 1) ctx.fillRect(-3, -7, 6, 14);
      else {
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    pieces = pieces.filter(p => p.life > 0);
    if (pieces.length && !isCalm() && !document.hidden) {
      raf = requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, w, h);
      raf = 0;
    }
  }

  function spawnParticles(anchorEl, jackpot) {
    if (isCalm() || !canvas || !ctx) return;
    measureCanvas();
    const heroRect = hero.getBoundingClientRect();
    const btnRect = (anchorEl || burstBtn).getBoundingClientRect();
    const ox = Math.max(40, Math.min(w - 40, btnRect.left - heroRect.left + btnRect.width * 0.5));
    const oy = Math.max(40, Math.min(h - 40, btnRect.top - heroRect.top + btnRect.height * 0.5));
    const count = jackpot ? 72 : (w < 600 ? 32 : 52);
    const speed = Math.min(w * 0.65, 480);
    const added = Array.from({ length: count }, (_, i) => {
      const a = -Math.PI * 0.92 + Math.random() * Math.PI * 1.84;
      const v = speed * (0.4 + Math.random() * 0.78);
      return {
        x: ox + (Math.random() - 0.5) * 18,
        y: oy + (Math.random() - 0.5) * 14,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - speed * 0.38,
        a: Math.random() * Math.PI * 2,
        kind: i % 3,
        drag: 0.45,
        g: speed * 1.55,
        color: palette[i % palette.length],
        spin: Math.random() * 12 - 6,
        life: 0.85 + Math.random() * 0.65,
      };
    });
    pieces = pieces.slice(-24).concat(added);
    if (!raf) {
      prev = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }

  function pickLootCards() {
    if (!pool.length) return FALLBACK_LOOT;
    const fresh = pool.filter(item => !lastIds.has(item.id));
    const source = (fresh.length >= 4 ? fresh : pool).slice();
    for (let i = source.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [source[i], source[j]] = [source[j], source[i]];
    }
    const chosen = source.slice(0, 4);
    lastIds = new Set(chosen.map(item => item.id));
    const cards = chosen.map((item, idx) => {
      const rawUrl = item.photos?.[0]?.url || '';
      const spriteIdx = demoPhotoIndex(Boolean(item.simulation), rawUrl);
      const photoUrl = /^\/media\/[a-f0-9]{32}$/.test(rawUrl) ? rawUrl + '?size=thumb' : rawUrl;
      return {
        href: `/item/${item.id}`,
        go: `item/${item.id}`,
        tag: `${CATEGORY_NAMES[item.category] || '好物'} · ${item.region || '校内'}`,
        title: item.title || '校园闲置好物',
        priceText: formatItemPrice(item.price),
        photo: photoUrl,
        spriteIdx,
        accent: LOOT_ACCENTS[idx % LOOT_ACCENTS.length],
      };
    });
    while (cards.length < 4) cards.push(FALLBACK_LOOT[cards.length]);
    return cards;
  }

  function renderCards(jackpot) {
    const cards = pickLootCards();
    grid.innerHTML = cards.map((card, i) => {
      let mediaHtml = '<span class="loot-media-glyph" aria-hidden="true">✦</span>';
      if (card.spriteIdx !== null && card.spriteIdx !== undefined) {
        const bx = (card.spriteIdx % 4) * 100 / 3;
        const by = Math.floor(card.spriteIdx / 4) * 100 / 3;
        mediaHtml = `<div class="photo-sprite" role="img" aria-label="${e(card.title)}" style="background-position:${bx}% ${by}%"></div>`;
      } else if (card.photo) {
        mediaHtml = `<img src="${e(card.photo)}" alt="${e(card.title)}" loading="lazy" decoding="async">`;
      }
      return `
      <a class="loot-card" href="${e(card.href)}" data-go="${e(card.go)}" style="--loot-accent:${card.accent};--loot-delay:${i * 50}ms">
        <div class="loot-media">
          ${mediaHtml}
          <span class="loot-chip">${e(card.tag)}</span>
        </div>
        <div class="loot-body">
          <strong>${e(card.title)}</strong>
          <div class="loot-foot">
            <b>${e(card.priceText)}</b>
            <span>查看好物 ↗</span>
          </div>
        </div>
      </a>`;
    }).join('');

    grid.querySelectorAll('img').forEach(img => {
      img.addEventListener('error', () => {
        const box = img.parentElement;
        img.remove();
        if (box && !box.querySelector('.loot-media-glyph')) {
          const span = document.createElement('span');
          span.className = 'loot-media-glyph';
          span.setAttribute('aria-hidden', 'true');
          span.textContent = '✦';
          box.prepend(span);
        }
      }, { once: true });
    });

    if (statusEl) {
      if (jackpot) {
        statusEl.textContent = `触发第 ${combo} 次星雨大爆发！${pool.length ? `已从 ${pool.length} 件在售好物里精选 4 件` : '四大好物频道已就位'}`;
      } else {
        statusEl.textContent = pool.length
          ? `已从全校 ${pool.length} 件真实在售好物中随机拆出 4 件${combo > 1 ? ` · 连击 ×${combo}` : ''}`
          : `已为你精选校园好物频道${combo > 1 ? ` · 连击 ×${combo}` : ''}`;
      }
    }
  }

  async function triggerBurst(anchorEl) {
    if (!loaded) await ensurePool();
    combo += 1;
    const jackpot = combo > 0 && combo % 5 === 0;
    tray.hidden = false;
    tray.classList.add('is-open');
    burstBtn.setAttribute('aria-expanded', 'true');
    burstBtn.textContent = '再爆一袋盲盒 ✦';
    renderCards(jackpot);
    spawnParticles(anchorEl, jackpot);
  }

  burstBtn.addEventListener('click', () => triggerBurst(burstBtn), { signal });
  rerollBtn?.addEventListener('click', () => triggerBurst(rerollBtn), { signal });
  closeBtn?.addEventListener('click', () => {
    tray.hidden = true;
    tray.classList.remove('is-open');
    burstBtn.setAttribute('aria-expanded', 'false');
    burstBtn.textContent = '爆开今晚盲袋 ✦';
  }, { signal });
  window.addEventListener('resize', measureCanvas, { signal });

  ensurePool();
}

/**
 * 3. 轻量收藏按键星芒微粒（克制微动效，不扭曲卡片阅读体验）。
 */
export function mountCardTiltAndSparkle(root) {
  if (!root || typeof window === 'undefined' || prefersReducedMotion()) return;
  const ac = new AbortController();
  const { signal } = ac;
  root.addEventListener('click', ev => {
    if (!(ev.target instanceof Element)) return;
    const btn = ev.target.closest('.favorite-button');
    if (!btn || !document.body) return;
    const rect = btn.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const colors = ['#64748B', '#94A3B8', '#F59E0B', '#CBD5E1', '#38BDF8'];
    for (let i = 0; i < 8; i++) {
      const dot = document.createElement('span');
      dot.className = 'spark-burst-dot';
      const angle = (Math.PI * 2 * i) / 8 + Math.random() * 0.35;
      const dist = 20 + Math.random() * 20;
      dot.style.left = `${cx}px`;
      dot.style.top = `${cy}px`;
      dot.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
      dot.style.setProperty('--ty', `${Math.sin(angle) * dist - 6}px`);
      dot.style.background = colors[i % colors.length];
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 580);
    }
  }, { signal });
}

/**
 * 4. 轻量磁吸行动按钮：鼠标靠近时微妙吸附，移开弹性回位。
 */
export function mountMagneticButtons(root) {
  if (!root || typeof window === 'undefined' || prefersReducedMotion() || !isFinePointer()) return;
  const ac = new AbortController();
  const { signal } = ac;
  const buttons = root.querySelectorAll('.theater-cta-primary, .theater-cta-night');
  for (const btn of buttons) {
    btn.addEventListener('pointermove', ev => {
      const r = btn.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dx = ((ev.clientX - r.left) / r.width - 0.5) * 6;
      const dy = ((ev.clientY - r.top) / r.height - 0.5) * 4;
      btn.style.setProperty('--mag-x', `${dx.toFixed(1)}px`);
      btn.style.setProperty('--mag-y', `${dy.toFixed(1)}px`);
    }, { signal });
    btn.addEventListener('pointerleave', () => {
      btn.style.removeProperty('--mag-x');
      btn.style.removeProperty('--mag-y');
    }, { signal });
  }
}
