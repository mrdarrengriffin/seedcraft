// node lent-test.mjs [seed] [cx0] [cz0] [n] — decorate.js's lent-record path (each proto record made once, each decoration once,
// records kept by the caller as the page's proto store does) against shared mode, in the same order: final blocks and
// heightmaps must be identical. With --structures the structure pieces too. ORDER=ring decorates in a spiral (the page's
// order) instead and only reports how many blocks differ (decoration-order differences, expected at chunk borders).
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';
import { toolsPath } from './tools-dir.mjs';
const args = process.argv.slice(2).filter(a => !a.startsWith('--')), withStructures = process.argv.includes('--structures');
const [seed = '20261130', X = '150', Z = '30', n = '5'] = args, x0 = +X, z0 = +Z, N = +n;
function make() {
  const loader = fileLoader(), cg = createChunkGenerator(seed, loader), d = createDecorator(cg, loader);
  if (withStructures) {
    const templates = id => { const p = toolsPath('vanilla/data/minecraft/structure/' + id.replace('minecraft:', '') + '.nbt'); return fs.existsSync(p) ? parseNBT(zlib.gunzipSync(fs.readFileSync(p))) : null; };
    const sg = createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates });
    d.setStructures({ sg, placer: createPlacer(sg, d.B) });
  }
  return d;
}
const want = []; for (let x = x0; x < x0 + N; x++) for (let z = z0; z < z0 + N; z++) want.push([x, z]);
if (process.env.ORDER === 'ring') want.sort((a, b) => Math.hypot(a[0] - x0 - N / 2, a[1] - z0 - N / 2) - Math.hypot(b[0] - x0 - N / 2, b[1] - z0 - N / 2));
// shared mode, the reference
let t = performance.now();
const ref = make(), refOut = new Map();
const refOrder = process.env.ORDER === 'ring' ? [...want].sort((a, b) => a[0] - b[0] || a[1] - b[1]) : want;
for (const [x, z] of refOrder) { const c = ref.decorateChunk(x, z); refOut.set(x + ',' + z, c); }
const tRef = performance.now() - t;
// lent records: the caller's store
t = performance.now();
const d = make(), store = new Map(), decorated = new Set(), K = (x, z) => x + ',' + z;
let protos = 0, decos = 0;
const rec = (x, z) => { let r = store.get(K(x, z)); if (!r) { r = d.protoRecord(x, z); protos++; store.set(K(x, z), r); } return r; };
const around = (x, z) => { const o = []; for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) o.push(rec(x + dx, z + dz)); return o; };
let same = 0, total = 0, hmSame = 0, hmTotal = 0;
for (const [x, z] of want) {
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {   // shared mode's order: x outer, z inner
    const k = K(x + dx, z + dz); if (decorated.has(k)) continue;
    decorated.add(k); d.decorateLent(around(x + dx, z + dz), x + dx, z + dz); decos++;
  }
  const c = d.finishLent(around(x, z), x, z), r = refOut.get(K(x, z));
  for (let i = 0; i < c.blocks.length; i++) { total++; if (c.blocks[i] === r.blocks[i]) same++; }
  for (const k of Object.keys(r.heightmaps)) for (let i = 0; i < 256; i++) { hmTotal++; if (c.heightmaps[k][i] === r.heightmaps[k][i]) hmSame++; }
}
const tLent = performance.now() - t;
console.log(`lent records${withStructures ? ' + structures' : ''}${process.env.ORDER === 'ring' ? ' (spiral order)' : ''}: blocks ${same}/${total} identical, heightmaps ${hmSame}/${hmTotal}; ` +
  `${protos} protos, ${decos} decorations; shared ${(tRef / want.length).toFixed(1)} ms/chunk, lent ${(tLent / want.length).toFixed(1)} ms/chunk`);
if (process.env.ORDER !== 'ring' && (same !== total || hmSame !== hmTotal)) process.exit(1);
