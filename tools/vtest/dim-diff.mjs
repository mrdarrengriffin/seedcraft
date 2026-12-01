// node dim-diff.mjs <dim> [seed] [world] [mode] [rects…]
//   dim:   nether | end | overworld
//   world: $TOOLS_DIR/server-<seed>-<world> (default dims-nfs: features + structures off, carvers on; refgen-dims.mjs)
//   mode:  carvers (default) | surface (no carvers; use with a stripped world, e.g. dims-stripped)
//   rects: cx0,cz0,cx1,cz1 … (default: every rectangle of that dimension in dims-rects below)
// Block states (incl. properties) and stored biomes of chunkgen.js generateChunkNoFeatures vs the region files.
import fs from 'node:fs';
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { fileLoader } from './loader.mjs';
import { regionDir, parseRects } from './dims-common.mjs';

export const DIM_RECTS = {
  nether: ['-8,-8,7,7', '40,-60,47,-53'],
  end: ['-5,-5,4,4', '62,-8,77,7', '-200,100,-193,107'],
  overworld: ['-8,-8,7,7'],
};
const [dim = 'nether', seed = '20261130', world = 'dims-nfs', mode = 'carvers', ...rectArgs] = process.argv.slice(2);
const rects = parseRects(rectArgs, DIM_RECTS[dim]);
const dir = regionDir(seed, world, dim);
const cg = createChunkGenerator(seed, fileLoader(), { carvers: mode !== 'surface', dimension: dim });
const norm = new Map();
const refName = n => { let v = norm.get(n); if (v === undefined) norm.set(n, v = n.includes('[') ? n : defaultState(n)); return v; };

let tot = 0, ok = 0, bTot = 0, bOk = 0, ms = 0, n = 0, missing = 0;
const bad = new Map(), badB = new Map(), perChunk = [];
cg.generateChunkNoFeatures(1000, 1000, { keepChunk: false });
for (const [x0, z0, x1, z1] of rects) for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  const c = readChunk(dir, cx, cz);
  if (!c || c.status !== 'minecraft:full') { missing++; continue; }
  const t = performance.now();
  const g = cg.generateChunkNoFeatures(cx, cz, { keepChunk: false });
  ms += performance.now() - t; n++;
  let cb = 0;
  for (let y = g.minY; y < g.minY + g.height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const r = refName(c.blockAt(x, y, z)), o = g.blockAt(x, y, z);
    tot++;
    if (r === o) { ok++; continue; }
    cb++;
    const k = `${r}  <-ours-  ${o}`; const e = bad.get(k) ?? [0, `chunk ${cx},${cz} local ${x} ${y} ${z}`]; e[0]++; bad.set(k, e);
  }
  if (cb) perChunk.push([`${cx},${cz}`, cb]);
  for (let y = g.minY; y < g.minY + g.height; y += 4) for (let z = 0; z < 16; z += 4) for (let x = 0; x < 16; x += 4) {
    bTot++; const r = c.biomeAt(x, y, z), o = g.biomeAt(x, y, z);
    if (r === o) bOk++; else { const k = `${r} <-ours- ${o}`; const e = badB.get(k) ?? [0, `chunk ${cx},${cz} ${x} ${y} ${z}`]; e[0]++; badB.set(k, e); }
  }
}
console.log(`${dim}, seed ${seed}, world server-${seed}-${world}, mode ${mode}, ${n} chunks${missing ? ` (${missing} missing)` : ''}`);
console.log(`blocks: ${ok}/${tot} exact = ${(100 * ok / tot).toFixed(5)}%  (${tot - ok} differ)`);
console.log(`biomes: ${bOk}/${bTot} quarts = ${(100 * bOk / bTot).toFixed(4)}%`);
console.log(`generateChunkNoFeatures: ${(ms / n).toFixed(1)} ms/chunk`);
for (const [k, [cnt, ex]] of badB) console.log(`  biome ${cnt}  ${k}  e.g. ${ex}`);
if (bad.size) {
  console.log('\nmismatches (ref <- ours), count, first example:');
  for (const [k, [cnt, ex]] of [...bad].sort((a, b) => b[1][0] - a[1][0]).slice(0, 30)) console.log(`  ${String(cnt).padStart(7)}  ${k}   e.g. ${ex}`);
  console.log('chunks with differences:', perChunk.slice(0, 30).map(([k, v]) => `${k}:${v}`).join(' '));
}
