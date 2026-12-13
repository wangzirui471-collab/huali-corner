'use strict';
const $ = s => document.querySelector(s);
const sky = $('#sky'), c = sky.getContext('2d'), bag = $('#bag'), openButton = $('#open'), rerollButton = $('#reroll'), metaEl = $('#bag-meta');
const soundButton = $('#sound');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const colors = ['#fbffb2', '#ffd447', '#aaf5eb', '#ff9a9d', '#eee7ff', '#7bdff2'];
const CATEGORY_LABEL = { books: '教材', living: '宿舍', electronics: '数码', sports: '运动' };
const FALLBACK_TICKETS = [
  { href: '/home/books', tag: '好物频道', title: '教材书籍', price: '去逛逛 ↗', c: '#b0f6d1' },
  { href: '/home/electronics', tag: '好物频道', title: '数码耳机', price: '去逛逛 ↗', c: '#ffb294' },
  { href: '/home/living', tag: '好物频道', title: '宿舍生活', price: '去逛逛 ↗', c: '#cfc0ff' },
  { href: '/home/sports', tag: '好物频道', title: '运动好物', price: '去逛逛 ↗', c: '#fff5af' },
];
const TICKET_SLOTS = [
  { x: '2%', y: '7%', r: '-9deg', c: '#b0f6d1', d: '0ms' },
  { x: '58%', y: '11%', r: '9deg', c: '#ffb294', d: '65ms' },
  { x: '-1%', y: '64%', r: '7deg', c: '#cfc0ff', d: '130ms' },
  { x: '56%', y: '69%', r: '-7deg', c: '#fff5af', d: '195ms' },
];

let w = 0, h = 0, stars = [], pieces = [], ripples = [], pointer = null;
let holdOrigin = null, holdAt = 0;
let trail = false, soundOn = false, audioCtx = null;
let last = 0, frame = 0, previous = performance.now(), paused = reduce.matches;
let liveGoods = [], lastPickedIds = new Set(), combo = 0;

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function formatPrice(cents) {
  const n = Number(cents) || 0;
  if (n <= 0) return '免费送 ↗';
  return '¥' + (n / 100).toFixed(n % 100 ? 2 : 0) + ' ↗';
}

function playTone(kind) {
  if (!soundOn || paused) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const notes = kind === 'nova' ? [523.25, 659.25, 783.99, 1046.5] : [392, 523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = idx === 0 && kind !== 'nova' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.045);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.045);
      gain.gain.exponentialRampToValueAtTime(0.055, now + idx * 0.045 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.045 + 0.24);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.045);
      osc.stop(now + idx * 0.045 + 0.26);
    });
  } catch { /* 浏览器阻止音频时静默忽略 */ }
}

async function loadLiveGoods() {
  try {
    const res = await fetch('/api/products?limit=24', { cache: 'no-store' });
    if (!res.ok) return;
    const type = (res.headers.get('Content-Type') || '').toLowerCase();
    if (!type.includes('json')) return;
    const list = await res.json();
    if (!Array.isArray(list)) return;
    liveGoods = list.filter(item => item && item.id && item.status === 'available');
    if (liveGoods.length && metaEl && !document.body.classList.contains('opened')) {
      metaEl.textContent = `当前夜空下共有 ${liveGoods.length} 件校园在售好物等你拆袋 · 长按夜空可蓄力星云`;
    }
  } catch { /* 同源接口不可用时自动保持频道兜底 */ }
}

function demoSpriteIndex(simulation, src) {
  if (!simulation) return null;
  const book = /^\/assets\/book([0-5])\.svg$/.exec(src);
  if (book) return Number(book[1]);
  const item = /^\/assets\/item([0-2])\.svg$/.exec(src);
  return item ? [6, 7, 8][Number(item[1])] : null;
}

function pickTickets() {
  if (!liveGoods.length) return FALLBACK_TICKETS;
  const fresh = liveGoods.filter(item => !lastPickedIds.has(item.id));
  const source = (fresh.length >= 4 ? fresh : liveGoods).slice();
  for (let i = source.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [source[i], source[j]] = [source[j], source[i]];
  }
  const chosen = source.slice(0, 4);
  lastPickedIds = new Set(chosen.map(item => item.id));
  const cards = chosen.map((item, i) => {
    const rawPhoto = item.photos?.[0]?.url || '';
    const spriteIdx = demoSpriteIndex(Boolean(item.simulation), rawPhoto);
    const photo = /^\/media\/[a-f0-9]{32}$/.test(rawPhoto) ? rawPhoto + '?size=thumb' : rawPhoto;
    return {
      href: `/item/${item.id}`,
      tag: `${CATEGORY_LABEL[item.category] || '好物'} · ${item.region || '校园'}`,
      title: item.title || '校园闲置好物',
      price: formatPrice(item.price),
      photo,
      spriteIdx,
      c: TICKET_SLOTS[i].c,
    };
  });
  while (cards.length < 4) {
    cards.push(FALLBACK_TICKETS[cards.length]);
  }
  return cards;
}

function renderTickets(jackpot) {
  const box = $('.tickets');
  if (!box) return;
  const cards = pickTickets();
  box.innerHTML = cards.map((card, i) => {
    const slot = TICKET_SLOTS[i];
    let photoHtml = '';
    if (card.spriteIdx !== null && card.spriteIdx !== undefined) {
      const bx = (card.spriteIdx % 4) * 100 / 3;
      const by = Math.floor(card.spriteIdx / 4) * 100 / 3;
      photoHtml = `<div class="t-photo"><div class="t-sprite" style="background-position:${bx}% ${by}%"></div></div>`;
    } else if (card.photo) {
      photoHtml = `<div class="t-photo"><img src="${esc(card.photo)}" alt="" loading="lazy" decoding="async"></div>`;
    }
    return `<a href="${esc(card.href)}" style="--x:${slot.x};--y:${slot.y};--r:${slot.r};--c:${card.c};--d:${slot.d}">${photoHtml}<div class="t-body"><small>${esc(card.tag)}</small><span class="t-title">${esc(card.title)}</span><b class="t-price">${esc(card.price)}</b></div></a>`;
  }).join('');

  box.querySelectorAll('img').forEach(img => {
    img.addEventListener('error', () => { img.closest('.t-photo')?.remove(); }, { once: true });
  });

  if (metaEl) {
    if (jackpot) {
      metaEl.textContent = `已连续拆袋 ${combo} 次 · 触发黄金香蕉星雨大爆发！点击票根直达详情`;
    } else {
      metaEl.textContent = liveGoods.length
        ? `已从全校 ${liveGoods.length} 件在售好物中拆出 4 件${combo > 1 ? ` · 连击 ×${combo}` : ''}，点击票根直达详情`
        : `已为你打开四大校园好物通道${combo > 1 ? ` · 连击 ×${combo}` : ''}`;
    }
  }
}

function resize() {
  w = innerWidth;
  h = innerHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  sky.width = w * ratio;
  sky.height = h * ratio;
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  const count = Math.min(240, Math.ceil(w * h / 4300) + 46);
  stars = Array.from({ length: count }, (_, i) => {
    const layer = i % 3;
    const ox = Math.random() * w;
    const oy = Math.random() * h;
    const angle = i * 1.73 + Math.random() * 0.8;
    const speed = (0.35 + layer * 0.3) * (5 + Math.random() * 9);
    return {
      ox, oy, x: ox, y: oy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: layer === 2 ? (i % 11 === 0 ? 3.6 : 1.75) : (0.65 + layer * 0.45 + Math.random() * 0.65),
      phase: i * 2.31,
      power: 0,
      layer,
      tint: i % 5 === 0 ? '#fff6ae' : i % 3 === 0 ? '#a8f7db' : i % 2 === 0 ? '#bae6ff' : '#e6f2ff',
    };
  });
  if (paused) draw(performance.now());
}

function star(x, y, r) {
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, k = i % 2 ? r * .28 : r;
    c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  c.closePath();
  c.fill();
}

function drawBanana(scale) {
  c.save();
  c.scale(scale, scale);
  c.fillStyle = '#ffe14d';
  c.strokeStyle = '#33221a';
  c.lineWidth = 2.4;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-13, -4);
  c.quadraticCurveTo(0, 12, 14, -4);
  c.quadraticCurveTo(15, -1, 12, 4);
  c.quadraticCurveTo(0, 18, -12, 4);
  c.quadraticCurveTo(-15, -1, -13, -4);
  c.closePath();
  c.fill();
  c.stroke();
  c.fillStyle = '#6c4323';
  c.fillRect(-14.5, -5.5, 3.2, 3);
  c.fillRect(12, -5.5, 3.2, 3);
  c.restore();
}

function link(a, b, alpha, width = 1) {
  c.strokeStyle = `rgba(205,239,255,${alpha})`;
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(a.x, a.y);
  c.lineTo(b.x, b.y);
  c.stroke();
}

function draw(t) {
  const dt = Math.min(40, Math.max(0, t - previous)) / 1000;
  previous = t;
  c.clearRect(0, 0, w, h);

  const near = [];
  const holding = Boolean(holdOrigin && t - holdAt > 180 && !paused);
  const holdPower = holding ? Math.min(1, (t - holdAt - 180) / 880) : 0;
  const radius = Math.min(220, Math.max(145, w * .31)) * (holding ? 1.28 + holdPower * 0.4 : 1);
  const ease = Math.min(1, dt * 8.5);
  const focus = holding ? holdOrigin : pointer;

  for (const s of stars) {
    if (!paused) {
      s.ox += s.vx * dt;
      s.oy += s.vy * dt;
      if (s.ox < -20) s.ox = w + 20;
      else if (s.ox > w + 20) s.ox = -20;
      if (s.oy < -20) s.oy = h + 20;
      else if (s.oy > h + 20) s.oy = -20;
    }

    const d = focus ? Math.hypot(focus.x - s.ox, focus.y - s.oy) : Infinity;
    const attract = focus && !paused ? Math.max(0, 1 - d / radius) : 0;
    s.power = paused ? 0 : s.power + (attract - s.power) * Math.min(1, dt * 12);

    if (focus && attract > 0 && !paused) {
      if (holding) {
        const dx = focus.x - s.ox, dy = focus.y - s.oy;
        const swirl = (0.3 + holdPower * 0.44) * attract;
        const tx = -dy * 0.16 * swirl, ty = dx * 0.16 * swirl;
        s.x += (s.ox + dx * swirl + tx - s.x) * Math.min(1, dt * 9.5);
        s.y += (s.oy + dy * swirl + ty - s.y) * Math.min(1, dt * 9.5);
      } else {
        const pull = attract * (0.14 + s.layer * 0.04);
        s.x += (s.ox + (focus.x - s.ox) * pull - s.x) * ease;
        s.y += (s.oy + (focus.y - s.oy) * pull - s.y) * ease;
      }
    } else {
      s.x += (s.ox - s.x) * (paused ? 1 : ease);
      s.y += (s.oy - s.y) * (paused ? 1 : ease);
    }

    if (s.power > .02) near.push(s);
    const glow = paused ? .68 : .46 + .34 * Math.sin(t * .0016 + s.phase);
    c.fillStyle = s.power > .22 ? '#f7ffa1' : s.tint;
    c.globalAlpha = s.power > .22 ? Math.min(1, .75 + s.power * .25) : glow;
    const r = s.r + s.power * 3.1;
    if (r > 2.15) star(s.x, s.y, r);
    else {
      c.beginPath();
      c.arc(s.x, s.y, r, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.globalAlpha = 1;

  for (let i = 0; i < near.length; i++) {
    const s = near[i];
    if (focus && s.power > .2) {
      c.strokeStyle = holding
        ? `rgba(247,255,161,${s.power * .82})`
        : `rgba(205,239,255,${s.power * .68})`;
      c.lineWidth = holding ? 1.35 : 1.1;
      c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(focus.x, focus.y); c.stroke();
    }
    for (let j = 0; j < i; j++) {
      const b = near[j];
      const d = Math.hypot(s.x - b.x, s.y - b.y);
      if (d < radius * .68) {
        const distFade = 1 - d / (radius * .68);
        link(s, b, Math.min(s.power, b.power) * distFade * .95, .95);
      }
    }
  }

  if (holding && holdOrigin) {
    c.save();
    c.strokeStyle = `rgba(243,255,145,${0.4 + holdPower * 0.55})`;
    c.lineWidth = 2.2;
    c.beginPath();
    c.arc(holdOrigin.x, holdOrigin.y, 18 + holdPower * 26, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }

  for (const rp of ripples) {
    rp.life -= dt * 1.45;
    rp.r += rp.speed * dt;
    if (rp.life <= 0) continue;
    c.save();
    c.strokeStyle = `rgba(243,255,145,${Math.max(0, rp.life * .58)})`;
    c.lineWidth = 1.6 * rp.life + .4;
    c.beginPath();
    c.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }
  ripples = ripples.filter(rp => rp.life > 0);

  for (const p of pieces) {
    p.life -= dt;
    const drag = Math.pow(p.drag || .58, dt);
    p.vx *= drag;
    p.vy = p.vy * drag + p.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.a += p.spin * dt;
    c.save();
    c.translate(p.x, p.y);
    c.rotate(p.a);
    c.globalAlpha = Math.min(1, Math.max(0, p.life * 2.1));
    c.fillStyle = p.color;
    if (p.text) {
      c.fillRect(-34, -15, 68, 30);
      c.fillStyle = '#191848';
      c.font = 'bold 13px sans-serif';
      c.textAlign = 'center';
      c.fillText(p.text, 0, 5);
    } else if (p.kind === 0) {
      star(0, 0, 10);
    } else if (p.kind === 1) {
      drawBanana(p.scale || 1.05);
    } else if (p.kind === 2) {
      c.fillRect(-4, -9, 8, 18);
    } else {
      c.beginPath();
      c.arc(0, 0, 5.5, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }
  pieces = pieces.filter(p => p.life > 0);
  if (!paused && !document.hidden) frame = requestAnimationFrame(draw);
}

function burst(jackpot = false) {
  if (paused) return;
  bag.classList.remove('popping');
  void bag.offsetWidth;
  bag.classList.add('popping');
  const box = bag.getBoundingClientRect();
  const cx = box.left + box.width * .5;
  const cy = box.top + box.height * .4;
  const speed = Math.min(w * .68, 560);
  const count = jackpot ? 136 : (w < 600 ? 50 : 88);
  const added = Array.from({ length: count }, (_, i) => {
    const a = -Math.PI * .92 + Math.random() * Math.PI * 1.84;
    const v = speed * (.42 + Math.random() * .86);
    return {
      x: cx + (Math.random() - .5) * 28,
      y: cy + (Math.random() - .5) * 20,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - speed * .52,
      a: Math.random() * Math.PI * 2,
      kind: jackpot && i % 2 === 0 ? 1 : i % 4,
      scale: .85 + Math.random() * .48,
      drag: .46,
      g: speed * 1.8,
      color: colors[i % colors.length],
      spin: Math.random() * 14 - 7,
      life: 1.05 + Math.random() * .9,
    };
  });
  pieces = pieces.slice(-36).concat(added);
}

function toggle() {
  const expanded = document.body.classList.toggle('opened');
  bag.setAttribute('aria-expanded', String(expanded));
  bag.setAttribute('aria-label', expanded ? '收起纸袋' : '拆开纸袋');
  $('.tickets').hidden = !expanded;
  if (rerollButton) rerollButton.hidden = !expanded;
  openButton.firstChild.textContent = expanded ? '收回纸袋 ' : '拆开看看 ';
  if (expanded) {
    combo += 1;
    const jackpot = combo % 5 === 0;
    renderTickets(jackpot);
    burst(jackpot);
    playTone(jackpot ? 'nova' : 'burst');
  } else if (metaEl) {
    metaEl.textContent = liveGoods.length
      ? `当前夜空下共有 ${liveGoods.length} 件校园在售好物等你拆袋 · 长按夜空可蓄力星云`
      : '移动牵星，长按空白夜空可聚拢星云并松手爆发';
  }
}

function reroll() {
  if (!document.body.classList.contains('opened')) {
    toggle();
    return;
  }
  combo += 1;
  const jackpot = combo % 5 === 0;
  renderTickets(jackpot);
  burst(jackpot);
  playTone(jackpot ? 'nova' : 'burst');
}

function motion() {
  cancelAnimationFrame(frame);
  pieces = [];
  ripples = [];
  pointer = null;
  holdOrigin = null;
  holdAt = 0;
  document.body.classList.toggle('paused', paused);
  $('#motion').textContent = paused ? '动效关' : '动效开';
  $('#motion').setAttribute('aria-pressed', String(!paused));
  $('#trail').disabled = paused;
  $('#hint').textContent = paused
    ? '静态模式，仍可点击纸袋拆看校园好物'
    : matchMedia('(pointer:coarse)').matches
      ? '指尖划过牵起星网；长按夜空蓄力，松手触发星云爆发'
      : '移动牵星，移开即放；按住夜空蓄力，松手触发星云爆发';
  previous = performance.now();
  draw(previous);
}

function point(ev) {
  if (paused) return;
  pointer = { x: ev.clientX, y: ev.clientY };
  if (ev.type === 'pointermove' && holdOrigin) {
    holdOrigin = pointer;
  }
  if (ev.type === 'pointerdown' && !ev.target.closest('button, a')) {
    holdOrigin = pointer;
    holdAt = performance.now();
    ripples.push({ x: ev.clientX, y: ev.clientY, r: 8, speed: 170, life: 1 });
    for (const s of stars) {
      const dx = s.x - ev.clientX, dy = s.y - ev.clientY;
      const dist = Math.hypot(dx, dy);
      if (dist > 4 && dist < 140) {
        const push = (1 - dist / 140) * 16;
        s.x += (dx / dist) * push;
        s.y += (dy / dist) * push;
      }
    }
  }
  if (trail && ev.type === 'pointermove' && performance.now() - last > 110 && pieces.length < 24) {
    last = performance.now();
    const i = Math.floor(Math.random() * 5);
    pieces.push({
      ...pointer,
      text: ['旧书', '耳机', '球拍', '绿植', '台灯'][i],
      vx: (Math.random() - .5) * 18,
      vy: -32,
      drag: .75,
      a: (Math.random() - .5) * .6,
      spin: .25,
      g: 68,
      life: .7,
      color: colors[i],
    });
  }
}

function releaseHold(e) {
  if (holdOrigin && !paused && performance.now() - holdAt > 180) {
    const ox = holdOrigin.x, oy = holdOrigin.y;
    ripples.push({ x: ox, y: oy, r: 12, speed: 260, life: 1.2 });
    const speed = Math.min(w * .5, 420);
    for (let i = 0; i < 42; i++) {
      const a = (Math.PI * 2 * i) / 42 + Math.random() * .2;
      const v = speed * (.35 + Math.random() * .75);
      pieces.push({
        x: ox, y: oy,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        a: Math.random() * Math.PI * 2,
        kind: i % 3 === 0 ? 1 : 0,
        scale: .75 + Math.random() * .35,
        drag: .52,
        g: 120,
        color: colors[i % colors.length],
        spin: Math.random() * 10 - 5,
        life: .85 + Math.random() * .5,
      });
    }
    playTone('nova');
  }
  holdOrigin = null;
  holdAt = 0;
  if (e && e.pointerType !== 'mouse') pointer = null;
}

function setupTicketTilt() {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const ticketsBox = $('.tickets');
  if (!ticketsBox) return;
  ticketsBox.addEventListener('pointermove', ev => {
    if (paused || !(ev.target instanceof Element)) return;
    const card = ev.target.closest('a');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const px = (ev.clientX - rect.left) / rect.width;
    const py = (ev.clientY - rect.top) / rect.height;
    card.style.setProperty('--rx', `${((0.5 - py) * 14).toFixed(1)}deg`);
    card.style.setProperty('--ry', `${((px - 0.5) * 14).toFixed(1)}deg`);
  });
  ticketsBox.addEventListener('pointerout', ev => {
    const card = ev.target instanceof Element ? ev.target.closest('a') : null;
    if (card && (!ev.relatedTarget || !card.contains(ev.relatedTarget))) {
      card.style.removeProperty('--rx');
      card.style.removeProperty('--ry');
    }
  });
}

bag.onclick = openButton.onclick = toggle;
if (rerollButton) rerollButton.onclick = reroll;
if (soundButton) {
  soundButton.onclick = () => {
    soundOn = !soundOn;
    soundButton.textContent = soundOn ? '音效开' : '音效关';
    soundButton.setAttribute('aria-pressed', String(soundOn));
    if (soundOn) playTone('burst');
  };
}
$('#motion').onclick = () => { paused = !paused; motion(); };
$('#trail').onclick = ev => {
  trail = !trail;
  ev.target.setAttribute('aria-pressed', String(trail));
  ev.target.textContent = trail ? '收起票根拖尾 −' : '试试票根拖尾 ＋';
};
document.addEventListener('pointermove', point);
document.addEventListener('pointerdown', point);
document.addEventListener('pointerup', releaseHold);
for (const type of ['pointerleave', 'pointercancel']) document.documentElement.addEventListener(type, () => { pointer = null; releaseHold(); });
window.addEventListener('blur', () => { pointer = null; releaseHold(); });
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', motion);
reduce.addEventListener('change', () => { paused = reduce.matches; motion(); });

resize();
motion();
setupTicketTilt();
loadLiveGoods();
