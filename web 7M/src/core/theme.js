'use strict';
// 基础设施层 · 双主题模式（纯净白天默认 / 深邃星空暗色）、外观偏好与浏览记录

import { state } from './state.js';

const THEME_KEY = 'hc-theme-mode';
const THEME_MODES = ['light', 'starry'];
const THEME_LABELS = { light: '纯净白天', starry: '深邃星空' };
const THEME_COLORS = { light: '#F8FAFC', starry: '#080B12' };
const THEME_TOASTS = {
  light: '已切换至纯净白天模式',
  starry: '已切换至深邃星空模式',
};
const HISTORY_KEY = 'hc-search-history';
const RECENT_KEY_PREFIX = 'hc-recent-items-';

export function normalizeTheme(mode){
  if (mode === 'starry' || mode === 'dark') return 'starry';
  return 'light';
}

export function currentTheme(){
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'starry' || saved === 'dark') return 'starry';
    if (saved === 'light') return 'light';
  } catch {}
  return 'light';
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
  state.uiTheme = next;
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
  applyUiPrefs();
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

const UI_PREFS_KEY = 'hc-ui-prefs';
const HIDE_PET_KEY = 'hc-pet-hidden';
const DEFAULT_UI_PREFS = {
  calmMotion: false,
  compactFeed: false,
  hidePet: false,
  starryCanvas: true,
  confettiEnabled: true,
};

export function readUiPrefs(){
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(UI_PREFS_KEY) || '{}') || {}; } catch {}
  let petHidden = Boolean(raw.hidePet);
  try {
    const savedHide = localStorage.getItem(HIDE_PET_KEY);
    if (savedHide === '1') petHidden = true;
    else if (savedHide === '0') petHidden = false;
  } catch {}
  return {
    calmMotion: Boolean(raw.calmMotion),
    compactFeed: Boolean(raw.compactFeed),
    hidePet: petHidden,
    starryCanvas: raw.starryCanvas !== false,
    confettiEnabled: raw.confettiEnabled !== false,
  };
}

export function applyUiPrefs(prefs = readUiPrefs()){
  const next = {
    calmMotion: Boolean(prefs.calmMotion),
    compactFeed: Boolean(prefs.compactFeed),
    hidePet: Boolean(prefs.hidePet),
    starryCanvas: prefs.starryCanvas !== false,
    confettiEnabled: prefs.confettiEnabled !== false,
  };
  state.starryCanvas = next.starryCanvas;
  state.confettiEnabled = next.confettiEnabled;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (next.calmMotion) root.setAttribute('data-motion', 'calm');
    else root.removeAttribute('data-motion');
    if (next.compactFeed) root.setAttribute('data-density', 'compact');
    else root.removeAttribute('data-density');
    if (next.starryCanvas) root.removeAttribute('data-starry-canvas');
    else root.setAttribute('data-starry-canvas', 'off');
    if (next.confettiEnabled) root.removeAttribute('data-confetti');
    else root.setAttribute('data-confetti', 'off');
    const pet = document.getElementById('ai-pet');
    if (pet) pet.hidden = next.hidePet;
    const gift = document.getElementById('hc-gift-trigger');
    if (gift) {
      gift.hidden = !next.confettiEnabled;
      gift.classList.toggle('is-solo', next.hidePet);
    }
  }
  return next;
}

export function saveUiPrefs(patch = {}){
  const cur = readUiPrefs();
  const next = {
    calmMotion: patch.calmMotion !== undefined ? Boolean(patch.calmMotion) : cur.calmMotion,
    compactFeed: patch.compactFeed !== undefined ? Boolean(patch.compactFeed) : cur.compactFeed,
    hidePet: patch.hidePet !== undefined ? Boolean(patch.hidePet) : cur.hidePet,
    starryCanvas: patch.starryCanvas !== undefined ? Boolean(patch.starryCanvas) : cur.starryCanvas,
    confettiEnabled: patch.confettiEnabled !== undefined ? Boolean(patch.confettiEnabled) : cur.confettiEnabled,
  };
  try {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify(next));
    if (patch.hidePet !== undefined) localStorage.setItem(HIDE_PET_KEY, next.hidePet ? '1' : '0');
  } catch {}
  return applyUiPrefs(next);
}

export function resetUiPrefs(){
  try {
    localStorage.removeItem(UI_PREFS_KEY);
    localStorage.removeItem(HIDE_PET_KEY);
  } catch {}
  setTheme('light');
  return applyUiPrefs({ ...DEFAULT_UI_PREFS });
}
