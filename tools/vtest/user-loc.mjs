// node user-loc.mjs [seed] [x] [z] [r]: ASCII map around a block (Node path): point-path surface biome and top block per chunk centre
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { fileLoader } from './loader.mjs';
const [seed = '20261130', X = '-2490822', Z = '11496765', R = '6'] = process.argv.slice(2);
const cg = createChunkGenerator(seed, fileLoader());
const ccx = Math.floor(+X / 16), ccz = Math.floor(+Z / 16), r = +R;
const counts = new Map(), tops = new Map(); const rows = [];
for (let cz = ccz - r; cz <= ccz + r; cz++) { let row = '';
  for (let cx = ccx - r; cx <= ccx + r; cx++) {
    const c = cg.generateChunkNoFeatures(cx, cz);
    const h = c.heightmap[8 * 16 + 8];
    const b = cg.biomes.getNoiseBiome(cx * 4 + 2, Math.max(h, 63) >> 2, cz * 4 + 2).slice(10);
    const sb = c.biomeAt(8, h - 1, 8).slice(10);
    const top = c.blockAt(8, h - 1, 8).replace(/minecraft:|\[.*/g, '');
    counts.set(b + '/' + sb, (counts.get(b + '/' + sb) ?? 0) + 1); tops.set(top, (tops.get(top) ?? 0) + 1); row += b.slice(0, 2) + top.slice(0, 2) + ' ';
  } rows.push(row); }
console.log(rows.join('\n')); console.log(counts, tops);
