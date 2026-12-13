import { api } from '../core/http.js';
import { state } from '../core/state.js';
import { e, toast } from '../core/dom.js';
import { render } from '../core/nav.js';
import { modal, closeModal, confirmDialog, promptDialog } from '../core/shell.js';
import { compressImage } from '../core/image-compress.js';
import { date } from '../core/format.js';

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

export const clicks = {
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
  }
};

export const submits = {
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
