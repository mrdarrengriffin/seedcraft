// node region-starts-test.mjs [seed] [world] [cx0,cz0,cx1,cz1] [filter-regex]
// Structure starts + pieces vs the ones a server world saved (each chunk's structures.starts in its region file), for worlds
// the Java probe can't describe: a server run with data packs (refgen-features.mjs EXTRA_PACK=…; run this with the same
// packs in DATA_OVERLAY). Only full chunks count: a start is saved in the chunk it starts in.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { parseNBT } from '../../demo/nbt.js';
import { readChunk } from '../anvil.mjs';
import { fileLoader } from './loader.mjs';
import { regionPath } from './tools-dir.mjs';

const [seed = '20261130', world = 'normal-full', range = '-8,-8,7,7', filterArg = '.'] = process.argv.slice(2);
const [x0, z0, x1, z1] = range.split(',').map(Number), filter = new RegExp(filterArg), dir = regionPath(`server-${seed}-${world}`);
const loader = fileLoader(), tcache = new Map();
const templates = id => {
  let t = tcache.get(id);
  if (!t) { const [ns, p] = id.split(':'); t = parseNBT(zlib.gunzipSync(fs.readFileSync(loader.file(`${ns}/structure/${p}.nbt`)))); tcache.set(id, t); }
  return t;
};
const cg = createChunkGenerator(seed, loader);
const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates });
// pieces as comparable text: every field our tag writes, numbers as floats, keys sorted
const norm = v => JSON.stringify(v, (k, b) => typeof b === 'bigint' ? Number(b) : b instanceof Int32Array ? [...b]
  : typeof b === 'number' ? Math.fround(b) : (b && typeof b === 'object' && !Array.isArray(b)) ? Object.fromEntries(Object.keys(b).sort().map(k => [k, b[k]])) : b);

let ok = 0, bad = 0, miss = 0, extra = 0, pieceOk = 0, pieceN = 0, shown = 0, chunks = 0;
const byType = {};
const T = id => byType[id] ??= { ok: 0, bad: 0, miss: 0, extra: 0 };
for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  const c = readChunk(dir, cx, cz);
  if (!c || c.status !== 'minecraft:full') continue;
  chunks++;
  const theirs = new Map(Object.entries(c.raw.structures?.starts ?? {}).filter(([id, s]) => s.id !== 'INVALID' && filter.test(id)));
  for (const st of sg.startsInChunk(cx, cz)) {
    if (!filter.test(st.structure)) continue;
    const r = theirs.get(st.structure); theirs.delete(st.structure);
    if (!r) { extra++; T(st.structure).extra++; console.log('EXTRA', cx, cz, st.structure); continue; }
    const a = sg.startTag(st).Children, b = r.Children ?? [];
    let good = a.length === b.length;
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      pieceN++;
      if (a[i] && b[i]) { const bb = {}; for (const k of Object.keys(a[i])) bb[k] = b[i][k]; if (norm(a[i]) === norm(bb)) { pieceOk++; continue; } }
      if (good && shown++ < 10) console.log('PIECE', cx, cz, st.structure, i, `(${a.length} vs ${b.length} pieces)`, '\n  ours', norm(a[i])?.slice(0, 300), '\n  game', norm(b[i])?.slice(0, 300));
      good = false;
    }
    if (good) { ok++; T(st.structure).ok++; } else { bad++; T(st.structure).bad++; }
  }
  for (const id of theirs.keys()) { miss++; T(id).miss++; console.log('MISSING', cx, cz, id); }
}
for (const [id, t] of Object.entries(byType).sort()) console.log(`  ${id}: ok ${t.ok}, differ ${t.bad}, missing ${t.miss}, extra ${t.extra}`);
console.log(`region starts ${world} ${range} (${chunks} full chunks): starts ok ${ok}, differ ${bad}, missing ${miss}, extra ${extra}; pieces ${pieceOk}/${pieceN}`);
process.exit(bad || miss || extra ? 1 : 0);
