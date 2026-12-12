import {campusModelByKey, campusModelPlaces} from './campus-model-data.js';
import {campusPhotos} from './campus-model-media.js';

/** 网页弹窗和独立预览共用楼栋名录及实景面板。 */
export function campusPlacePanelMarkup() {
  return `<section class="campus-place-panel" aria-label="逐栋查找和实景">
    <div class="campus-place-tools"><label>查找楼栋 <input type="search" data-place-query placeholder="例如 L7、五教或图书馆"></label><label>地点名录 <select data-place-list aria-label="地点名录"></select></label></div>
    <div class="campus-place-content" data-place-details hidden>
      <div class="campus-place-heading"><div><p data-place-category></p><h3 data-place-name></h3></div><span data-place-confidence></span></div>
      <p class="campus-place-note" data-place-note></p>
      <figure class="campus-place-photo" data-place-figure hidden>
        <img data-place-image alt=""><figcaption><span data-place-caption></span><a data-place-source class="campus-source" target="_blank" rel="noopener noreferrer" hidden>校方原图集 ↗</a></figcaption>
      </figure>
      <div class="campus-controls campus-place-photos" data-place-controls hidden><button type="button" data-place-step="-1">上一张</button><output data-place-photo-count aria-live="polite"></output><button type="button" data-place-step="1">下一张</button></div>
    </div>
  </section>`;
}

/** 地点可由楼体点击、目录或搜索定位；每张照片都保留对应关系和来源。 */
export function bindCampusPlacePanel(host,{onSelect}) {
  const control=new AbortController(), listener={signal:control.signal};
  const $=key=>host.querySelector(`[data-place-${key}]`);
  const picker=$('list'),query=$('query'),details=$('details'),image=$('image'),source=$('source');
  let current=null, items=[], photoIndex=0;
  const provenance={photo:'校方图集可核对',notice:'校方公示与手绘图',map:'手绘图标注'};
  /** 根据全称、简称和类别实时筛选名录。 */
  function showOptions() {
    const match=query.value.trim().toLocaleLowerCase('zh-CN');
    const choices=campusModelPlaces.filter(p=>[p.name,p.short,p.category].some(x=>x.toLocaleLowerCase('zh-CN').includes(match)));
    picker.replaceChildren(new Option(choices.length?'选择地点（'+choices.length+'）':'没有找到匹配地点',''),...choices.map(p=>new Option(p.name,p.key)));
    if(current&&choices.some(p=>p.key===current.key))picker.value=current.key;
  }
  /** 忠实展示正在看的照片，不把区域图叫作楼栋照片。 */
  function showPhoto() {
    const photo=items[photoIndex];
    $('figure').hidden=!photo;
    $('controls').hidden=items.length<2;
    if(!photo){image.removeAttribute('src');source.removeAttribute('href');return;}
    image.src=photo.url;
    image.alt=photo.caption;
    $('caption').textContent=photo.kind+' · '+photo.caption+(photo.source?'':'（用户提供）');
    source.hidden=!photo.source;
    if(photo.source)source.href=photo.source;
    else source.removeAttribute('href');
    $('photo-count').textContent=`${photoIndex+1} / ${items.length}`;
  }
  /** 点选楼名后刷新详情与照片，从首张开始。 */
  function select(key) {
    const place=campusModelByKey.get(key);
    if(!place)return;
    details.hidden=false;
    if(current?.key===key)return;
    current=place;
    items=campusPhotos(place);
    photoIndex=0;
    $('category').textContent=place.category;
    $('name').textContent=place.name;
    $('confidence').textContent=provenance[place.source];
    $('note').textContent=items.length
      ? (items[0].kind==='区域航拍'?'暂未找到可确认的单栋照片，以下是区域航拍。':'')
      : '暂未找到可核对的照片。';
    $('note').hidden=!$('note').textContent;
    showOptions();
    showPhoto();
  }
  query.addEventListener('input',showOptions,listener);
  query.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||picker.options.length!==2)return;
    e.preventDefault();
    onSelect(picker.options[1].value);
  },listener);
  picker.addEventListener('change',()=>{if(picker.value)onSelect(picker.value);},listener);
  host.querySelectorAll('[data-place-step]').forEach(button=>button.addEventListener('click',()=>{
    photoIndex=(photoIndex+Number(button.dataset.placeStep)+items.length)%items.length;
    showPhoto();
  },listener));
  showOptions();
  return {select,dispose(){control.abort();}};
}
