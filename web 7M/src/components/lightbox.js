'use strict';
/** 详情页全屏高清看图灯箱：支持多图切换、双击放大及手机端双指缩放拖拽。 */

export function openPhotoLightbox(urls = [], startIndex = 0, title = '') {
  const list = (urls || []).filter(Boolean);
  if (!list.length) return;
  document.querySelector('.photo-lightbox')?.remove();

  let idx = Math.max(0, Math.min(list.length - 1, Number(startIndex) || 0));
  let scale = 1, tx = 0, ty = 0;

  const box = document.createElement('div');
  box.className = 'photo-lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title ? `${title} 图片预览` : '图片预览');
  box.innerHTML = `
    <div class="lb-top">
      <span class="lb-count" data-lb-count></span>
      <span class="lb-tip">左右滑动切图 · 双指捏合 / 双击缩放</span>
      <button type="button" class="lb-close" data-lb-close aria-label="关闭预览">×</button>
    </div>
    <div class="lb-stage" data-lb-stage>
      ${list.length > 1 ? '<button type="button" class="lb-nav prev" data-lb-step="-1" aria-label="上一张">‹</button>' : ''}
      <img class="lb-img" data-lb-img alt="" draggable="false">
      ${list.length > 1 ? '<button type="button" class="lb-nav next" data-lb-step="1" aria-label="下一张">›</button>' : ''}
    </div>
  `;
  document.body.appendChild(box);

  const img = box.querySelector('[data-lb-img]');
  const count = box.querySelector('[data-lb-count]');
  const stage = box.querySelector('[data-lb-stage]');

  function applyTransform() {
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
  }
  function resetZoom() {
    scale = 1; tx = 0; ty = 0;
    applyTransform();
  }
  function show(next) {
    idx = (next + list.length) % list.length;
    resetZoom();
    img.src = list[idx];
    img.alt = title ? `${title}（第 ${idx + 1} 张）` : `商品图片 ${idx + 1}`;
    count.textContent = `${idx + 1} / ${list.length}`;
  }
  function close() {
    document.removeEventListener('keydown', onKey);
    box.remove();
  }
  function onKey(ev) {
    if (ev.key === 'Escape') close();
    else if (ev.key === 'ArrowLeft' && list.length > 1) show(idx - 1);
    else if (ev.key === 'ArrowRight' && list.length > 1) show(idx + 1);
  }
  document.addEventListener('keydown', onKey);

  box.addEventListener('click', ev => {
    if (ev.target.closest('[data-lb-close]') || ev.target === stage) close();
    const step = ev.target.closest('[data-lb-step]');
    if (step) show(idx + Number(step.dataset.lbStep));
  });

  // 双击放大或还原
  let lastTap = 0;
  img.addEventListener('dblclick', () => {
    if (scale > 1.05) resetZoom();
    else { scale = 2.2; tx = 0; ty = 0; applyTransform(); }
  });
  img.addEventListener('touchend', ev => {
    if (ev.touches.length === 0 && ev.changedTouches.length === 1) {
      const now = Date.now();
      if (now - lastTap < 280) {
        ev.preventDefault();
        if (scale > 1.05) resetZoom();
        else { scale = 2.2; tx = 0; ty = 0; applyTransform(); }
      }
      lastTap = now;
    }
  }, {passive: false});

  // 手机双指缩放 + 单指拖拽平移 + 未放大时单指左右滑动切图
  let pinchDist = 0, pinchScale = 1, dragX = 0, dragY = 0, dragging = false;
  let swipeStartX = 0, swipeStartY = 0, swiping = false;
  const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  stage.addEventListener('touchstart', ev => {
    if (ev.touches.length === 2) {
      dragging = false;
      swiping = false;
      pinchDist = dist(ev.touches[0], ev.touches[1]);
      pinchScale = scale;
    } else if (ev.touches.length === 1 && scale > 1.05) {
      dragging = true;
      swiping = false;
      dragX = ev.touches[0].clientX - tx;
      dragY = ev.touches[0].clientY - ty;
    } else if (ev.touches.length === 1 && list.length > 1) {
      swiping = true;
      swipeStartX = ev.touches[0].clientX;
      swipeStartY = ev.touches[0].clientY;
    }
  }, {passive: true});

  stage.addEventListener('touchend', ev => {
    if (!swiping || scale > 1.05 || !ev.changedTouches.length) return;
    swiping = false;
    const dx = ev.changedTouches[0].clientX - swipeStartX;
    const dy = ev.changedTouches[0].clientY - swipeStartY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      show(dx < 0 ? idx + 1 : idx - 1);
    }
  }, {passive: true});

  stage.addEventListener('touchmove', ev => {
    if (ev.touches.length === 2 && pinchDist > 0) {
      ev.preventDefault();
      const next = pinchScale * (dist(ev.touches[0], ev.touches[1]) / pinchDist);
      scale = Math.max(1, Math.min(3.5, next));
      if (scale <= 1.02) { tx = 0; ty = 0; }
      applyTransform();
    } else if (ev.touches.length === 1 && dragging && scale > 1.05) {
      ev.preventDefault();
      tx = ev.touches[0].clientX - dragX;
      ty = ev.touches[0].clientY - dragY;
      applyTransform();
    }
  }, {passive: false});

  // 鼠标滚轮缩放
  stage.addEventListener('wheel', ev => {
    ev.preventDefault();
    const delta = ev.deltaY < 0 ? 0.25 : -0.25;
    scale = Math.max(1, Math.min(3.5, scale + delta));
    if (scale <= 1.02) { scale = 1; tx = 0; ty = 0; }
    applyTransform();
  }, {passive: false});

  show(idx);
}
