import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLabUrl, LAB_SUITE, parseHandoffParams } from '../src/suite.js';

test('LAB_SUITE 包含全部 7 个实验室且端口唯一', () => {
  assert.equal(LAB_SUITE.length, 7);
  const ports = new Set(LAB_SUITE.map((x) => x.port));
  assert.equal(ports.size, 7);
});

test('buildLabUrl 区分本地端口与 GitHub Pages 子目录并拼接参数', () => {
  const localUrl = buildLabUrl('ruochu-rf', { from: 'em', freqMhz: 2450, empty: '' }, { hostname: '127.0.0.1' });
  assert.equal(localUrl, 'http://127.0.0.1:4186/?from=em&freqMhz=2450');

  const prodUrl = buildLabUrl('ruochu-dsp', { from: 'spice', fc: 159 }, { hostname: 'ruochuawa.github.io' });
  assert.equal(prodUrl, 'https://ruochuawa.github.io/ruochu-dsp/?from=spice&fc=159');

  const parsed = parseHandoffParams('?from=em&freqMhz=2450&r=72&x=18');
  assert.deepEqual(parsed, { from: 'em', freqMhz: '2450', r: '72', x: '18' });
});
