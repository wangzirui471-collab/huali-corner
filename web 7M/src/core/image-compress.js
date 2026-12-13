/** 格式化文件体积，便于发布页展示压缩前后的直观对比。 */
export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

function readAsDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('解析图片失败'));
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise(resolve => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(blob => resolve(blob), type, quality);
    } else {
      resolve(null);
    }
  });
}

/**
 * 在浏览器端用画布对上传图片进行等比缩放和质量压缩。
 * 默认限制最大宽度 1280 像素、输出质量 0.8，解决手机原图体积过大上传超时的问题。
 */
export async function compressImage(file, opts = {}) {
  const maxWidth = Number(opts.maxWidth || 1280);
  const quality = Number(opts.quality ?? 0.8);
  const originalSize = Number(file?.size || 0);

  if (!file || typeof document === 'undefined' || typeof Image === 'undefined') {
    const dataUrl = file ? await readAsDataURL(file) : '';
    return {
      file,
      dataUrl,
      base64: dataUrl.includes(',') ? dataUrl.split(',')[1] : '',
      originalSize,
      compressedSize: originalSize,
    };
  }

  let objectUrl = '';
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await loadImage(objectUrl);
    const srcW = img.naturalWidth || img.width || 0;
    const srcH = img.naturalHeight || img.height || 0;
    if (!srcW || !srcH) throw new Error('无效图片尺寸');

    const needResize = srcW > maxWidth;
    const targetW = needResize ? maxWidth : srcW;
    const targetH = needResize ? Math.max(1, Math.round((srcH * maxWidth) / srcW)) : srcH;

    // 已经比较小且不超宽的小图无需强行重编码
    if (!opts.stripMetadata && !needResize && originalSize <= 350 * 1024) {
      const dataUrl = await readAsDataURL(file);
      return {
        file,
        dataUrl,
        base64: dataUrl.includes(',') ? dataUrl.split(',')[1] : '',
        originalSize,
        compressedSize: originalSize,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('画布上下文不可用');

    // 先铺一层白底，避免 PNG 透明区域转 JPEG 后变黑
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    if (!blob || (!opts.stripMetadata && !needResize && blob.size >= originalSize && originalSize <= 4 * 1024 * 1024)) {
      const dataUrl = await readAsDataURL(file);
      return {
        file,
        dataUrl,
        base64: dataUrl.includes(',') ? dataUrl.split(',')[1] : '',
        originalSize,
        compressedSize: originalSize,
      };
    }

    const baseName = String(file.name || 'photo').replace(/\.[^.]+$/, '');
    const nextFile = typeof File !== 'undefined'
      ? new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
      : blob;
    const dataUrl = await readAsDataURL(nextFile);
    return {
      file: nextFile,
      dataUrl,
      base64: dataUrl.includes(',') ? dataUrl.split(',')[1] : '',
      originalSize,
      compressedSize: Number(nextFile.size || blob.size || 0),
    };
  } catch {
    // 任意不支持的格式或浏览器异常都安全降级为原文件上传
    const dataUrl = await readAsDataURL(file);
    return {
      file,
      dataUrl,
      base64: dataUrl.includes(',') ? dataUrl.split(',')[1] : '',
      originalSize,
      compressedSize: originalSize,
    };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
