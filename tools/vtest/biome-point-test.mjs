// node biome-point-test.mjs [seed] — biomes.js point path (getNoiseBiome) vs the game's createUncachedResolver (probe biomepoint).
// Includes every quart of 256 chunks' y=0 layer plus a sparse 3D sample; mismatches vs stored chunk biomes are listed too.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { fileLoader } from './loader.mjs';
const seed = process.argv[2] ?? '20261130';
const bs = createBiomeSource(createGenerator(BigInt(seed), fileLoader()));
const pts = [];
for (let qx = -32; qx < 32; qx++) for (let qz = -32; qz < 32; qz++) { pts.push([qx, 0, qz]); if (((qx * 7 + qz * 13) & 7) === 0) for (let qy = -16; qy < 80; qy += 5) pts.push([qx, qy, qz]); }
for (let i = 0; i < 2000; i++) pts.push([((i * 7919) % 60000) - 30000, (i % 96) - 16, ((i * 104729) % 60000) - 30000]);
const file = path.join(os.tmpdir(), `biomepts-${process.pid}.txt`);
fs.writeFileSync(file, pts.map(p => p.join(' ')).join('\n'));
const probe = decodeURIComponent(new URL('./probe/run.sh', import.meta.url).pathname).replace(/^\/([A-Z]:)/, '$1');
const outp = execFileSync('sh', [probe, 'biomepoint', seed, file], { maxBuffer: 1 << 28 }).toString().trim().split(/\r?\n/);
let ok = 0, n = 0, diffStored = 0;
for (const line of outp) {
  const [tag, qx, qy, qz, name] = line.split(' '); if (tag !== 'biome') { console.log(line); continue; }
  n++; const ours = bs.getNoiseBiome(+qx, +qy, +qz);
  if (ours === name) ok++; else console.log('mismatch', qx, qy, qz, 'java', name, 'js', ours);
  if (Math.abs(+qx) < 32 && Math.abs(+qz) < 32 && bs.storedBiome(+qx, +qy, +qz) !== name) diffStored++;
}
console.log(`point path: ${ok}/${n} exact; ${diffStored} of the near-origin quarts differ between point and chunk (bulk) path in the game`);
