// Compare demo/vanilla/random.js against Probe "rng" output (tools/vtest/ref/rng-<seed>.txt).
import fs from 'node:fs';
import { Xoroshiro, Legacy, seedFromHashOf, getSeed, toLong } from '../../demo/vanilla/random.js';
import { refUrl } from './tools-dir.mjs';

const seed = BigInt(process.argv[2] ?? '20261130');
const ref = new Map(fs.readFileSync(refUrl(`rng-${seed}.txt`), 'utf8').trim().split(/\r?\n/)
  .map(l => { const p = l.split(' '); return [p[0] + ' ' + p[1], p.slice(2).join(' ')]; }));
const got = new Map();
const put = (k, i, v) => got.set(k + ' ' + i, String(v));

let x = Xoroshiro.fromSeed(seed);
for (let i = 0; i < 4; i++) put('xo.nextLong', i, x.nextLong());
for (let i = 0; i < 4; i++) put('xo.nextInt256', i, x.nextIntBound(256));
for (let i = 0; i < 4; i++) put('xo.nextInt1000', i, x.nextIntBound(1000));
for (let i = 0; i < 4; i++) put('xo.nextDouble', i, x.nextDouble());
for (let i = 0; i < 4; i++) put('xo.nextFloat', i, x.nextFloat());
const pf = Xoroshiro.fromSeed(seed).forkPositional();
put('xo.pos.terrain.nextLong', 0, pf.fromHashOf('minecraft:terrain').nextLong());
put('xo.pos.at', 0, pf.at(12, -34, 56).nextLong());
put('xo.pos.fork.at', 0, pf.fromHashOf('minecraft:aquifer').forkPositional().at(-3, 4, -7).nextIntBound(10));
const h = seedFromHashOf('octave_-9');
got.set('md5 octave_-9', toLong(h[0], h[1]) + ' ' + toLong(h[2], h[3]));
put('mth.getSeed', 0, getSeed(123456, -64, -987654));
put('mth.getSeed', 1, getSeed(-5, 300, 7));
let l = Legacy.fromSeed(seed);
for (let i = 0; i < 4; i++) put('lg.nextInt', i, l.nextInt());
for (let i = 0; i < 4; i++) put('lg.nextInt100', i, l.nextIntBound(100));
for (let i = 0; i < 4; i++) put('lg.nextInt64', i, l.nextIntBound(64));
for (let i = 0; i < 4; i++) put('lg.nextLong', i, l.nextLong());
for (let i = 0; i < 4; i++) put('lg.nextDouble', i, l.nextDouble());
for (let i = 0; i < 4; i++) put('lg.nextFloat', i, l.nextFloat());
put('lg.pos.at', 0, Legacy.fromSeed(seed).forkPositional().at(1, 2, 3).nextLong());

let ok = 0, bad = 0;
for (const [k, v] of ref) {
  const g = got.get(k);
  const isFloat = /nextFloat/.test(k), isDouble = /nextDouble/.test(k);
  const same = isFloat ? Math.fround(+v) === g * 1 : isDouble ? +v === +g : v === g;
  if (same) ok++; else { bad++; console.log('MISMATCH', k, 'java', v, 'js', g); }
}
console.log(`rng: ${ok}/${ok + bad} exact`);
process.exitCode = bad ? 1 : 0;
