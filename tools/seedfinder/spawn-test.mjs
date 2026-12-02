// node tools/seedfinder/spawn-test.mjs — demo/seedfinder/spawn.js against world spawns the real server chose (level.dat of the
// reference worlds under TOOLS_DIR, e.g. tools/server-locate-<seed>/). Seeds and spawns: below (add more as worlds are made).
import { createDensityContext } from '../../demo/vanilla/density.js';
import { findSpawnChunk, spawnBlock } from '../../demo/seedfinder/spawn.js';
import { fileLoader } from '../vtest/loader.mjs';
const loader = fileLoader();
const settings = loader.json('minecraft/worldgen/noise_settings/overworld.json');
// [seed, spawn x, spawn z] from level.dat (Data.spawn.pos) of server worlds made with the 26.3 server
const REF = [['1', 160, 160], ['20261130', 0, 0], ['-4172144997902289642', -448, -432], ...(process.env.SPAWN_REF ? JSON.parse(process.env.SPAWN_REF) : [])];
let bad = 0;
for (const [seed, x, z] of REF) {
  const t = performance.now();
  const dc = createDensityContext(BigInt(seed), loader, {});
  const [sx, sz] = spawnBlock(findSpawnChunk(dc, settings));
  const ok = sx === x && sz === z; if (!ok) bad++;
  console.log(seed, 'spawn', sx, sz, ok ? 'matches the server' : `server: ${x} ${z}`, `(${(performance.now() - t).toFixed(1)} ms)`);
}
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
    return m * 4194304 + ((Math.imul(x, x) + Math.imul(z, z)) | 0);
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
  let t = performance.now(); const a = findSpawnChunk(createDensityContext(seed, loader, {}), settings); tFast += performance.now() - t;
  t = performance.now(); const b = plain(createDensityContext(seed, loader, {})); tPlain += performance.now() - t;
  if (a[0] === b[0] && a[1] === b[1]) same++; else { bad++; console.log('DIFFERS', seed, a, b); }
}
console.log(`pruned search = plain search for ${same} / ${RANDOM} random seeds (${(tFast / RANDOM).toFixed(2)} ms vs ${(tPlain / RANDOM).toFixed(2)} ms a seed)`);
process.exitCode = bad ? 1 : 0;
