// node biome-test.mjs [seed] [world dir name] — compare biomes.js chunk biomes (and the point path) with region files.
import { readChunk } from '../anvil.mjs';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { fileLoader } from './loader.mjs';
import { regionPath } from './tools-dir.mjs';
const seed = process.argv[2] ?? '20261130', world = process.argv[3] ?? `server-${seed}`;
const dir = regionPath(world);
const gen = createGenerator(BigInt(seed), fileLoader());
const t0 = performance.now();
const bs = createBiomeSource(gen), v264 = gen.version !== '26.3';
console.log('rtree build', (performance.now() - t0).toFixed(0), 'ms');
let tot = 0, ok = 0, pTot = 0, pOk = 0, ms = 0, n = 0; const bad = new Map();
for (let cx = -8; cx <= 7; cx++) for (let cz = -8; cz <= 7; cz++) {
  const c = readChunk(dir, cx, cz); if (!c) continue;
  const t = performance.now(); bs.chunkBiomes(cx, cz); ms += performance.now() - t; n++;
  const zoom = v264 ? bs.chunkZoom(cx, cz) : null;
  for (let qy = bs.qMinY; qy < bs.qMinY + bs.qH; qy++) for (let qz = 0; qz < 4; qz++) for (let qx = 0; qx < 4; qx++) {
    // 26.4 stores the zoomed biome of every block: compare one block per quart (its min corner)
    const ref = c.biomeAt(qx * 4, qy * 4, qz * 4), ours = v264 ? bs.names[zoom.idAt(cx * 16 + qx * 4, qy * 4, cz * 16 + qz * 4)] : bs.storedBiome(cx * 4 + qx, qy, cz * 4 + qz);
    tot++; if (ref === ours) ok++; else { const k = ref + ' vs ' + ours; bad.set(k, (bad.get(k) ?? 0) + 1); }
    if ((qy & 7) === 0) { pTot++; if (bs.getNoiseBiome(cx * 4 + qx, qy, cz * 4 + qz) === ref) pOk++; }
  }
}
console.log(`chunk path: ${ok}/${tot} quarts (${(100 * ok / tot).toFixed(4)}%), ${(ms / n).toFixed(1)} ms/chunk; point path agrees with stored biomes at ${pOk}/${pTot} (the rest are genuine bulk-vs-point rounding differences; biome-point-test.mjs checks the point path against the game)`);
for (const [k, v] of bad) console.log('  ', k, v);
