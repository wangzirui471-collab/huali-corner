'use strict';
// 事件层 · 全站事件委托分发
// 页面只负责渲染，不自己挂监听器：所有 data-action 按钮和带 id 的表单
// 都由这里按名字查表分派，新增交互只要在对应业务文件里加一个 handler。

import { toast } from '../core/dom.js';
import { go } from '../core/nav.js';
import { publicDemoNotice } from '../auth/login.js';
import * as ui from './ui.js';
import * as catalog from './catalog.js';
import * as trade from './trade.js';
import * as social from './social.js';
import * as friend from './friend.js';
import * as forum from './forum.js';
import * as support from './support.js';
import * as account from './account.js';
import * as staff from './staff.js';
import * as admin from './admin.js';
import * as userProfile from './user-profile.js';
import * as platform from './platform.js';
import * as eco from './eco.js';
import * as newround from './newround.js';

// 公开演示版只放行这些只读交互，其余一律弹说明、不渲染任何表单。
const DEMO_CLICK_ALLOWED = ['load-more','home-top','home-channel','quick-search','zone-filter','price-cap','clear-home-filter','toggle-home-filters','feed-sort','category','login','close','photo','zoom-photo','share','share-poster','go-back','open-privacy','open-settings','reset-settings','set-theme','toggle-theme','clear-search-history','clear-recent-items','campus-switch','campus-map-spot'];

const clicks = {...ui.clicks, ...catalog.clicks, ...trade.clicks, ...social.clicks, ...friend.clicks, ...forum.clicks, ...support.clicks, ...account.clicks, ...staff.clicks, ...admin.clicks, ...userProfile.clicks, ...eco.clicks, ...platform.clicks, ...newround.clicks};
const submits = {...catalog.submits, ...trade.submits, ...social.submits, ...friend.submits, ...forum.submits, ...support.submits, ...account.submits, ...staff.submits, ...admin.submits, ...userProfile.submits, ...eco.submits, ...platform.submits, ...newround.submits};

/** 注册原站事件委托并返回释放函数，供 Vue 生命周期使用。 */
export function registerActions(){
  const controller = new AbortController();
  const {signal} = controller;
  // 头像的两个事件必须在捕获/独立阶段注册：
  //   · change 不能漏：重新选文件后，上一张「确认设为头像」必须立刻失效，
  //     否则用户会确认成上一张图；
  //   · img 的 error 不冒泡，只能在捕获阶段接，用来把裂图退回默认头像。
  document.addEventListener('change', userProfile.avatarFileChange, {signal});
  document.addEventListener('error', userProfile.avatarImageError, {capture: true, signal});
  document.addEventListener('click', async ev => {
    if (!(ev.target instanceof Element)) return;
    const goBtn = ev.target.closest('[data-go]');
    if (goBtn){
      // 如果本身是超链接且用户按住了新标签页修饰键或中键，保留浏览器原生打开行为。
      if (goBtn.tagName === 'A' && (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) return;
      // 整行可点时，行内还嵌着「改身份 / 停用 / 重置密码」这类操作按钮：
      // 按钮优先。否则点按钮会先命中整行的 data-go，操作永远触发不了。
      const act = ev.target.closest('[data-action]');
      if (!(act && act !== goBtn && goBtn.contains(act))){
        if (goBtn.tagName === 'A') ev.preventDefault();
        go(goBtn.dataset.go);
        return;
      }
    }
    const b = ev.target.closest('[data-action]');
    if (b){
      if (b.disabled || b.dataset.busy === '1') return;
      const a = b.dataset.action, id = Number(b.dataset.id);
      const wasDisabled = Boolean(b.disabled);
      b.dataset.busy = '1';
      try{
        if (window.HUALI_STATIC_DEMO){
          if (a === 'comments'){ await social.demoComments(id); return; }
          if (!DEMO_CLICK_ALLOWED.includes(a)){ publicDemoNotice(); return; }
        }
        const handler = clicks[a];
        if (handler) await handler(b, id);
      }catch(err){ toast(err.message); }
      finally{
        delete b.dataset.busy;
        if (!wasDisabled) b.disabled = false;
      }
      return;
    }
    const link = ev.target.closest('a[href]');
    if (link && !ev.defaultPrevented && ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
      const rawHref = link.getAttribute('href') || '';
      if (rawHref.startsWith('/') && !rawHref.startsWith('//') && !/^\/(api|media|assets)\//.test(rawHref) && (!link.target || link.target === '_self') && !link.hasAttribute('download')) {
        ev.preventDefault();
        go(rawHref);
      }
    }
  }, {signal});

  document.addEventListener('submit', async ev => {
    const form = ev.target;
    if (!form.id) return;
    ev.preventDefault();
    if (form.dataset.submitting === '1') return;
    if (window.HUALI_STATIC_DEMO && form.id !== 'search-form'){ publicDemoNotice(); return; }
    const fd = new FormData(form), d = Object.fromEntries(fd);
    const button = ev.submitter || form.querySelector('button[type="submit"], button:not([type])');
    form.dataset.submitting = '1';
    if (button) button.disabled = true;
    try{
      const handler = submits[form.id];
      if (handler) await handler({form, d, fd, button});
    }catch(err){ toast(err.message); }
    finally{
      delete form.dataset.submitting;
      if (button) button.disabled = false;
    }
  }, {signal});
  return () => controller.abort();
}
