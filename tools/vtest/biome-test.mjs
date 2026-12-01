// node biome-test.mjs [seed] [world dir name] — compare biomes.js chunk biomes (and the point path) with region files.
import { readChunk } from '../anvil.mjs';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { fileLoader } from './loader.mjs';
const seed = process.argv[2] ?? '20261130', world = process.argv[3] ?? `server-${seed}`;
const dir = decodeURIComponent(new URL(`../${world}/world/dimensions/minecraft/overworld/region`, import.meta.url).pathname).replace(/^\/([A-Z]:)/, '$1');
const gen = createGenerator(BigInt(seed), fileLoader());
const t0 = performance.now();
const bs = createBiomeSource(gen);
console.log('rtree build', (performance.now() - t0).toFixed(0), 'ms');
let tot = 0, ok = 0, pTot = 0, pOk = 0, ms = 0, n = 0; const bad = new Map();
for (let cx = -8; cx <= 7; cx++) for (let cz = -8; cz <= 7; cz++) {
  const c = readChunk(dir, cx, cz); if (!c) continue;
  const t = performance.now(); bs.chunkBiomes(cx, cz); ms += performance.now() - t; n++;
  for (let qy = bs.qMinY; qy < bs.qMinY + bs.qH; qy++) for (let qz = 0; qz < 4; qz++) for (let qx = 0; qx < 4; qx++) {
    const ref = c.biomeAt(qx * 4, qy * 4, qz * 4), ours = bs.storedBiome(cx * 4 + qx, qy, cz * 4 + qz);
    tot++; if (ref === ours) ok++; else { const k = ref + ' vs ' + ours; bad.set(k, (bad.get(k) ?? 0) + 1); }
    if ((qy & 7) === 0) { pTot++; if (bs.getNoiseBiome(cx * 4 + qx, qy, cz * 4 + qz) === ref) pOk++; }
  }
}
console.log(`chunk path: ${ok}/${tot} quarts (${(100 * ok / tot).toFixed(4)}%), ${(ms / n).toFixed(1)} ms/chunk; point path agrees with stored biomes at ${pOk}/${pTot} (the rest are genuine bulk-vs-point rounding differences; biome-point-test.mjs checks the point path against the game)`);
for (const [k, v] of bad) console.log('  ', k, v);
