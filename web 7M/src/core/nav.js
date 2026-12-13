'use strict';
// 基础设施层 · 路由跳转
// 页面需要「重新渲染当前页」时会回调 render，但 render 定义在 router.js
// 而 router.js 又要 import 所有页面 —— 直接用会成环。
// 这里用一个注册钩子把依赖方向反过来：router 注册，其他模块只管调用。

import { startProgress } from './progress.js';
import {routePath} from './route-path.js';

let renderer = () => {};
let router;
const scrollPositions = new Map();
let lastRenderedPath = '';
let restoreNextScroll = false;
let internalDepth = 0;

/** 框架入口注入唯一路由实例，不让业务模块反向依赖框架入口。 */
export function configureNavigation(instance){ router = instance; }

export function setRenderer(fn){ renderer = fn; }

export function render(){ return renderer(); }

/** 记录当前页面滚动位置，供返回列表页时平滑恢复。 */
export function saveCurrentScroll(){
  if (typeof window === 'undefined') return;
  const key = lastRenderedPath || routePath();
  if (!key) return;
  scrollPositions.set(key, window.scrollY || 0);
  if (scrollPositions.size > 40) {
    const first = scrollPositions.keys().next().value;
    scrollPositions.delete(first);
  }
}

/** 获取并消费当前路径应恢复的滚动高度；新进入页面返回 0。 */
export function takeTargetScroll(currentPath){
  lastRenderedPath = currentPath;
  if (!restoreNextScroll) return 0;
  restoreNextScroll = false;
  return scrollPositions.get(currentPath) || 0;
}

/** 标记下一次渲染尝试恢复目标路径的滚动位置（用于浏览器后退或返回上一页）。 */
export function markRestoreScroll(){ restoreNextScroll = true; }

/** 智能返回上一页：站内有浏览历史则后退并恢复滚动位置，否则回退至指定页。 */
export function goBack(fallback = 'home'){
  saveCurrentScroll();
  markRestoreScroll();
  if (internalDepth > 0 && typeof history !== 'undefined' && history.length > 1) {
    internalDepth = Math.max(0, internalDepth - 1);
    history.back();
    return;
  }
  go(fallback);
}

/** 交给路由跳转；重复点击当前页保留原来的重新渲染行为。 */
export function go(path){
  saveCurrentScroll();
  // 点击即出进度条：路由要等接口回来才画页面，慢网络下这是唯一反馈。
  startProgress();
  const target = '/' + routePath(path);
  if (router){
    if (router.currentRoute.value.fullPath === target) return render();
    internalDepth += 1;
    return router.push(target);
  }
  if (routePath() === routePath(path)) return render();
  if (typeof history !== 'undefined' && typeof history.pushState === 'function') {
    internalDepth += 1;
    history.pushState(null, '', target);
    return render();
  }
  location.hash = path;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('popstate', () => {
    saveCurrentScroll();
    markRestoreScroll();
  });
}
