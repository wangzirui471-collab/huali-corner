import { announcement } from '../pages/operations.js';
import { api, clearListCache } from '../core/http.js';
import { state, statusNames } from '../core/state.js';
import { e, toast } from '../core/dom.js';
import { go, render } from '../core/nav.js';
import { modal, closeModal, confirmDialog, promptDialog } from '../core/shell.js';
import { compressImage } from '../core/image-compress.js';
import { date, money } from '../core/format.js';

async function privateFile(path, type) {
  const token = state.token, epoch = state.renderId;
  const res = await fetch(path, {headers: {Authorization: 'Bearer ' + token}, cache: 'no-store'});
  if (!res.ok || !res.headers.get('content-type')?.startsWith(type)) throw new Error('无法加载文件，请检查登录状态和访问权限');
  const file = await res.blob();
  if (epoch !== state.renderId || token !== state.token) throw new Error('页面或账号已切换');
  return file;
}

async function showReceipts(id) {
  const {receipts = []} = await api('/order?id=' + id);
  modal(`<h2>订单 #${id} 的交易凭证</h2>
    <p class="muted">仅本单买卖双方可见。请遮盖姓名、账号和付款码。上传截图不会改变订单状态。</p>
    ${receipts.map(r => `<figure class="trade-proof">
      <figcaption>${e(r.role)} · ${date(r.created)}<br>${e(r.note)}</figcaption>
      <img alt="${e(r.role)}上传的凭证">
    </figure>`).join('')}
    ${receipts.length < 6 ? `<form id="receipt-form" data-id="${id}">
      <label class="field">凭证图片（已传 ${receipts.length}/6 张）<input name="image" type="file" accept="image/jpeg,image/png,image/webp" required></label>
      <label class="field">备注（选填）<input name="note" maxlength="120"></label>
      <button class="btn primary">上传凭证</button></form>` : '<p>已达到 6 张上限</p>'}`);
  document.querySelectorAll('#overlay .trade-proof img').forEach(async (img, i) => {
    try {
      const url = receipts[i].url;
      if (!/^\/media\/[a-f0-9]{32}$/.test(url)) throw new Error('无效图片');
      const file = await privateFile(url, 'image/webp');
      if (!img.isConnected) return;
      const objectUrl = URL.createObjectURL(file);
      img.onload = img.onerror = () => URL.revokeObjectURL(objectUrl);
      img.src = objectUrl;
    } catch { img.alt = '凭证加载失败，请重新打开订单'; }
  });
}

function selected(name, limit) {
  const ids = [...document.querySelectorAll(`input[name="${name}"]:checked`)]
    .filter(input => input.getClientRects().length).map(input => Number(input.value));
  if (!ids.length || ids.length > limit) throw new Error(`请在当前列表勾选 1 至 ${limit} 件商品`);
  return ids;
}

function batchResult(r,total){
  const summary = `已处理 ${r.affected ?? r.processed}/${total} 件`;
  if(!r.skipped?.length) return toast(summary);
  modal(`<h2>${summary}</h2><p>以下商品未处理</p><ul>${r.skipped.map(item=>
    `<li>商品 #${item.id} · ${e(item.reason)}</li>`).join('')}</ul>`);
}

const LEDGER_KINDS = {
  payment: '模拟支付',
  settlement: '模拟结算',
  refund: '模拟退款',
  settlement_reversal: '结算冲回',
  service_fee: '撮合服务费',
  service_fee_reversal: '服务费冲回'
};

function bulletin(form){
  const values=Object.fromEntries(new FormData(form));
  return {...values,action:'schedule',revision:Number(form.dataset.rev),
    start:values.start?Math.floor(Date.parse(values.start)/1000):0,end:Math.floor(Date.parse(values.end)/1000)};
}

export const clicks = {
  'ops-modal-go': b => {
    const target = b.dataset.target;
    closeModal();
    if (target) go(target);
  },
  'dismiss-bulletin': b=>{
    try{sessionStorage.setItem('dismiss-'+b.dataset.key,'1');}catch{}
    b.closest('.campus-bulletin')?.remove();
  },
  'bulletin-preview': b=>{
    if(b.form.reportValidity()) modal('<h2>首页预览</h2>'+announcement(bulletin(b.form),true));
  },
  'bulletin-revoke': async b=>{
    if(!await confirmDialog('撤回后，新的首页请求将不再显示这条公告。',{danger:true}))return;
    await api('/admin/bulletins',{action:'revoke',id:b.dataset.key,revision:Number(b.dataset.rev)});
    await render(); toast('已撤回公告');
  },
  'ops-refresh': async () => {
    clearListCache();
    await render();
  },
  'admin-order-detail': async (_, id) => {
    const o = await api('/admin/order?id=' + id);
    const itemsHtml = (o.items || []).map(item =>
      `<div class="ops-case"><div class="ops-line"><strong>${e(item.title || '校园商品')}</strong><b>¥${money(item.price || 0)}</b></div><small>${e(item.region || '')}${item.edition ? ' · ' + e(item.edition) : ''}</small></div>`
    ).join('') || '<p class="muted">暂无商品明细</p>';
    const ledgerHtml = (o.ledger || []).map(x =>
      `<div class="ops-line"><span>${e(LEDGER_KINDS[x.kind] || x.kind)}</span><b>¥${money(x.amount || 0)}</b><small>${date(x.created)}</small></div>`
    ).join('') || '<p class="muted">暂无账本流水</p>';
    const notesHtml = (o.notes || []).map(n =>
      `<p class="ops-case"><small>${e(n.author_name || '系统')} · ${date(n.created)}</small><br>${e(n.body)}</p>`
    ).join('') || '<p class="muted">暂无交易双方备注</p>';
    const ticketsHtml = (o.tickets || []).map(t =>
      `<div class="ops-line"><span>工单 #${t.id} · ${e(t.subject || '')}（${e(statusNames[t.status] || t.status)}）</span><button type="button" class="btn secondary sm" data-action="ops-modal-go" data-target="ticket/${t.id}">查看工单</button></div>`
    ).join('') || '<p class="muted">暂无关联工单</p>';
    const eventsHtml = (o.follow?.events || []).map(v =>
      `<p class="ops-case"><small>${date(v.at)} · 管理员 #${v.actor}</small><br>${e(v.text)}</p>`
    ).join('') || '<p class="muted">暂无内部跟进记录</p>';
    modal(`<h2>订单明细 #${o.id}</h2>
      <p class="muted">状态：<b>${e(statusNames[o.status] || o.status)}</b> · 合计 <b>¥${money(o.total)}</b>（商品 ¥${money(o.subtotal)} + 送货费 ¥${money(o.delivery_fee)}）</p>
      <div class="ops-case">
        <div class="ops-line"><span>买家：${e(o.buyer_name)}（#${o.buyer_id} · ${e(o.buyer_college || '')} · 信誉 ${o.buyer_score}）</span><button type="button" class="btn ghost sm" data-action="ops-modal-go" data-target="dossier/${o.buyer_id}">买家档案</button></div>
        <div class="ops-line"><span>卖家：${e(o.seller_name)}（#${o.seller_id} · ${e(o.seller_college || '')} · 信誉 ${o.seller_score}）</span><button type="button" class="btn ghost sm" data-action="ops-modal-go" data-target="dossier/${o.seller_id}">卖家档案</button></div>
        <p><small>${o.delivery === 'pickup' ? '校内自提' : '卖家送货'} · ${e(o.address || '自提点')} · 约定时间 ${date(o.appointment)} · 已传交易凭证 ${o.receipt_count || 0} 份</small></p>
      </div>
      <h3>商品清单</h3>${itemsHtml}
      <h3>账本流水</h3>${ledgerHtml}
      <h3>关联工单</h3>${ticketsHtml}
      <h3>双方备注</h3>${notesHtml}
      <h3>管理员内部跟进记录</h3>${eventsHtml}`);
  },
  'ops-backup-now': async () => {
    if (!await confirmDialog('立即创建一份全量数据归档包？会打包数据库和上传图片。')) return;
    const r = await api('/admin/ops-backup', {});
    clearListCache();
    await render();
    toast(`已创建归档 ${r.name}（${r.size_kb} 千字节）`);
  },
  'follow-action':async(b,id)=>{
    const action=b.dataset.value;
    const note=action==='note'?await promptDialog('内部记录仅管理员可见，请勿填写联系方式或支付信息。最多 200 字。'):'';
    if(action==='note'&&!note?.trim())return;
    if(action==='remind'&&!await confirmDialog('向买卖双方各发送一条站内提醒？24 小时内不能重复发送。'))return;
    if(action==='release'&&!await confirmDialog('交回队列后，其他管理员可认领。跟进记录将保留。'))return;
    await api('/admin/follow',{id,action,note,revision:Number(b.dataset.rev)});
    await render(); toast(action==='remind'?'已提醒买卖双方':'已更新跟进状态');
  },
  'manage-selection': async b => {
    const ids = selected('listing-id', 30), action = b.dataset.value;
    const discount_percent = Number(document.querySelector('#batch-rate').value);
    const label = action === 'discount' ? `按当前售价的 ${discount_percent}% 调价` : b.textContent;
    if (!await confirmDialog(`将对选中的 ${ids.length} 件商品执行“${label}”。`, {danger: action !== 'polish'})) return;
    const r = await api('/products/batch', {ids, action, discount_percent});
    await render();
    batchResult(r,ids.length);
  },
  'trash-list': async () => {
    const {items} = await api('/trash');
    modal(`<h2>回收站</h2><p class="muted">保留最近 7 天自己下架的商品和删除的帖子。</p>
      ${items.map(x => `<div class="trash-row"><span>${e(x.title)}
        <small>${x.kind === 'post' ? '帖子' : '商品'} · ${date(x.expires_at)} 到期</small></span>
        <button class="btn secondary sm" data-action="trash-restore" data-key="${e(x.id)}">恢复</button></div>`).join('') || '<p>暂无可恢复的内容</p>'}`);
  },
  'trash-restore': async b => {
    await api('/trash/restore', {id:b.dataset.key});
    closeModal();
    await render();
    toast('已恢复');
  },
  'trash-post': async (_, id) => {
    if (!await confirmDialog('删除后，7 天内可在“我的 → 回收站”恢复原帖和评论。', {title:'删除这篇帖子？', danger:true})) return;
    await api('/post/trash', {id});
    await render();
    toast('帖子已移入回收站');
  },
  'show-receipts': (_, id) => showReceipts(id),
  'email-send': async b => {
    const input = b.form.elements.email;
    if (!input.reportValidity()) return;
    const r = await api('/campus-email/send', {email:input.value});
    b.form.querySelector('[role="status"]').textContent = r.demo_code ? '本地演示验证码 ' + r.demo_code : r.message;
    b.form.elements.code.focus();
  },
  'moderate-selection': async b => {
    const ids = selected('moderation-id', 40), action = b.dataset.value;
    const reason = action === 'remove' ? await promptDialog(`请输入下架 ${ids.length} 件商品的理由，将通知卖家`) : '批量审核通过';
    if (!reason?.trim()) return;
    if (!await confirmDialog(`${b.textContent}选中的 ${ids.length} 件商品？`, {danger:action === 'remove'})) return;
    const r = await api('/staff/products/batch-moderate', {ids,action,reason});
    await render();
    batchResult(r,ids.length);
  },
  'export-csv': async b => {
    const kind = b.dataset.value;
    const file = await privateFile('/api/admin/export-report?type=' + kind, 'text/csv');
    const link = document.createElement('a');
    link.download = `转角-${b.textContent}.csv`;
    link.href = URL.createObjectURL(file);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  },
  'ops-health': async () => {
    const r = await api('/admin/ops-health');
    modal(`<h2>系统巡检</h2><p>磁盘已用 ${r.disk_percent}%　剩余 ${r.disk_free_gb} GB</p>
      <p>${e(r.database)} 最近备份 · ${r.last_backup ? date(r.last_backup) : '未找到备份，请检查任务'}</p>
      <p>媒体共 ${r.media_files} 个文件，占用 ${r.media_mb} MB。可清理未登记图片 ${r.orphan_files} 张（${r.orphan_mb} MB）。</p>
      <p>待处理工单 ${r.open_tickets} 条，发信服务${r.smtp_ready?'已配置':'未配置'}。</p>
      <div class="ops-tools"><button class="btn secondary" data-action="ops-alert">测试告警邮件</button>
      <button class="btn secondary" data-action="ops-clean">清理过期数据</button></div>`);
  },
  'ops-alert': async () => {
    if (!await confirmDialog('向服务器配置的告警邮箱发送巡检报告？')) return;
    const r = await api('/admin/ops-alert-test',{});
    toast(r.sent ? '巡检报告已发送' : '未发出邮件，请检查发信服务与告警邮箱配置');
  },
  'ops-clean': async () => {
    if (!await confirmDialog('清理超过 24 小时的未登记图片、过期会话、验证码和回收站记录。清理后无法撤销。',{danger:true})) return;
    const r = await api('/admin/ops-cleanup',{});
    closeModal();
    toast(`清理了 ${r.removed_files} 个文件和 ${r.expired_sessions} 条过期会话`);
  },
  'admin-feature-product': async (b, id) => {
    const featured = b.dataset.featured !== '0';
    if (featured) {
      const daysInput = await promptDialog('请输入官方推荐置顶天数（1 到 30 天）', '3', {
        title: '设为官方推荐置顶',
        okText: '确认置顶',
        placeholder: '输入 1-30 的整数天数',
      });
      if (daysInput === null) return;
      const days = Number(String(daysInput).trim());
      if (!Number.isInteger(days) || days < 1 || days > 30) {
        throw new Error('置顶天数必须是 1 至 30 之间的整数');
      }
      await api('/admin/product/feature', { id, featured: true, days });
      clearListCache();
      await render();
      toast(`已置顶推荐 ${days} 天`);
    } else {
      if (!await confirmDialog('确认取消该商品的官方推荐置顶？取消后恢复正常排序展示。')) return;
      await api('/admin/product/feature', { id, featured: false });
      clearListCache();
      await render();
      toast('已取消官方置顶');
    }
  },
  'content-remove': async (b, id) => {
    const kind = b.dataset.kind || 'post';
    const reason = await promptDialog('请输入移除该内容的理由（必填，会写入审计并通知作者）', '', {
      title: '移除违规内容',
      okText: '确认移除',
    });
    if (!reason?.trim()) return;
    await api('/admin/content/action', { kind, id, action: 'remove', reason: reason.trim() });
    clearListCache();
    await render();
    toast('已移除该内容');
  },
  'content-restore': async (b, id) => {
    const kind = b.dataset.kind || 'post';
    const reason = await promptDialog('请输入恢复展示的复核理由（必填，会写入审计）', '复核无违规，恢复展示', {
      title: '恢复内容展示',
      okText: '确认恢复',
    });
    if (!reason?.trim()) return;
    await api('/admin/content/action', { kind, id, action: 'restore', reason: reason.trim() });
    clearListCache();
    await render();
    toast('已恢复内容展示');
  }
};

export const submits = {
  'admin-orders-search': ({ form, d }) => {
    const st = form.dataset.status || 'all';
    const q = String(d.q || '').trim();
    const qs = new URLSearchParams({ status: st, page: '1' });
    if (q) qs.set('q', q);
    go('admin/orders?' + qs.toString());
  },
  'admin-products-search': ({ form, d }) => {
    const st = form.dataset.status || 'all';
    const cat = String(d.category || '').trim();
    const q = String(d.q || '').trim();
    const qs = new URLSearchParams({ status: st, page: '1' });
    if (cat) qs.set('category', cat);
    if (q) qs.set('q', q);
    go('admin/goods?' + qs.toString());
  },
  'platform-settings-form': async ({ form, d }) => {
    const payload = {
      revision: Number(form.dataset.rev || 0),
      support_hours: String(d.support_hours || '').trim(),
      trade_notice: String(d.trade_notice || '').trim(),
      night_market_enabled: d.night_market_enabled === '1',
      night_market_slogan: String(d.night_market_slogan || '').trim(),
    };
    if (!await confirmDialog('确认保存平台运行参数？修改后会立即同步到首页与客服提示。')) return;
    await api('/admin/platform-settings', payload);
    clearListCache();
    try { state.config = await api('/config'); } catch {}
    await render();
    toast('平台运行参数已保存');
  },
  'bulletin-form':async({form})=>{
    const data=bulletin(form);
    if(!await confirmDialog(data.start?'确认按所选时间展示这条公告？':'确认立即在首页展示这条公告？'))return;
    await api('/admin/bulletins',data);
    await render();toast('公告已排期');
  },
  'receipt-form': async ({form,fd,d}) => {
    const id = Number(form.dataset.id);
    const {base64} = await compressImage(fd.get('image'));
    if (!form.isConnected) return;
    const up = await api('/upload',{content:base64,angle:'receipt',private:true});
    await api('/order/receipt',{order_id:id,upload_id:up.id,note:d.note});
    if (form.isConnected) await showReceipts(id);
    toast('凭证已上传');
  },
  'email-verify': async ({d}) => {
    await api('/campus-email/verify',d);
    state.me = await api('/me');
    closeModal();
    await render();
    toast('校园邮箱认证成功');
  }
};
