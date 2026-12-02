// Compare demo/vanilla/density.js against Probe "df" output: uncached point samples and bulk volume samples
// for every overworld density function and the aquifer functions from noise_settings/overworld.json.
import fs from 'node:fs';
import { createDensityContext, SamplerContext, makeVolume } from '../../demo/vanilla/density.js';
import { fileLoader } from './loader.mjs';
import { refUrl } from './tools-dir.mjs';

const seed = BigInt(process.argv[2] ?? '20261130');
const loader = fileLoader();
const dc = createDensityContext(seed, loader);
const settings = loader.json('minecraft/worldgen/noise_settings/overworld.json');
const lines = fs.readFileSync(refUrl(`df-${seed}.txt`), 'utf8').trim().split(/\r?\n/);
const PTS = [[0, 0, 0], [13, 64, -7], [-1000, 70, 2000], [12345, 200, -54321], [5, -60, 5], [-17, 13, 99], [1024, 100, 1024], [-333, -20, 777], [100, 320, -100], [8, 0, 8]];
const VOLS = [makeVolume(3, 4, 2, -37, -64, 1001, 4, 8, 4), makeVolume(2, 3, 2, 30, 61, -5, 1, 1, 1), makeVolume(5, 1, 5, -16, 0, 32, 4, 1, 4)];
const memo = new Map();
function get(name) {
  if (!memo.has(name)) {
    const fn = name.startsWith('noise_settings:') ? settings.aquifers[name.slice(15)] : name;
    const s = dc.getSampler(fn);
    const vols = VOLS.map(v => { const b = new Float32Array(v.size); s.sampleVolume(new SamplerContext(), b, v); return b; });
    memo.set(name, { s, vols });
  }
  return memo.get(name);
}
const stats = new Map();
let shown = 0;
for (const l of lines) {
  const [tag, name, i, val] = l.split(' ');
  const { s, vols } = get(name);
  let js;
  if (tag === 'df.point') { const p = PTS[+i]; js = s.sampleValue(new SamplerContext(), p[0], p[1], p[2]); }
  else { const [v, k] = i.split('.').map(Number); js = vols[v][k]; }
  const ok = Math.fround(+val) === js || (Number.isNaN(+val) && Number.isNaN(js));
  const key = tag + ' ' + name;
  const st = stats.get(key) ?? [0, 0]; st[ok ? 0 : 1]++; stats.set(key, st);
  if (!ok && shown++ < 20) console.log('MISMATCH', l, 'js', js);
}
let tot = [0, 0];
for (const [k, [a, b]] of stats) { tot[0] += a; tot[1] += b; if (b) console.log(`${k}: ${a}/${a + b}`); }
console.log(`density functions: ${tot[0]}/${tot[0] + tot[1]} exact`);
process.exitCode = tot[1] ? 1 : 0;
