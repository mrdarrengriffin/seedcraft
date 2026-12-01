// node surface-diff.mjs [seed] [world] [mode] [rects…]
//   world: tools/server-<seed>-<world> (default no-features-structures: features + structures off, carvers on)
//   mode:  carvers (default: full pipeline) | surface (no carvers; use with a *stripped* world)
//   rects: cx0,cz0,cx1,cz1 … (default -8,-8,7,7), or @file to read them from a file (e.g. @areas.txt)
// Compares chunkgen.js generateChunkNoFeatures block states (incl. properties) and stored biomes with the region files.
// Region palettes write default states as a bare name; those are expanded to full default-state strings first.
import fs from 'node:fs';
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { fileLoader } from './loader.mjs';

const [seed = '20261130', world = 'no-features-structures', mode = 'carvers', ...rectArgs] = process.argv.slice(2);
let rects = rectArgs.length ? rectArgs : ['-8,-8,7,7'];
if (rects[0]?.startsWith('@')) rects = fs.readFileSync(new URL(rects[0].slice(1), import.meta.url), 'utf8').trim().split(/\s+/);
rects = rects.map(r => r.split(',').map(Number));
const dir = decodeURIComponent(new URL(`../server-${seed}-${world}/world/dimensions/minecraft/overworld/region`, import.meta.url).pathname).replace(/^\/([A-Z]:)/, '$1');
const cg = createChunkGenerator(seed, fileLoader(), { carvers: mode !== 'surface' });
const norm = new Map();
const refName = n => { let v = norm.get(n); if (v === undefined) norm.set(n, v = n.includes('[') ? n : defaultState(n)); return v; };

let tot = 0, ok = 0, bTot = 0, bOk = 0, ms = 0, n = 0, missing = 0;
const bad = new Map(), perChunk = [];
// warm-up (RTree, rule compile, JIT) so ms/chunk is steady state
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
  for (let y = g.minY; y < g.minY + g.height; y += 4) for (let z = 0; z < 16; z += 4) for (let x = 0; x < 16; x += 4) { bTot++; if (c.biomeAt(x, y, z) === g.biomeAt(x, y, z)) bOk++; }
}
console.log(`seed ${seed}, world server-${seed}-${world}, mode ${mode}, ${n} chunks${missing ? ` (${missing} missing)` : ''}`);
console.log(`blocks: ${ok}/${tot} exact = ${(100 * ok / tot).toFixed(5)}%  (${tot - ok} differ)`);
console.log(`biomes: ${bOk}/${bTot} quarts = ${(100 * bOk / bTot).toFixed(4)}%`);
console.log(`generateChunkNoFeatures: ${(ms / n).toFixed(1)} ms/chunk (steady state, includes noise fill)`);
if (bad.size) {
  console.log('\nmismatches (ref <- ours), count, first example:');
  for (const [k, [cnt, ex]] of [...bad].sort((a, b) => b[1][0] - a[1][0]).slice(0, 40)) console.log(`  ${String(cnt).padStart(7)}  ${k}   e.g. ${ex}`);
  console.log('chunks with differences:', perChunk.slice(0, 30).map(([k, v]) => `${k}:${v}`).join(' '));
}
