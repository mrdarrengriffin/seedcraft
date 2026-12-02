// node dim-feature-diff.mjs <dim> [seed] [world] [rects…] [--mode=shared|isolated] [--explain] [--structures]
//   world: $TOOLS_DIR/server-<seed>-<world> (default dims-feat: features on, structures off; refgen-dims.mjs)
// decorate.js final chunks vs the region files for the Nether / End: overall block match, "feature blocks" (reference differs
// from the no-features chunk) reproduced, and mismatches grouped by block.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { parseNBT } from '../../demo/nbt.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { STATES } from '../../demo/vanilla/surface.js';
import { fileLoader } from './loader.mjs';
import { regionDir, parseRects } from './dims-common.mjs';
import { toolsUrl } from './tools-dir.mjs';

export const FEAT_RECTS = { nether: ['-7,-7,6,6', '11,11,20,20', '41,-59,46,-54'], end: ['-6,-6,6,6', '63,-7,76,6', '-199,101,-194,106'] };
const args = process.argv.slice(2), opts = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const [dim = 'nether', seed = '20261130', world = 'dims-feat', ...rectArgs] = args.filter(a => !a.startsWith('--'));
const rects = parseRects(rectArgs, FEAT_RECTS[dim]);
const dir = regionDir(seed, world, dim);
const loader = fileLoader();
const cg = createChunkGenerator(seed, loader, { dimension: dim });
const deco = createDecorator(cg, loader, { mode: opts.mode ?? 'shared' });
if (opts.structures) {
  const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); };
  const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim });
  deco.setStructures({ sg, placer: createPlacer(sg, deco.B) });
}
const norm = new Map();
const refName = n => { let v = norm.get(n); if (v === undefined) norm.set(n, v = n.includes('[') ? n : defaultState(n)); return v; };
const isoCache = new Map();
function isolatedWrites(cx, cz) {
  const k = cx + ',' + cz; let w = isoCache.get(k); if (w) return w;
  const W = deco.newWorld(); deco.decorateOnly(W, cx, cz); w = new Map();
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const r = W.peek(cx + dx, cz + dz); if (r) w.set((cx + dx) + ',' + (cz + dz), r.blocks); }
  if (isoCache.size > 400) isoCache.clear();
  isoCache.set(k, w); return w;
}
let tot = 0, ok = 0, featTot = 0, featOk = 0, n = 0, missing = 0, ms = 0, explained = 0;
const bad = new Map(), perChunk = [], featByBlock = new Map();
for (const [x0, z0, x1, z1] of rects) for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  const c = readChunk(dir, cx, cz);
  if (!c || c.status !== 'minecraft:full') { missing++; continue; }
  const t = performance.now();
  const g = deco.decorateChunk(cx, cz);
  ms += performance.now() - t; n++;
  const base = cg.generateChunkNoFeatures(cx, cz, { keepChunk: false });
  let cb = 0;
  for (let y = g.minY; y < g.minY + g.height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const r = refName(c.blockAt(x, y, z)), o = g.blockAt(x, y, z), b0 = base.blockAt(x, y, z);
    tot++;
    const isFeat = r !== b0;
    if (isFeat) { featTot++; const fb = r.replace(/\[.*/, ''); const e = featByBlock.get(fb) ?? [0, 0]; e[0]++; if (r === o) e[1]++; featByBlock.set(fb, e); }
    if (r === o) { ok++; if (isFeat) featOk++; continue; }
    cb++;
    if (opts.explain) {
      let hit = false;
      for (let dx = -1; dx <= 1 && !hit; dx++) for (let dz = -1; dz <= 1 && !hit; dz++) {
        const b = isolatedWrites(cx + dx, cz + dz).get(cx + ',' + cz);
        if (b && STATES.names[b[((y - g.minY) * 16 + z) * 16 + x]] === r) hit = true;
      }
      if (hit || r === b0) { explained++; continue; }
    }
    const k = `${r}  <-ours-  ${o}`; const e = bad.get(k) ?? [0, `chunk ${cx},${cz} local ${x} ${y} ${z}`]; e[0]++; bad.set(k, e);
  }
  if (cb) perChunk.push([`${cx},${cz}`, cb]);
}
console.log(`${dim}, seed ${seed}, world server-${seed}-${world}, mode ${opts.mode ?? 'shared'}, ${n} chunks${missing ? ` (${missing} missing)` : ''}`);
console.log(`blocks: ${ok}/${tot} exact = ${(100 * ok / tot).toFixed(5)}%  (${tot - ok} differ)`);
console.log(`feature blocks (ref != no-features): ${featTot}, reproduced ${featOk} = ${(100 * featOk / Math.max(1, featTot)).toFixed(3)}%`);
if (opts.explain) console.log(`order-dependent (written by a single neighbour decoration): ${explained} of ${tot - ok} mismatches`);
console.log(`time: ${(ms / n).toFixed(1)} ms/chunk incl. neighbours (${deco.stats.decorations} decorations, ${(deco.stats.decoMs / Math.max(1, deco.stats.decorations)).toFixed(1)} ms each)`);
if (deco.K.missing.size) console.log('unimplemented feature types:', [...deco.K.missing.keys()].join(' '));
console.log('feature blocks by block (reproduced/total):', [...featByBlock].sort((a, b) => b[1][0] - a[1][0]).slice(0, 30).map(([k, [t, o]]) => `${k.slice(10)} ${o}/${t}`).join(', '));
if (bad.size) {
  console.log('\nmismatches (ref <- ours), count, first example:');
  for (const [k, [cnt, ex]] of [...bad].sort((a, b) => b[1][0] - a[1][0]).slice(0, +(opts.top ?? 30))) console.log(`  ${String(cnt).padStart(7)}  ${k}   e.g. ${ex}`);
  console.log('chunks with most differences:', perChunk.sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k}:${v}`).join(' '));
}
