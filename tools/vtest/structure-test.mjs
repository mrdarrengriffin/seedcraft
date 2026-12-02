// node structure-test.mjs [seed] [cx0,cz0,cx1,cz1] [filter-regex]
// Compares JS structure starts + pieces with the game's (probe/runs.sh starts …, cached in ref/starts-<seed>[-range].txt).
// Biomes: demo/vanilla/biomes.js if present, else the probe's biome grid ref/biomes-<seed>.bin (runs.sh biomegrid).
import fs from 'node:fs'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';
import { refUrl, toolsUrl } from './tools-dir.mjs';

const seed = process.argv[2] ?? '20261130';
const [x0, z0, x1, z1] = (process.argv[3] ?? '-32,-32,31,31').split(',').map(Number);
const filter = new RegExp(process.argv[4] ?? '.');
const here = new URL('.', import.meta.url);
const refFile = refUrl(`starts-${seed}_${x0}_${z0}_${x1}_${z1}.txt`);
if (!fs.existsSync(refFile)) {
  console.log('running probe…');
  const out = execFileSync('sh', ['probe/runs.sh', 'starts', seed, x0, z0, x1, z1].map(String), { cwd: here, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
  fs.writeFileSync(refFile, out);
}
const ref = new Map(), tries = new Set();
for (const l of fs.readFileSync(refFile, 'utf8').split('\n')) {
  const [kind, x, z, id, ...rest] = l.split(' ');
  if (kind === 'START') ref.set(`${x},${z},${id}`, JSON.parse(rest.join(' ')));
}

export async function loadBiomeSource(seed, generator) {
  if (fs.existsSync(new URL('../../demo/vanilla/biomes.js', import.meta.url)) && !process.env.BIOME_GRID) {
    const m = await import('../../demo/vanilla/biomes.js');
    return m.createBiomeSource(generator);
  }
  const buf = fs.readFileSync(refUrl(`biomes-${seed}.bin`));
  const nl = buf.indexOf(10), head = buf.subarray(0, nl).toString().split(' ');
  const [qx0, qz0, qx1, qz1, qy0, qy1] = head.slice(1, 7).map(Number), pal = head.slice(7), data = buf.subarray(nl + 1);
  const W = qx1 - qx0 + 1, D = qz1 - qz0 + 1;
  return {
    getNoiseBiome(qx, qy, qz) {
      if (qx < qx0 || qx > qx1 || qz < qz0 || qz > qz1) throw new Error(`biome grid miss ${qx},${qz}`);
      qy = Math.max(qy0, Math.min(qy1, qy));
      return pal[data[((qy - qy0) * D + (qz - qz0)) * W + (qx - qx0)]];
    },
  };
}

const loader = fileLoader();
const templateRoot = toolsUrl('vanilla/data/');
const tcache = new Map();
const templates = id => {
  let t = tcache.get(id);
  if (!t) { const [ns, p] = id.split(':'); t = parseNBT(zlib.gunzipSync(fs.readFileSync(new URL(`${ns}/structure/${p}.nbt`, templateRoot)))); tcache.set(id, t); }
  return t;
};
const generator = createGenerator(BigInt(seed), loader);
const biomeSource = await loadBiomeSource(seed, generator);
const sg = createStructureGenerator({ seed, loader, generator, biomeSource, templates });

const norm = v => JSON.stringify(v, (k, b) => typeof b === 'bigint' ? Number(b) : b instanceof Int32Array ? [...b]
  : typeof b === 'number' ? Math.fround(b) : (b && typeof b === 'object' && !Array.isArray(b)) ? Object.fromEntries(Object.keys(b).sort().map(k => [k, b[k]])) : b);
const t0 = performance.now();
let ok = 0, bad = 0, miss = 0, extra = 0, pieceOk = 0, pieceN = 0;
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
      if (good) console.log('PIECE', key, i, '\n  js  ', norm(a)?.slice(0, 400), '\n  game', norm(b)?.slice(0, 400));
      good = false;
    }
    if (good) { ok++; T.ok++; } else { bad++; T.bad++; }
  }
}
for (const key of ref.keys()) if (!seen.has(key) && filter.test(key.split(',')[2])) {
  const id = key.split(',')[2]; miss++; (byType[id] ??= { ok: 0, bad: 0, miss: 0, extra: 0 }).miss++;
  if (process.env.VERBOSE || miss < 15) console.log('MISSING', key);
}
console.table(byType);
console.log(`starts ok ${ok}, wrong pieces ${bad}, missing ${miss}, extra ${extra}; pieces ${pieceOk}/${pieceN}; ${((performance.now() - t0) / 1000).toFixed(1)} s`);
