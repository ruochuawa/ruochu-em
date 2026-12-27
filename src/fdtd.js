// 二维 TMz（Ez, Hx, Hy）Yee 网格时域有限差分（FDTD）求解器
// 采用归一化自然单位：c = 1, dx = dy = 1, dt = courant (默认 0.5 <= 1/sqrt(2))
// 边界采用阻抗匹配（sigma_m = sigma_e）三次多项式渐变吸收层，有效抑制边界反射。

export const MATERIAL_AIR = 0;
export const MATERIAL_PEC = 1;
export const MATERIAL_DIELECTRIC = 2;
export const MATERIAL_ABSORBER = 3;

export class Fdtd2D {
  constructor({
    width = 240,
    height = 160,
    pmlThickness = 16,
    courant = 0.5,
  } = {}) {
    if (courant <= 0 || courant > Math.SQRT1_2) {
      throw new RangeError(`Courant 数必须在 (0, ${Math.SQRT1_2.toFixed(4)}] 之间`);
    }
    this.width = width;
    this.height = height;
    this.size = width * height;
    this.pml = Math.min(pmlThickness, Math.floor(Math.min(width, height) / 4));
    this.courant = courant;
    this.stepCount = 0;

    // 电磁场分量
    this.ez = new Float32Array(this.size);
    this.hx = new Float32Array(this.size);
    this.hy = new Float32Array(this.size);

    // 介质与掩膜
    this.epsR = new Float32Array(this.size);
    this.sigma = new Float32Array(this.size); // 用户绘制的内部损耗
    this.pec = new Uint8Array(this.size);
    this.material = new Uint8Array(this.size);

    // 预计算更新系数（含 PML 边界衰减）
    this.ca = new Float32Array(this.size);
    this.cb = new Float32Array(this.size);
    this.da = new Float32Array(this.size);
    this.db = new Float32Array(this.size);
    this.pmlSigma = new Float32Array(this.size);

    // 激励源列表
    this.sources = [];

    // 探针与时域采样缓冲
    this.probe = { x: Math.floor(width * 0.72), y: Math.floor(height * 0.5) };
    this.probeHistoryLen = 240;
    this.probeHistory = new Float32Array(this.probeHistoryLen);
    this.probeWriteIdx = 0;

    // 远场方位角采样（72 个角度，每 5 度，用于绘制极坐标方向图）
    this.patternBins = 72;
    this.patternAccum = new Float32Array(this.patternBins);
    this.patternSamples = 0;
    this.patternCenter = { x: Math.floor(width * 0.35), y: Math.floor(height * 0.5) };
    this.patternRadius = Math.max(12, Math.floor(Math.min(width, height) * 0.32));
    this.patternSector = 'full'; // 'full' | 'forward' (-90°..+90°)

    // 平均能量密度平滑场（用于能量色图显示干涉条纹）
    this.energyAvg = new Float32Array(this.size);

    this._initPmlProfile();
    this.clearGeometry();
  }

  idx(x, y) {
    return y * this.width + x;
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  _initPmlProfile() {
    const { width, height, pml } = this;
    const maxSigma = 0.55;
    for (let y = 0; y < height; y++) {
      let dy = 0;
      if (y < pml) dy = (pml - y) / pml;
      else if (y >= height - pml) dy = (y - (height - pml - 1)) / pml;
      for (let x = 0; x < width; x++) {
        let dx = 0;
        if (x < pml) dx = (pml - x) / pml;
        else if (x >= width - pml) dx = (x - (width - pml - 1)) / pml;
        const d = Math.max(dx, dy);
        this.pmlSigma[y * width + x] = d > 0 ? maxSigma * d * d * d : 0;
      }
    }
  }

  rebuildCoefficients() {
    const dt = this.courant;
    for (let i = 0; i < this.size; i++) {
      if (this.pec[i]) {
        this.ca[i] = 0;
        this.cb[i] = 0;
      } else {
        const er = Math.max(1, this.epsR[i]);
        const se = this.sigma[i] + this.pmlSigma[i];
        const lossE = (se * dt) / (2 * er);
        this.ca[i] = (1 - lossE) / (1 + lossE);
        this.cb[i] = (dt / er) / (1 + lossE);
      }
      // 磁场端仅在吸收边界层施加匹配磁导损耗（sigma_m = sigma_e）
      const sm = this.pmlSigma[i];
      const lossM = (sm * dt) / 2;
      this.da[i] = (1 - lossM) / (1 + lossM);
      this.db[i] = dt / (1 + lossM);
    }
  }

  clearFields() {
    this.ez.fill(0);
    this.hx.fill(0);
    this.hy.fill(0);
    this.energyAvg.fill(0);
    this.probeHistory.fill(0);
    this.probeWriteIdx = 0;
    this.patternAccum.fill(0);
    this.patternSamples = 0;
    this.stepCount = 0;
  }

  clearGeometry() {
    this.epsR.fill(1);
    this.sigma.fill(0);
    this.pec.fill(0);
    this.material.fill(MATERIAL_AIR);
    this.rebuildCoefficients();
    this.clearFields();
  }

  setCell(x, y, { type = MATERIAL_AIR, epsR = 1, sigma = 0 } = {}) {
    if (!this.inBounds(x, y)) return;
    const i = this.idx(x, y);
    this.material[i] = type;
    if (type === MATERIAL_PEC) {
      this.pec[i] = 1;
      this.epsR[i] = 1;
      this.sigma[i] = 0;
      this.ez[i] = 0;
    } else if (type === MATERIAL_DIELECTRIC) {
      this.pec[i] = 0;
      this.epsR[i] = Math.max(1, epsR);
      this.sigma[i] = Math.max(0, sigma);
    } else if (type === MATERIAL_ABSORBER) {
      this.pec[i] = 0;
      this.epsR[i] = 1;
      this.sigma[i] = Math.max(0.25, sigma);
    } else {
      this.pec[i] = 0;
      this.epsR[i] = 1;
      this.sigma[i] = 0;
    }
  }

  paintDisk(cx, cy, radius, opts) {
    const r = Math.max(1, radius);
    const r2 = r * r;
    const x0 = Math.max(1, Math.floor(cx - r));
    const x1 = Math.min(this.width - 2, Math.ceil(cx + r));
    const y0 = Math.max(1, Math.floor(cy - r));
    const y1 = Math.min(this.height - 2, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2) {
          this.setCell(x, y, opts);
        }
      }
    }
    this.rebuildCoefficients();
  }

  paintRect(x0, y0, x1, y1, opts) {
    const xa = Math.max(1, Math.floor(Math.min(x0, x1)));
    const xb = Math.min(this.width - 2, Math.floor(Math.max(x0, x1)));
    const ya = Math.max(1, Math.floor(Math.min(y0, y1)));
    const yb = Math.min(this.height - 2, Math.floor(Math.max(y0, y1)));
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        this.setCell(x, y, opts);
      }
    }
    this.rebuildCoefficients();
  }

  setProbe(x, y) {
    this.probe.x = Math.max(1, Math.min(this.width - 2, Math.round(x)));
    this.probe.y = Math.max(1, Math.min(this.height - 2, Math.round(y)));
    this.probeHistory.fill(0);
    this.probeWriteIdx = 0;
  }

  setSources(sources) {
    this.sources = sources.map((s) => ({
      x: Math.round(s.x),
      y: Math.round(s.y),
      wavelength: Math.max(6, Number(s.wavelength || 18)),
      amplitude: Number(s.amplitude ?? 1.0),
      phase: Number(s.phase || 0),
      mode: s.mode || 'cw', // 'cw' | 'pulse'
      t0: Number(s.t0 || 24),
      spread: Number(s.spread || 8),
    }));
  }

  step(count = 1) {
    const { width, height, ez, hx, hy, ca, cb, da, db, pec, energyAvg } = this;
    const dt = this.courant;

    for (let n = 0; n < count; n++) {
      // 1. 更新磁场 Hx, Hy（半时间步）
      for (let y = 0; y < height - 1; y++) {
        const row = y * width;
        const nextRow = row + width;
        for (let x = 0; x < width - 1; x++) {
          const i = row + x;
          hx[i] = da[i] * hx[i] - db[i] * (ez[nextRow + x] - ez[i]);
          hy[i] = da[i] * hy[i] + db[i] * (ez[i + 1] - ez[i]);
        }
      }

      // 2. 更新电场 Ez（整时间步）
      for (let y = 1; y < height - 1; y++) {
        const row = y * width;
        const prevRow = row - width;
        for (let x = 1; x < width - 1; x++) {
          const i = row + x;
          if (pec[i]) {
            ez[i] = 0;
            continue;
          }
          const curlH = (hy[i] - hy[i - 1]) - (hx[i] - hx[prevRow + x]);
          const val = ca[i] * ez[i] + cb[i] * curlH;
          ez[i] = val;
          // 指数平滑累积能量，用于展示驻波与干涉条纹
          energyAvg[i] = energyAvg[i] * 0.965 + val * val * 0.035;
        }
      }

      // 3. 软源注入（保证不阻挡散射波穿过波源点）
      const t = this.stepCount * dt;
      for (let sIdx = 0; sIdx < this.sources.length; sIdx++) {
        const src = this.sources[sIdx];
        if (!this.inBounds(src.x, src.y)) continue;
        const i = this.idx(src.x, src.y);
        if (pec[i]) continue;
        const omega = (2 * Math.PI) / src.wavelength;
        let val = 0;
        if (src.mode === 'pulse') {
          const u = (this.stepCount - src.t0) / src.spread;
          val = src.amplitude * Math.exp(-0.5 * u * u) * Math.sin(omega * t + src.phase);
        } else {
          // 柔和启振包络，减少 t=0 处的高频阶跃噪声
          const ramp = this.stepCount < 12 ? this.stepCount / 12 : 1;
          val = src.amplitude * ramp * Math.sin(omega * t + src.phase);
        }
        ez[i] += val;
      }

      this.stepCount++;

      // 4. 记录探针时域波形
      const pVal = ez[this.idx(this.probe.x, this.probe.y)];
      this.probeHistory[this.probeWriteIdx] = pVal;
      this.probeWriteIdx = (this.probeWriteIdx + 1) % this.probeHistoryLen;

      // 5. 采样远场采样圆上的均方电场（用于方向图）
      if (this.stepCount > 40) {
        this._sampleFarField();
      }
    }
  }

  _sampleFarField() {
    const { patternBins, patternCenter, patternRadius, width, height, ez } = this;
    for (let k = 0; k < patternBins; k++) {
      const ang = (k / patternBins) * Math.PI * 2;
      const sx = Math.round(patternCenter.x + Math.cos(ang) * patternRadius);
      const sy = Math.round(patternCenter.y + Math.sin(ang) * patternRadius);
      if (sx > 1 && sx < width - 1 && sy > 1 && sy < height - 1) {
        const v = ez[sy * width + sx];
        this.patternAccum[k] = this.patternAccum[k] * 0.985 + v * v * 0.015;
      }
    }
    this.patternSamples++;
  }

  getOrderedProbeHistory() {
    const out = new Float32Array(this.probeHistoryLen);
    const start = this.probeWriteIdx;
    for (let i = 0; i < this.probeHistoryLen; i++) {
      out[i] = this.probeHistory[(start + i) % this.probeHistoryLen];
    }
    return out;
  }

  getRadiationPattern() {
    const raw = this.patternAccum;
    const forwardOnly = this.patternSector === 'forward';
    let peak = 1e-12;
    let peakBin = 0;
    for (let i = 0; i < raw.length; i++) {
      const ang = (i / raw.length) * Math.PI * 2;
      if (forwardOnly && Math.cos(ang) < 0) continue;
      if (raw[i] > peak) {
        peak = raw[i];
        peakBin = i;
      }
    }
    const normalized = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const ang = (i / raw.length) * Math.PI * 2;
      if (forwardOnly && Math.cos(ang) < 0) {
        normalized[i] = 0;
      } else {
        normalized[i] = raw[i] / peak;
      }
    }
    let peakDeg = (peakBin / raw.length) * 360;
    if (peakDeg > 180) peakDeg -= 360;
    return { normalized, peak, peakDeg, sector: this.patternSector };
  }

  exportProbeCsv() {
    const hist = this.getOrderedProbeHistory();
    const startStep = Math.max(0, this.stepCount - hist.length);
    const lines = ['step,ez'];
    for (let i = 0; i < hist.length; i++) {
      lines.push(`${startStep + i},${hist[i].toFixed(6)}`);
    }
    return lines.join('\n');
  }

  getTotalEnergy() {
    let sum = 0;
    const { ez, hx, hy, epsR, pml, width, height } = this;
    for (let y = pml; y < height - pml; y++) {
      const row = y * width;
      for (let x = pml; x < width - pml; x++) {
        const i = row + x;
        sum += 0.5 * (epsR[i] * ez[i] * ez[i] + hx[i] * hx[i] + hy[i] * hy[i]);
      }
    }
    return sum;
  }
}
