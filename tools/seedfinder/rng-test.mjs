// node tools/seedfinder/rng-test.mjs — demo/seedfinder/rng.js (the seed finder's fast 48-bit placement) against the engine's
// StructurePlacement.potentialChunk (vanilla/structures/placement.js) for random seeds, salts and grid cells.
import { StructurePlacement } from '../../demo/vanilla/structures/placement.js';
import { setLower, potential, OUT, lowerOf, upperOf, seedOf } from '../../demo/seedfinder/rng.js';
let bad = 0, n = 0;
const rnd = k => Math.floor(Math.random() * k);
for (let t = 0; t < 4000; t++) {
  const seed = BigInt.asIntN(64, (BigInt(rnd(2 ** 32)) << 32n) | BigInt(rnd(2 ** 32)));
  const spacing = [32, 34, 40, 80, 24, 20, 12, 27][t % 8], separation = [8, 8, 15, 20, 4, 11, 8, 4][t % 8], tri = t % 3 === 0;
  const salt = [14357620, 10387312, 165745296, 10387319, 0, 2147483647, 94251327, 1][t % 8];
  const p = new StructurePlacement({ type: 'minecraft:random_spread', spacing, separation, salt, spread_type: tri ? 'triangular' : 'linear' }, new Map());
  setLower(lowerOf(seed));
  if (seedOf(lowerOf(seed), upperOf(seed)) !== seed) { bad++; console.log('split', seed); }
  for (let k = 0; k < 10; k++) {
    const gx = rnd(20000) - 10000, gz = rnd(20000) - 10000;
    const [ex, ez] = p.potentialChunk(seed, gx * spacing, gz * spacing);
    potential(spacing, separation, tri, salt, gx, gz); n++;
    if (ex !== OUT[0] || ez !== OUT[1]) { if (bad++ < 5) console.log('MISMATCH', seed, spacing, separation, tri, salt, gx, gz, [ex, ez], [...OUT]); }
  }
}
console.log(`${n - bad} / ${n} placements match the engine`);
process.exitCode = bad ? 1 : 0;
