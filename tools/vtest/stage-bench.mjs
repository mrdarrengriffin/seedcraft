// node stage-bench.mjs [seed] [n] — steady-state ms/chunk per stage of chunkgen (biomes, noise fill, material rules, carvers).
import { pathToFileURL } from 'node:url';
const { createChunkGenerator } = await import(process.env.VANILLA ? pathToFileURL(process.env.VANILLA + '/chunkgen.js') : '../../demo/vanilla/chunkgen.js');
import { fileLoader } from './loader.mjs';
const seed = process.argv[2] ?? '20261130', N = +(process.argv[3] ?? 120);
let t = performance.now();
const cg = createChunkGenerator(seed, fileLoader());
const tInit = performance.now() - t;
const st = { biomes: 0, fill: 0, rules: 0, carvers: 0 };
function one(cx, cz, acc) {
  let t0 = performance.now();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) cg.biomes.chunkBiomes(cx + i, cz + j); let t1 = performance.now(); if (acc) st.biomes += t1 - t0;
  const chunk = cg.surface.newChunk(cx, cz); t0 = performance.now(); if (acc) st.fill += t0 - t1;
  cg.surface.buildSurface(chunk); t1 = performance.now(); if (acc) st.rules += t1 - t0;
  cg.carvers.carve(chunk); t0 = performance.now(); if (acc) st.carvers += t0 - t1;
  chunk.ctx.close();
}
t = performance.now(); one(200, 200, false); const tFirst = performance.now() - t;
for (let i = 0; i < 20; i++) one(-100 + i, 77, false);
t = performance.now();
for (let i = 0; i < N; i++) one(+(process.env.X ?? 30) + (i % 12), +(process.env.Z ?? -40) + Math.floor(i / 12), true);
const tot = (performance.now() - t) / N;
console.log(`init ${tInit.toFixed(0)} ms, first chunk ${tFirst.toFixed(0)} ms; steady ${tot.toFixed(1)} ms/chunk = ` +
  Object.entries(st).map(([k, v]) => `${k} ${(v / N).toFixed(1)}`).join(', '));
