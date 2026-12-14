'use strict';
// 事件层 · 纯界面交互（不涉及业务数据）

import { $, toast } from '../core/dom.js';
import { state } from '../core/state.js';
import { goBack, render } from '../core/nav.js';
import { modal, closeModal } from '../core/shell.js';
import { setTheme, toggleTheme, themeToast, clearSearchHistory, clearRecentItems, resetUiPrefs, saveMyZone } from '../core/theme.js';
import { openSettingsModal } from '../components/settings-modal.js';
import { selectField } from '../components/forms.js';
import { openPhotoLightbox } from '../components/lightbox.js';
import { openPrivacyPolicy } from '../components/privacy-policy.js';
import { openSharePoster } from '../components/share-poster.js';

async function copyText(text){
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function'){
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

export const clicks = {
  close: () => closeModal(),

  'go-back': () => goBack('home'),

  'open-privacy': () => openPrivacyPolicy(),

  'open-settings': () => openSettingsModal(),

  'reset-settings': async () => {
    resetUiPrefs();
    saveMyZone('');
    state.campus = 'gz-huali';
    try { sessionStorage.removeItem('hc-campus'); } catch {}
    toast('已恢复默认设置');
    await render();
    openSettingsModal();
  },

  'set-theme': b => {
    const mode = setTheme(b.dataset.value);
    document.querySelectorAll('.settings-mode-card').forEach(card => {
      const badge = card.querySelector('.settings-mode-badge');
      if (badge) badge.textContent = card.dataset.value === mode ? '当前使用' : '切换';
    });
    toast(themeToast(mode));
  },

  'toggle-theme': () => {
    const mode = toggleTheme();
    toast(themeToast(mode));
  },

  'clear-search-history': async () => {
    clearSearchHistory();
    toast('已清空搜索历史');
    await render();
  },

  'clear-recent-items': async () => {
    clearRecentItems(state.me?.id);
    toast('已清空最近浏览足迹');
    await render();
  },

  'toggle-password': b => {
    const wrap = b.closest('.password-input-wrap');
    const inp = wrap?.querySelector('input');
    if (!inp) return;
    const showing = inp.type === 'text';
    inp.type = showing ? 'password' : 'text';
    b.textContent = showing ? '显示' : '隐藏';
    b.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码');
    b.setAttribute('aria-pressed', String(!showing));
    inp.focus();
  },

  // 错误页的「重新加载」：整页重来一次，比让用户自己找刷新按钮直接。
  'reload-page': () => location.reload(),

  // 演示商品的配图是背景裁切的拼图，没有别的角度可换；只有真实上传的照片才切 src。
  photo: b => {
    const box = document.querySelector('.detail-photo');
    if (!document.querySelector('.detail-photo .photo-sprite')) {
      $('#main-photo').src = b.dataset.url;
      if (box && b.dataset.index !== undefined) box.dataset.currentIndex = b.dataset.index;
    }
  },

  'zoom-photo': b => {
    try {
      const urls = JSON.parse(b.dataset.photos || '[]');
      const idx = Number(b.dataset.currentIndex || 0);
      openPhotoLightbox(urls, idx, b.dataset.title || '');
    } catch {}
  },

  async 'share-poster'(b){
    await openSharePoster({
      title: b.dataset.title || '',
      priceText: b.dataset.price || '',
      region: b.dataset.region || '',
      condition: b.dataset.condition || '',
      photoUrl: b.dataset.photo || '',
      url: location.href
    });
  },

  async share(){
    const ok = await copyText(location.href);
    toast(ok ? '商品链接已复制，分享不包含私密信息' : '当前浏览器不支持自动复制，请手动复制地址栏链接');
  },

  'open-filter'(){
    modal(`<h2>筛选</h2><form id="filter-form">${selectField('分类','category',[['','全部'],['books','二手书'],['living','宿舍生活'],['sports','运动闲置'],['electronics','电子产品']])}${selectField('排序','sort',[['','综合推荐'],['price','价格从低到高']])}<button class="btn primary full">应用筛选</button></form>`);
    const c = document.querySelector('#filter-form [name=category]');
    if (c) c.value = state.filter.category;
    const so = document.querySelector('#filter-form [name=sort]');
    if (so) so.value = state.filter.sort;
  }
};
