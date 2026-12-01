// node snowy-scan.mjs [seed] [cx cz]: decorate chunks on a snowy/meadow mountain edge and report grass whose snowy flag disagrees with the block above
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { fileLoader } from './loader.mjs';
const [seed = '20261130', CX, CZ] = process.argv.slice(2);
const loader = fileLoader(), cg = createChunkGenerator(seed, loader), deco = createDecorator(cg, loader, { mode: 'shared' });
let cx0 = +CX, cz0 = +CZ;
if (CX === undefined) {   // nearest chunk where meadow/cherry_grove touches a snowy biome
  outer: for (let r = 0; r < 80; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
    const b = (x, z) => cg.biomes.getNoiseBiome(x * 4 + 2, 120 >> 2, z * 4 + 2);
    if (/meadow|cherry/.test(b(dx, dz)) && /grove|snowy_slopes/.test(b(dx + 1, dz) + b(dx, dz + 1))) { cx0 = dx; cz0 = dz; break outer; }
  }
}
console.log('area around chunk', cx0, cz0);
const bad = new Map(); let grass = 0;
for (let cz = cz0 - 2; cz <= cz0 + 2; cz++) for (let cx = cx0 - 2; cx <= cx0 + 2; cx++) {
  const g = deco.decorateChunk(cx, cz);
  for (let y = g.minY; y < g.minY + g.height - 1; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const s = g.blockAt(x, y, z); if (!s.startsWith('minecraft:grass_block')) continue; grass++;
    const up = g.blockAt(x, y + 1, z).replace(/\[.*/, ''), snowy = s.includes('snowy=true'), snowAbove = /minecraft:(snow|snow_block|powder_snow)$/.test(up);
    if (snowy !== snowAbove) { const k = `${s.replace('minecraft:', '')} under ${up.replace('minecraft:', '')}`; const e = bad.get(k) ?? {n: 0, at: [cx * 16 + x, y, cz * 16 + z]}; e.n++; bad.set(k, e); }
  }
}
console.log('grass blocks', grass); console.log(bad);
