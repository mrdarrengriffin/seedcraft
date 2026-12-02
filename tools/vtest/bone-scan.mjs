// node bone-scan.mjs [seed] [x] [z] [radius] — full exact pipeline (features + structures) around a block position; lists
// every bone_block above y 40 (the issue-1 report of stray surface bone blocks near -765, -16147 on seed 20261130).
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { parseNBT } from '../../demo/nbt.js';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { STATES } from '../../demo/vanilla/surface.js';
import { fileLoader } from './loader.mjs';
import { toolsUrl } from './tools-dir.mjs';
const [seed = '20261130', X = -765, Z = -16147, R = 200] = process.argv.slice(2);
const cg = createChunkGenerator(seed, fileLoader());
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); };
const sg = createStructureGenerator({ seed, loader: fileLoader(), generator: cg.gen, biomeSource: cg.biomes, templates });
const deco = createDecorator(cg, fileLoader(), { mode: 'shared' });
deco.setStructures({ sg, placer: createPlacer(sg, deco.B) });
const c0x = Math.floor((+X - +R) / 16), c1x = Math.floor((+X + +R) / 16), c0z = Math.floor((+Z - +R) / 16), c1z = Math.floor((+Z + +R) / 16);
const hits = [];
for (let cx = c0x; cx <= c1x; cx++) for (let cz = c0z; cz <= c1z; cz++) {
  const d = deco.decorateChunk(cx, cz);
  for (let y = 40; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) if (d.blockAt(x, y, z)?.startsWith('minecraft:bone_block')) hits.push([cx * 16 + x, y, cz * 16 + z]);
}
console.log(`${cg.gen.version}: ${(c1x - c0x + 1) * (c1z - c0z + 1)} chunks around ${X}, ${Z}: ${hits.length} bone blocks above y 40`, hits.slice(0, 20).map(h => h.join(',')).join(' '));
