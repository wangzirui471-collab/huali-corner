'use strict';
const $ = s => document.querySelector(s);
const sky = $('#sky'), c = sky.getContext('2d'), bag = $('#bag'), openButton = $('#open'), rerollButton = $('#reroll'), metaEl = $('#bag-meta');
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const colors = ['#fbffb2', '#ffd447', '#aaf5eb', '#ff9a9d', '#eee7ff'];
const CATEGORY_LABEL = { books: '教材', living: '宿舍', electronics: '数码', sports: '运动' };
const FALLBACK_TICKETS = [
  { href: '/home/books', tag: '好物频道', title: '教材书籍', price: '去逛逛 ↗', c: '#b0f6d1' },
  { href: '/home/electronics', tag: '好物频道', title: '数码耳机', price: '去逛逛 ↗', c: '#ffb294' },
  { href: '/home/living', tag: '好物频道', title: '宿舍生活', price: '去逛逛 ↗', c: '#cfc0ff' },
  { href: '/home/sports', tag: '好物频道', title: '运动好物', price: '去逛逛 ↗', c: '#fff5af' },
];
const TICKET_SLOTS = [
  { x: '4%', y: '10%', r: '-10deg', c: '#b0f6d1', d: '0ms' },
  { x: '60%', y: '16%', r: '10deg', c: '#ffb294', d: '65ms' },
  { x: '2%', y: '67%', r: '7deg', c: '#cfc0ff', d: '130ms' },
  { x: '58%', y: '74%', r: '-8deg', c: '#fff5af', d: '195ms' },
];

let w = 0, h = 0, stars = [], pieces = [], ripples = [], pointer = null;
let trail = false, last = 0, frame = 0, previous = performance.now(), paused = reduce.matches;
let liveGoods = [], lastPickedIds = new Set();

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function formatPrice(cents) {
  const n = Number(cents) || 0;
  if (n <= 0) return '免费送 ↗';
  return '¥' + (n / 100).toFixed(n % 100 ? 2 : 0) + ' ↗';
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
      metaEl.textContent = `当前夜空下共有 ${liveGoods.length} 件校园在售好物等你拆袋`;
    }
  } catch { /* 同源接口不可用时自动保持频道兜底 */ }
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
  const cards = chosen.map((item, i) => ({
    href: `/item/${item.id}`,
    tag: `${CATEGORY_LABEL[item.category] || '好物'} · ${item.region || '校园'}`,
    title: item.title || '校园闲置好物',
    price: formatPrice(item.price),
    c: TICKET_SLOTS[i].c,
  }));
  while (cards.length < 4) {
    cards.push(FALLBACK_TICKETS[cards.length]);
  }
  return cards;
}

function renderTickets() {
  const box = $('.tickets');
  if (!box) return;
  const cards = pickTickets();
  box.innerHTML = cards.map((card, i) => {
    const slot = TICKET_SLOTS[i];
    return `<a href="${esc(card.href)}" style="--x:${slot.x};--y:${slot.y};--r:${slot.r};--c:${card.c};--d:${slot.d}"><small>${esc(card.tag)}</small><span class="t-title">${esc(card.title)}</span><b class="t-price">${esc(card.price)}</b></a>`;
  }).join('');
  if (metaEl) {
    metaEl.textContent = liveGoods.length
      ? `已从全校 ${liveGoods.length} 件在售好物中随机拆出 4 件，点击票根直达商品详情`
      : '已为你打开四大校园好物通道，挑一条路去逛逛吧';
  }
}

function resize() {
  w = innerWidth;
  h = innerHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  sky.width = w * ratio;
  sky.height = h * ratio;
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  const count = Math.min(260, Math.ceil(w * h / 4600) + 38);
  stars = Array.from({ length: count }, (_, i) => {
    const ox = Math.random() * w;
    const oy = Math.random() * h;
    const angle = i * 1.73 + Math.random() * 0.8;
    const speed = 4 + Math.random() * 10;
    return {
      ox, oy, x: ox, y: oy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      r: i % 11 === 0 ? 3.5 : .65 + Math.random() * 1.15,
      phase: i * 2.31,
      power: 0,
      tint: i % 5 === 0 ? '#fff6ae' : i % 3 === 0 ? '#bae6ff' : '#e6f2ff',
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
  const radius = Math.min(215, Math.max(145, w * .31));
  const ease = Math.min(1, dt * 8.5);

  for (const s of stars) {
    if (!paused) {
      s.ox += s.vx * dt;
      s.oy += s.vy * dt;
      if (s.ox < -20) s.ox = w + 20;
      else if (s.ox > w + 20) s.ox = -20;
      if (s.oy < -20) s.oy = h + 20;
      else if (s.oy > h + 20) s.oy = -20;
    }

    const d = pointer ? Math.hypot(pointer.x - s.ox, pointer.y - s.oy) : Infinity;
    const attract = pointer && !paused ? Math.max(0, 1 - d / radius) : 0;
    s.power = paused ? 0 : s.power + (attract - s.power) * Math.min(1, dt * 12);

    if (pointer && attract > 0 && !paused) {
      const pull = attract * 0.16;
      s.x += (s.ox + (pointer.x - s.ox) * pull - s.x) * ease;
      s.y += (s.oy + (pointer.y - s.oy) * pull - s.y) * ease;
    } else {
      // 鼠标移开后弹性放回自由漂移轨道
      s.x += (s.ox - s.x) * (paused ? 1 : ease);
      s.y += (s.oy - s.y) * (paused ? 1 : ease);
    }

    if (s.power > .02) near.push(s);
    const glow = paused ? .68 : .48 + .32 * Math.sin(t * .0016 + s.phase);
    c.fillStyle = s.power > .22 ? '#f7ffa1' : s.tint;
    c.globalAlpha = s.power > .22 ? Math.min(1, .75 + s.power * .25) : glow;
    const r = s.r + s.power * 3.1;
    if (r > 2.1) star(s.x, s.y, r);
    else {
      c.beginPath();
      c.arc(s.x, s.y, r, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.globalAlpha = 1;

  for (let i = 0; i < near.length; i++) {
    const s = near[i];
    if (pointer && s.power > .22) link(s, pointer, s.power * .68, 1.15);
    for (let j = 0; j < i; j++) {
      const b = near[j];
      const d = Math.hypot(s.x - b.x, s.y - b.y);
      if (d < radius * .72) {
        const distFade = 1 - d / (radius * .72);
        link(s, b, Math.min(s.power, b.power) * distFade * .95, .95);
      }
    }
  }

  for (const rp of ripples) {
    rp.life -= dt * 1.45;
    rp.r += rp.speed * dt;
    if (rp.life <= 0) continue;
    c.save();
    c.strokeStyle = `rgba(243,255,145,${Math.max(0, rp.life * .55)})`;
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

function burst() {
  if (paused) return;
  bag.classList.remove('popping');
  void bag.offsetWidth;
  bag.classList.add('popping');
  const box = bag.getBoundingClientRect();
  const cx = box.left + box.width * .5;
  const cy = box.top + box.height * .4;
  const speed = Math.min(w * .66, 540);
  const count = w < 600 ? 48 : 82;
  const added = Array.from({ length: count }, (_, i) => {
    const a = -Math.PI * .92 + Math.random() * Math.PI * 1.84;
    const v = speed * (.42 + Math.random() * .82);
    return {
      x: cx + (Math.random() - .5) * 28,
      y: cy + (Math.random() - .5) * 20,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v - speed * .52,
      a: Math.random() * Math.PI * 2,
      kind: i % 4,
      scale: .85 + Math.random() * .45,
      drag: .46,
      g: speed * 1.8,
      color: colors[i % colors.length],
      spin: Math.random() * 14 - 7,
      life: 1.05 + Math.random() * .85,
    };
  });
  pieces = pieces.slice(-30).concat(added);
}

function toggle() {
  const expanded = document.body.classList.toggle('opened');
  bag.setAttribute('aria-expanded', String(expanded));
  bag.setAttribute('aria-label', expanded ? '收起纸袋' : '拆开纸袋');
  $('.tickets').hidden = !expanded;
  if (rerollButton) rerollButton.hidden = !expanded;
  openButton.firstChild.textContent = expanded ? '收回纸袋 ' : '拆开看看 ';
  if (expanded) {
    renderTickets();
    burst();
  } else if (metaEl) {
    metaEl.textContent = liveGoods.length
      ? `当前夜空下共有 ${liveGoods.length} 件校园在售好物等你拆袋`
      : '移动鼠标牵起星空连线，点击纸袋拆出校园好物';
  }
}

function reroll() {
  if (!document.body.classList.contains('opened')) {
    toggle();
    return;
  }
  renderTickets();
  burst();
}

function motion() {
  cancelAnimationFrame(frame);
  pieces = [];
  ripples = [];
  pointer = null;
  document.body.classList.toggle('paused', paused);
  $('#motion').textContent = paused ? '动效关' : '动效开';
  $('#motion').setAttribute('aria-pressed', String(!paused));
  $('#trail').disabled = paused;
  $('#hint').textContent = paused
    ? '静态模式，仍可点击纸袋拆看校园好物'
    : matchMedia('(pointer:coarse)').matches
      ? '指尖划过夜空，牵起附近的星星；抬手即放开'
      : '移动鼠标，牵起附近的星星；移开即放开';
  previous = performance.now();
  draw(previous);
}

function point(ev) {
  if (paused) return;
  pointer = { x: ev.clientX, y: ev.clientY };
  if (ev.type === 'pointerdown' && !ev.target.closest('button, a')) {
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

bag.onclick = openButton.onclick = toggle;
if (rerollButton) rerollButton.onclick = reroll;
$('#motion').onclick = () => { paused = !paused; motion(); };
$('#trail').onclick = ev => {
  trail = !trail;
  ev.target.setAttribute('aria-pressed', String(trail));
  ev.target.textContent = trail ? '收起票根拖尾 −' : '试试票根拖尾 ＋';
};
document.addEventListener('pointermove', point);
document.addEventListener('pointerdown', point);
document.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') pointer = null; });
for (const type of ['pointerleave', 'pointercancel']) document.documentElement.addEventListener(type, () => pointer = null);
window.addEventListener('blur', () => pointer = null);
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', motion);
reduce.addEventListener('change', () => { paused = reduce.matches; motion(); });

resize();
motion();
loadLiveGoods();
