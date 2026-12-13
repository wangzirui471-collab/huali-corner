'use strict';
// 基础设施层 · 页面骨架、区块标题、弹窗
// 每个页面都先拼好 HTML 字符串交给 shell()，由它套上统一头部、导航和页脚。

import { $, e, icon } from './dom.js';
import { state } from './state.js';
import { isStaff, isAdmin } from './roles.js';
import { asset } from './asset.js';
import { currentTheme, applyTheme, themeLabel } from './theme.js';
import { userAvatar } from '../components/user-avatar.js';

function navItem(route, label, ic, active){
  // 角标数字由 core/badges.js 在每次渲染后填充；hidden 初始，避免闪一个空的。
  // 「我的」聚合通知+聊天；「消息」只看聊天未读。同一属性可以出现在多处，set 是全量填充。
  const badge = route === 'me' ? '<i class="nav-badge" data-nav-badge="me" hidden></i>'
    : route === 'messages' ? '<i class="nav-badge" data-nav-badge="messages" hidden></i>' : '';
  return `<button class="nav-item ${active===route?'active':''}" data-go="${route}">${icon(ic)}<span>${label}</span>${badge}</button>`;
}

export function heading(kicker, title, desc, action=''){
  return `<div class="page-heading"><div><div class="eyebrow">${e(kicker)}</div><h1>${e(title)}</h1>${desc?`<p>${e(desc)}</p>`:''}</div>${action}</div>`;
}

export function empty(title, desc='换个条件试试，或者成为第一个发布的人。'){
  return `<div class="empty">${icon('book')}<h3>${e(title)}</h3><p>${e(desc)}</p><button class="btn secondary" data-go="home">去逛逛</button></div>`;
}

let modalTrigger = null;
let modalTrapHandler = null;

function trapFocus(container){
  return ev => {
    if (ev.key !== 'Tab') return;
    const focusables = [...container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (ev.shiftKey && document.activeElement === first) {
      ev.preventDefault(); last.focus();
    } else if (!ev.shiftKey && document.activeElement === last) {
      ev.preventDefault(); first.focus();
    }
  };
}

function lockBodyScroll(locked){
  if (typeof document === 'undefined') return;
  const hasAny = Boolean($('#overlay')?.children.length || $('#dialog-layer')?.children.length);
  document.documentElement.classList.toggle('modal-open', locked || hasAny);
}

export function modal(html){
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && !$('#overlay')?.contains(document.activeElement)) {
    modalTrigger = document.activeElement;
  }
  const overlay = $('#overlay');
  if (!overlay) return;
  if (modalTrapHandler) {
    document.removeEventListener('keydown', modalTrapHandler);
    modalTrapHandler = null;
  }
  overlay.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><section class="modal" role="dialog" aria-modal="true"><button type="button" class="modal-close" data-action="close" aria-label="关闭">${icon('close')}</button>${html}</section></div>`;
  lockBodyScroll(true);
  overlay.querySelector('[data-modal-backdrop]')?.addEventListener('click', ev => {
    if (ev.target === ev.currentTarget) closeModal();
  });
  const dialog = overlay.querySelector('.modal');
  if (dialog) {
    modalTrapHandler = trapFocus(dialog);
    document.addEventListener('keydown', modalTrapHandler);
  }
  setTimeout(() => {
    const focusTarget = overlay.querySelector('input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), .modal-close');
    focusTarget?.focus();
  }, 20);
}

export function closeModal(){
  const overlay = $('#overlay');
  if (overlay) overlay.innerHTML = '';
  if (modalTrapHandler) {
    document.removeEventListener('keydown', modalTrapHandler);
    modalTrapHandler = null;
  }
  lockBodyScroll(false);
  if (modalTrigger && modalTrigger.isConnected) {
    try { modalTrigger.focus(); } catch {}
  }
  modalTrigger = null;
}

function ensureDialogLayer(){
  let layer = $('#dialog-layer');
  if (!layer && typeof document !== 'undefined'){
    layer = document.createElement('div');
    layer.id = 'dialog-layer';
    document.body.appendChild(layer);
  }
  return layer;
}

/** 统一风格异步确认弹窗，替代阻塞且割裂的浏览器原生确认框。 */
export function confirmDialog(message, opts = {}){
  const layer = ensureDialogLayer();
  if (!layer) return Promise.resolve(false);
  const title = opts.title || '请确认操作';
  const okText = opts.okText || '确认';
  const cancelText = opts.cancelText || '取消';
  const danger = Boolean(opts.danger);
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey);
      layer.innerHTML = '';
      lockBodyScroll(false);
      if (prevFocus && prevFocus.isConnected) { try { prevFocus.focus(); } catch {} }
      resolve(result);
    };
    const onKey = ev => {
      if (ev.key === 'Escape'){ ev.preventDefault(); finish(false); }
    };
    const lines = String(message || '').split('\n').filter(Boolean).map(line => `<p>${e(line)}</p>`).join('');
    layer.innerHTML = `<div class="modal-backdrop dialog-backdrop"><section class="modal dialog-modal" role="alertdialog" aria-modal="true" aria-label="${e(title)}"><button type="button" class="modal-close" data-dialog-cancel aria-label="关闭">${icon('close')}</button><h2>${e(title)}</h2><div class="dialog-body">${lines}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-dialog-cancel>${e(cancelText)}</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-dialog-ok>${e(okText)}</button></div></section></div>`;
    lockBodyScroll(true);
    document.addEventListener('keydown', onKey);
    layer.querySelector('.dialog-backdrop')?.addEventListener('click', ev => {
      if (ev.target === ev.currentTarget) finish(false);
    });
    layer.querySelectorAll('[data-dialog-cancel]').forEach(btn => btn.addEventListener('click', () => finish(false)));
    layer.querySelector('[data-dialog-ok]')?.addEventListener('click', () => finish(true));
    setTimeout(() => layer.querySelector('[data-dialog-ok]')?.focus(), 20);
  });
}

/** 统一风格异步输入弹窗，替代浏览器原生输入框。 */
export function promptDialog(message, defaultValue = '', opts = {}){
  const layer = ensureDialogLayer();
  if (!layer) return Promise.resolve(null);
  const title = opts.title || '请填写信息';
  const okText = opts.okText || '确定';
  const cancelText = opts.cancelText || '取消';
  const placeholder = opts.placeholder || '请输入内容';
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey);
      layer.innerHTML = '';
      lockBodyScroll(false);
      if (prevFocus && prevFocus.isConnected) { try { prevFocus.focus(); } catch {} }
      resolve(result);
    };
    const onKey = ev => {
      if (ev.key === 'Escape'){ ev.preventDefault(); finish(null); }
    };
    layer.innerHTML = `<div class="modal-backdrop dialog-backdrop"><section class="modal dialog-modal" role="dialog" aria-modal="true" aria-label="${e(title)}"><button type="button" class="modal-close" data-dialog-cancel aria-label="关闭">${icon('close')}</button><h2>${e(title)}</h2><form class="dialog-form"><label class="field"><span>${e(message)}</span><input type="text" name="value" value="${e(defaultValue)}" placeholder="${e(placeholder)}" maxlength="200" autocomplete="off"></label><div class="dialog-actions"><button type="button" class="btn secondary" data-dialog-cancel>${e(cancelText)}</button><button type="submit" class="btn primary">${e(okText)}</button></div></form></section></div>`;
    lockBodyScroll(true);
    document.addEventListener('keydown', onKey);
    layer.querySelector('.dialog-backdrop')?.addEventListener('click', ev => {
      if (ev.target === ev.currentTarget) finish(null);
    });
    layer.querySelectorAll('[data-dialog-cancel]').forEach(btn => btn.addEventListener('click', () => finish(null)));
    layer.querySelector('.dialog-form')?.addEventListener('submit', ev => {
      ev.preventDefault();
      const val = layer.querySelector('input[name="value"]')?.value ?? '';
      finish(val);
    });
    setTimeout(() => {
      const inp = layer.querySelector('input[name="value"]');
      if (inp){ inp.focus(); inp.select(); }
    }, 20);
  });
}

function themeSwitcher(mode, compactOnly = false){
  const label = themeLabel(mode);
  const modes = [['starry', '星空'], ['dark', '夜间'], ['light', '白天']];
  const group = compactOnly ? '' : `<div class="theme-mode-switch" role="group" aria-label="切换页面模式">${modes.map(([val, text]) =>
    `<button type="button" class="theme-mode-btn${mode === val ? ' active' : ''}" data-action="set-theme" data-value="${val}" aria-pressed="${mode === val}">${text}</button>`
  ).join('')}</div>`;
  const cycle = `<button type="button" class="theme-toggle-btn${compactOnly ? '' : ' theme-cycle-mobile'}" data-action="toggle-theme" aria-label="切换页面模式"><span class="theme-label">${label}</span></button>`;
  return group + cycle;
}

function consoleShell(content, active, mode){
  const adminOk = isAdmin(state.me);
  const staffOk = isStaff(state.me);
  const roleLabel = active === 'admin' ? '平台管理后台' : '客服治理后台';
  return `<div class="market-app console-app">
    <header class="console-header" data-market-header>
      <div class="console-header-inner">
        <div class="console-brand-group">
          <button class="console-brand" data-go="${adminOk?'admin/dashboard':'staff'}">
            <img class="brand-mark" src="${asset('/assets/logo-mark-96.webp')}" width="36" height="36" decoding="async" alt="华立转角">
            <span><strong>华立转角 · 运营控制台</strong><small>独立管理平台 · ${roleLabel}</small></span>
          </button>
          <nav class="console-switch" aria-label="后台工作区切换">
            ${adminOk?`<button class="console-switch-btn${active==='admin'?' active':''}" data-go="admin/dashboard">${icon('chart')}<span>平台管理后台</span></button>`:''}
            ${staffOk?`<button class="console-switch-btn${active==='staff'?' active':''}" data-go="staff">${icon('shield')}<span>客服治理后台</span></button>`:''}
          </nav>
        </div>
        <div class="console-actions">
          ${state.config?.ai?`<button type="button" class="console-tool-btn" data-action="ai-pet-open" aria-label="打开工作助手">${icon('ai')}<span>工作助手</span></button>`:''}
          ${themeSwitcher(mode, true)}
          <button type="button" class="console-store-btn" data-go="home">${icon('home')}<span>返回前台</span></button>
          <button class="console-user-btn" data-go="me" aria-label="个人中心">${state.me?`${userAvatar(state.me,'small')}<span>${e(state.me.nickname)}</span>`:'未登录'}</button>
        </div>
      </div>
    </header>
    <div class="simulation-bar console-status-bar">独立运营管理台 · 数据与学生前台实时同步 · 所有处置均留审计日志</div>
    <main class="market-main console-main">${content}</main>
  </div>`;
}

export function shell(content, active='home'){
  if (typeof document !== 'undefined') {
    document.getElementById('huali-boot-skeleton')?.remove();
  }
  const mode = currentTheme();
  const isConsole = active === 'admin' || active === 'staff';
  if (typeof document !== 'undefined' && document.body) {
    document.body.dataset.surface = isConsole ? 'console' : 'storefront';
  }
  if (isConsole) {
    $('#app').innerHTML = consoleShell(content, active, mode);
  } else {
    const adminOk = isAdmin(state.me);
    const staffOk = isStaff(state.me);
    const consoleEntry = (adminOk || staffOk)
      ? `<button type="button" class="header-console-btn" data-go="${adminOk?'admin/dashboard':'staff'}" title="进入独立运营后台">${icon('shield')}<span>运营后台</span></button>`
      : '';
    $('#app').innerHTML = `<div class="market-app"><header class="market-header ${active==='home'?'market-header-home':''}" data-market-header><div class="header-inner"><button class="brand" data-go="home"><img class="brand-mark" src="${asset('/assets/logo-mark-96.webp')}" width="46" height="46" decoding="async" alt="华立转角"><span class="brand-text">华立转角<small>校园里的二手好物集</small></span></button><button class="campus-switch" data-go="community" title="广州华立学院校内认证试点">${icon('shield')}<span>广州华立学院 · ${e(({'jm-huali':'江门校区','zc-union':'增城高校联盟','all':'全部校区'})[state.campus] || state.config?.campus || '广州校区')}<small>校内试点 · ${e(state.config?.pilot || '计算机工程学院')}</small></span></button><form id="search-form" class="market-search" role="search">${icon('search')}<input type="search" name="q" aria-label="搜索商品" placeholder="搜教材、球拍、耳机、宿舍好物" value="${e(state.filter.q)}"><button type="submit">搜索</button></form>${state.config?.ai?`<button type="button" class="header-ai" data-action="ai-pet-open" aria-label="问问小转AI">${icon('ai')}<span>小转<i class="ai-tag">AI</i></span></button>`:''}<div class="header-actions">${consoleEntry}${themeSwitcher(mode)}<button class="header-message" data-go="messages" aria-label="查看消息">${icon('message')}<i class="nav-badge on-icon" data-nav-badge="messages" hidden></i></button><button class="cart-button" data-go="cart" aria-label="取货清单">${icon('bag')}<span>取货清单${state.cart.length?' · '+state.cart.length:''}</span></button><button class="account-button${state.me?' has-avatar':''}" aria-label="${state.me?'我的':'登录 / 注册'}" ${state.me?'data-go="me"':'data-action="login"'}>${state.me?`${userAvatar(state.me,'small')}<span class="account-name header-account-name">${e(state.me.nickname)}</span>`:'登录 / 注册'}</button></div></div><nav class="desktop-navigation"><div>${navItem('home','逛逛','home',active)}${navItem('eco','校园生态','tag',active)}${navItem('community','社区','community',active)+navItem('forum','论坛','book',active)}${navItem('me','我的','user',active)}<button class="nav-service" data-go="support">帮助与客服</button><button class="btn primary nav-publish-btn" data-go="publish">${icon('plus')}发布闲置</button>${active==='home'?'<span class="home-nav-hint">广州校区 · 校园闲置模拟交易 · 请线下核对商品信息</span>':''}</div></nav></header><div class="simulation-bar">本地模拟交易试用 · 不扣真实款项 · 示例商品均已标注</div><main class="market-main ${active==='home'?'market-main-home':''}">${content}</main><footer class="site-footer"><span class="footer-brand"><img class="brand-mark footer-mark" src="${asset('/assets/logo-mark-96.webp')}" width="36" height="36" loading="lazy" decoding="async" alt="华立转角"><span><strong>华立转角</strong> · 闲置有去处，同学有照应。<small class="footer-note">校内公共区域当面核对实物 · 严禁留存宿舍门牌号与银行卡密码。</small></span></span><div class="footer-links"><button type="button" data-action="open-privacy">隐私保护与交易规范</button><button data-go="support">客服 08:00—20:00 · 帮助与售后</button></div></footer></div><nav class="mobile-nav">${navItem('home','逛逛','home',active)}${navItem('community','社区','community',active)}<button class="mobile-publish ${active==='publish'?'active':''}" data-go="publish" aria-label="发布闲置">${icon('plus')}<span>发布</span></button>${navItem('forum','论坛','book',active)}${navItem('messages','消息','message',active)}</nav></div>`;
  }
  applyTheme(mode);
  // 顶部是 sticky 的，高度随断点变化，CSS 的 --header-h 只能运行时量出来。
  const _mh = document.querySelector('[data-market-header]');
  if (_mh) document.documentElement.style.setProperty('--header-h', _mh.offsetHeight+'px');
  if (state.config.trial && !isConsole) $('.simulation-bar').textContent = '计算机工程学院试用 · 手机号未验证 · 订单和付款均为模拟';
  if (window.HUALI_STATIC_DEMO){
    $('.simulation-bar').textContent = '公开演示 · 虚构商品与社区样例 · 不收集个人信息 · 不进行真实交易';
    const postForm = $('#post-form');
    if (postForm){
      const notice = document.createElement('section');
      notice.className = 'panel';
      notice.innerHTML = '<h2>校园社区样例</h2><p>看看求购和毕业季的交流方式。公开演示不接收帖子或聊天内容。</p>';
      postForm.replaceWith(notice);
    }
  }
}
