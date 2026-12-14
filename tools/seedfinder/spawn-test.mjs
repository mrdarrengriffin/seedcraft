// node tools/seedfinder/spawn-test.mjs — demo/seedfinder/spawn.js (through the seed finder's own Searcher, as a search runs it)
// against world spawns the real server chose. Seeds and spawns: below for 26.3 (add more as worlds are made); with VERSION=<an
// older version> and TOOLS_DIR=<its folder> (tools/version-facts.mjs), every server-<seed>-* world there of the normal world
// type: its level.dat spawn must be in the chunk the search finds (the seed finder is exact to the chunk).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { findSpawnChunk, spawnBlock, spawnFitness } from '../../demo/seedfinder/spawn.js';
import { Searcher } from '../../demo/seedfinder/search.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from '../vtest/loader.mjs';
import { TOOLS } from '../vtest/tools-dir.mjs';
const loader = fileLoader();
const settings = loader.json('minecraft/worldgen/noise_settings/overworld.json');
const S = new Searcher(loader, () => null), source = seed => S.seedCtx(seed).spawnSource;
// [seed, spawn x, spawn z] from level.dat (Data.spawn.pos) of server worlds made with the 26.3 server
let REF = [['1', 160, 160], ['20261130', 0, 0], ['-4172144997902289642', -448, -432], ...(process.env.SPAWN_REF ? JSON.parse(process.env.SPAWN_REF) : [])];
let chunkOnly = false;
if (process.env.VERSION) {
  chunkOnly = true; REF = [];
  const seen = new Set();
  for (const d of fs.readdirSync(TOOLS).filter(d => d.startsWith('server-')).sort()) {
    const lf = path.join(TOOLS, d, 'world/level.dat'), pf = path.join(TOOLS, d, 'server.properties');
    if (!fs.existsSync(lf) || !fs.existsSync(pf)) continue;
    const props = fs.readFileSync(pf, 'utf8'), seed = /level-seed=(.*)/.exec(props)?.[1]?.trim(), type = /level-type=(.*)/.exec(props)?.[1]?.trim();
    if (!seed || (type && !/normal$/.test(type)) || seen.has(seed)) continue;
    seen.add(seed);
    const D = parseNBT(zlib.gunzipSync(fs.readFileSync(lf))).Data, sp = D.spawn ? [...D.spawn.pos] : [D.SpawnX, D.SpawnY, D.SpawnZ];
    REF.push([seed, Number(sp[0]), Number(sp[2])]);
  }
}
let bad = 0;
for (const [seed, x, z] of REF) {
  const t = performance.now();
  const [sx, sz] = spawnBlock(findSpawnChunk(source(BigInt(seed)), settings, S.version));
  const ok = chunkOnly ? sx === (x & ~15) && sz === (z & ~15) : sx === x && sz === z; if (!ok) bad++;
  console.log(seed, chunkOnly ? 'spawn chunk from' : 'spawn', sx, sz, ok ? 'matches the server' : `server: ${x} ${z}`, `(level.dat ${x} ${z}; ${(performance.now() - t).toFixed(1)} ms)`);
}
console.log(`${REF.length - bad} / ${REF.length} spawns match`);
process.exitCode = bad ? 1 : 0;

// the pruned search against a plain transcription of NoiseSpawnFinder (every position, every function) for random seeds
import { spawnTargets } from '../../demo/seedfinder/spawn.js';
import { SamplerContext } from '../../demo/vanilla/density.js';
function plain(dc) {
  const T = spawnTargets(dc, settings), ctx = new SamplerContext(), q = v => Math.trunc(Math.fround(v * 10000));
  const fit = (x, z) => {
    const qx = (x >> 2) << 2, qz = (z >> 2) << 2;
    let m = Infinity;
    for (const t of T) { let f = 0; t.fns.forEach((fn, k) => { const v = q(fn.sampleValue(ctx, qx, 0, qz)); const d = v > t.hi[k] ? v - t.hi[k] : t.lo[k] > v ? t.lo[k] - v : 0; f += d * d; }); m = Math.min(m, f); }
    const F = spawnFitness(S.version); return m * F.scale + F.bias(x, z);
  };
  let bx = 0, bz = 0, best = fit(0, 0);
  for (const [maxR, inc] of [[2048, 512], [512, 32]]) {
    let a = 0, r = inc; const ox = bx, oz = bz;
    while (r <= maxR) { const x = ox + Math.trunc(Math.sin(a) * r), z = oz + Math.trunc(Math.cos(a) * r), f = fit(x, z); if (f < best) { best = f; bx = x; bz = z; } a = Math.fround(a + Math.fround(inc / r)); if (a > Math.PI * 2) { a = 0; r = Math.fround(r + inc); } }
  }
  return [bx >> 4, bz >> 4];
}
const RANDOM = +(process.env.SPAWN_RANDOM ?? 60);
let same = 0, tFast = 0, tPlain = 0;
for (let i = 0; i < RANDOM; i++) {
  const seed = BigInt.asIntN(64, BigInt(Math.floor(Math.random() * 2 ** 32)) << 32n | BigInt(Math.floor(Math.random() * 2 ** 32)));
  let t = performance.now(); const a = findSpawnChunk(source(seed), settings, S.version); tFast += performance.now() - t;
  t = performance.now(); const b = plain(source(seed)); tPlain += performance.now() - t;
  if (a[0] === b[0] && a[1] === b[1]) same++; else { bad++; console.log('DIFFERS', seed, a, b); }
}
console.log(`pruned search = plain search for ${same} / ${RANDOM} random seeds (${(tFast / RANDOM).toFixed(2)} ms vs ${(tPlain / RANDOM).toFixed(2)} ms a seed)`);
process.exitCode = bad ? 1 : 0;
