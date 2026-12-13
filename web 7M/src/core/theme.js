'use strict';
// 基础设施层 · 三态主题模式（星空/夜间/白天）、最近浏览足迹与搜索历史

const THEME_KEY = 'hc-theme-mode';
const THEME_MODES = ['starry', 'dark', 'light'];
const THEME_LABELS = { starry: '星空', dark: '夜间', light: '白天' };
const THEME_COLORS = { starry: '#130b16', dark: '#0d1310', light: '#f7f9f7' };
const THEME_TOASTS = {
  starry: '已切换至星空模式',
  dark: '已切换至夜间模式',
  light: '已切换至白天模式'
};
const HISTORY_KEY = 'hc-search-history';
const RECENT_KEY_PREFIX = 'hc-recent-items-';

export function normalizeTheme(mode){
  return THEME_MODES.includes(mode) ? mode : 'starry';
}

export function currentTheme(){
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (THEME_MODES.includes(saved)) return saved;
  } catch {}
  return 'starry';
}

export function nextThemeMode(mode){
  const cur = normalizeTheme(mode);
  return THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
}

export function themeLabel(mode){
  return THEME_LABELS[normalizeTheme(mode)];
}

export function themeToast(mode){
  return THEME_TOASTS[normalizeTheme(mode)];
}

export function applyTheme(mode){
  const next = normalizeTheme(mode);
  const upcoming = nextThemeMode(next);
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[next]);
    document.querySelectorAll('[data-action="set-theme"]').forEach(btn => {
      const active = btn.dataset.value === next;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-action="toggle-theme"]').forEach(btn => {
      const nextName = THEME_LABELS[upcoming];
      const curName = THEME_LABELS[next];
      btn.setAttribute('aria-pressed', String(next !== 'light'));
      btn.setAttribute('aria-label', `当前为${curName}模式，点击切换至${nextName}模式`);
      btn.setAttribute('title', `当前${curName}模式，点击切换${nextName}模式`);
      const label = btn.querySelector('.theme-label');
      if (label) label.textContent = curName;
    });
  }
  return next;
}

export function setTheme(mode){
  const next = normalizeTheme(mode);
  try { localStorage.setItem(THEME_KEY, next); } catch {}
  return applyTheme(next);
}

export function toggleTheme(){
  return setTheme(nextThemeMode(currentTheme()));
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
