// 高性能二维电磁场 Canvas 渲染器 + 探针时域示波器 + 极坐标远场方向图
import { MATERIAL_ABSORBER, MATERIAL_DIELECTRIC, MATERIAL_PEC } from './fdtd.js';

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}

// 预构建 256 级查找表，避免逐像素三角/幂运算，保证 60 FPS
function buildLut(mode) {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let r = 0;
    let g = 0;
    let b = 0;
    if (mode === 'energy') {
      // 炽热能量色图（黑 -> 深紫 -> 橙红 -> 金白）
      r = clampByte(255 * Math.min(1, Math.pow(t, 0.55) * 1.4));
      g = clampByte(255 * Math.pow(Math.max(0, t - 0.22) / 0.78, 1.35));
      b = clampByte(255 * (t < 0.35 ? t * 1.15 : Math.pow(Math.max(0, t - 0.65) / 0.35, 1.8)));
    } else if (mode === 'phase') {
      // 高对比青紫电波色图
      const s = t * 2 - 1; // [-1, 1]
      const a = Math.abs(s);
      if (s >= 0) {
        r = clampByte(18 + a * 45);
        g = clampByte(24 + Math.pow(a, 0.75) * 225);
        b = clampByte(38 + Math.pow(a, 0.6) * 217);
      } else {
        r = clampByte(18 + Math.pow(a, 0.65) * 232);
        g = clampByte(16 + Math.pow(a, 1.6) * 95);
        b = clampByte(42 + Math.pow(a, 0.75) * 200);
      }
    } else {
      // diverging：经典深蓝 <-> 暗底 <-> 琥珀红双极场强
      const s = t * 2 - 1; // [-1, 1]
      const a = Math.abs(s);
      if (s >= 0) {
        r = clampByte(8 + Math.pow(a, 0.65) * 247);
        g = clampByte(16 + Math.pow(a, 1.15) * 165);
        b = clampByte(28 + Math.pow(a, 2.2) * 120);
      } else {
        r = clampByte(8 + Math.pow(a, 1.9) * 90);
        g = clampByte(16 + Math.pow(a, 0.95) * 188);
        b = clampByte(30 + Math.pow(a, 0.6) * 225);
      }
    }
    lut[i * 3] = r;
    lut[i * 3 + 1] = g;
    lut[i * 3 + 2] = b;
  }
  return lut;
}

const LUTS = {
  diverging: buildLut('diverging'),
  energy: buildLut('energy'),
  phase: buildLut('phase'),
};

export class FieldRenderer {
  constructor(canvas, sim) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sim = sim;

    this.offscreen = document.createElement('canvas');
    this.offscreen.width = sim.width;
    this.offscreen.height = sim.height;
    this.offCtx = this.offscreen.getContext('2d');
    this.imgData = this.offCtx.createImageData(sim.width, sim.height);
  }

  renderField({ colormap = 'diverging', gain = 1.6, showPml = true } = {}) {
    const { sim, imgData, offCtx, ctx, canvas } = this;
    const { width, height, ez, energyAvg, material, epsR, pml } = sim;
    const data = imgData.data;
    const lut = LUTS[colormap] || LUTS.diverging;

    for (let y = 0; y < height; y++) {
      const inPmlY = y < pml || y >= height - pml;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        const p = i * 4;
        const mat = material[i];

        if (mat === MATERIAL_PEC) {
          // 理想金属导体：冷银灰带轻微斜纹质感
          const stripe = ((x + y) & 3) === 0 ? 18 : 0;
          data[p] = 172 + stripe;
          data[p + 1] = 186 + stripe;
          data[p + 2] = 204 + stripe;
          data[p + 3] = 255;
          continue;
        }

        let idx;
        if (colormap === 'energy') {
          const e = Math.min(1, Math.sqrt(energyAvg[i]) * gain * 2.2);
          idx = clampByte(e * 255);
        } else {
          const v = Math.tanh(ez[i] * gain);
          idx = clampByte((v * 0.5 + 0.5) * 255);
        }
        let r = lut[idx * 3];
        let g = lut[idx * 3 + 1];
        let b = lut[idx * 3 + 2];

        if (mat === MATERIAL_DIELECTRIC) {
          // 透明介质叠加青蓝色光泽，随介电常数加深
          const tint = Math.min(0.42, 0.14 + (epsR[i] - 1) * 0.06);
          r = clampByte(r * (1 - tint) + 34 * tint);
          g = clampByte(g * (1 - tint) + 211 * tint);
          b = clampByte(b * (1 - tint) + 238 * tint);
        } else if (mat === MATERIAL_ABSORBER) {
          // 吸波材料：暗紫炭黑点阵
          const dot = ((x ^ y) & 1) ? 20 : 0;
          r = clampByte(r * 0.45 + 48 + dot);
          g = clampByte(g * 0.45 + 24);
          b = clampByte(b * 0.45 + 64 + dot);
        }

        if (showPml && (inPmlY || x < pml || x >= width - pml)) {
          r = (r * 0.65) | 0;
          g = (g * 0.65) | 0;
          b = (b * 0.65) | 0;
        }

        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        data[p + 3] = 255;
      }
    }

    offCtx.putImageData(imgData, 0, 0);

    // 缩放到主画布并叠加矢量标注
    const cw = canvas.width;
    const ch = canvas.height;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.offscreen, 0, 0, cw, ch);

    const sx = cw / width;
    const sy = ch / height;

    // 吸收边界虚线框
    if (showPml) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1;
      ctx.strokeRect(pml * sx, pml * sy, (width - 2 * pml) * sx, (height - 2 * pml) * sy);
      ctx.restore();
    }

    // 激励源亮点
    ctx.save();
    for (const src of sim.sources) {
      const px = (src.x + 0.5) * sx;
      const py = (src.y + 0.5) * sy;
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(px, py, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 探针十字准星
    const prx = (sim.probe.x + 0.5) * sx;
    const pry = (sim.probe.y + 0.5) * sy;
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(prx, pry, 6.5, 0, Math.PI * 2);
    ctx.moveTo(prx - 10, pry);
    ctx.lineTo(prx + 10, pry);
    ctx.moveTo(prx, pry - 10);
    ctx.lineTo(prx, pry + 10);
    ctx.stroke();
    ctx.restore();
  }
}

export function renderProbeScope(canvas, history) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // 背景与网格
  ctx.fillStyle = '#07111e';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(120, 165, 220, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const y = (h * i) / 4;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  for (let i = 1; i < 6; i++) {
    const x = (w * i) / 6;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  ctx.stroke();

  // 中线
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  // 自动量程
  let peak = 0.25;
  for (let i = 0; i < history.length; i++) {
    const a = Math.abs(history[i]);
    if (a > peak) peak = a;
  }

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < history.length; i++) {
    const x = (i / (history.length - 1)) * w;
    const y = h / 2 - (history[i] / (peak * 1.15)) * (h * 0.44);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.fillStyle = '#8ca3bf';
  ctx.font = '11px monospace';
  ctx.fillText(`±${peak.toFixed(2)}`, 8, 15);
}

export function renderPolarPattern(canvas, pattern) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#07111e';
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const rMax = Math.min(w, h) * 0.4;

  // 同心圆网格
  ctx.strokeStyle = 'rgba(120, 165, 220, 0.16)';
  ctx.lineWidth = 1;
  for (const frac of [0.33, 0.66, 1.0]) {
    ctx.beginPath();
    ctx.arc(cx, cy, rMax * frac, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let deg = 0; deg < 360; deg += 45) {
    const rad = (deg * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(rad) * rMax, cy + Math.sin(rad) * rMax);
    ctx.stroke();
  }

  // 透射半平面模式下轻微暗化入射侧左半圆
  if (pattern.sector === 'forward') {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rMax, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(2, 6, 14, 0.55)';
    ctx.fill();
    ctx.restore();
  }

  // 方向图包络
  const vals = pattern.normalized;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= vals.length; i++) {
    const idx = i % vals.length;
    const ang = (idx / vals.length) * Math.PI * 2;
    const rad = Math.sqrt(Math.max(0, vals[idx])) * rMax;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#8ca3bf';
  ctx.font = '11px monospace';
  ctx.fillText('0°', cx + rMax + 5, cy + 4);
  ctx.fillText('+90°', cx - 14, cy + rMax + 14);
  ctx.fillText('-90°', cx - 14, cy - rMax - 6);
  if (pattern.sector === 'forward') {
    ctx.fillStyle = '#64748b';
    ctx.fillText('透射半平面', 8, 15);
  }
}
