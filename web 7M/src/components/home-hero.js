'use strict';

import { e } from '../core/dom.js';
import {bindCampusExperiences, experienceButton, tradePhoto} from './campus-experiences.js';
import {campusAdArt, campusSideArt, mountCampusAds} from './campus-ads.js';

const SLIDE_INTERVAL_MS = 2500;

// 模块地址也支持公开演示部署在子目录，图片都从站点自身加载。
const coverURLs = {
  gate: new URL('../../assets/home-mint/campus-hd/campus-gate.jpg', import.meta.url).href,
  books: new URL('../../assets/home-mint/campus-hd/library-shelves.jpg', import.meta.url).href,
  dorm: new URL('../../assets/home-mint/campus-hd/dorm-room.jpg', import.meta.url).href,
  swap: new URL('../../assets/home-mint/market-share.webp', import.meta.url).href
};

// 快捷卡用用户提供的高清校园照片，轮播主视觉独立保留。
const sidePhotos = {
  books: new URL('../../assets/home-mint/campus-hd/reading-room.jpg', import.meta.url).href,
  free: new URL('../../assets/home-mint/campus-hd/shaded-garden.jpg', import.meta.url).href,
};

// 轮播标题用可缩放的页面文字。
export const heroSlides = [
  {
    eyebrow:'广州校区 · 校门', title:'好物，从华立出发', description:'把闲置留在校园，交给刚好需要的同学。',
    cta:'发布我的闲置', go:'publish', art:'gate', tab:'校园'
  },
  {
    eyebrow:'二手好物 · 教材接力', title:'下一本，就在校园', description:'教材和笔记接着用，版次和成色可以当面看。',
    cta:'逛二手教材', go:'home/books', art:'books', tab:'教材'
  },
  {
    eyebrow:'宿舍生活 · 桌边好物', title:'给日常添一点光', description:'台灯、收纳和桌边小物，让校园生活更舒服。',
    cta:'逛宿舍生活', go:'home/living', art:'dorm', tab:'宿舍'
  },
  {
    eyebrow:'好物循环 · 校园求购', title:'想找的，让同学知道', description:'说清想要的物品和预算，让同学带着好物来找你。',
    cta:'去校园求购', go:'forum/wants', art:'swap', tab:'求购'
  }
].map(slide => ({ ...slide, image: slide.art === 'swap' ? tradePhoto : coverURLs[slide.art] }));

/** 首张照片和全部专题随首页渲染，切换只改变各专题的可见性。 */
export function homeHero(){
  const total = heroSlides.length;
  return `<section class="home-hero mint-hero" aria-label="校园闲置专题">
    <div class="mint-opening"><div><small>广州校区 · 同校闲置</small><h1>在校园，发现好物</h1></div><p>同学们刚刚上架的好物，慢慢逛。</p></div>
    <div class="mint-topics">
      <section class="mint-carousel" data-mint-carousel aria-label="校园专题" aria-roledescription="轮播">
        <div class="mint-carousel-stage" aria-live="off">
          ${heroSlides.map((slide, index) => `<div class="mint-slide" data-art="${slide.art}"${index ? ` data-campus-ad="${slide.art}"` : ''} role="group" aria-roledescription="专题"
              aria-label="${index + 1} / ${total}，${e(slide.tab)}"${index ? ' hidden' : ''}>
            <div class="mint-slide-photo" aria-hidden="true"><img class="mint-cover" src="${e(slide.image)}" alt="" decoding="async"${index ? '' : ' fetchpriority="high"'}></div>
            ${campusAdArt(slide.art, slide.image)}
            <div class="mint-slide-copy"><small>${e(slide.eyebrow)}</small><h2>${e(slide.title)}</h2><p>${e(slide.description)}</p>
              <div class="campus-hero-actions"><button type="button" class="mint-topic-link" data-go="${slide.go}">${e(slide.cta)} <span aria-hidden="true">↗</span></button>${experienceButton(index ? slide.art : 'tour')}</div>
            </div>
          </div>`).join('')}
        </div>
        <div class="mint-carousel-controls" role="group" aria-label="切换校园专题">
          <button type="button" class="mint-carousel-arrow" data-slide-step="-1" aria-label="上一张"><span aria-hidden="true">‹</span></button>
          <button type="button" class="mint-carousel-arrow" data-slide-step="1" aria-label="下一张"><span aria-hidden="true">›</span></button>
          <button type="button" class="mint-carousel-playback" data-slide-playback aria-label="播放轮播" hidden>播放</button>
        </div>
      </section>
      <div class="mint-side">
        <button type="button" data-go="home/books" data-art="books" data-campus-side-ad>${campusSideArt(sidePhotos.books)}<strong>二手教材</strong><span>下一本，就在校园 →</span></button>
        <button type="button" data-go="home/free" data-art="swap" data-campus-side-ad>${campusSideArt(sidePhotos.free)}<strong>免费好物</strong><span>把闲置传给同学 →</span></button>
      </div>
    </div>
  </section>`;
}

/** 绑定专题切换与自动播放。 */
export function mountHomeHero(root){
  const carousel = root.querySelector('[data-mint-carousel]');
  if (!carousel) return;
  bindCampusExperiences(carousel);
  mountCampusAds(root);
  const stage = carousel.querySelector('.mint-carousel-stage');
  const slides = [...carousel.querySelectorAll('.mint-slide')];
  const playback = carousel.querySelector('[data-slide-playback]');
  let current = 0;
  let rotating = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let hovering = false;
  let timer;

  /** 显示目标专题。 */
  function show(index){
    const next = (index + slides.length) % slides.length;
    if (current === next) return;
    slides[next].hidden = false;
    slides[current].hidden = true;
    current = next;
  }

  function restartRotation() {
    clearTimeout(timer);
    if (!rotating || hovering) return;
    timer = setTimeout(() => {
      if (!carousel.isConnected) return;
      if (!document.hidden && !slides[current].contains(document.activeElement) && !carousel.querySelector('dialog[open]')) {
        show(current + 1);
      }
      restartRotation();
    }, SLIDE_INTERVAL_MS);
  }

  function updatePlayback() {
    playback.textContent = rotating ? '暂停' : '播放';
    playback.setAttribute('aria-label', `${playback.textContent}轮播`);
    stage.setAttribute('aria-live', rotating ? 'off' : 'polite');
    restartRotation();
  }

  playback.hidden = !rotating;
  updatePlayback();
  playback.addEventListener('click', () => {
    rotating = !rotating;
    updatePlayback();
  });
  carousel.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse') return;
    hovering = true;
    restartRotation();
  });
  carousel.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse') return;
    hovering = false;
    restartRotation();
  });

  // 鼠标和触屏共用原生按钮，键盘在控制区也可用左右方向键。
  carousel.addEventListener('click', event => {
    const step = event.target.closest('[data-slide-step]');
    if (!step) return;
    show(current + Number(step.dataset.slideStep));
    restartRotation();
  });
  carousel.querySelector('.mint-carousel-controls').addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(current + (event.key === 'ArrowLeft' ? -1 : 1));
    restartRotation();
  });
}
