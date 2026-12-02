// node dim-structure-test.mjs <nether|end> [seed] [cx0,cz0,cx1,cz1] [filter-regex]
// Structure starts + pieces of the Nether / End vs the game: probe/runs.sh starts with DIM=<dim>, cached in
// ref/dims-starts-<dim>-<seed>[_range].txt (the default range -64..63 / end -64..127 × -64..63 is what was probed first).
import fs from 'node:fs'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';
import { toolsUrl, refUrl } from './tools-dir.mjs';

const dim = process.argv[2] ?? 'nether', seed = process.argv[3] ?? '20261130';
const def = dim === 'end' ? '-64,-64,127,63' : '-64,-64,63,63';
const range = process.argv[4] ?? def;
const [x0, z0, x1, z1] = range.split(',').map(Number);
const filter = new RegExp(process.argv[5] ?? '.');
const here = new URL('.', import.meta.url);
const refFile = refUrl(`dims-starts-${dim}-${seed}${range === def ? '' : '_' + range.replace(/,/g, '_')}.txt`);
if (!fs.existsSync(refFile)) {
  console.log('running probe…');
  const out = execFileSync('sh', ['probe/runs.sh', 'starts', seed, x0, z0, x1, z1].map(String), { cwd: here, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, DIM: dim } });
  fs.writeFileSync(refFile, out);
}
const ref = new Map();
for (const l of fs.readFileSync(refFile, 'utf8').split('\n')) {
  const [kind, x, z, id, ...rest] = l.split(' ');
  if (kind === 'START') ref.set(`${x},${z},${id}`, JSON.parse(rest.join(' ')));
}
const loader = fileLoader();
const tcache = new Map();
const templates = id => {
  let t = tcache.get(id);
  if (!t) { const [ns, p] = id.split(':'); t = parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); tcache.set(id, t); }
  return t;
};
const cg = createChunkGenerator(seed, loader, { dimension: dim });
const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim });
const norm = v => JSON.stringify(v, (k, b) => typeof b === 'bigint' ? Number(b) : b instanceof Int32Array ? [...b]
  : typeof b === 'number' ? Math.fround(b) : (b && typeof b === 'object' && !Array.isArray(b)) ? Object.fromEntries(Object.keys(b).sort().map(k => [k, b[k]])) : b);
const t0 = performance.now();
let ok = 0, bad = 0, extra = 0, pieceOk = 0, pieceN = 0, shown = 0;
const byType = {};
const seen = new Set();
for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
  let starts;
  try { starts = sg.startsInChunk(cx, cz); } catch (e) { console.log('ERR', cx, cz, e.stack.split('\n').slice(0, 4).join(' | ')); continue; }
  for (const st of starts) {
    if (!filter.test(st.structure)) continue;
    const key = `${cx},${cz},${st.structure}`; seen.add(key);
    const T = byType[st.structure] ??= { ok: 0, bad: 0, miss: 0, extra: 0 };
    const r = ref.get(key);
    if (!r) { extra++; T.extra++; console.log('EXTRA', key); continue; }
    const mine = sg.startTag(st).Children, theirs = r.Children;
    let good = mine.length === theirs.length;
    for (let i = 0; i < Math.max(mine.length, theirs.length); i++) {
      pieceN++;
      const a = mine[i], b = theirs[i];
      if (a && b) { const bb = {}; for (const k of Object.keys(a)) bb[k] = b[k]; if (norm(a) === norm(bb)) { pieceOk++; continue; } }
      if (good && shown++ < 10) console.log('PIECE', key, i, `(${mine.length} vs ${theirs.length} pieces)`, '\n  js  ', norm(a)?.slice(0, 400), '\n  game', norm(b)?.slice(0, 400));
      good = false;
    }
    if (good) { ok++; T.ok++; } else { bad++; T.bad++; }
  }
}
let miss = 0;
for (const k of ref.keys()) if (filter.test(k) && !seen.has(k)) { miss++; const id = k.split(',')[2]; (byType[id] ??= { ok: 0, bad: 0, miss: 0, extra: 0 }).miss++; if (miss <= 10) console.log('MISSING', k); }
console.log(`${dim} seed ${seed} chunks ${range}: starts ok ${ok}, differ ${bad}, missing ${miss}, extra ${extra}; pieces ${pieceOk}/${pieceN}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (const [k, v] of Object.entries(byType)) console.log(`  ${k}: ok ${v.ok} differ ${v.bad} missing ${v.miss} extra ${v.extra}`);
