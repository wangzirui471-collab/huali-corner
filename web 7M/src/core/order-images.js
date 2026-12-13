import { state } from './state.js';

// 下架后的订单快照需要登录，仅对本站媒体请求附带凭据。
export function bindOrderImages(){
  const token = state.token;
  async function load(img){
    const path = img.dataset.orderPhoto;
    if(!/^\/media\/[a-f0-9]{32}$/.test(path) || !state.config?.platform_pro){
      if(path) img.src = path;
      return;
    }
    try {
      const res = await fetch(path+'?size=thumb',{headers:{Authorization:'Bearer '+token},cache:'no-store'});
      if(!res.ok) throw Error();
      const blob = await res.blob();
      if(!img.isConnected || token!==state.token) return;
      const url = URL.createObjectURL(blob);
      img.onload = img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    } catch { img.alt = '暂无图片'; }
  }
  const images = document.querySelectorAll('[data-order-photo]');
  if(!images.length) return;
  if(!window.IntersectionObserver) return images.forEach(load);
  const observer = new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting){
      observer.unobserve(entry.target);
      load(entry.target);
    }
  },{rootMargin:'200px'});
  images.forEach(img=>observer.observe(img));
}
