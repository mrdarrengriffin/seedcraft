// FLAT=1|<preset> node flat-test.mjs [seed] [world] [rects…] — a Superflat world (demo/vanilla/flat.js) against a server world
// made with LEVEL_TYPE=flat (refgen-features.mjs … flat-full none <rects>): every block of the rectangles' chunks (decoration
// and structures included, as the Explorer makes them), each chunk's stored biome, and the structure starts saved in the
// chunks against the port's (which structure starts in which chunk).
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { parseNBT } from '../../demo/nbt.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { readChunk } from '../anvil.mjs';
import { fileLoader } from './loader.mjs';
import { toolsUrl, regionPath } from './tools-dir.mjs';

if (!process.env.FLAT) process.env.FLAT = '1';
const [seed = '20261130', world = 'flat-full', ...rectArgs] = process.argv.slice(2);
const rects = (rectArgs.length ? rectArgs : ['4,-4,16,8', '-23,-112,-15,-104']).map(r => r.split(',').map(Number));
const dir = regionPath(`server-${seed}-${world}`);
const loader = fileLoader(), cg = createChunkGenerator(seed, loader);
const templates = id => { const [ns, p] = id.split(':'); const u = toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`); return fs.existsSync(u) ? parseNBT(zlib.gunzipSync(fs.readFileSync(u))) : null; };
const sg = createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates });
const deco = createDecorator(cg, loader, { mode: 'shared' });
deco.setStructures({ sg, placer: createPlacer(sg, deco.B) });
const norm = new Map(), refName = n => { let v = norm.get(n); if (v === undefined) norm.set(n, v = n.includes('[') ? n : defaultState(n)); return v; };

let tot = 0, ok = 0, chunks = 0, missing = 0, biomeOk = 0, biomeTot = 0;
const startsRef = [], startsOurs = [], diffs = new Map();
for (const [x0, z0, x1, z1] of rects) for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
  const c = readChunk(dir, cx, cz);
  if (!c || c.status !== 'minecraft:full') { missing++; continue; }
  chunks++;
  const g = deco.decorateChunk(cx, cz);
  for (let y = g.minY; y < g.minY + g.height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const r = refName(c.blockAt(x, y, z)), o = g.blockAt(x, y, z);
    tot++;
    if (r === o) ok++;
    else {
      const k = `${r} -> ${o}`; diffs.set(k, (diffs.get(k) ?? 0) + 1);
      if (process.env.WHERE) { const w = `y ${y} chunk ${cx},${cz}`; diffs.set(w, (diffs.get(w) ?? 0) + 1); }   // WHERE=1: also count by y and chunk
    }
  }
  for (let y = g.minY; y < g.minY + g.height; y += 16) { biomeTot++; if (c.biomeAt(0, y, 0) === loader.flat.biome) biomeOk++; }
  for (const id of Object.keys(c.raw.structures?.starts ?? {})) { const s = c.raw.structures.starts[id]; if (s.id !== 'INVALID') startsRef.push(`${id}@${cx},${cz}`); }
  for (const st of sg.startsInChunk(cx, cz)) startsOurs.push(`${st.structure}@${cx},${cz}`);
}
console.log(`chunks: ${chunks} compared, ${missing} missing in ${world}`);
console.log(`blocks: ${ok}/${tot} exact = ${(100 * ok / Math.max(1, tot)).toFixed(5)}%  (${tot - ok} differ)`);
console.log(`stored biomes: ${biomeOk}/${biomeTot}`);
const a = new Set(startsRef), b = new Set(startsOurs);
console.log(`structure starts: server ${a.size} [${[...a].join(' ')}], port ${b.size}, both ${[...a].filter(s => b.has(s)).length}`);
for (const s of b) if (!a.has(s)) console.log('  port only:', s);
for (const s of a) if (!b.has(s)) console.log('  server only:', s);
const top = [...diffs].sort((p, q) => q[1] - p[1]).slice(0, process.env.WHERE ? 200 : 15);
if (top.length) console.log('most common differences (server -> port):\n' + top.map(([k, n]) => `  ${n}  ${k}`).join('\n'));
