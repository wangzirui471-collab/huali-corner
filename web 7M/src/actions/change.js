'use strict';
// 事件层 · change 事件（排序下拉、实拍图本地预览）

import { state } from '../core/state.js';
import { toast } from '../core/dom.js';
import { go, render } from '../core/nav.js';
import { compressImage, formatBytes } from '../core/image-compress.js';
import { saveUiPrefs, saveMyZone } from '../core/theme.js';

/** 注册原文件预览与排序监听，卸载应用后可一次释放。 */
export function registerChangeHandlers(){
  const controller = new AbortController();
  document.addEventListener('change', async ev => {
    if (ev.target.id === 'sort-select'){ state.filter.sort = ev.target.value; state.homeLimit = 40; go('home'); }
    if (ev.target.classList?.contains('settings-control')){
      const key = ev.target.dataset.setting;
      if (key === 'calmMotion' || key === 'compactFeed' || key === 'hidePet' || key === 'starryCanvas' || key === 'confettiEnabled'){
        const on = Boolean(ev.target.checked);
        saveUiPrefs({ [key]: on });
        if (key === 'starryCanvas') toast(on ? '已开启深邃星空动态背景' : '已关闭深邃星空动态背景');
        if (key === 'confettiEnabled') toast(on ? '已开启右下角礼花彩蛋' : '已关闭右下角礼花彩蛋');
        if (key === 'calmMotion') toast(on ? '已开启柔和与省电模式' : '已恢复灵动特效');
        if (key === 'compactFeed') toast(on ? '已切换至紧凑好物排版' : '已恢复标准卡片排版');
        if (key === 'hidePet') toast(on ? '已隐藏桌面伙伴codex龙娘' : '已显示桌面伙伴codex龙娘');
        return;
      }
      if (key === 'campus'){
        const next = String(ev.target.value || 'gz-huali');
        state.campus = ['gz-huali','jm-huali','zc-union','all'].includes(next) ? next : 'gz-huali';
        try { sessionStorage.setItem('hc-campus', state.campus); } catch {}
        await render();
        toast('常用校区已切换');
        return;
      }
      if (key === 'myZone'){
        const saved = saveMyZone(ev.target.value);
        if (state.preferMyZone) await render();
        toast(saved ? `已设置常用自提片区：${saved}` : '已取消固定自提片区');
        return;
      }
    }
    // 选好实拍图先在本地做等比压缩预览，大幅降低手机原图上传体积。
    if (ev.target.type === 'file' && ['front','side','top'].includes(ev.target.name) && ev.target.files[0]){
      const slot = ev.target.closest('.upload-slot');
      const preview = slot?.querySelector('.upload-preview');
      if (!slot || !preview) return;
      const rawFile = ev.target.files[0];
      const seq = (Number(ev.target.dataset.pickSeq || 0) + 1);
      ev.target.dataset.pickSeq = String(seq);

      let tip = slot.querySelector('.upload-compress-tip');
      if (!tip){
        tip = document.createElement('small');
        tip.className = 'upload-compress-tip';
        slot.appendChild(tip);
      }
      tip.textContent = `正在压缩优化 (${formatBytes(rawFile.size)})…`;

      const res = await compressImage(rawFile, { maxWidth: 1280, quality: 0.8 });
      if (Number(ev.target.dataset.pickSeq) !== seq) return;

      preview.innerHTML = '';
      const img = document.createElement('img');
      if (res.dataUrl) {
        img.src = res.dataUrl;
      } else {
        const objUrl = URL.createObjectURL(res.file);
        img.src = objUrl;
        img.onload = () => URL.revokeObjectURL(objUrl);
      }
      preview.appendChild(img);

      tip.textContent = res.compressedSize < res.originalSize
        ? `已优化 ${formatBytes(res.originalSize)} → ${formatBytes(res.compressedSize)}`
        : `体积 ${formatBytes(res.compressedSize)} · 已就绪`;
    } else if (ev.target.type === 'file' && ev.target.name === 'extra' && ev.target.files?.length){
      const fieldBox = ev.target.closest('.field');
      if (!fieldBox) return;
      let tip = fieldBox.querySelector('.upload-compress-tip');
      if (!tip){
        tip = document.createElement('small');
        tip.className = 'upload-compress-tip';
        fieldBox.appendChild(tip);
      }
      tip.textContent = `已选 ${ev.target.files.length} 张补图，发布时自动压缩至 1280px 以内`;
    }
  }, {signal: controller.signal});
  return () => controller.abort();
}
