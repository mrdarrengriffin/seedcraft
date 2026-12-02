// Compare terrain.js fillChunk against Probe "chunk" dumps (the game's own NoiseChunk + aquifer, no structures):
// final_density volume (float32, exact) and noise-fill block codes (0 air, 1 stone, 2 water, 3 lava).
import fs from 'node:fs';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { fileLoader } from './loader.mjs';
import { refUrl } from './tools-dir.mjs';

const seed = process.argv[2] ?? '20261130';
const dir = refUrl('chunks/');
const gen = createGenerator(BigInt(seed), fileLoader());
let totD = 0, badD = 0, totB = 0, badB = 0, ms = 0;
for (const f of fs.readdirSync(dir).filter(f => f.startsWith(seed + '_'))) {
  const [, cx, cz] = f.replace('.bin', '').split('_').map(Number);
  const raw = fs.readFileSync(new URL(f, dir));
  const n = 16 * 384 * 16;
  const refD = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + n * 4));
  const refB = raw.subarray(n * 4);
  const t0 = performance.now();
  const { blocks, density } = gen.fillChunk(cx, cz);
  ms += performance.now() - t0;
  let bd = 0, bb = 0, first = null;
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) for (let y = 0; y < 384; y++) {
    const i = y + (x + z * 16) * 384;
    if (!Object.is(refD[i], density[i]) && !(refD[i] === density[i])) { bd++; first ??= `density x${x} y${y - 64} z${z} java ${refD[i]} js ${density[i]}`; }
    if (refB[i] !== blocks[(y * 16 + z) * 16 + x]) { bb++; first ??= `block x${x} y${y - 64} z${z} java ${refB[i]} js ${blocks[(y * 16 + z) * 16 + x]}`; }
  }
  totD += n; badD += bd; totB += n; badB += bb;
  console.log(`chunk ${cx},${cz}: density mismatches ${bd}, block mismatches ${bb}${first ? '  first: ' + first : ''}`);
}
console.log(`density exact ${totD - badD}/${totD}, blocks exact ${totB - badB}/${totB}, ${(ms / (totB / 98304)).toFixed(1)} ms/chunk (incl. warm-up)`);
process.exitCode = badD || badB ? 1 : 0;
