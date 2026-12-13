'use strict';
// 基础设施层 · 主题模式（日间/夜间）、最近浏览足迹与搜索历史

const THEME_KEY = 'hc-theme-mode';
const HISTORY_KEY = 'hc-search-history';
const RECENT_KEY_PREFIX = 'hc-recent-items-';

export function currentTheme(){
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {}
  if (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

export function applyTheme(mode){
  const next = mode === 'dark' ? 'dark' : 'light';
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#141917' : '#faf9f6');
    document.querySelectorAll('[data-action="toggle-theme"]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(next === 'dark'));
      btn.setAttribute('aria-label', next === 'dark' ? '切换浅色模式' : '切换夜间深色模式');
      btn.setAttribute('title', next === 'dark' ? '切换浅色模式' : '切换夜间深色模式');
      const label = btn.querySelector('.theme-label');
      if (label) label.textContent = next === 'dark' ? '日间' : '夜间';
    });
  }
  return next;
}

export function toggleTheme(){
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(THEME_KEY, next); } catch {}
  return applyTheme(next);
}

export function initTheme(){
  return applyTheme(currentTheme());
}

export function readSearchHistory(){
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter(x => typeof x === 'string' && x.trim()).slice(0, 6) : [];
  } catch { return []; }
}

export function pushSearchHistory(keyword){
  const word = String(keyword || '').trim().slice(0, 30);
  if (!word) return;
  const next = [word, ...readSearchHistory().filter(x => x !== word)].slice(0, 6);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch {}
}

export function clearSearchHistory(){
  try { localStorage.removeItem(HISTORY_KEY); } catch {}
}

export function readRecentItems(uid){
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY_PREFIX + (uid || 'guest')) || '[]');
    return Array.isArray(list) ? list.filter(x => x && x.id && x.title).slice(0, 8) : [];
  } catch { return []; }
}

export function pushRecentItem(uid, product){
  if (!product || !product.id || !product.title) return;
  const item = {
    id: product.id,
    title: String(product.title).slice(0, 40),
    price: Number(product.price) || 0,
    photo: product.photos?.[0]?.url || '',
    at: Date.now()
  };
  const next = [item, ...readRecentItems(uid).filter(x => String(x.id) !== String(item.id))].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY_PREFIX + (uid || 'guest'), JSON.stringify(next)); } catch {}
}

export function clearRecentItems(uid){
  try { localStorage.removeItem(RECENT_KEY_PREFIX + (uid || 'guest')); } catch {}
}

const MY_ZONE_KEY = 'hc-my-campus-zone';

export function readMyZone(){
  try { return String(localStorage.getItem(MY_ZONE_KEY) || '').trim(); } catch { return ''; }
}

export function saveMyZone(zone){
  const clean = String(zone || '').trim();
  try {
    if (clean) localStorage.setItem(MY_ZONE_KEY, clean);
    else localStorage.removeItem(MY_ZONE_KEY);
  } catch {}
  return clean;
}
