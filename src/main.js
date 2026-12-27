import { Fdtd2D, MATERIAL_ABSORBER, MATERIAL_AIR, MATERIAL_DIELECTRIC, MATERIAL_PEC } from './fdtd.js';
import { getPresetById, PRESETS } from './presets.js';
import { FieldRenderer, renderPolarPattern, renderProbeScope } from './renderer.js';
import { buildLabUrl, mountSuiteSwitcher, parseHandoffParams, showHandoffBanner } from './suite.js';

const sim = new Fdtd2D({ width: 240, height: 160, pmlThickness: 16, courant: 0.5 });

const fieldCanvas = document.getElementById('field-canvas');
const scopeCanvas = document.getElementById('scope-canvas');
const polarCanvas = document.getElementById('polar-canvas');
const renderer = new FieldRenderer(fieldCanvas, sim);

const state = {
  presetId: PRESETS[0].id,
  running: true,
  sourceMode: 'cw',
  wavelength: PRESETS[0].defaultWavelength,
  steerDeg: 22,
  stepsPerFrame: 3,
  tool: 'pec',
  brushRadius: 5,
  epsR: 4.0,
  colormap: 'diverging',
  gain: 1.6,
};

const $ = (id) => document.getElementById(id);

function loadPreset(id, { keepMode = true } = {}) {
  const preset = getPresetById(id);
  state.presetId = preset.id;
  if (!keepMode) state.sourceMode = 'cw';
  state.wavelength = preset.defaultWavelength;
  $('sl-wl').value = String(state.wavelength);
  $('val-wl').textContent = String(state.wavelength);
  $('scene-title').textContent = preset.name;
  $('scene-sub').textContent = ` · ${preset.subtitle}`;
  $('steer-field').style.display = preset.supportsSteer ? '' : 'none';

  preset.build(sim, {
    wavelength: state.wavelength,
    steerDeg: state.steerDeg,
    sourceMode: state.sourceMode,
  });

  document.querySelectorAll('#preset-list .chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === preset.id);
  });
}

function updateSourceParams() {
  const preset = getPresetById(state.presetId);
  if (preset.supportsSteer) {
    // 动态更新相控阵各阵元相位与波长而不清空用户手绘的结构
    const count = sim.sources.length;
    if (count > 1) {
      const spacing = Math.abs(sim.sources[1].y - sim.sources[0].y) || 8;
      const theta = (state.steerDeg * Math.PI) / 180;
      const k = (2 * Math.PI) / state.wavelength;
      sim.sources.forEach((s, idx) => {
        s.wavelength = state.wavelength;
        s.mode = state.sourceMode;
        s.phase = -k * (idx - (count - 1) / 2) * spacing * Math.sin(theta);
      });
      sim.patternAccum.fill(0);
      sim.patternSamples = 0;
      return;
    }
  }
  for (const s of sim.sources) {
    s.wavelength = state.wavelength;
    s.mode = state.sourceMode;
  }
}

// 初始化预设按钮
const presetList = $('preset-list');
for (const p of PRESETS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chip';
  btn.dataset.preset = p.id;
  btn.textContent = p.name;
  btn.addEventListener('click', () => loadPreset(p.id));
  presetList.appendChild(btn);
}

// 顶栏按钮
$('btn-toggle').addEventListener('click', () => {
  state.running = !state.running;
  $('btn-toggle').textContent = state.running ? '暂停' : '继续';
});
$('btn-step').addEventListener('click', () => {
  state.running = false;
  $('btn-toggle').textContent = '继续';
  sim.step(5);
  drawAll();
});
$('btn-pulse').addEventListener('click', () => {
  state.sourceMode = 'pulse';
  document.querySelectorAll('#mode-btns .chip').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === 'pulse');
  });
  sim.clearFields();
  updateSourceParams();
  state.running = true;
  $('btn-toggle').textContent = '暂停';
});
$('btn-reset-field').addEventListener('click', () => {
  sim.clearFields();
  drawAll();
});
$('btn-clear-all').addEventListener('click', () => {
  sim.clearGeometry();
  sim.setSources([{
    x: Math.floor(sim.width * 0.35),
    y: Math.floor(sim.height * 0.5),
    wavelength: state.wavelength,
    amplitude: 1.4,
    phase: 0,
    mode: state.sourceMode,
  }]);
  $('scene-title').textContent = '自由沙盒画布';
  $('scene-sub').textContent = ' · 自由绘制金属、介质与波源';
  sim.patternSector = 'full';
  drawAll();
});
$('btn-export-png').addEventListener('click', () => {
  const link = document.createElement('a');
  link.download = `ruochu-em-${state.presetId}-step${sim.stepCount}.png`;
  link.href = fieldCanvas.toDataURL('image/png');
  link.click();
});
$('btn-export-csv').addEventListener('click', () => {
  const csv = sim.exportProbeCsv();
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `ruochu-em-probe-step${sim.stepCount}.csv`;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// 波源模式切换
document.querySelectorAll('#mode-btns .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.sourceMode = btn.dataset.mode;
    document.querySelectorAll('#mode-btns .chip').forEach((b) => b.classList.toggle('active', b === btn));
    if (state.sourceMode === 'pulse') sim.clearFields();
    updateSourceParams();
  });
});

// 工具切换
document.querySelectorAll('#tool-btns .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.tool = btn.dataset.tool;
    document.querySelectorAll('#tool-btns .chip').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

// 色图切换
document.querySelectorAll('#cmap-btns .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.colormap = btn.dataset.cmap;
    document.querySelectorAll('#cmap-btns .chip').forEach((b) => b.classList.toggle('active', b === btn));
    drawAll();
  });
});

// 滑块事件
$('sl-wl').addEventListener('input', (e) => {
  state.wavelength = Number(e.target.value);
  $('val-wl').textContent = String(state.wavelength);
  updateSourceParams();
});
$('sl-steer').addEventListener('input', (e) => {
  state.steerDeg = Number(e.target.value);
  $('val-steer').textContent = `${state.steerDeg > 0 ? '+' : ''}${state.steerDeg}°`;
  updateSourceParams();
});
$('sl-speed').addEventListener('input', (e) => {
  state.stepsPerFrame = Number(e.target.value);
  $('val-speed').textContent = String(state.stepsPerFrame);
});
$('sl-brush').addEventListener('input', (e) => {
  state.brushRadius = Number(e.target.value);
  $('val-brush').textContent = String(state.brushRadius);
});
$('sl-er').addEventListener('input', (e) => {
  state.epsR = Number(e.target.value);
  $('val-er').textContent = state.epsR.toFixed(1);
});
$('sl-gain').addEventListener('input', (e) => {
  state.gain = Number(e.target.value);
  $('val-gain').textContent = state.gain.toFixed(1);
  drawAll();
});

// 画布指针交互
let painting = false;
function pointerToGrid(ev) {
  const rect = fieldCanvas.getBoundingClientRect();
  const gx = ((ev.clientX - rect.left) / rect.width) * sim.width;
  const gy = ((ev.clientY - rect.top) / rect.height) * sim.height;
  return { x: Math.round(gx), y: Math.round(gy) };
}

function applyTool(ev, isFirstClick = false) {
  const { x, y } = pointerToGrid(ev);
  if (state.tool === 'probe') {
    sim.setProbe(x, y);
  } else if (state.tool === 'source') {
    if (isFirstClick) {
      sim.setSources([
        ...sim.sources.slice(-15),
        { x, y, wavelength: state.wavelength, amplitude: 1.3, phase: 0, mode: state.sourceMode },
      ]);
    }
  } else if (state.tool === 'pec') {
    sim.paintDisk(x, y, state.brushRadius, { type: MATERIAL_PEC });
  } else if (state.tool === 'dielectric') {
    sim.paintDisk(x, y, state.brushRadius, { type: MATERIAL_DIELECTRIC, epsR: state.epsR });
  } else if (state.tool === 'absorber') {
    sim.paintDisk(x, y, state.brushRadius, { type: MATERIAL_ABSORBER, sigma: 0.45 });
  } else if (state.tool === 'erase') {
    sim.paintDisk(x, y, state.brushRadius, { type: MATERIAL_AIR });
  }
}

fieldCanvas.addEventListener('pointerdown', (ev) => {
  fieldCanvas.setPointerCapture(ev.pointerId);
  painting = true;
  applyTool(ev, true);
  drawAll();
});
fieldCanvas.addEventListener('pointermove', (ev) => {
  if (!painting) return;
  applyTool(ev, false);
});
fieldCanvas.addEventListener('pointerup', () => { painting = false; });
fieldCanvas.addEventListener('pointercancel', () => { painting = false; });

function drawAll() {
  renderer.renderField({ colormap: state.colormap, gain: state.gain, showPml: true });
  renderProbeScope(scopeCanvas, sim.getOrderedProbeHistory());
  const pattern = sim.getRadiationPattern();
  renderPolarPattern(polarCanvas, pattern);

  $('m-step').textContent = String(sim.stepCount);
  const pEz = sim.ez[sim.idx(sim.probe.x, sim.probe.y)];
  $('m-probe').textContent = (pEz >= 0 ? '+' : '') + pEz.toFixed(3);
  $('m-peak').textContent = sim.patternSamples > 15 ? `${pattern.peakDeg >= 0 ? '+' : ''}${pattern.peakDeg.toFixed(0)}°` : '采集中…';
  $('m-energy').textContent = sim.getTotalEnergy().toFixed(2);
}

loadPreset(PRESETS[0].id);

// 挂载 7 站统一导航与跨站联动
mountSuiteSwitcher(document.querySelector('.top-actions'), 'ruochu-em');

const RF_PROFILES = {
  'phased-array': { baseMhz: 2450, r: 72, x: 18 },
  'parabolic-dish': { baseMhz: 5800, r: 65, x: -25 },
  waveguide: { baseMhz: 10000, r: 120, x: 35 },
  'double-slit': { baseMhz: 2450, r: 35, x: -20 },
  'dielectric-lens': { baseMhz: 5800, r: 85, x: -15 },
};

$('btn-to-rf').addEventListener('click', () => {
  const preset = getPresetById(state.presetId);
  const prof = RF_PROFILES[state.presetId] || { baseMhz: 2450, r: 75, x: -20 };
  const freqMhz = Math.max(10, Math.round(prof.baseMhz * (preset.defaultWavelength / state.wavelength)));
  const url = buildLabUrl('ruochu-rf', {
    from: 'em',
    freqMhz,
    r: prof.r,
    x: prof.x,
    label: `${preset.name} (λ=${state.wavelength})`,
  });
  window.location.href = url;
});

const inbound = parseHandoffParams();
if (inbound.from === 'rf') {
  const fMhz = Number(inbound.freqMhz);
  if (Number.isFinite(fMhz) && fMhz > 0) {
    // 433 MHz -> λ≈28, 2450 MHz -> λ≈18, 5800 MHz -> λ≈12
    const mappedWl = Math.max(8, Math.min(44, Math.round(28 - Math.log10(fMhz / 433) * 14)));
    state.wavelength = mappedWl;
    $('sl-wl').value = String(mappedWl);
    $('val-wl').textContent = String(mappedWl);
    updateSourceParams();
    showHandoffBanner(
      `已从 射频阻抗匹配实验室 导入：${inbound.label || `${fMhz} MHz 天线负载`}（已映射仿真波长 λ = ${mappedWl} 网格步）`,
    );
  }
}

sim.step(30);

function tick() {
  if (state.running) {
    sim.step(state.stepsPerFrame);
  }
  drawAll();
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
