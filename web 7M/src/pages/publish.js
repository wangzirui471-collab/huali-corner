'use strict';
// 页面层 · 发布闲置（单页五段式 + 实时预览）
import { $ } from '../core/dom.js';
import { state } from '../core/state.js';
import { shell, heading } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { card } from '../components/product-card.js';
import { icon } from '../core/dom.js';
import { needLogin } from '../auth/login.js';

export async function publish(){if(!needLogin())return;const buildings=state.config.buildings||[];
const cats=[['books','二手书','教材与课外书','book'],['living','宿舍生活','桌椅台灯收纳','home'],['sports','运动闲置','球拍与装备','ball'],['electronics','电子产品','耳机键盘数码','device']];
const previewSeed={id:0,title:'你的标题会出现在这里',category:'books',price:0,delivery_fee:0,delivery:'pickup',region:'公共交付区域',status:'available',photos:[{url:'/assets/item0.svg'}],nickname:state.me.nickname,seller_id:state.me.id,simulation:false,favorited:false,condition:'正常使用痕迹',edition:'版次'};
shell(`${heading('发布闲置','给闲置一个新去处','一次填一项，不用一次就想完美。发布后可以随时下架。')}<div class="publish-layout"><form id="publish-form" class="publish-form"><section class="panel publish-step"><div class="step-head"><span class="step-number">01</span><div><h2>这是什么</h2><p>先选分类，再写清楚它的情况</p></div></div><div class="cat-picker">${cats.map(([v,t,s,ic])=>`<label class="cat-option"><input type="radio" name="category" value="${v}"${v==='books'?' checked':''}><span class="cat-ico">${icon(ic)}</span><b>${t}</b><small>${s}</small></label>`).join('')}</div><label class="field"><span>商品标题 *</span><input name="title" type="text" required maxlength="80" placeholder="如：数据结构 第二版，有少量笔记"></label><label class="field"><span>商品介绍 *</span><textarea name="description" required maxlength="3000" placeholder="使用情况、缺陷，以及想告诉下一个主人的话…"></textarea><button type="button" class="ai-assist" data-action="ai-describe">✨ AI 帮我写</button></label></section><section class="panel publish-step"><div class="step-head"><span class="step-number">02</span><div><h2>实拍三张</h2><p>正面、侧面、顶部各一张，重复图片不计数</p></div></div><div class="photo-inputs">${[['front','正面','封面 / 主视图'],['side','侧面','书脊 / 侧边'],['top','顶部','书页顶 / 底部']].map(([a,t,h])=>`<label class="upload-slot"><span>${icon('camera')}</span><b>${t} *</b><small>${h}</small><input type="file" name="${a}" accept="image/jpeg,image/png,image/webp" required><div class="upload-preview"></div></label>`).join('')}</div><label class="field"><span>内页 / 缺陷补图（可选，最多 6 张）</span><input type="file" name="extra" multiple accept="image/jpeg,image/png,image/webp"><small>不强制额外拍摄；未提供时买家可在交付时检查。单张不超过 5MB。</small></label></section><section class="panel publish-step"><div class="step-head"><span class="step-number">03</span><div><h2>价格与成色</h2><p>定价由你判断，填 0 表示免费送</p></div></div><div class="form-grid"><label class="field"><span>售价（元）*</span><div class="input-affix"><i>¥</i><input name="price" type="number" required min="0" max="10000" step="0.01" placeholder="0"></div><button type="button" class="ai-assist" data-action="ai-price">✨ AI 估价</button><small class="ai-price-hint" id="ai-price-hint" hidden></small></label><label class="field"><span>原购买价（可不填）</span><div class="input-affix"><i>¥</i><input name="original_price" type="number" min="0" max="10000" step="0.01" placeholder="填了会显示折扣"></div></label>${field('购买时间（可不填）','bought','month')}${selectField('成色','condition',['正常使用痕迹','近乎全新','明显磨损，已说明'])}</div></section><section class="panel publish-step" data-book-step><div class="step-head"><span class="step-number">04</span><div><h2>二手书信息</h2><p>仅二手书需要填写，一本一条以免混淆版本</p></div></div><div class="form-grid">${selectField('版次','edition',['版本待确认','第一版','第二版','第三版','第七版','第八版','其他版本，见介绍'])}${field('出版社','publisher','text','','placeholder="不确定可填待确认"')}${field('作者／编者（可选）','author')}${field('ISBN（可选）','isbn')}${selectField('笔记情况','notes',['无笔记','少量笔记','大量笔记','未核对，交付时检查'])}${selectField('缺页情况','missing',['无缺页','有缺页，见介绍','未核对，交付时检查'])}${selectField('附件情况','accessories',['无附件','附件齐全','附件缺失，见介绍','未核对，交付时检查'])}${field('适用专业／课程（可选）','course')}</div></section><section class="panel publish-step"><div class="step-head"><span class="step-number" data-step-handover>05</span><div><h2>在哪里交接</h2><p>只写校园公共区域，不要写宿舍门牌</p></div></div><div class="form-grid">${selectField('交付方式','delivery',[['both','自提 / 卖家送货均可'],['pickup','仅自提'],['delivery','仅卖家送货']])}${selectField('公共交付区域','building',buildings)}<label class="field"><span>送货费（元）</span><div class="input-affix"><i>¥</i><input name="delivery_fee" type="number" value="2" min="0" max="10000" step="0.01"></div></label>${field('公共碰面点说明','point','text','楼下入口','required maxlength="40"')}</div><p class="muted">同卖家多件合并交付只收一次送货费，按其中最高的一件计算。订单内价格固定，不支持订单外补款。</p></section><div class="submit-row sticky-submit"><span>当前信誉 <b>${state.me.score}/100</b> · 低于 60 分暂停发布</span><button class="btn primary lg" type="submit">确认发布 ${icon('arrow')}</button></div></form><aside class="publish-preview"><div class="preview-inner"><span class="eyebrow">实时预览</span><h3>别人的第一眼</h3><div id="publish-preview">${card(previewSeed)}</div><ul class="preview-tips"><li>${icon('check')}标题写清版次与成色，比只写书名好卖</li><li>${icon('check')}三张实拍比一段长描述更有说服力</li><li>${icon('check')}发布后可以随时下架、改价或重新上架</li></ul></div></aside></div>`,'publish');
 const form=$('#publish-form');
 const bookStep=form?.querySelector('[data-book-step]');
 const handoverNum=form?.querySelector('[data-step-handover]');
 const syncCategoryFields=()=>{
  if(!form)return;
  const cat=new FormData(form).get('category')||'books';
  const isBook=cat==='books';
  if(bookStep)bookStep.hidden=!isBook;
  if(handoverNum)handoverNum.textContent=isBook?'05':'04';
 };
 const updatePreview=()=>{
  const box=$('#publish-preview');if(!box||!form)return;
  const fd=new FormData(form);const cat=fd.get('category')||'books';
  const seed={...previewSeed,title:fd.get('title')||previewSeed.title,category:cat,price:Math.round(Number(fd.get('price')||0)*100),original_price:Math.round(Number(fd.get('original_price')||0)*100),delivery:fd.get('delivery')||'pickup',delivery_fee:Math.round(Number(fd.get('delivery_fee')||0)*100),condition:fd.get('condition')||previewSeed.condition,edition:cat==='books'?(fd.get('edition')||'版次'):'',region:(fd.get('building')||'')+' · '+(fd.get('point')||'')};
  box.innerHTML=card(seed);
 };
 syncCategoryFields();
 form?.addEventListener('input',updatePreview);
 form?.addEventListener('change',()=>{syncCategoryFields();updatePreview();});}
