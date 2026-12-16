'use strict';
// 基础设施层 · DOM 与图标
// 只依赖浏览器 API，不 import 任何本项目模块，避免循环依赖。

export const $ = s => document.querySelector(s);

export const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/** 安全提取昵称首字，兼容空值与表情符号，避免头像显示异常字符。 */
export function initialChar(text, fallback = '同'){
  const clean = String(text ?? '').trim();
  if (!clean) return fallback;
  return Array.from(clean)[0] || fallback;
}

export const icons = {
  home:'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  community:'M4 4h16v12H8l-4 4z',
  plus:'M12 4v16M4 12h16',
  message:'M4 4h16v13H8l-4 4zM8 9h8M8 13h5',
  user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 22v-2a8 8 0 0 1 16 0v2',
  search:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  heart:'M12 21 3 12C-3 3 7-1 12 6c5-7 15-3 9 6z',
  arrow:'M4 12h16M14 6l6 6-6 6',
  book:'M3 3h8l1 2 1-2h8v17h-8l-1 1-1-1H3zM12 5v16',
  chair:'M6 3h12v10H6zM3 13h18v4H3zM5 17v5M19 17v5',
  ball:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 4l2 7-5 5M16 4l-2 7 5 5M10 11h4l2 6-4 4-4-4z',
  bag:'M4 7h16l1 15H3zM8 8V5a4 4 0 0 1 8 0v3',
  check:'M4 12l5 5L20 6',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
  shield:'M12 2l9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6',
  close:'M5 5l14 14M19 5 5 19',
  pin:'M19 9c0 6-7 13-7 13S5 15 5 9a7 7 0 0 1 14 0M14 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  share:'M8 12 17 5M8 12l9 7M6 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6M19 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6M19 16a3 3 0 1 1 0 6 3 3 0 0 1 0-6',
  device:'M9 2h6a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2M11 18h2',
  edit:'M4 20h4L20 8l-4-4L4 16zM14 6l4 4',
  trash:'M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13M10 11v6M14 11v6',
  refresh:'M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4',
  camera:'M3 8h4l2-3h6l2 3h4v12H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  filter:'M4 6h16M7 12h10M10 18h4',
  down:'M6 9l6 6 6-6',
  tag:'M3 12V4h8l9 9-8 8zM7.5 7.5h.01',
  truck:'M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  bell:'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  wallet:'M3 8a2 2 0 0 1 2-2h12v3M3 8v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H5M17 12.5h.01',
  alert:'M12 3.5 21 19.5H3zM12 9.5v4M12 16.6h.01',
  list:'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  chart:'M2.5 20.5h19M5.5 20V12M10 20V6.5M14.5 20v-5.5M19 20V9',
  orders:'M7 3h10a2 2 0 0 1 2 2v14l-3-2-2 2-2-2-2 2-2-2-3 2V5a2 2 0 0 1 2-2M9 8h6M9 12h6M9 16h4',
  megaphone:'M3 11v2a2 2 0 0 0 2 2h2l5 4V5L7 9H5a2 2 0 0 0-2 2M16 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  sliders:'M4 7h16M4 17h16M9 4v6M15 14v6',
  store:'M3 9l2-5h14l2 5M4 9v11h16V9M9 20v-6h6v6',
  clipboard:'M9 4h6a1 1 0 0 1 1 1v2H8V5a1 1 0 0 1 1-1M8 6H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-2M9 12h6M9 16h4',
  settings:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  box:'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z M3.3 7l8.7 5 8.7-5 M12 22V12',
  users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',
  // codex龙娘AI 入口用的火花图标：一颗主星 + 一颗辅星，和「AI 生成」的语义一致。
  ai:'M12 3l1.8 4.6L18.5 9.5l-4.7 1.9L12 16l-1.8-4.6L5.5 9.5l4.7-1.9zM18.2 15.6l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z'
};

export const icon = (name, cls='') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]||icons.bag}"/></svg>`;

let toastTimer = null;

export function toast(text){
  const el = $('#toast');
  if (!el) return;
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    toastTimer = null;
  }, 3500);
}

// 幂等请求标识。crypto.randomUUID 只在安全上下文（https / localhost / 127.0.0.1）里存在，
// 而试用版经常被同学用局域网 IP 以 http 打开 —— 那里 randomUUID 是 undefined，
// 结算和发消息会直接抛 TypeError。getRandomValues 不受安全上下文限制，用它兜底。
export function uid(){
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2,'0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
