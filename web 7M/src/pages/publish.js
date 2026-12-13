'use strict';
// 页面层 · 发布闲置（单页五段式 + 实时预览）
import { $, e, icon, toast } from '../core/dom.js';
import { state } from '../core/state.js';
import { shell, heading } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { card } from '../components/product-card.js';
import { needLogin } from '../auth/login.js';
import { compressImage } from '../core/image-compress.js';
import { detectPrivacyRisk } from '../components/privacy-policy.js';

const DRAFT_FIELDS = [
  'category', 'title', 'description', 'price', 'original_price', 'bought',
  'condition', 'edition', 'publisher', 'author', 'isbn', 'notes',
  'missing', 'accessories', 'course', 'grade_term', 'bundle_tag', 'bundle_note',
  'swap_enabled', 'swap_want', 'light_mode',
  'campus', 'delivery', 'building', 'point', 'delivery_fee',
];

function draftKey(uid) {
  return 'hc-publish-draft-' + (uid || 'guest');
}

const photoKey = uid => 'hc-draft-photos-' + uid;
const angles = ['front','side','top','extra'];
let revision = 0;

function restorePhotos(form,uid){
  try {
    const saved = JSON.parse(sessionStorage.getItem(photoKey(uid)) || '{}');
    let count = 0;
    for(const name of angles){
      if(!saved[name]?.length) continue;
      const transfer = new DataTransfer();
      for(const encoded of saved[name]){
        const bytes = Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
        transfer.items.add(new File([bytes],name+'.jpg',{type:'image/jpeg'}));
      }
      form.elements.namedItem(name).files=transfer.files;
      count += transfer.files.length;
    }
    return count;
  } catch { return 0; }
}

async function savePhotos(form,uid){
  const current=++revision;
  const status=form.querySelector('[data-photo-status]');
  try {
    sessionStorage.removeItem(photoKey(uid));
    const photos={};
    let count=0, size=0;
    for(const name of angles){
      photos[name]=[];
      for(const file of form.elements.namedItem(name).files){
        if(file.size>20*1024*1024 || ++count>9) throw Error();
        status.textContent='正在暂存实拍图…';
        const compressed=await compressImage(file,{maxWidth:1280,quality:0.84,stripMetadata:true});
        if(current!==revision || state.me?.id!==uid) return;
        size+=compressed.base64.length;
        if(size>3500000 || compressed.file===file) throw Error();
        photos[name].push(compressed.base64);
      }
    }
    if(count) sessionStorage.setItem(photoKey(uid),JSON.stringify(photos));
    status.textContent=count ? `本标签页已暂存 ${count} 张实拍图，关闭标签页后清除。` : '';
  } catch {
    if(current===revision) status.textContent='图片暂存失败，离开页面后需重新选图。仍可直接发布。';
  }
}

function lastWechatKey(uid) {
  return 'hc-last-wechat-' + (uid || 'guest');
}

function readPublishDraft(uid) {
  try {
    const raw = localStorage.getItem(draftKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function readLastWechat(uid) {
  try {
    return String(localStorage.getItem(lastWechatKey(uid)) || '').trim();
  } catch {
    return '';
  }
}

export function rememberLastWechat(uid, value) {
  try {
    const clean = String(value || '').trim();
    if (clean) localStorage.setItem(lastWechatKey(uid), clean);
    else localStorage.removeItem(lastWechatKey(uid));
  } catch {}
}

export function clearPublishDraft(uid) {
  try {
    revision++;
    localStorage.removeItem(draftKey(uid));
    sessionStorage.removeItem(photoKey(uid));
  } catch {}
}

function hasMeaningfulDraft(data) {
  if (!data) return false;
  const nonEmptyKeys = ['title', 'description', 'price', 'original_price', 'bought', 'publisher', 'author', 'isbn', 'course', 'contact_wechat'];
  if (nonEmptyKeys.some(k => String(data[k] || '').trim() !== '')) return true;
  if (data.category && data.category !== 'books') return true;
  if (data.point && data.point !== '楼下入口') return true;
  return false;
}

export async function publish(){if(!needLogin())return;const buildings=state.config.buildings||[];
const uid=state.me?.id;
const draft=readPublishDraft(uid);
const draftData=draft?.data||null;
const lastWechat=readLastWechat(uid);
const showDraftBanner=hasMeaningfulDraft(draftData);
const savedHint=draft?.savedAt?`（${new Date(draft.savedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}暂存）`:'';
const cats=[['books','二手书','教材与课外书','book'],['living','宿舍生活','桌椅台灯收纳','home'],['sports','运动闲置','球拍与装备','ball'],['electronics','电子产品','耳机键盘数码','device']];
const previewSeed={id:0,title:'你的标题会出现在这里',category:'books',price:0,delivery_fee:0,delivery:'pickup',region:'公共交付区域',status:'available',photos:[{url:'/assets/item0.svg'}],nickname:state.me.nickname,seller_id:state.me.id,simulation:false,favorited:false,condition:'正常使用痕迹',edition:'版次'};
shell(`${heading('发布闲置','给闲置一个新去处','一次填一项，不用一次就想完美。发布后可以随时下架。')}${showDraftBanner?`<div class="draft-banner" id="publish-draft-banner"><span>📝 已恢复上次未发布的草稿${e(savedHint)}</span><button type="button" class="btn sm ghost" data-action="clear-draft">清空草稿</button></div>`:''}<div class="publish-layout"><form id="publish-form" class="publish-form"><section class="panel publish-step"><div class="step-head"><span class="step-number">01</span><div><h2>这是什么</h2><p>先选分类，再写清楚它的情况</p></div></div><div class="cat-picker">${cats.map(([v,t,s,ic])=>`<label class="cat-option"><input type="radio" name="category" value="${v}"${v==='books'?' checked':''}><span class="cat-ico">${icon(ic)}</span><b>${t}</b><small>${s}</small></label>`).join('')}</div><label class="field"><span>商品标题 *</span><input name="title" type="text" required maxlength="80" placeholder="如：数据结构 第二版，有少量笔记"></label><label class="field"><span>商品介绍 *</span><textarea name="description" required maxlength="3000" placeholder="使用情况、缺陷，以及想告诉下一个主人的话…"></textarea><button type="button" class="ai-assist" data-action="ai-describe">✨ AI 帮我写</button></label></section><section class="panel publish-step"><div class="step-head"><span class="step-number">02</span><div><h2>商品实拍图</h2><p>支持手机原图自动压缩；补齐正/侧/顶三图自动获「多图实拍」标识</p></div></div><label class="bundle-check light-photo-toggle"><input type="checkbox" name="light_mode" value="1"><span>轻量发布模式（小物件仅上传 1 张清晰正面图即可发布）</span></label><div class="photo-inputs">${[['front','正面','封面 / 主视图',true],['side','侧面','书脊 / 侧边（轻量可不传）',false],['top','顶部','书页顶 / 底部（轻量可不传）',false]].map(([a,t,h,req])=>`<label class="upload-slot"><span>${icon('camera')}</span><b>${t}${req?' *':''}</b><small>${h}</small><input type="file" name="${a}" accept="image/jpeg,image/png,image/webp"${req?' required':' data-optional-in-light="1" required'}><div class="upload-preview"></div></label>`).join('')}</div><label class="field"><span>内页 / 缺陷补图（可选，最多 6 张）</span><input type="file" name="extra" multiple accept="image/jpeg,image/png,image/webp"><small>选图时自动压缩至 1280px 以内，避免手机大原图上传超时。</small></label><div class="form-grid media-clip-grid"><label class="field"><span>🎬 实拍验货短视频（选填，15秒内 / 12MB内）</span><input type="file" name="video_file" accept="video/mp4,video/webm"><small>电子产品/风扇/耳机拍几秒开机试音视频，成交率翻倍。</small></label><label class="field"><span>🎙️ 卖家语音介绍（选填，MP3 / WebM）</span><input type="file" name="voice_file" accept="audio/mpeg,audio/webm,audio/mp4"><small>用语音说说成色、使用感受或方便交接的时间。</small></label></div><div class="smart-photo-bar"><input type="text" id="photo-recognize-hint" maxlength="40" placeholder="可选：写一句物品名（如 高数教材、台灯、无线鼠标）"><button type="button" class="btn secondary sm" data-action="ai-recognize-photo">✨ 拍图体检与两档估价</button></div><div class="smart-inspect-box" id="smart-inspect-box" hidden></div></section><section class="panel publish-step"><div class="step-head"><span class="step-number">03</span><div><h2>价格与成色</h2><p>定价由你判断，填 0 表示免费送</p></div></div><div class="form-grid"><label class="field"><span>售价（元）*</span><div class="input-affix"><i>¥</i><input name="price" type="number" required min="0" max="10000" step="0.01" placeholder="0"></div><button type="button" class="ai-assist" data-action="ai-price">✨ AI 估价</button><small class="ai-price-hint" id="ai-price-hint" hidden></small></label><label class="field"><span>原购买价（可不填）</span><div class="input-affix"><i>¥</i><input name="original_price" type="number" min="0" max="10000" step="0.01" placeholder="填了会显示折扣"></div></label>${field('购买时间（可不填）','bought','month')}${selectField('成色','condition',['正常使用痕迹','近乎全新','明显磨损，已说明'])}</div><div class="bundle-box"><label class="bundle-check"><input type="checkbox" name="bundle_tag" value="1"><span>加入「毕业清仓 / 多件打包特惠」标签，方便同学一起带走</span></label><label class="field"><span>打包优惠说明（选填）</span><input name="bundle_note" type="text" maxlength="80" placeholder="例如：宿舍清仓，和我主页其他闲置一起带走立减 5 元"></label><label class="bundle-check"><input type="checkbox" name="swap_enabled" value="1"><span>支持「校园以物换物 / 以书换书」（零现金也能换）</span></label><label class="field"><span>想换什么（选填）</span><input name="swap_want" type="text" maxlength="60" placeholder="例如：想换大二下教材、羽毛球拍或台灯"></label></div></section><section class="panel publish-step" data-book-step><div class="step-head"><span class="step-number">04</span><div><h2>二手书信息</h2><p>支持扫书背条形码 3 秒自动填书名、出版社、版次与本校二手均价</p></div><div class="listing-head-btns"><button type="button" class="btn primary sm" data-action="isbn-lookup">📷 扫书背条形码 / 输书号秒填</button><button type="button" class="btn secondary sm" data-action="fill-textbook-bundle">套用整套教材模板</button></div></div><div class="form-grid">${selectField('适用学期（方便学弟学妹按学期找书）','grade_term',['','大一上','大一下','大二上','大二下','大三上','大三下','大四/毕业','考研/考公','通用'])}${selectField('版次','edition',['版本待确认','第一版','第二版','第三版','第七版','第八版','其他版本，见介绍'])}${field('出版社','publisher','text','','placeholder="不确定可填待确认"')}${field('作者／编者（可选）','author')}${field('ISBN（可选）','isbn')}${selectField('笔记情况','notes',['无笔记','少量笔记','大量笔记','未核对，交付时检查'])}${selectField('缺页情况','missing',['无缺页','有缺页，见介绍','未核对，交付时检查'])}${selectField('附件情况','accessories',['无附件','附件齐全','附件缺失，见介绍','未核对，交付时检查'])}${field('适用专业／课程（可选）','course')}</div></section><section class="panel publish-step"><div class="step-head"><span class="step-number" data-step-handover>05</span><div><h2>在哪里交接</h2><p>只写校园公共区域，不要写宿舍门牌</p></div></div><div class="form-grid">${selectField('所属校区 / 联盟','campus',[['gz-huali','广州华立学院 · 广州校区'],['jm-huali','广州华立学院 · 江门校区'],['zc-union','增城高教园跨校流转']])}${selectField('交付方式','delivery',[['both','自提 / 卖家送货均可'],['pickup','仅自提'],['delivery','仅卖家送货']])}${selectField('公共交付区域','building',buildings)}<label class="field"><span>送货费（元）</span><div class="input-affix"><i>¥</i><input name="delivery_fee" type="number" value="2" min="0" max="10000" step="0.01"></div></label>${field('公共碰面点说明','point','text','楼下入口','required maxlength="40"')}<div class="safe-spot-row"><span class="quick-label">推荐安全交接点</span>${['图书馆正门口（人流高·推荐）','本科综合楼一楼大厅','一饭 / 二饭正门广场','宿舍楼下宿管大厅'].map(sp=>`<button type="button" class="quick-pill" data-action="pick-safe-spot" data-target="point" data-value="${e(sp)}">${e(sp)}</button>`).join('')}</div><label class="field"><span>交易微信号（选填，不公开展示）</span><input name="contact_wechat" type="text" maxlength="40" placeholder="买家登录后点「想要」才能解锁查看"><small>仅已登录的用户可申请查看。</small></label><label class="batch-pick"><input type="checkbox" name="remember_wechat"${lastWechat?' checked':''}>在本机记住微信号</label></div><p class="muted">同卖家多件合并交付只收一次送货费，按其中最高的一件计算。订单内价格固定，不支持订单外补款。</p></section><div class="submit-row sticky-submit"><span>当前信誉 <b>${state.me.score}/100</b> · <small data-photo-status aria-live="polite">实拍图仅在本标签页暂存，视频和语音需重新选择。</small> <small id="publish-draft-status">填写内容会自动暂存草稿</small></span><button class="btn primary lg" type="submit">确认发布 ${icon('arrow')}</button></div><div class="privacy-warn-tip" id="publish-privacy-warn" role="alert" hidden></div></form><aside class="publish-preview"><div class="preview-inner"><span class="eyebrow">实时预览</span><h3>别人的第一眼</h3><div id="publish-preview">${card(previewSeed)}</div><ul class="preview-tips"><li>${icon('check')}标题写清版次与成色，比只写书名好卖</li><li>${icon('check')}三张实拍比一段长描述更有说服力</li><li>${icon('check')}发布后可随时在「我发布的」一键擦亮或标记已出</li></ul></div></aside></div>`,'publish');
 const form=$('#publish-form');
 if(form){
  const campus=form.elements.namedItem('campus');
  if(campus && ['gz-huali','jm-huali','zc-union'].includes(state.campus)) campus.value=state.campus;
  if(draftData){
   if(draftData.category){
    const safeCat=typeof CSS!=='undefined'&&CSS.escape?CSS.escape(String(draftData.category)):String(draftData.category).replace(/["\\]/g,'');
    const r=form.querySelector(`input[name="category"][value="${safeCat}"]`);
    if(r)r.checked=true;
   }
   for(const k of DRAFT_FIELDS){
    if(k==='category'||draftData[k]===undefined||draftData[k]===null)continue;
    const el=form.elements.namedItem(k);
    if(!el||el.type==='file')continue;
    if(el.type==='checkbox')el.checked=Boolean(draftData[k]&&draftData[k]!=='0'&&draftData[k]!=='false');
    else el.value=String(draftData[k]);
   }
  }
  const wxEl=form.elements.namedItem('contact_wechat');
  if(wxEl&&!String(wxEl.value||'').trim()&&lastWechat){
   wxEl.value=lastWechat;
  }
 }
 const bookStep=form?.querySelector('[data-book-step]');
 const handoverNum=form?.querySelector('[data-step-handover]');
 const syncCategoryFields=()=>{
  if(!form)return;
  const cat=new FormData(form).get('category')||'books';
  const isBook=cat==='books';
  if(bookStep)bookStep.hidden=!isBook;
  if(handoverNum)handoverNum.textContent=isBook?'05':'04';
  const light=Boolean(form.elements.namedItem('light_mode')?.checked);
  form.querySelectorAll('[data-optional-in-light]').forEach(inp=>{inp.required=!light;});
 };
 const photoCount=form ? restorePhotos(form,uid) : 0;
 if(photoCount)form.querySelector('[data-photo-status]').textContent=`已恢复 ${photoCount} 张实拍图，请核对后发布。`;
 let frontPreviewUrl = '';
 const refreshFront=()=>{
   if(frontPreviewUrl){
     URL.revokeObjectURL(frontPreviewUrl);
     state.mediaURLs.delete(frontPreviewUrl);
   }
   const file=form?.elements.namedItem('front')?.files?.[0];
   frontPreviewUrl=file?URL.createObjectURL(file):'';
   if(frontPreviewUrl)state.mediaURLs.add(frontPreviewUrl);
 };
 refreshFront();
 const updatePreview=()=>{
  const box=$('#publish-preview');if(!box||!form)return;
  const fd=new FormData(form);const cat=fd.get('category')||'books';
  const seed={...previewSeed,photos:[{url:frontPreviewUrl||'/assets/item0.svg'}],title:fd.get('title')||previewSeed.title,category:cat,price:Math.round(Number(fd.get('price')||0)*100),original_price:Math.round(Number(fd.get('original_price')||0)*100),delivery:fd.get('delivery')||'pickup',delivery_fee:Math.round(Number(fd.get('delivery_fee')||0)*100),condition:fd.get('condition')||previewSeed.condition,edition:cat==='books'?(fd.get('edition')||'版次'):'',region:(fd.get('building')||'')+' · '+(fd.get('point')||'')};
  box.innerHTML=card(seed);
 };
 let previewTimer=null;
 const schedulePreview=()=>{
  clearTimeout(previewTimer);
  previewTimer=setTimeout(updatePreview, 100);
 };
 const checkPrivacyFields=()=>{
  const warnBox=$('#publish-privacy-warn');
  if(!warnBox||!form)return;
  const fd=new FormData(form);
  const risk=detectPrivacyRisk(`${fd.get('title')||''} ${fd.get('description')||''} ${fd.get('point')||''}`);
  if(risk){warnBox.textContent='⚠️ '+risk;warnBox.hidden=false;}
  else{warnBox.textContent='';warnBox.hidden=true;}
 };
 let draftTimer=null;
 const persistDraft=()=>{
  if(!form)return;
  clearTimeout(draftTimer);
  draftTimer=setTimeout(()=>{
   if(!form.isConnected || state.me?.id!==uid)return;
   try{
    const fd=new FormData(form);
    const data={};
    for(const k of DRAFT_FIELDS)data[k]=String(fd.get(k)??'');
    localStorage.setItem(draftKey(uid),JSON.stringify({data,savedAt:Date.now()}));
    const st=$('#publish-draft-status');
    if(st)st.textContent='已于 '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})+' 自动暂存';
   }catch{}
  },180);
 };
 syncCategoryFields();
 updatePreview();
 checkPrivacyFields();
 form?.addEventListener('reset',()=>{
   clearTimeout(draftTimer);
   clearTimeout(previewTimer);
   queueMicrotask(()=>{
     refreshFront();syncCategoryFields();updatePreview();checkPrivacyFields();
     form.querySelector('[data-photo-status]').textContent='';
     $('#publish-draft-status').textContent='填写内容会自动暂存草稿';
   });
 });
 form?.addEventListener('input',ev=>{if(ev.target?.type==='file')return;schedulePreview();persistDraft();checkPrivacyFields();});
 form?.addEventListener('change',ev=>{
  if(ev.target?.name==='remember_wechat'&&!ev.target.checked)rememberLastWechat(uid,'');
  if(ev.target?.type==='file'){
   if(angles.includes(ev.target.name)){
     refreshFront();
     updatePreview();
     savePhotos(form,uid);
     persistDraft();
   }
   return;
  }
  syncCategoryFields();updatePreview();persistDraft();checkPrivacyFields();
 });}
