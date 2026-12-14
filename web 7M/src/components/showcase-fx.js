'use strict';
// 主站旗舰视觉互动引擎：深空极光牵星画布、引力蓄力爆发、盲袋物理粒子秀、3D 镜面倾角与磁吸按键

import { e } from '../core/dom.js';
import { money } from '../core/format.js';
import { demoPhotoIndex } from './catalog-photo.js';

const CATEGORY_NAMES = {
  books: '教材书籍',
  living: '宿舍生活',
  electronics: '电子数码',
  sports: '运动好物',
};

const FALLBACK_LOOT = [
  { href: '/home/books', tag: '好物频道', title: '二手教材与学霸笔记', priceText: '去逛逛 ↗', accent: '#ffc278', go: 'home/books' },
  { href: '/home/electronics', tag: '好物频道', title: '校园数码与蓝牙耳机', priceText: '去逛逛 ↗', accent: '#ff9658', go: 'home/electronics' },
  { href: '/home/living', tag: '好物频道', title: '宿舍台灯与收纳好物', priceText: '去逛逛 ↗', accent: '#ffd98e', go: 'home/living' },
  { href: '/home/sports', tag: '好物频道', title: '球拍跑鞋与运动装备', priceText: '去逛逛 ↗', accent: '#9af5ce', go: 'home/sports' },
];

const LOOT_ACCENTS = ['#ffc278', '#ff9658', '#ffd98e', '#9af5ce'];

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

function drawBanana(ctx, scale) {
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffe24c';
  ctx.strokeStyle = '#2d1c12';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-13, -4);
  ctx.quadraticCurveTo(0, 12, 14, -4);
  ctx.quadraticCurveTo(15, -1, 12, 4);
  ctx.quadraticCurveTo(0, 18, -12, 4);
  ctx.quadraticCurveTo(-15, -1, -13, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#6c4323';
  ctx.fillRect(-14.5, -5.5, 3.2, 3);
  ctx.fillRect(12, -5.5, 3.2, 3);
  ctx.restore();
}

function formatItemPrice(cents) {
  const n = Number(cents) || 0;
  if (n <= 0) return '免费送';
  return '¥' + money(n);
}

const COSMOS_IGNORE_TARGET = [
  'a', 'button', 'input', 'textarea', 'select', 'label', 'summary',
  '[role="button"]', '.product-card', '.panel', '.modal', '.theater-loot-tray',
  '.mint-carousel', '.mint-side', '.wx-app', '.forum-content-card', '.forum-board-card',
  '.me-card', '.uc-page', '.home-channels', '.home-quick-bar', '.market-header',
  '.site-footer', '.mobile-nav'
].join(', ');

let cosmosSingleton = null;

/**
 * 0. 全站沉浸式星空暮橘极光引擎（单例常驻）：
 *    - 覆盖全站前台所有留白区域与卡片缝隙，后台控制台自动休眠；
 *    - 三层景深暖橘金星辰缓缓流动、呼吸闪烁；
 *    - 鼠标滑过全站任意区域时弹性牵引周围星点织成琥珀星座网，移开平滑放开；
 *    - 点击空白星空荡开暖橘星环涟漪，长按聚集星云并松手迸发暖橘星芒。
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
    container.innerHTML = `<div class="cosmos-nebula"><span class="nebula-a"></span><span class="nebula-b"></span><span class="nebula-c"></span><span class="nebula-d"></span></div><div class="cosmos-grain"></div><canvas class="cosmos-sky"></canvas>`;
    document.body.prepend(container);
  }

  const canvas = container.querySelector('.cosmos-sky');
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) {
    return () => {};
  }

  const tints = ['#fff7eb', '#ffd08a', '#ff9d4d', '#ffb873', '#ffe5b8', '#ff7e47'];
  let w = 0, h = 0, raf = 0, disposed = false;
  let pointer = null, holdOrigin = null, holdAt = 0;
  let prev = performance.now();
  let stars = [];
  let ripples = [];
  let sparks = [];

  const isActive = () =>
    document.body?.dataset?.surface !== 'console' &&
    document.documentElement?.getAttribute('data-theme') === 'starry';

  function buildStars() {
    const count = w < 760 ? 78 : 165;
    stars = Array.from({ length: count }, (_, i) => {
      const layer = i % 3;
      const ox = Math.random() * w;
      const oy = Math.random() * h;
      const angle = i * 2.13 + Math.random();
      const speed = (0.26 + layer * 0.24) * (7 + Math.random() * 10);
      return {
        ox, oy, x: ox, y: oy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: layer === 2 ? (i % 9 === 0 ? 3.1 : 1.7) : (0.75 + layer * 0.45 + Math.random() * 0.5),
        phase: i * 1.71,
        power: 0,
        layer,
        tint: tints[i % tints.length],
      };
    });
  }

  function measure() {
    if (disposed) return;
    const nw = Math.max(320, Math.round(window.innerWidth || document.documentElement.clientWidth || 1280));
    const nh = Math.max(320, Math.round(window.innerHeight || document.documentElement.clientHeight || 800));
    if (nw === w && nh === h) return;
    w = nw; h = nh;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * ratio;
    canvas.height = h * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    buildStars();
    if (isCalm() && isActive()) drawFrame(performance.now(), false);
  }

  function drawFrame(now, scheduleNext) {
    if (disposed || !canvas.isConnected) return;
    if (!isActive()) { raf = 0; return; }
    const calm = isCalm();
    const dt = Math.min(40, Math.max(0, now - prev)) / 1000;
    prev = now;
    ctx.clearRect(0, 0, w, h);

    const radius = Math.min(205, Math.max(150, w * 0.14));
    const holding = Boolean(holdOrigin && now - holdAt > 180 && !calm);
    const holdPower = holding ? Math.min(1, (now - holdAt - 180) / 850) : 0;
    const ease = Math.min(1, dt * 8.5);
    const active = [];

    for (const s of stars) {
      if (!calm) {
        s.ox += s.vx * dt;
        s.oy += s.vy * dt;
        if (s.ox < -20) s.ox = w + 20;
        else if (s.ox > w + 20) s.ox = -20;
        if (s.oy < -20) s.oy = h + 20;
        else if (s.oy > h + 20) s.oy = -20;
      }

      const focus = holding ? holdOrigin : pointer;
      const dist = focus ? Math.hypot(focus.x - s.ox, focus.y - s.oy) : Infinity;
      const rZone = holding ? radius * (1.22 + holdPower * 0.45) : radius;
      const want = focus && !calm ? Math.max(0, 1 - dist / rZone) : 0;
      s.power = calm ? 0 : s.power + (want - s.power) * Math.min(1, dt * 12);

      if (focus && want > 0 && !calm) {
        if (holding) {
          const dx = focus.x - s.ox, dy = focus.y - s.oy;
          const swirl = (0.3 + holdPower * 0.42) * want;
          const tx = -dy * 0.14 * swirl, ty = dx * 0.14 * swirl;
          s.x += (s.ox + dx * swirl + tx - s.x) * Math.min(1, dt * 9);
          s.y += (s.oy + dy * swirl + ty - s.y) * Math.min(1, dt * 9);
        } else {
          const pull = want * (0.16 + s.layer * 0.045);
          s.x += (s.ox + (focus.x - s.ox) * pull - s.x) * ease;
          s.y += (s.oy + (focus.y - s.oy) * pull - s.y) * ease;
        }
      } else {
        s.x += (s.ox - s.x) * (calm ? 1 : ease);
        s.y += (s.oy - s.y) * (calm ? 1 : ease);
      }

      if (s.power > 0.025) active.push(s);
      const glow = calm ? 0.68 : 0.45 + 0.35 * Math.sin(now * 0.0018 + s.phase);
      ctx.fillStyle = s.power > 0.22 ? '#fff3c4' : s.tint;
      ctx.globalAlpha = s.power > 0.22 ? Math.min(1, 0.75 + s.power * 0.25) : glow;
      const sr = s.r + s.power * 2.45;
      if (sr > 2.2) drawFourPointStar(ctx, s.x, s.y, sr);
      else {
        ctx.beginPath();
        ctx.arc(s.x, s.y, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    const focus = holding ? holdOrigin : pointer;
    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      if (focus && a.power > 0.16) {
        ctx.strokeStyle = holding
          ? `rgba(255,216,120,${a.power * 0.85})`
          : `rgba(255,178,92,${a.power * 0.72})`;
        ctx.lineWidth = holding ? 1.25 : 1.05;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(focus.x, focus.y); ctx.stroke();
      }
      for (let j = 0; j < i; j++) {
        const b = active[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < radius * 0.72) {
          const alpha = Math.min(a.power, b.power) * (1 - d / (radius * 0.72)) * 0.88;
          ctx.strokeStyle = `rgba(255,194,118,${alpha})`;
          ctx.lineWidth = 0.88;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
    }

    if (holding && holdOrigin) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,208,118,${0.42 + holdPower * 0.5})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(holdOrigin.x, holdOrigin.y, 16 + holdPower * 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const rp of ripples) {
      rp.life -= dt * 1.35;
      rp.r += rp.speed * dt;
      if (rp.life <= 0) continue;
      ctx.save();
      ctx.strokeStyle = `rgba(255,174,94,${Math.max(0, rp.life * 0.65)})`;
      ctx.lineWidth = 1.7 * rp.life + 0.5;
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ripples = ripples.filter(rp => rp.life > 0);

    for (const sp of sparks) {
      sp.life -= dt;
      sp.vx *= Math.pow(0.45, dt);
      sp.vy *= Math.pow(0.45, dt);
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      if (sp.life <= 0) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, sp.life * 1.6);
      ctx.fillStyle = sp.color;
      drawFourPointStar(ctx, sp.x, sp.y, sp.r);
      ctx.restore();
    }
    sparks = sparks.filter(sp => sp.life > 0);

    if (scheduleNext && !calm && !document.hidden && isActive()) {
      raf = requestAnimationFrame(t => drawFrame(t, true));
    } else {
      raf = 0;
    }
  }

  function kick() {
    if (disposed || !isActive()) return;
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

  measure();
  kick();

  const stopRender = () => {
    pointer = null;
    holdOrigin = null;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (w && h) ctx.clearRect(0, 0, w, h);
  };

  const stateObserver = typeof MutationObserver === 'function'
    ? new MutationObserver(() => {
        if (!isActive()) stopRender();
        else { measure(); kick(); }
      })
    : null;
  stateObserver?.observe(document.body, { attributes: true, attributeFilter: ['data-surface'] });
  stateObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-motion'] });

  window.addEventListener('pointermove', ev => {
    if (!isActive() || isCalm()) return;
    const pt = { x: ev.clientX, y: ev.clientY };
    pointer = pt;
    if (holdOrigin) holdOrigin = pt;
  }, { passive: true, signal });

  window.addEventListener('pointerdown', ev => {
    if (!isActive() || isCalm()) return;
    if (ev.target instanceof Element && ev.target.closest(COSMOS_IGNORE_TARGET)) return;
    const pt = { x: ev.clientX, y: ev.clientY };
    pointer = pt;
    holdOrigin = pt;
    holdAt = performance.now();
    ripples.push({ x: pt.x, y: pt.y, r: 8, speed: 175, life: 1 });
    for (const s of stars) {
      const dx = s.x - pt.x, dy = s.y - pt.y;
      const d = Math.hypot(dx, dy);
      if (d > 4 && d < 140) {
        const push = (1 - d / 140) * 15;
        s.x += (dx / d) * push;
        s.y += (dy / d) * push;
      }
    }
  }, { signal });

  const releaseHold = () => {
    if (holdOrigin && performance.now() - holdAt > 180 && isActive() && !isCalm()) {
      const origin = holdOrigin;
      ripples.push({ x: origin.x, y: origin.y, r: 10, speed: 245, life: 1.15 });
      for (let i = 0; i < 24; i++) {
        const a = (Math.PI * 2 * i) / 24 + Math.random() * 0.25;
        const v = 135 + Math.random() * 225;
        sparks.push({
          x: origin.x, y: origin.y,
          vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          r: 4 + Math.random() * 5,
          life: 0.75 + Math.random() * 0.4,
          color: tints[i % tints.length],
        });
      }
    }
    holdOrigin = null;
    holdAt = 0;
  };

  window.addEventListener('pointerup', releaseHold, { signal });
  window.addEventListener('blur', () => { pointer = null; releaseHold(); }, { signal });
  document.addEventListener('mouseleave', () => { pointer = null; releaseHold(); }, { signal });
  window.addEventListener('pointercancel', () => { pointer = null; releaseHold(); }, { signal });
  window.addEventListener('resize', measure, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) kick();
  }, { signal });

  const release = () => {
    disposed = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    stateObserver?.disconnect();
    ac.abort();
    cosmosSingleton = null;
  };
  cosmosSingleton = { release };
  return release;
}

/**
 * 1. 首屏极光剧场挂接：确保全站星空暮橘幕布已激活，保持轻盈流畅。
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
 * 2. 剧场内爆开盲袋系统：
 *    - 预先静默预热在售好物池，保证一点即开零等待；
 *    - 喷涌多层香蕉、星芒、彩带物理粒子；
 *    - 原地展开 4 张带实拍缩略图的全息好物卡，支持无限次连击重抽。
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
  const palette = ['#ffe24c', '#ff9d47', '#ffd166', '#ff7340', '#9af5ce', '#fff4cc'];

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
      const res = await fetch('/api/products?limit=24', { cache: 'no-store' });
      if (!res.ok) return;
      const ct = (res.headers.get('Content-Type') || '').toLowerCase();
      if (!ct.includes('json')) return;
      const list = await res.json();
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
      if (p.kind === 0) drawFourPointStar(ctx, 0, 0, 9.5);
      else if (p.kind === 1) drawBanana(ctx, p.scale);
      else if (p.kind === 2) ctx.fillRect(-3.5, -8, 7, 16);
      else {
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    pieces = pieces.filter(p => p.life > 0);
    if (pieces.length && !reduce && !document.hidden) {
      raf = requestAnimationFrame(tick);
    } else {
      ctx.clearRect(0, 0, w, h);
      raf = 0;
    }
  }

  function spawnParticles(anchorEl, jackpot) {
    if (reduce || !canvas || !ctx) return;
    measureCanvas();
    const heroRect = hero.getBoundingClientRect();
    const btnRect = (anchorEl || burstBtn).getBoundingClientRect();
    const ox = Math.max(40, Math.min(w - 40, btnRect.left - heroRect.left + btnRect.width * 0.5));
    const oy = Math.max(40, Math.min(h - 40, btnRect.top - heroRect.top + btnRect.height * 0.5));
    const count = jackpot ? 132 : (w < 600 ? 52 : 88);
    const speed = Math.min(w * 0.72, 560);
    const added = Array.from({ length: count }, (_, i) => {
      const a = -Math.PI * 0.95 + Math.random() * Math.PI * 1.9;
      const v = speed * (0.4 + Math.random() * 0.82);
      return {
        x: ox + (Math.random() - 0.5) * 24,
        y: oy + (Math.random() - 0.5) * 18,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - speed * 0.42,
        a: Math.random() * Math.PI * 2,
        kind: jackpot && i % 2 === 0 ? 1 : i % 4,
        scale: 0.78 + Math.random() * 0.46,
        drag: 0.45,
        g: speed * 1.65,
        color: palette[i % palette.length],
        spin: Math.random() * 14 - 7,
        life: 0.95 + Math.random() * 0.85,
      };
    });
    pieces = pieces.slice(-36).concat(added);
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
    while (cards.length < 4) {
      cards.push(FALLBACK_LOOT[cards.length]);
    }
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
      <a class="loot-card" href="${e(card.href)}" data-go="${e(card.go)}" style="--loot-accent:${card.accent};--loot-delay:${i * 55}ms">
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
        statusEl.textContent = `触发第 ${combo} 次黄金香蕉星雨大爆发！${pool.length ? `已从 ${pool.length} 件在售好物里精选 4 件` : '四大好物频道已就位'}`;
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

  // 静默预热好物池，确保首击零等待
  ensurePool();
}

/**
 * 3. 3D 镜面光感倾角 + 收藏按键星芒微粒：
 *    - 仅在精细指针设备启用轻柔 3D 视差倾角与跟随柔光坐标；
 *    - 点击收藏按钮时瞬间绽放星点微粒。
 */
export function mountCardTiltAndSparkle(root) {
  if (!root || typeof window === 'undefined') return;
  const reduce = prefersReducedMotion();
  const fine = isFinePointer();
  const ac = new AbortController();
  const { signal } = ac;

  if (!reduce && fine) {
    let activeCard = null;
    const selector = '.product-card, .loot-card, .mint-side > button, .theater-stage';

    const resetCard = el => {
      if (!el) return;
      el.style.removeProperty('--rx');
      el.style.removeProperty('--ry');
      el.style.removeProperty('--mx');
      el.style.removeProperty('--my');
    };

    root.addEventListener('pointermove', ev => {
      if (!(ev.target instanceof Element)) return;
      const target = ev.target.closest(selector);
      if (activeCard && activeCard !== target) resetCard(activeCard);
      activeCard = target;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      const maxDeg = target.classList.contains('theater-stage') ? 2.4 : 5.5;
      const ry = ((px - 0.5) * 2 * maxDeg).toFixed(2);
      const rx = (((0.5 - py) * 2) * maxDeg).toFixed(2);
      target.style.setProperty('--rx', `${rx}deg`);
      target.style.setProperty('--ry', `${ry}deg`);
      target.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      target.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    }, { signal });

    root.addEventListener('pointerleave', () => {
      resetCard(activeCard);
      activeCard = null;
    }, { signal });
  }

  if (!reduce) {
    root.addEventListener('click', ev => {
      if (!(ev.target instanceof Element)) return;
      const btn = ev.target.closest('.favorite-button');
      if (!btn || !document.body) return;
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const colors = ['#ff6b7a', '#ffd94a', '#5be8b0', '#ff9d7a', '#8fd8ff'];
      for (let i = 0; i < 10; i++) {
        const dot = document.createElement('span');
        dot.className = 'spark-burst-dot';
        const angle = (Math.PI * 2 * i) / 10 + Math.random() * 0.35;
        const dist = 24 + Math.random() * 26;
        dot.style.left = `${cx}px`;
        dot.style.top = `${cy}px`;
        dot.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
        dot.style.setProperty('--ty', `${Math.sin(angle) * dist - 8}px`);
        dot.style.background = colors[i % colors.length];
        document.body.appendChild(dot);
        setTimeout(() => dot.remove(), 620);
      }
    }, { signal });
  }
}

/**
 * 4. 磁吸行动按钮：鼠标靠近时微妙吸附，移开弹性回位。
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
      const dx = ((ev.clientX - r.left) / r.width - 0.5) * 10;
      const dy = ((ev.clientY - r.top) / r.height - 0.5) * 7;
      btn.style.setProperty('--mag-x', `${dx.toFixed(1)}px`);
      btn.style.setProperty('--mag-y', `${dy.toFixed(1)}px`);
    }, { signal });
    btn.addEventListener('pointerleave', () => {
      btn.style.removeProperty('--mag-x');
      btn.style.removeProperty('--mag-y');
    }, { signal });
  }
}
