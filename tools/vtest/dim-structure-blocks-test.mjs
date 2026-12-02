// node dim-structure-blocks-test.mjs <nether|end> [seed] [world-name] [cx0,cz0,cx1,cz1 ...]   (TOOLS_DIR: see dims-common.mjs)
// Nether / End version of structure-blocks-test.mjs (default world dims-sf: features stripped, structures on; refgen-dims.mjs).
// Places structure blocks on top of chunkgen.js (biomes → noise fill with beardifier → surface → carvers) and compares with a
// reference world generated with features stripped but structures on (refgen-areas.mjs <seed> <name> features <rects>).
// Reports (1) blocks inside structure piece bounding boxes, (2) whole-chunk terrain (beardifier effect).
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer, makeRegionWorld, freezeWorldgenHeightmaps, STEPS } from '../../demo/vanilla/structures/place.js';
import { createBlocks } from '../../demo/vanilla/features/blocks.js';
import { createFeatureContext } from '../../demo/vanilla/features/index.js';
import { parseNBT } from '../../demo/nbt.js';
import { readChunk } from '../anvil.mjs';
import { fileLoader } from './loader.mjs';
import { regionDir } from './dims-common.mjs';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { toolsUrl } from './tools-dir.mjs';
const canon = s => (s.includes('[') ? s : defaultState(s));

const dim = process.argv[2] ?? 'nether', seed = process.argv[3] ?? '20261130', name = process.argv[4] ?? 'dims-sf';
const rects = process.argv.slice(5).map(r => r.split(',').map(Number));
const region = regionDir(seed, name, dim);
const loader = fileLoader();
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); };
const cg = createChunkGenerator(seed, loader, { dimension: dim });
const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim });
const B = createBlocks(loader);
const placer = createPlacer(sg, B);
const SHAPES = createFeatureContext(loader, cg.biomes, { seaLevel: cg.gen.seaLevel });

const chunks = [];
if (rects.length) for (const [x0, z0, x1, z1] of rects) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) chunks.push([x, z]);
else for (const f of fs.readdirSync(region)) {   // every full chunk in the reference world
  const [, rx, rz] = f.split('.').map(Number);
  for (let x = rx * 32; x < rx * 32 + 32; x++) for (let z = rz * 32; z < rz * 32 + 32; z++) { const c = readChunk(region, x, z); if (c?.status === 'minecraft:full') chunks.push([x, z]); }
}
const stats = new Map(), diffs = new Map(), worlds = new Map();
let shown;
let inN = 0, inOk = 0, allN = 0, allOk = 0;
const t0 = performance.now();
// phase 0: base chunks (biomes → noise with beardifier → surface → carvers)
const base = new Map();
for (const [cx, cz] of chunks) {
  const ref = readChunk(region, cx, cz);
  if (!ref || ref.status !== 'minecraft:full') continue;
  const c = cg.generateChunkNoFeatures(cx, cz, { beardifier: sg.beardifier(cx, cz) ?? undefined });
  try { c.chunk.ctx?.close?.(); } catch {}
  c.chunk.ctx = c.chunk.aquifer = c.chunk.fill = null;
  freezeWorldgenHeightmaps(c.chunk, B);
  base.set(cx + ',' + cz, c.chunk);
}
// phase 1: structure placement per chunk in a 3x3 region view (ruined portals write into neighbours)
const lookup = (x, z) => base.get(x + ',' + z) ?? null;
for (const [cx, cz] of chunks) {
  if (!base.has(cx + ',' + cz)) continue;
  const world = makeRegionWorld(lookup, cx, cz, B, sg, 1);
  world.biomeAt = (x, y, z) => cg.biomes.biomeAt(x, y, z);   // BiomeManager.getBiome (fuzzy-zoomed stored biomes)
  world.shapes = SHAPES;   // block shape updates from the features stage (template pieces with knownShape=false)
  for (const step of STEPS) placer.placeStep(world, cx, cz, step);
  worlds.set(cx + ',' + cz, world);
}
// chunk post-processing (fence/torch shapes) once neighbours exist, like the game's promotion to a full chunk
for (const w of worlds.values()) w.outside = (x, y, z) => worlds.get((x >> 4) + ',' + (z >> 4))?.get(x, y, z) ?? 'minecraft:stone';
for (const w of worlds.values()) placer.finishChunk(w);
for (const [cx, cz] of chunks) {
  const ref = readChunk(region, cx, cz), world = worlds.get(cx + ',' + cz);
  if (!world) continue;
  const c = { minY: world.minY, height: world.ySize };
  // structure piece boxes touching this chunk, with the owning structure id
  const boxes = [];
  for (const [id, list] of sg.referencesForChunk(cx, cz)) for (const st of list) for (const p of st.pieces) if (p.bb.intersectsXZ(cx * 16, cz * 16, cx * 16 + 15, cz * 16 + 15)) boxes.push([id, p.bb]);
  for (let y = c.minY; y < c.minY + c.height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const X = cx * 16 + x, Z = cz * 16 + z;
    const mine = world.get(X, y, Z), theirs = canon(ref.blockAt(x, y, z));
    const ok = mine === theirs;
    allN++; if (ok) allOk++;
    const owner = boxes.find(([, b]) => b.isInside(X, y, Z));
    if (owner) {
      inN++; if (ok) inOk++;
      const s = stats.get(owner[0]) ?? { n: 0, ok: 0 }; s.n++; if (ok) s.ok++; stats.set(owner[0], s);
      if (!ok) { const k = owner[0] + ' ' + mine + ' -> ' + theirs; diffs.set(k, (diffs.get(k) ?? 0) + 1); if (process.env.SHOW && k.includes(process.env.SHOW) && (shown = (shown ?? 0) + 1) < 8) console.log('DIFF', X, y, Z, k, 'nb', [[1,0],[-1,0],[0,1],[0,-1]].map(([a,b]) => world.get(X + a, y, Z + b)).join(' ')); }
    }
  }
}
console.table(Object.fromEntries([...stats].map(([k, v]) => [k, { blocks: v.n, match: v.ok, pct: (100 * v.ok / v.n).toFixed(3) }])));
console.log('top differences (js -> game):');
for (const [k, n] of [...diffs].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(n).padStart(7), k);
console.log(`inside structure boxes: ${inOk}/${inN} = ${(100 * inOk / inN).toFixed(4)}%; whole chunks: ${allOk}/${allN} = ${(100 * allOk / allN).toFixed(4)}%; ${chunks.length} chunks, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
