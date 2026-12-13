'use strict';
// 组件层 · 纯浏览器画布生成精美校园转发海报图（零外链依赖，不泄露私密信息）

import { e, toast } from '../core/dom.js';
import { modal } from '../core/shell.js';
import { drawQrToCanvas } from '../core/qrcode.js';

function loadImage(src){
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth, maxLines){
  const chars = Array.from(String(text || ''));
  const lines = [];
  let line = '';
  for (const ch of chars) {
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = ch;
      if (lines.length >= maxLines) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && chars.join('').length > lines.join('').length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
  }
  return lines;
}

/** 生成商品校园分享海报并打开预览与保存弹窗。 */
export async function openSharePoster({ title, priceText, region, condition, photoUrl, url }){
  const W = 750, H = 1040;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) { toast('当前浏览器不支持生成分享图'); return; }

  // 柔和校园底色
  ctx.fillStyle = '#f6f8f5';
  ctx.fillRect(0, 0, W, H);

  // 顶部品牌带
  ctx.fillStyle = '#1d6b47';
  ctx.fillRect(0, 0, W, 118);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('华立转角 · 校园二手好物', 44, 62);
  ctx.fillStyle = '#d3efe0';
  ctx.font = '22px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('广州校区同学闲置 · 校内公共区域当面核对交接', 44, 96);

  // 主卡片背景
  ctx.save();
  drawRoundedRect(ctx, 36, 148, W - 72, 740, 26);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#dde7e0';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 商品实拍图区域
  const imgX = 60, imgY = 172, imgW = W - 120, imgH = 440;
  ctx.save();
  drawRoundedRect(ctx, imgX, imgY, imgW, imgH, 18);
  ctx.clip();
  ctx.fillStyle = '#eef3ef';
  ctx.fillRect(imgX, imgY, imgW, imgH);
  const img = await loadImage(photoUrl);
  if (img && img.naturalWidth > 0) {
    const scale = Math.max(imgW / img.naturalWidth, imgH / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, imgX + (imgW - dw) / 2, imgY + (imgH - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#60746a';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('华立转角 · 校园实拍闲置', W / 2, imgY + imgH / 2);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  // 价格
  ctx.fillStyle = '#186340';
  ctx.font = 'bold 54px system-ui, "PingFang SC", sans-serif';
  ctx.fillText(String(priceText || '免费送'), 62, 682);

  // 标题（最多两行）
  ctx.fillStyle = '#192922';
  ctx.font = 'bold 34px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  const titleLines = wrapLines(ctx, title || '校园闲置好物', W - 124, 2);
  titleLines.forEach((line, idx) => ctx.fillText(line, 62, 738 + idx * 46));

  // 自提与成色标签
  const metaY = 842;
  ctx.fillStyle = '#edf5f0';
  drawRoundedRect(ctx, 62, metaY - 30, W - 124, 44, 12);
  ctx.fill();
  ctx.fillStyle = '#254a39';
  ctx.font = '23px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
  const metaText = `自提区域：${region || '校内公共区域'}   |   成色：${condition || '正常使用'}`;
  ctx.fillText(metaText.slice(0, 36), 80, metaY);

  // 底部直达扫码与链接说明（右侧绘制真实可扫标准二维码）
  const targetUrl = String(url || location.href);
  const qrSize = 136;
  const qrX = W - 44 - qrSize;
  const qrY = 898;
  ctx.save();
  drawRoundedRect(ctx, qrX - 6, qrY - 6, qrSize + 12, qrSize + 12, 14);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#d3e2d8';
  ctx.lineWidth = 2;
  ctx.stroke();
  try {
    drawQrToCanvas(ctx, targetUrl, qrX, qrY, qrSize);
  } catch {
    ctx.fillStyle = '#1d6b47';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('扫码查看', qrX + 26, qrY + 74);
  }
  ctx.restore();

  ctx.fillStyle = '#192922';
  ctx.font = 'bold 26px system-ui, "PingFang SC", sans-serif';
  ctx.fillText('长按识别右侧二维码直达详情', 44, 940);
  ctx.fillStyle = '#53675d';
  ctx.font = '21px system-ui, "PingFang SC", sans-serif';
  ctx.fillText('转发宿舍群 / 专业群，同学扫码就能看实物和留言', 44, 976);
  ctx.fillStyle = '#1d6b47';
  ctx.font = '19px ui-monospace, Consolas, monospace';
  const shortUrl = targetUrl.slice(0, 44);
  ctx.fillText(shortUrl, 44, 1012);

  const dataUrl = canvas.toDataURL('image/png');
  const fileName = `华立转角-${String(title || '好物').replace(/[\\/:*?"<>|]/g, '').slice(0, 16)}.png`;
  modal(`<div class="poster-modal">
    <span class="eyebrow">校园群转发海报</span>
    <h2>长按或点击保存海报图</h2>
    <p class="muted">海报仅包含商品公开信息，不含微信号或手机号等个人隐私。</p>
    <div class="poster-preview-wrap"><img src="${dataUrl}" alt="${e(title)}分享海报"></div>
    <div class="dialog-actions">
      <button type="button" class="btn secondary" data-action="share">复制直达链接</button>
      <a class="btn primary" href="${dataUrl}" download="${e(fileName)}">保存海报图片</a>
    </div>
  </div>`);
}
