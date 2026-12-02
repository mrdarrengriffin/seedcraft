// node ab-bench.mjs <old vanilla dir> [seed] [cx] [cz] [n] — the same chunks through an old copy of the generator and this one,
// interleaved chunk by chunk (both see the same machine load), per stage (biomes, noise fill, rules, carvers / 26.4 terrain):
// the sum of each stage's times over the chunks, and the median of the per-chunk new/old ratio. Blocks are compared too.
import { pathToFileURL } from 'node:url';
import { fileLoader } from './loader.mjs';
const [dir, seed = '20261130', X = '9', Z = '1', n = '8'] = process.argv.slice(2);
const A = await import(pathToFileURL(dir + '/chunkgen.js')), B = await import('../../demo/vanilla/chunkgen.js');
const ga = A.createChunkGenerator(seed, fileLoader()), gb = B.createChunkGenerator(seed, fileLoader());
const v264 = !!ga.gen.version?.startsWith?.('26.4');
function one(cg, cx, cz, t) {
  let t0 = performance.now();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) cg.biomes.chunkBiomes(cx + i, cz + j);
  let t1 = performance.now(); t.biomes += t1 - t0;
  const chunk = cg.surface.newChunk(cx, cz); t0 = performance.now(); t.fill += t0 - t1;
  if (v264) { const m = cg.carvers.buildMask(cx, cz); t1 = performance.now(); t.carvers += t1 - t0; cg.surface.buildTerrain264(chunk, m.any ? m : null); t0 = performance.now(); t.rules += t0 - t1; }
  else { cg.surface.buildSurface(chunk); t1 = performance.now(); t.rules += t1 - t0; cg.carvers.carve(chunk); t0 = performance.now(); t.carvers += t0 - t1; }
  chunk.ctx.close();
  return chunk.blocks;
}
const z = () => ({ biomes: 0, fill: 0, rules: 0, carvers: 0 });
for (let i = 0; i < 10; i++) { one(ga, -200 + i, 50, z()); one(gb, -200 + i, 50, z()); }   // warm-up
const SA = z(), SB = z(), ratios = { biomes: [], fill: [], rules: [], carvers: [], total: [] };
let diff = 0;
for (let i = 0; i < +n; i++) for (let j = 0; j < +n; j++) {
  const ta = z(), tb = z(), first = (i + j) & 1;
  let ba, bb;
  if (first) { ba = one(ga, +X + i, +Z + j, ta); bb = one(gb, +X + i, +Z + j, tb); } else { bb = one(gb, +X + i, +Z + j, tb); ba = one(ga, +X + i, +Z + j, ta); }
  for (let k = 0; k < ba.length; k++) if (ga.STATES.names[ba[k]] !== gb.STATES.names[bb[k]]) { diff++; break; }
  for (const k in ta) { SA[k] += ta[k]; SB[k] += tb[k]; ratios[k].push(tb[k] / ta[k]); }
  ratios.total.push(Object.values(tb).reduce((a, b) => a + b) / Object.values(ta).reduce((a, b) => a + b));
}
const N = +n * +n, med = a => a.sort((x, y) => x - y)[a.length >> 1];
console.log(`${N} chunks, ${diff} differ; ms/chunk old → new (median ratio):`);
for (const k of Object.keys(SA)) console.log(`  ${k.padEnd(8)} ${(SA[k] / N).toFixed(1).padStart(6)} → ${(SB[k] / N).toFixed(1).padStart(6)}  (${med(ratios[k]).toFixed(3)})`);
const ta = Object.values(SA).reduce((a, b) => a + b) / N, tb = Object.values(SB).reduce((a, b) => a + b) / N;
console.log(`  ${'total'.padEnd(8)} ${ta.toFixed(1).padStart(6)} → ${tb.toFixed(1).padStart(6)}  (${med(ratios.total).toFixed(3)})`);
if (diff) process.exit(1);
