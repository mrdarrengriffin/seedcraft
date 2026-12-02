// Compare demo/vanilla/noise.js against Probe "noise" output (layer setup, point get(), bulk addToVolume()).
import fs from 'node:fs';
import path from 'node:path';
import { Xoroshiro } from '../../demo/vanilla/random.js';
import { NormalNoise, makeVolume } from '../../demo/vanilla/noise.js';
import { refUrl, toolsUrl } from './tools-dir.mjs';

const seed = BigInt(process.argv[2] ?? '20261130');
const root = toolsUrl('vanilla/data/minecraft/worldgen/noise/');
const lines = fs.readFileSync(refUrl(`noise-${seed}.txt`), 'utf8').trim().split(/\r?\n/);
const POINTS = [[0, 0, 0], [0.5, 0.25, 0.125], [123.456, -45.5, 678.9], [-1000.25, 70, 2000.75], [12345.6, 200.2, -54321.1],
  [-0.001, 63.999, 1e-9], [3e6, -60, -2.5e6], [-17.3, 13.7, 99.1]];
const rs = Xoroshiro.fromSeed(seed).forkPositional();
const cache = new Map();
function inst(name) {
  if (!cache.has(name)) {
    const json = JSON.parse(fs.readFileSync(new URL(name + '.json', root), 'utf8'));
    const stack = new NormalNoise(json).create(rs.fromHashOf('minecraft:' + name));
    const vol = makeVolume(3, 5, 2, -37, -64, 1001, 4, 8, 4);
    const buf = new Float32Array(vol.size);
    stack.addToVolume(buf, vol, 1.0, 0.5, 1.0);
    cache.set(name, { stack, buf });
  }
  return cache.get(name);
}
const stats = {};
const bump = (k, ok) => { stats[k] ??= [0, 0]; stats[k][ok ? 0 : 1]++; };
let shown = 0;
for (const l of lines) {
  const p = l.split(' '), tag = p[0], name = p[1];
  const { stack, buf } = inst(name);
  let ok;
  if (tag === 'noise.layers') ok = +p[2] === stack.n;
  else if (tag === 'noise.layer') {
    const i = +p[2];
    const n = stack.noises[i];
    ok = +p[3] === stack.freqs[i] && Math.fround(+p[4]) === stack.amps[i] && +p[5] === n.ox && +p[6] === n.oy && +p[7] === n.oz && +p[8] === n.p[0];
  } else if (tag === 'noise.get') {
    const q = POINTS[+p[2]];
    ok = Math.fround(+p[3]) === stack.get(q[0], q[1], q[2]);
  } else if (tag === 'noise.vol') ok = Math.fround(+p[3]) === buf[+p[2]];
  bump(tag, ok);
  if (!ok && shown++ < 15) console.log('MISMATCH', l);
}
for (const [k, [a, b]] of Object.entries(stats)) console.log(`${k}: ${a}/${a + b} exact`);
process.exitCode = Object.values(stats).some(s => s[1]) ? 1 : 0;
