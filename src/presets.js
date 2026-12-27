// 六个经典二维电磁波与天线辐射预设场景
import { MATERIAL_ABSORBER, MATERIAL_DIELECTRIC, MATERIAL_PEC } from './fdtd.js';

export const PRESETS = [
  {
    id: 'phased-array',
    name: '8元相控阵扫描',
    subtitle: '拖动波束扫描角，观察阵元相位差如何电子偏转主瓣方向',
    defaultWavelength: 18,
    supportsSteer: true,
    build(sim, { wavelength = 18, steerDeg = 22, sourceMode = 'cw' } = {}) {
      sim.clearGeometry();
      const cx = Math.floor(sim.width * 0.28);
      const cy = Math.floor(sim.height * 0.5);
      const count = 8;
      const spacing = Math.max(4, Math.round(wavelength * 0.48));
      const totalSpan = (count - 1) * spacing;
      const yStart = Math.round(cy - totalSpan / 2);
      const theta = (steerDeg * Math.PI) / 180;
      const k = (2 * Math.PI) / wavelength;

      // 在阵面后方放一块金属反射背板（四分之一波长处），形成单向辐射
      const backX = Math.max(sim.pml + 4, cx - Math.max(4, Math.round(wavelength * 0.25)));
      sim.paintRect(backX - 1, yStart - 8, backX + 1, yStart + totalSpan + 8, { type: MATERIAL_PEC });

      const sources = [];
      for (let i = 0; i < count; i++) {
        const y = yStart + i * spacing;
        const phase = -k * (i - (count - 1) / 2) * spacing * Math.sin(theta);
        sources.push({ x: cx, y, wavelength, amplitude: 0.75, phase, mode: sourceMode });
      }
      sim.setSources(sources);
      sim.patternCenter = { x: cx, y: cy };
      sim.patternRadius = Math.floor(Math.min(sim.width - cx - sim.pml - 8, sim.height * 0.36));
      sim.patternSector = 'full';
      sim.setProbe(Math.floor(sim.width * 0.72), Math.round(cy + Math.tan(theta) * sim.width * 0.28));
    },
  },
  {
    id: 'double-slit',
    name: '杨氏双缝干涉',
    subtitle: '平面波阵面穿过金属双缝，在右侧形成明暗相间的干涉条纹',
    defaultWavelength: 14,
    supportsSteer: false,
    build(sim, { wavelength = 14, sourceMode = 'cw' } = {}) {
      sim.clearGeometry();
      const wallX = Math.floor(sim.width * 0.42);
      const cy = Math.floor(sim.height * 0.5);
      const slitGap = 14;
      const slitHalf = 4;

      // 金属挡板（留出上下两道缝）
      sim.paintRect(wallX - 1, sim.pml, wallX + 1, sim.height - sim.pml, { type: MATERIAL_PEC });
      sim.paintRect(wallX - 2, cy - slitGap - slitHalf, wallX + 2, cy - slitGap + slitHalf, { type: 0 });
      sim.paintRect(wallX - 2, cy + slitGap - slitHalf, wallX + 2, cy + slitGap + slitHalf, { type: 0 });

      // 左侧线源近似平面波入射
      const srcX = Math.max(sim.pml + 10, Math.floor(sim.width * 0.18));
      const sources = [];
      for (let y = sim.pml + 12; y <= sim.height - sim.pml - 12; y += 3) {
        sources.push({ x: srcX, y, wavelength, amplitude: 0.35, phase: 0, mode: sourceMode });
      }
      sim.setSources(sources);
      sim.patternCenter = { x: wallX, y: cy };
      sim.patternRadius = Math.floor(Math.min(sim.width - wallX - sim.pml - 8, sim.height * 0.35));
      sim.patternSector = 'forward';
      sim.setProbe(Math.floor(sim.width * 0.78), cy);
    },
  },
  {
    id: 'dielectric-lens',
    name: '介质凸透镜聚焦',
    subtitle: '相对介电常数 εr = 4.0 的双凸介质使电磁波减速并汇聚成焦点',
    defaultWavelength: 14,
    supportsSteer: false,
    build(sim, { wavelength = 14, sourceMode = 'cw' } = {}) {
      sim.clearGeometry();
      const lensX = Math.floor(sim.width * 0.46);
      const cy = Math.floor(sim.height * 0.5);
      const rSphere = 56;
      const halfThick = 11;
      const cLeft = lensX + (rSphere - halfThick);
      const cRight = lensX - (rSphere - halfThick);

      for (let y = sim.pml + 8; y < sim.height - sim.pml - 8; y++) {
        for (let x = lensX - halfThick - 2; x <= lensX + halfThick + 2; x++) {
          const d1 = (x - cLeft) * (x - cLeft) + (y - cy) * (y - cy);
          const d2 = (x - cRight) * (x - cRight) + (y - cy) * (y - cy);
          if (d1 <= rSphere * rSphere && d2 <= rSphere * rSphere) {
            sim.setCell(x, y, { type: MATERIAL_DIELECTRIC, epsR: 4.0 });
          }
        }
      }
      sim.rebuildCoefficients();

      // 左侧平面波线源
      const srcX = Math.max(sim.pml + 10, Math.floor(sim.width * 0.16));
      const sources = [];
      for (let y = sim.pml + 16; y <= sim.height - sim.pml - 16; y += 3) {
        sources.push({ x: srcX, y, wavelength, amplitude: 0.32, phase: 0, mode: sourceMode });
      }
      sim.setSources(sources);
      sim.patternCenter = { x: lensX, y: cy };
      sim.patternRadius = Math.floor(sim.height * 0.34);
      sim.patternSector = 'forward';
      sim.setProbe(Math.floor(sim.width * 0.72), cy);
    },
  },
  {
    id: 'waveguide',
    name: '金属波导与截止现象',
    subtitle: '电磁波沿金属波导拐弯传输；调大波长超过 2a 后进入截止态迅速衰减',
    defaultWavelength: 16,
    supportsSteer: false,
    build(sim, { wavelength = 16, sourceMode = 'cw' } = {}) {
      sim.clearGeometry();
      const a = 24; // 波导宽度，TE10 截止波长 lambda_c = 2a = 48
      const yTop = Math.floor(sim.height * 0.34);
      const yBot = yTop + a;
      const xStart = sim.pml + 8;
      const xBend = Math.floor(sim.width * 0.56);
      const xRight = xBend + a;
      const yEnd = sim.height - sim.pml - 8;

      // 水平段上下金属壁 + 90 度弯头向下出口
      sim.paintRect(xStart, yTop - 2, xRight + 2, yTop, { type: MATERIAL_PEC });
      sim.paintRect(xStart, yBot, xBend, yBot + 2, { type: MATERIAL_PEC });
      sim.paintRect(xBend - 2, yBot, xBend, yEnd, { type: MATERIAL_PEC });
      sim.paintRect(xRight, yTop, xRight + 2, yEnd, { type: MATERIAL_PEC });
      // 左端封闭金属背墙
      sim.paintRect(xStart - 2, yTop - 2, xStart, yBot + 2, { type: MATERIAL_PEC });

      // 45 度切角匹配弯头，减少拐角反射
      for (let k = 0; k < 10; k++) {
        sim.paintRect(xRight - 9 + k, yTop, xRight, yTop + k + 1, { type: MATERIAL_PEC });
      }

      sim.setSources([
        { x: xStart + 8, y: Math.round((yTop + yBot) / 2), wavelength, amplitude: 1.5, phase: 0, mode: sourceMode },
      ]);
      sim.patternCenter = { x: Math.round((xBend + xRight) / 2), y: Math.round((yTop + yBot) / 2) };
      sim.patternRadius = Math.floor(sim.height * 0.32);
      sim.patternSector = 'full';
      sim.setProbe(Math.round((xBend + xRight) / 2), Math.floor(sim.height * 0.72));
    },
  },
  {
    id: 'parabolic-dish',
    name: '抛物面反射天线',
    subtitle: '焦点馈源经金属抛物面反射后，合成高增益定向平行波束',
    defaultWavelength: 15,
    supportsSteer: false,
    build(sim, { wavelength = 15, sourceMode = 'cw' } = {}) {
      sim.clearGeometry();
      const vertexX = Math.floor(sim.width * 0.24);
      const cy = Math.floor(sim.height * 0.5);
      const focal = 18;
      const halfAperture = Math.min(48, Math.floor(sim.height * 0.34));

      for (let dy = -halfAperture; dy <= halfAperture; dy++) {
        const px = Math.round(vertexX + (dy * dy) / (4 * focal));
        sim.paintRect(px - 1, cy + dy, px + 1, cy + dy + 1, { type: MATERIAL_PEC });
      }

      sim.setSources([
        { x: vertexX + focal, y: cy, wavelength, amplitude: 1.6, phase: 0, mode: sourceMode },
      ]);
      sim.patternCenter = { x: vertexX + focal, y: cy };
      sim.patternRadius = Math.floor(Math.min(sim.width - (vertexX + focal) - sim.pml - 8, sim.height * 0.36));
      sim.patternSector = 'full';
      sim.setProbe(Math.floor(sim.width * 0.78), cy);
    },
  },
  {
    id: 'stealth-scatter',
    name: '散射体与吸波涂覆',
    subtitle: '金属圆柱外覆半圈吸波材料，对比迎波面反射与后方阴影区绕射',
    defaultWavelength: 16,
    supportsSteer: false,
    build(sim, { wavelength = 16, sourceMode = 'cw' } = {}) {
      sim.clearGeometry();
      const cx = Math.floor(sim.width * 0.52);
      const cy = Math.floor(sim.height * 0.5);
      // 外层吸波涂层 + 内部金属圆柱
      sim.paintDisk(cx, cy, 19, { type: MATERIAL_ABSORBER, sigma: 0.45 });
      sim.paintDisk(cx, cy, 13, { type: MATERIAL_PEC });

      const srcX = Math.max(sim.pml + 10, Math.floor(sim.width * 0.18));
      const sources = [];
      for (let y = sim.pml + 14; y <= sim.height - sim.pml - 14; y += 3) {
        sources.push({ x: srcX, y, wavelength, amplitude: 0.35, phase: 0, mode: sourceMode });
      }
      sim.setSources(sources);
      sim.patternCenter = { x: cx, y: cy };
      sim.patternRadius = Math.floor(sim.height * 0.35);
      sim.patternSector = 'full';
      sim.setProbe(Math.floor(sim.width * 0.78), cy);
    },
  },
];

export function getPresetById(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[0];
}
