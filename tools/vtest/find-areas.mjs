// node find-areas.mjs <seed> [n=1]: random far-apart positions (|x|,|z| up to 29M) whose surface biome (point path, y≈ base height)
// belongs to each category; prints chunk rectangles (6x6 centred) for refgen / feature-diff.
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { fileLoader } from './loader.mjs';
const [seed = '20261130', N = '1'] = process.argv.slice(2);
const cg = createChunkGenerator(seed, fileLoader());
const CATS = { desert: /^desert$/, badlands: /badlands/, mountain: /peaks|slopes/, ocean: /ocean/, swamp: /swamp/, jungle: /jungle/, ice: /ice_spikes|frozen_ocean|snowy_plains/ };
let s = BigInt(seed) & 0xffffffffn; const rnd = () => { s = (s * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn; return Number(s >> 11n) / 2 ** 53; };
const found = {}, used = [];
const BIG = [29_000_000, 20_000_000, 12_000_000, 5_000_000, 1_000_000];
for (let i = 0; i < 20000 && Object.keys(found).length < Object.keys(CATS).length * +N; i++) {
  const lim = BIG[i % BIG.length], x = Math.round((rnd() * 2 - 1) * lim), z = Math.round((rnd() * 2 - 1) * lim);
  if (used.some(([a, b]) => Math.hypot(a - x, b - z) < 200000)) continue;
  const h = cg.gen.baseColumn ? null : null;
  // biome at the 3x3 quart grid around: require uniformity (the 6x6 chunk area is mostly that biome)
  const b = [];
  for (const [dx, dz] of [[0, 0], [-40, -40], [40, 40], [-40, 40], [40, -40]]) b.push(cg.biomes.getNoiseBiome((x + dx) >> 2, 16, (z + dz) >> 2).slice(10));
  for (const [c, re] of Object.entries(CATS)) {
    if ((found[c]?.length ?? 0) >= +N) continue;
    if (b.every(n => re.test(n))) { (found[c] ??= []).push({ x, z, b: b[0] }); used.push([x, z]); break; }
  }
}
for (const [c, l] of Object.entries(found)) for (const { x, z, b } of l) { const cx = Math.floor(x / 16), cz = Math.floor(z / 16); console.log(c, b, x, z, `${cx - 3},${cz - 3},${cx + 2},${cz + 2}`); }
