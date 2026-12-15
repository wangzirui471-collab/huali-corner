'use strict';
// 组件层 · 右下角轻量礼盒图标与画布礼花彩蛋（按需动态 import canvas-confetti，首屏 0 KB 增量）

import { readUiPrefs } from '../core/theme.js';

const GIFT_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1.2"/><path d="M12 8v13"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>`;

const PALETTES = [
  ['#334155', '#64748B', '#F59E0B', '#38BDF8', '#E2E8F0'],
  ['#1E293B', '#FB923C', '#34D399', '#94A3B8', '#F8FAFC'],
  ['#475569', '#F472B6', '#FBBF24', '#60A5FA', '#CBD5E1'],
];

let singleton = null;

function isReducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement?.getAttribute('data-motion') === 'calm') {
    return true;
  }
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function canUseOffscreenWorker() {
  return typeof Worker !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && 'transferControlToOffscreen' in HTMLCanvasElement.prototype;
}

/**
 * 挂载右下角轻量礼盒图标与全屏防阻挡礼花画布（全局单实例，由 runtime.js 统一释放）。
 * - 绝不静态导入 canvas-confetti，首次点击/长按时才触发动态 import('canvas-confetti')；
 * - 优先启用 { resize: true, useWorker: true } 后台线程渲染，不支持时自动优雅降级主线程并减半粒子数；
 * - 短按（<240ms）：触发点随机混爆；
 * - 长按（>=240ms）：微震蓄力 + 持续节流喷射（上限 6 秒）+ 松手盛大双侧弧形爆发；
 * - 前后台默认开启，设置中心一键可关，礼花层 pointer-events: none 绝不挡点击。
 */
export function mountConfettiGift() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !document.body) {
    return () => {};
  }
  if (singleton) return singleton.dispose;

  const ac = new AbortController();
  const { signal } = ac;

  let canvas = document.getElementById('hc-confetti-canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'hc-confetti-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
  }

  let btn = document.getElementById('hc-gift-trigger');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'hc-gift-trigger';
    btn.type = 'button';
    btn.className = 'hc-gift-trigger';
    btn.setAttribute('aria-label', '礼花彩蛋：点按放礼花，长按蓄力盛大爆发');
    btn.setAttribute('title', '点按放礼花 · 长按蓄力持续喷射');
    btn.innerHTML = GIFT_SVG;
    document.body.appendChild(btn);
  }

  const syncVisibility = () => {
    const prefs = readUiPrefs();
    const disabledByAttr = document.documentElement?.getAttribute('data-confetti') === 'off';
    btn.hidden = !prefs.confettiEnabled || disabledByAttr;
    const pet = document.getElementById('ai-pet');
    const petVisible = Boolean(pet && !pet.hidden);
    btn.classList.toggle('is-solo', !petVisible || prefs.hidePet);
  };
  syncVisibility();

  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(syncVisibility)
    : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-confetti'] });
  observer?.observe(document.body, { childList: true });

  let launcherPromise = null;
  let workerDegraded = false;

  async function getLauncher() {
    if (launcherPromise) return launcherPromise;
    launcherPromise = (async () => {
      const mod = await import('canvas-confetti');
      const confetti = mod?.default || mod;
      if (typeof confetti?.create !== 'function') return null;
      if (canUseOffscreenWorker()) {
        try {
          return confetti.create(canvas, { resize: true, useWorker: true });
        } catch {
          workerDegraded = true;
        }
      } else {
        workerDegraded = true;
      }
      return confetti.create(canvas, { resize: true, useWorker: false });
    })().catch(() => {
      launcherPromise = null;
      return null;
    });
    return launcherPromise;
  }

  function originFromBtn() {
    const r = btn.getBoundingClientRect();
    const vw = Math.max(1, window.innerWidth || 1280);
    const vh = Math.max(1, window.innerHeight || 800);
    return {
      x: Math.min(0.96, Math.max(0.04, (r.left + r.width * 0.5) / vw)),
      y: Math.min(0.96, Math.max(0.04, (r.top + r.height * 0.45) / vh)),
    };
  }

  function scaleCount(base) {
    let n = base;
    if (workerDegraded) n = Math.round(n * 0.55);
    if (isReducedMotion()) n = Math.max(10, Math.round(n * 0.3));
    return n;
  }

  function pickPalette() {
    return PALETTES[Math.floor(Math.random() * PALETTES.length)];
  }

  async function fireQuickBurst() {
    const fire = await getLauncher();
    if (!fire) return;
    const origin = originFromBtn();
    const colors = pickPalette();
    const count = scaleCount(48 + Math.floor(Math.random() * 18));
    fire({
      particleCount: count,
      angle: 112 + Math.random() * 24,
      spread: 58 + Math.random() * 24,
      startVelocity: 36 + Math.random() * 12,
      decay: 0.91,
      gravity: 0.95,
      ticks: 190,
      scalar: 0.85 + Math.random() * 0.25,
      shapes: ['square', 'circle'],
      colors,
      origin,
    });
  }

  async function fireStreamTick() {
    const fire = await getLauncher();
    if (!fire) return;
    const origin = originFromBtn();
    fire({
      particleCount: scaleCount(12),
      angle: 105 + Math.random() * 32,
      spread: 42,
      startVelocity: 28 + Math.random() * 10,
      decay: 0.92,
      gravity: 0.9,
      ticks: 140,
      scalar: 0.8,
      colors: pickPalette(),
      origin,
    });
  }

  async function fireGrandFinale() {
    const fire = await getLauncher();
    if (!fire) return;
    const origin = originFromBtn();
    const colors = pickPalette();
    fire({
      particleCount: scaleCount(68),
      angle: 118,
      spread: 76,
      startVelocity: 48,
      decay: 0.9,
      gravity: 0.92,
      ticks: 240,
      scalar: 1.0,
      colors,
      origin,
    });
    fire({
      particleCount: scaleCount(54),
      angle: 66,
      spread: 72,
      startVelocity: 44,
      decay: 0.9,
      gravity: 0.92,
      ticks: 230,
      scalar: 0.95,
      colors: pickPalette(),
      origin: { x: Math.max(0.08, origin.x - 0.14), y: origin.y },
    });
  }

  let holding = false;
  let charging = false;
  let pointerId = null;
  let downAt = 0;
  let chargeTimer = 0;
  let streamTimer = 0;
  let maxHoldTimer = 0;

  function clearHoldState() {
    holding = false;
    charging = false;
    pointerId = null;
    clearTimeout(chargeTimer);
    clearInterval(streamTimer);
    clearTimeout(maxHoldTimer);
    chargeTimer = 0;
    streamTimer = 0;
    maxHoldTimer = 0;
    btn.classList.remove('is-charging');
  }

  btn.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (btn.hidden) return;
    clearHoldState();
    holding = true;
    pointerId = ev.pointerId;
    downAt = performance.now();
    try { btn.setPointerCapture(ev.pointerId); } catch {}
    // 提前启动懒加载，确保松手或长按时瞬间就绪
    void getLauncher();
    chargeTimer = setTimeout(() => {
      if (!holding) return;
      charging = true;
      btn.classList.add('is-charging');
      void fireStreamTick();
      streamTimer = setInterval(() => {
        if (!holding || document.hidden) { clearHoldState(); return; }
        void fireStreamTick();
      }, 160);
      // 单次长按最多 6 秒，自动收尾防卡顿
      maxHoldTimer = setTimeout(() => {
        if (!holding) return;
        clearHoldState();
        void fireGrandFinale();
      }, 6000);
    }, 240);
  }, { signal });

  btn.addEventListener('pointerup', ev => {
    if (!holding || (pointerId !== null && ev.pointerId !== pointerId)) return;
    const elapsed = performance.now() - downAt;
    const wasCharging = charging;
    try { btn.releasePointerCapture(ev.pointerId); } catch {}
    clearHoldState();
    if (wasCharging || elapsed >= 240) {
      void fireGrandFinale();
    } else {
      void fireQuickBurst();
    }
  }, { signal });

  btn.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      void fireQuickBurst();
    }
  }, { signal });

  const abortHold = () => {
    if (holding) clearHoldState();
  };
  btn.addEventListener('pointercancel', abortHold, { signal });
  btn.addEventListener('lostpointercapture', abortHold, { signal });
  window.addEventListener('blur', abortHold, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) abortHold();
  }, { signal });

  const dispose = () => {
    clearHoldState();
    observer?.disconnect();
    ac.abort();
    btn?.remove();
    canvas?.remove();
    singleton = null;
  };
  singleton = { dispose };
  return dispose;
}
