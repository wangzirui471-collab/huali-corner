'use strict';

import { e } from '../core/dom.js';
import {bindCampusExperiences, experienceButton} from './campus-experiences.js';
import {campusAdArt, campusSideArt, mountCampusAds} from './campus-ads.js';

// 模块地址也支持公开演示部署在子目录，图片都从站点自身加载。
const coverURLs = {
  gate: new URL('../../assets/home-mint/campus-hd/hero-campus-aerial.jpg', import.meta.url).href,
  books: new URL('../../assets/home-mint/campus-hd/hero-library-shelves.jpg', import.meta.url).href,
  dorm: new URL('../../assets/home-mint/campus-hd/hero-lake-reflection.jpg', import.meta.url).href,
  swap: new URL('../../assets/home-mint/campus-hd/hero-sports-hall.jpg', import.meta.url).href
};

// 快捷卡用轻量高清缩略图，兼顾清晰度与首屏速度，轮播主视觉独立保留。
const sidePhotos = {
  books: new URL('../../assets/home-mint/campus-hd/reading-room-card.webp', import.meta.url).href,
  free: new URL('../../assets/home-mint/campus-hd/shaded-garden-card.webp', import.meta.url).href,
};

// 轮播标题用可缩放的页面文字。
export const heroSlides = [
  {
    eyebrow:'广州校区 · 校门', title:'好物，从转角出发', description:'把闲置留在校园，交给刚好需要的同学。',
    cta:'发布我的闲置', go:'publish', art:'gate', tab:'校园'
  },
  {
    eyebrow:'二手好物 · 教材接力', title:'下一本，就在校园', description:'教材和笔记接着用，版次和成色可以当面看。',
    cta:'逛二手教材', go:'home/books', art:'books', tab:'教材'
  },
  {
    eyebrow:'校园生活 · 桌边好物', title:'给日常添一点光', description:'台灯、收纳和桌边小物，让校园生活更舒服。',
    cta:'逛宿舍生活', go:'home/living', art:'dorm', tab:'生活'
  },
  {
    eyebrow:'好物循环 · 校园求购', title:'想找的，让同学知道', description:'说清想要的物品和预算，让同学带着好物来找你。',
    cta:'去校园求购', go:'forum/wants', art:'swap', tab:'求购'
  }
].map(slide => ({ ...slide, image: coverURLs[slide.art] }));

/** 首张照片和全部专题随首页渲染，切换只改变各专题的可见性；外层封装深空极光 3D 剧场。 */
export function homeHero(options = {}){
  const total = heroSlides.length;
  const nightEnabled = options.nightEnabled !== false;
  const nightSlogan = String(options.nightSlogan || '').trim() || '同学们刚刚上架的闲置正在星光下流转——滑过牵起星空，或者直接爆开今晚盲袋。';
  return `<section class="home-hero mint-hero theater-hero" aria-label="校园闲置专题">
    <canvas class="theater-sky" aria-hidden="true"></canvas>
    <canvas class="theater-burst" aria-hidden="true"></canvas>
    <div class="theater-aurora" aria-hidden="true"><span></span><span></span><span></span></div>
    <div class="theater-top">
      <div class="theater-copy">
        <div class="theater-kicker"><i></i> 广州校区 · 同校好物奇境</div>
        <h1>把校园好物，玩出新花样</h1>
        <p class="theater-sub">${e(nightSlogan)}</p>
        <div class="theater-actions">
          <button type="button" class="theater-cta-primary" data-theater-burst aria-expanded="false">爆开今晚盲袋 ✦</button>
          ${nightEnabled ? `<span class="night-entry-banner"><a class="theater-cta-night" href="/assets/night-market/index.html">全屏星空夜市 ↗</a></span>` : ''}
        </div>
      </div>
      <aside class="theater-widget" aria-label="剧场玩法提示">
        <span class="theater-widget-badge">✦ 深邃星空互动</span>
        <strong>切换深邃星空可体验星轨连线与高速划过自然回轨</strong>
        <p>纯净白天默认素雅通透；点击左侧盲袋按钮，当场抽出全校真实在售的校园好物。</p>
      </aside>
    </div>
    <div class="theater-loot-tray" hidden>
      <div class="theater-loot-head">
        <span class="theater-loot-status" data-theater-status aria-live="polite">为你随机拆出 4 件校内好物</span>
        <div class="theater-loot-tools">
          <button type="button" class="theater-mini-btn" data-theater-reroll>再爆一袋 ↻</button>
          <button type="button" class="theater-mini-btn ghost" data-theater-close>收起</button>
        </div>
      </div>
      <div class="theater-loot-grid"></div>
    </div>
    <div class="mint-topics theater-stage">
      <section class="mint-carousel" data-mint-carousel tabindex="0" aria-keyshortcuts="ArrowLeft ArrowRight" aria-label="校园专题，可使用左右方向键切换" aria-roledescription="轮播">
        <div class="mint-carousel-stage">
          ${heroSlides.map((slide, index) => `<div class="mint-slide" data-art="${slide.art}" data-campus-ad="${slide.art}" role="group" aria-roledescription="专题"
              aria-label="${index + 1} / ${total}，${e(slide.tab)}"${index ? ' hidden' : ''}>
            <div class="mint-slide-photo" aria-hidden="true"><img class="mint-cover" src="${e(slide.image)}" alt="" decoding="async"${index ? '' : ' fetchpriority="high"'}></div>
            ${campusAdArt(slide.art, slide.image)}
            <div class="mint-slide-copy"><small>${e(slide.eyebrow)}</small><h2>${e(slide.title)}</h2><p>${e(slide.description)}</p>
              <div class="campus-hero-actions"><button type="button" class="mint-topic-link" data-go="${slide.go}">${e(slide.cta)} <span aria-hidden="true">↗</span></button>${experienceButton(index ? slide.art : 'tour')}</div>
            </div>
          </div>`).join('')}
        </div>
      </section>
      <div class="mint-side">
        <button type="button" data-go="home/books" data-art="books" data-campus-side-ad>${campusSideArt(sidePhotos.books)}<strong>二手教材</strong><span>下一本，就在校园 →</span></button>
        <button type="button" data-go="home/free" data-art="swap" data-campus-side-ad>${campusSideArt(sidePhotos.free)}<strong>免费好物</strong><span>把闲置传给同学 →</span></button>
      </div>
    </div>
  </section>`;
}

/** 每 2.5 秒自动切换专题；节点离开文档时监听器与定时器一起释放，不留后台轮询。 */
export function mountHomeHero(root){
  const carousel = root.querySelector('[data-mint-carousel]');
  if (!carousel) return;
  bindCampusExperiences(carousel);
  mountCampusAds(root);
  const slides = [...carousel.querySelectorAll('.mint-slide')];
  let current = 0;

  /** 显示目标专题。 */
  function show(index){
    const next = (index + slides.length) % slides.length;
    if (current === next) return;
    slides[next].hidden = false;
    slides[current].hidden = true;
    current = next;
  }

  // 每 2.5 秒自动切到下一张；悬停或聚焦时暂停，避免准备点击按钮时突然切走。
  let timer = 0;
  let paused = false;
  const reduce = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  function play(){
    if (timer || paused || (reduce && reduce.matches)) return;
    timer = setInterval(() => {
      if (!carousel.isConnected){ clearInterval(timer); timer = 0; return; }
      if (document.hidden) return;
      show(current + 1);
    }, 2500);
  }
  function stop(){
    if (!timer) return;
    clearInterval(timer);
    timer = 0;
  }
  carousel.addEventListener('pointerenter', () => { paused = true; stop(); });
  carousel.addEventListener('pointerleave', () => { paused = false; play(); });
  carousel.addEventListener('focusin', () => { paused = true; stop(); });
  carousel.addEventListener('focusout', event => {
    if (!carousel.contains(event.relatedTarget)) { paused = false; play(); }
  });
  carousel.addEventListener('keydown', event => {
    if (event.target.closest('dialog, input, textarea, select, [contenteditable="true"]')) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(current + (event.key === 'ArrowLeft' ? -1 : 1));
    stop();
    play();
  });
  let touchX = 0, touchY = 0;
  carousel.addEventListener('touchstart', event => {
    const point = event.touches?.[0];
    if (!point) return;
    touchX = point.clientX;
    touchY = point.clientY;
  }, {passive: true});
  carousel.addEventListener('touchend', event => {
    const point = event.changedTouches?.[0];
    if (!point || !touchX) return;
    const dx = point.clientX - touchX;
    const dy = point.clientY - touchY;
    touchX = 0; touchY = 0;
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return;
    show(current + (dx < 0 ? 1 : -1));
    stop();
    play();
  }, {passive: true});
  play();
  // 尊重「减少动态效果」偏好：开启即停、关闭即恢复。
  if (reduce && typeof reduce.addEventListener === 'function'){
    reduce.addEventListener('change', () => { reduce.matches ? stop() : play(); });
  }
}
