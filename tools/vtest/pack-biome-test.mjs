// node pack-biome-test.mjs [seed] [world] [cx0,cz0,cx1,cz1]… — stored biomes of a server world made with data packs
// (refgen-features.mjs EXTRA_PACK=…) against the port's, with the same packs in DATA_OVERLAY. Unlike biome-test.mjs it goes
// through createChunkGenerator, so a pack's own dimension file (its biome source) is used, as the Explorer does.
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { fileLoader } from './loader.mjs';
import { regionPath } from './tools-dir.mjs';

const [seed = '20261130', world = 'sample29-full', ...rectArgs] = process.argv.slice(2);
const rects = (rectArgs.length ? rectArgs : ['-8,-8,7,7']).map(r => r.split(',').map(Number));
const dir = regionPath(`server-${seed}-${world}`), cg = createChunkGenerator(seed, fileLoader()), bs = cg.biomes, v264 = cg.gen.version !== '26.3';
let tot = 0, ok = 0; const bad = new Map(), seen = new Map();
for (const [x0, z0, x1, z1] of rects) for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  const c = readChunk(dir, cx, cz); if (!c) continue;
  bs.chunkBiomes(cx, cz);
  const zoom = v264 ? bs.chunkZoom(cx, cz) : null;   // 26.4 stores each block's zoomed biome: one block per quart (its min corner)
  for (let qy = bs.qMinY; qy < bs.qMinY + bs.qH; qy++) for (let qz = 0; qz < 4; qz++) for (let qx = 0; qx < 4; qx++) {
    const ref = c.biomeAt(qx * 4, qy * 4, qz * 4), ours = v264 ? bs.names[zoom.idAt(cx * 16 + qx * 4, qy * 4, cz * 16 + qz * 4)] : bs.storedBiome(cx * 4 + qx, qy, cz * 4 + qz);
    tot++; seen.set(ref, (seen.get(ref) ?? 0) + 1);
    if (ref === ours) ok++; else { const k = ref + ' vs ' + ours; bad.set(k, (bad.get(k) ?? 0) + 1); }
  }
}
console.log(`stored biomes: ${ok}/${tot} quarts (${(100 * ok / tot).toFixed(4)}%); in the world: ${[...seen].map(([b, n]) => `${b} ${n}`).join(', ')}`);
for (const [k, v] of bad) console.log('  ', k, v);
process.exit(ok === tot ? 0 : 1);
