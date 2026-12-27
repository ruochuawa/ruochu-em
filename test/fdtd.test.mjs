import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fdtd2D, MATERIAL_DIELECTRIC, MATERIAL_PEC } from '../src/fdtd.js';
import { getPresetById, PRESETS } from '../src/presets.js';

test('Courant 数值稳定边界校验与长时间步运行不发散', () => {
  assert.throws(() => new Fdtd2D({ courant: 0.8 }), /Courant/);
  assert.throws(() => new Fdtd2D({ courant: 0 }), /Courant/);

  const sim = new Fdtd2D({ width: 90, height: 70, pmlThickness: 12, courant: 0.5 });
  sim.setSources([{ x: 45, y: 35, wavelength: 14, amplitude: 1, mode: 'cw' }]);
  sim.step(160);

  const energy = sim.getTotalEnergy();
  assert.ok(Number.isFinite(energy) && energy > 0 && energy < 1e4);
});

test('自由空间脉冲波前按光速 c = 1 传播', () => {
  const sim = new Fdtd2D({ width: 120, height: 80, pmlThickness: 12, courant: 0.5 });
  const sx = 30;
  const sy = 40;
  const dist = 24;
  sim.setSources([{ x: sx, y: sy, wavelength: 12, amplitude: 1.5, mode: 'pulse', t0: 16, spread: 4 }]);
  sim.setProbe(sx + dist, sy);

  let peakStep = 0;
  let peakVal = 0;
  for (let n = 1; n <= 120; n++) {
    sim.step(1);
    const v = Math.abs(sim.ez[sim.idx(sx + dist, sy)]);
    if (v > peakVal) {
      peakVal = v;
      peakStep = n;
    }
  }

  // 脉冲中心 t0 = 16，传播 dist = 24 需要 dist / courant = 48 步，理论到达约 64 步
  const expected = 16 + dist / sim.courant;
  assert.ok(peakVal > 0.05, '探针应测到明显电磁脉冲');
  assert.ok(Math.abs(peakStep - expected) <= 10, `实测峰值步数 ${peakStep} 应接近 ${expected}`);
});

test('理想金属导体 PEC 内部电场恒为零并屏蔽后方透射波', () => {
  const sim = new Fdtd2D({ width: 100, height: 70, pmlThickness: 10, courant: 0.5 });
  // 用一道贯穿整个网格的金属墙将左右完全隔开
  sim.paintRect(50, 1, 52, 68, { type: MATERIAL_PEC });
  sim.setSources([{ x: 30, y: 35, wavelength: 14, amplitude: 1.5, mode: 'cw' }]);
  sim.step(120);

  // 导体内部电场严格为 0
  assert.equal(sim.ez[sim.idx(51, 35)], 0);
  // 金属墙右侧应几乎无透射场
  const behind = Math.abs(sim.ez[sim.idx(65, 35)]);
  assert.ok(behind < 1e-6, `金属屏蔽后方电场应接近 0，实测 ${behind}`);
});

test('阻抗匹配吸收边界有效吸收出射脉冲，无显著边界反射', () => {
  const sim = new Fdtd2D({ width: 90, height: 90, pmlThickness: 14, courant: 0.5 });
  sim.setSources([{ x: 45, y: 45, wavelength: 12, amplitude: 2.0, mode: 'pulse', t0: 15, spread: 4 }]);

  sim.step(40);
  const peakEnergy = sim.getTotalEnergy();
  assert.ok(peakEnergy > 0.5);

  // 脉冲完全撞向四周吸收层后，内部残余能量应衰减到不足峰值的 2%
  sim.step(200);
  const residualEnergy = sim.getTotalEnergy();
  assert.ok(
    residualEnergy < peakEnergy * 0.02,
    `吸收后残余能量 ${residualEnergy.toFixed(4)} 应远小于峰值 ${peakEnergy.toFixed(4)}`
  );
});

test('高介电常数介质（εr = 4）使波速减半，脉冲到达明显滞后', () => {
  function measurePeakArrival(epsR) {
    const sim = new Fdtd2D({ width: 110, height: 60, pmlThickness: 10, courant: 0.5 });
    if (epsR > 1) {
      sim.paintRect(10, 10, 99, 49, { type: MATERIAL_DIELECTRIC, epsR });
    }
    sim.setSources([{ x: 30, y: 30, wavelength: 14, amplitude: 2.0, mode: 'pulse', t0: 14, spread: 4 }]);
    let peakStep = 0;
    let peakVal = 0;
    for (let n = 1; n <= 180; n++) {
      sim.step(1);
      const v = Math.abs(sim.ez[sim.idx(54, 30)]);
      if (v > peakVal) {
        peakVal = v;
        peakStep = n;
      }
    }
    return { peakStep, peakVal };
  }

  const air = measurePeakArrival(1.0);
  const diel = measurePeakArrival(4.0);
  assert.ok(air.peakVal > 0.05 && diel.peakVal > 0.02);
  // 传播 24 格：空气需 ~48 步（到达 ~62），εr=4 介质需 ~96 步（到达 ~110）
  assert.ok(
    diel.peakStep - air.peakStep >= 38,
    `介质峰值到达步数 ${diel.peakStep} 应显著晚于空气 ${air.peakStep}`
  );
});

test('8元相控阵按扫描角偏转主瓣，且全部 6 个预设运行稳定无 NaN', () => {
  const simPos = new Fdtd2D({ width: 160, height: 110, pmlThickness: 12, courant: 0.5 });
  getPresetById('phased-array').build(simPos, { wavelength: 14, steerDeg: 25, sourceMode: 'cw' });
  simPos.step(180);
  const patPos = simPos.getRadiationPattern();

  const simNeg = new Fdtd2D({ width: 160, height: 110, pmlThickness: 12, courant: 0.5 });
  getPresetById('phased-array').build(simNeg, { wavelength: 14, steerDeg: -25, sourceMode: 'cw' });
  simNeg.step(180);
  const patNeg = simNeg.getRadiationPattern();

  assert.ok(patPos.peakDeg > 5 && patPos.peakDeg < 50, `正扫描主瓣角应为正值，实测 ${patPos.peakDeg}°`);
  assert.ok(patNeg.peakDeg < -5 && patNeg.peakDeg > -50, `负扫描主瓣角应为负值，实测 ${patNeg.peakDeg}°`);

  // 验证全部 6 个预设均可正常初始化与推进
  for (const preset of PRESETS) {
    const s = new Fdtd2D({ width: 140, height: 96, pmlThickness: 12, courant: 0.5 });
    preset.build(s, { wavelength: preset.defaultWavelength, steerDeg: 15, sourceMode: 'cw' });
    s.step(40);
    const e = s.getTotalEnergy();
    assert.ok(Number.isFinite(e) && e > 0, `预设 ${preset.id} 能量异常: ${e}`);
  }
});

test('透射半平面方向图仅统计前向 [-90°, +90°] 且探针 CSV 格式完整', () => {
  const sim = new Fdtd2D({ width: 150, height: 100, pmlThickness: 12, courant: 0.5 });
  getPresetById('double-slit').build(sim, { wavelength: 14, sourceMode: 'cw' });
  assert.equal(sim.patternSector, 'forward');
  sim.step(160);

  const pat = sim.getRadiationPattern();
  assert.equal(pat.sector, 'forward');
  assert.ok(pat.peakDeg >= -90 && pat.peakDeg <= 90, `前向主瓣角应在 [-90, 90]，实测 ${pat.peakDeg}`);

  const csv = sim.exportProbeCsv();
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'step,ez');
  assert.equal(lines.length, sim.probeHistoryLen + 1);
  assert.match(lines[lines.length - 1], /^\d+,-?\d+\.\d{6}$/);
});
