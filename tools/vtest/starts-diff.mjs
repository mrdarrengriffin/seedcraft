// node starts-diff.mjs [seed] [world] [rects…] — the structure starts the server saved in a world's chunks (chunk NBT
// structures.starts) against the port's (structures/index.js startsInChunk), chunk by chunk. Needs no probe, so it works for
// any game version whose reference world was made with structures on (TOOLS_DIR=<that version's folder>).
//   world: server-<seed>-<world> (default full); rects: cx0,cz0,cx1,cz1 … (default -8,-8,7,7)
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { fileLoader } from './loader.mjs';
import { regionPath, toolsUrl } from './tools-dir.mjs';
import fs from 'node:fs'; import zlib from 'node:zlib';
import { parseNBT } from '../../demo/nbt.js';

const [seed = '20261130', world = 'full', ...rectArgs] = process.argv.slice(2);
const rects = (rectArgs.length ? rectArgs : ['-8,-8,7,7']).map(r => r.split(',').map(Number));
const loader = fileLoader(), cg = createChunkGenerator(seed, loader);
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); };
const sg = createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates });
const dir = regionPath(`server-${seed}-${world}`);
const ref = new Set(), ours = new Set();
let chunks = 0;
for (const [x0, z0, x1, z1] of rects) for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  const c = readChunk(dir, cx, cz);
  if (!c) continue;
  chunks++;
  const starts = c.raw.structures?.starts ?? c.raw.Level?.Structures?.Starts ?? {};
  for (const id of Object.keys(starts)) if (starts[id].id !== 'INVALID') ref.add(`${id}@${cx},${cz}`);
  for (const st of sg.startsInChunk(cx, cz)) ours.add(`${st.structure}@${cx},${cz}`);
}
const both = [...ref].filter(s => ours.has(s));
console.log(`${chunks} chunks; structure starts: server ${ref.size}, port ${ours.size}, both ${both.length}`);
for (const s of ref) if (!ours.has(s)) console.log('  server only', s);
for (const s of ours) if (!ref.has(s)) console.log('  port only  ', s);
