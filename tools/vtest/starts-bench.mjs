// node starts-bench.mjs [seed] [cx] [cz] [r] — what the structure starts cost one worker for a radius-r view: references for every
// chunk of the view plus its 2-chunk proto margin (what the beardifier and the decorations ask), with the base-column lookups
// (getBaseHeight for jigsaw / terrain-fitted starts) timed apart. PACK_CACHE=<file>: keep the packed game data in one file
// (walking ~1300 small files can take minutes on a busy disk).
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
import { packWorldgen, ExactWorld } from '../../demo/exact.js';
const [seed = '20261130', CX = '9', CZ = '1', RAD = '10'] = process.argv.slice(2);
let pack;
if (process.env.PACK_CACHE && fs.existsSync(process.env.PACK_CACHE)) { const j = JSON.parse(fs.readFileSync(process.env.PACK_CACHE + '.json', 'utf8')); pack = { names: j.names, offs: Uint32Array.from(j.offs), bytes: new Uint8Array(fs.readFileSync(process.env.PACK_CACHE)) }; }
else {
  const root = toolsPath('vanilla'), files = new Map();
  (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
  pack = packWorldgen(files);
  if (process.env.PACK_CACHE) { fs.writeFileSync(process.env.PACK_CACHE, pack.bytes); fs.writeFileSync(process.env.PACK_CACHE + '.json', JSON.stringify({ names: pack.names, offs: [...pack.offs] })); }
}
console.warn = () => {};
const w = new ExactWorld(seed, pack, { keys: [], renderProps: {} }, { features: true, structures: true, persist: false });
const sg = await w.structureGen(), gen = sg.generator;
let colMs = 0, cols = 0;
const bc = gen.baseColumn; gen.baseColumn = (x, z) => { const t = performance.now(); try { return bc(x, z); } finally { colMs += performance.now() - t; cols++; } };
const R = +RAD + 2, t0 = performance.now(); let refs = 0;
for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) for (const l of sg.referencesForChunk(+CX + dx, +CZ + dz).values()) refs += l.length;
const ms = performance.now() - t0;
console.log(`references for ${(2 * R + 1) ** 2} chunks: ${ms.toFixed(0)} ms (base columns ${cols}: ${colMs.toFixed(0)} ms), ${refs} references`);
if (process.env.SHOW) {
  const seen = new Map();
  for (let dz = -R - 8; dz <= R + 8; dz++) for (let dx = -R - 8; dx <= R + 8; dx++) for (const st of sg.startsInChunk(+CX + dx, +CZ + dz)) seen.set(st.cx + ',' + st.cz, st);
  for (const st of seen.values()) console.log(st.structure, st.cx, st.cz, st.pieces.length, 'pieces:', [...new Set(st.pieces.map(p => p.constructor.name))].join(','), 'keys:', Object.keys(st).join(','), 'piece keys:', Object.keys(st.pieces[0]).join(','));
}
