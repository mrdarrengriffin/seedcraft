// node pack-starts.mjs <seed> <radius> [ns] — structure starts within <radius> chunks of the origin, by our generator with
// DATA_OVERLAY's packs, for picking reference areas where a pack's own structures generate. Lists starts whose structure
// id is in namespace [ns] (default: every namespace but minecraft), nearest first.
import { fileLoader } from './loader.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { parseNBT } from '../../demo/nbt.js';
import fs from 'node:fs'; import zlib from 'node:zlib';

const [seed = '20261130', radius = '48', ns = null] = process.argv.slice(2), R = +radius;
const loader = fileLoader(), cg = createChunkGenerator(seed, loader);
const templates = id => { const [n, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(loader.file(`${n}/structure/${p}.nbt`)))); };
const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates });
const found = [];
for (let cx = -R; cx <= R; cx++) for (let cz = -R; cz <= R; cz++) {
  for (const s of sg.startsInChunk(cx, cz)) {
    const n = s.structure.split(':')[0];
    if (ns ? n === ns : n !== 'minecraft') found.push({ id: s.structure, cx, cz, d: Math.hypot(cx, cz), pieces: s.pieces.length });
  }
}
found.sort((a, b) => a.d - b.d);
for (const f of found.slice(0, 25)) console.log(`${f.id} at chunk ${f.cx},${f.cz} (${f.pieces} pieces)`);
console.log(`${found.length} starts within ${R} chunks`);
