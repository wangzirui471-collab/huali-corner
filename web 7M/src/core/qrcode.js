'use strict';
// 基础设施层 · 零外部依赖的标准 QR 二维码矩阵生成器（纠错等级 M，支持版本 1–10，可编码最长 213 字节链接）

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

// 纠错等级 M 的版本表：[版本, 总数据码字, 每块纠错码字, [分组1块数, 分组1数据长], [分组2块数, 分组2数据长], 校正图案中心坐标]
const VERSIONS = [
  [1, 16, 10, [1, 16], null, []],
  [2, 28, 16, [1, 28], null, [6, 18]],
  [3, 44, 26, [1, 44], null, [6, 22]],
  [4, 64, 18, [2, 32], null, [6, 26]],
  [5, 86, 24, [2, 43], null, [6, 30]],
  [6, 108, 16, [4, 27], null, [6, 34]],
  [7, 124, 18, [4, 31], null, [6, 22, 38]],
  [8, 154, 22, [2, 38], [2, 39], [6, 24, 42]],
  [9, 182, 22, [3, 36], [2, 37], [6, 26, 46]],
  [10, 216, 26, [4, 43], [1, 44], [6, 28, 50]],
];

function utf8Bytes(text) {
  if (typeof TextEncoder === 'function') return Array.from(new TextEncoder().encode(String(text || '')));
  const s = unescape(encodeURIComponent(String(text || '')));
  return Array.from(s, ch => ch.charCodeAt(0));
}

function encodeData(bytes, verSpec) {
  const [ver, totalData] = verSpec;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // 字节模式
  pushBits(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const capBits = totalData * 8;
  const term = Math.min(4, capBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    codewords.push(v);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < totalData) codewords.push(pads[pi++ & 1]);
  return codewords;
}

function interleave(codewords, verSpec) {
  const [, , ecLen, g1, g2] = verSpec;
  const blocks = [];
  const ecs = [];
  let offset = 0;
  const groups = g2 ? [g1, g2] : [g1];
  for (const [count, len] of groups) {
    for (let i = 0; i < count; i++) {
      const slice = codewords.slice(offset, offset + len);
      offset += len;
      blocks.push(slice);
      ecs.push(rsRemainder(slice, ecLen));
    }
  }
  const out = [];
  const maxLen = Math.max(...blocks.map(b => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const b of blocks) if (i < b.length) out.push(b[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of ecs) out.push(ec[i]);
  }
  return out;
}

function formatBits(mask) {
  // 纠错等级 M 对应两位 00
  const data = (0b00 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(ver) {
  let rem = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | rem;
}

function createBaseMatrix(verSpec) {
  const [ver, , , , , align] = verSpec;
  const size = ver * 4 + 17;
  const m = Array.from({ length: size }, () => new Int8Array(size));
  const fn = Array.from({ length: size }, () => new Uint8Array(size));

  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    m[r][c] = dark ? 1 : 0;
    fn[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr, c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (
          dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        );
        setFn(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  for (const r of align) {
    for (const c of align) {
      if (fn[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // 预留格式区与暗模块
  for (let i = 0; i <= 8; i++) {
    if (!fn[8][i]) setFn(8, i, false);
    if (!fn[i][8]) setFn(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    if (!fn[8][i]) setFn(8, i, false);
    if (!fn[i][8]) setFn(i, 8, false);
  }
  setFn(size - 8, 8, true);

  // 版本 >= 7 需要写入 18 位版本信息
  if (ver >= 7) {
    const vb = versionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = ((vb >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }
  return { size, m, fn };
}

function placeData(base, bytes) {
  const { size, m, fn } = base;
  let bitIdx = 0;
  const totalBits = bytes.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (fn[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (bytes[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        m[r][c] = bit;
      }
    }
    upward = !upward;
  }
}

function applyFormat(m, size, mask) {
  const fb = formatBits(mask);
  const bit = i => ((fb >>> i) & 1);
  for (let i = 0; i <= 5; i++) m[8][i] = bit(14 - i);
  m[8][7] = bit(8);
  m[8][8] = bit(7);
  m[7][8] = bit(6);
  for (let i = 9; i < 15; i++) m[14 - i][8] = bit(14 - i);
  for (let i = 0; i < 8; i++) m[size - 1 - i][8] = bit(i);
  for (let i = 8; i < 15; i++) m[8][size - 15 + i] = bit(i);
  m[size - 8][8] = 1;
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
  (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
  (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0,
];

function penaltyScore(m, size) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (m[r][c] === m[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (m[r][c] === m[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (m[r][c]) dark++;
      if (r < size - 1 && c < size - 1) {
        const s = m[r][c] + m[r][c + 1] + m[r + 1][c] + m[r + 1][c + 1];
        if (s === 0 || s === 4) score += 3;
      }
    }
  }
  const ratio = Math.abs(dark * 100 / (size * size) - 50);
  score += Math.floor(ratio / 5) * 10;
  return score;
}

/** 将文本编码为二维布尔矩阵（1=深色模块，0=浅色模块）。 */
export function generateQrMatrix(text) {
  const bytes = utf8Bytes(text);
  const spec = VERSIONS.find(([ver, totalData]) => {
    const headerBytes = ver <= 9 ? 2 : 3;
    return bytes.length + headerBytes <= totalData;
  });
  if (!spec) throw new Error('链接过长，无法生成二维码');
  const codewords = encodeData(bytes, spec);
  const finalBytes = interleave(codewords, spec);
  const base = createBaseMatrix(spec);
  placeData(base, finalBytes);
  const { size, fn } = base;
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const cand = base.m.map(row => new Int8Array(row));
    const mf = MASK_FNS[mask];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!fn[r][c] && mf(r, c)) cand[r][c] ^= 1;
      }
    }
    applyFormat(cand, size, mask);
    const sc = penaltyScore(cand, size);
    if (sc < bestScore) {
      bestScore = sc;
      best = cand;
    }
  }
  return best;
}

/** 在指定画布区域绘制带静区的清晰二维码。 */
export function drawQrToCanvas(ctx, text, x, y, boxSize) {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const quiet = 3;
  const total = n + quiet * 2;
  const cell = Math.floor(boxSize / total);
  const realSize = cell * total;
  const ox = x + Math.floor((boxSize - realSize) / 2);
  const oy = y + Math.floor((boxSize - realSize) / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, boxSize, boxSize);
  ctx.fillStyle = '#111c16';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        ctx.fillRect(ox + (c + quiet) * cell, oy + (r + quiet) * cell, cell, cell);
      }
    }
  }
  return matrix;
}
