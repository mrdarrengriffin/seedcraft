// node tools/seedfinder/logic-test.mjs [seeds] [k] — the seed finder's answers (search.js: layouts, cheap pass, full engine)
// against a plain evaluation of the same query with only the full engine (every candidate start generated, every biome read,
// the spawn search without pruning) for random seeds. Any difference is a bug in the shortcuts. With `k`: a query with an
// at-least-k group (as the Manhunt preset), and each match's score (how many of the group hold) checked too.
// EXACT=1: the finder in exact mode (setExactSpawn: conditions measured from the spawn block the server picks, exact-spawn.js),
// against the plain evaluation from that same block; each match's reported spawn is checked too.
import { nodeSearcher } from './node-searcher.mjs';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createLocator } from '../../demo/vanilla/structures/locate.js';
import { createDensityContext } from '../../demo/vanilla/density.js';
import { findSpawnChunk } from '../../demo/seedfinder/spawn.js';
import { lowerOf, upperOf } from '../../demo/seedfinder/rng.js';
import { gridStep } from '../../demo/seedfinder/search.js';
import { createExactSpawn } from '../../demo/seedfinder/exact-spawn.js';
import { createLegacyGenerator } from '../../demo/vanilla/legacy/terrain.js';
import { findSpawnOrigin } from '../../demo/spawn.js';
const S = nodeSearcher(), N = +(process.argv[2] ?? 60), K = process.argv[3] === 'k', EXACT = !!process.env.EXACT;
const exactSpawn = EXACT ? createExactSpawn(S.loader, S.templates) : null;
if (EXACT) S.setExactSpawn(exactSpawn);
const Q = K ? {t: 'all', c: [{t: 's', s: 'ruined_portal', n: 1, r: 1500, at: 's'}, {t: 'k', id: 'g', k: 2, c: [
  {t: 'b', b: ['cherry_grove', 'meadow'], m: 'near', r: 400, at: 's'}, {t: 's', id: 'v', s: 'village', n: 1, r: 400, at: 's'},
  {t: 's', s: 'ruined_portal', n: 1, r: 300, at: '#v'}, {t: 'any', c: [{t: 's', s: 'desert_pyramid', n: 1, r: 500, at: 's'}, {t: 'b', b: ['jungle'], m: 'at', at: 's'}]},
  {t: 's', s: 'shipwreck', n: 1, r: 400, at: 's'}]}]} : {t: 'any', c: [
  {t: 'all', c: [{t: 's', id: 'v', s: 'village', n: 1, r: 500, at: 's'}, {t: 'none', c: [{t: 's', s: 'desert_pyramid', n: 1, r: 700, at: 's'}]}, {t: 's', s: 'ruined_portal', n: 1, r: 600, at: '#v'}]},
  {t: 'b', b: ['cherry_grove', 'meadow'], m: 'near', r: 400, at: 's'},
  {t: 'all', c: [{t: 'b', b: ['jungle', 'bamboo_jungle', 'sparse_jungle'], m: 'at', at: 's'}, {t: 's', s: 'jungle_pyramid', n: 1, r: 1500, at: 's'}]},
]};
const q = S.setQuery(Q);
function plain(seed) {
  // an older version (VERSION=, its TOOLS_DIR): the older generator, and the /spawn/ tool's spawn search on it (demo/spawn.js)
  const gen = S.legacy ? createLegacyGenerator(seed, S.loader, {version: S.version}) : createGenerator(seed, S.loader), bs = createBiomeSource(gen);
  const sg = createStructureGenerator({seed, loader: S.loader, generator: gen, biomeSource: bs, templates: S.templates}), L = createLocator(sg);
  const spawn = EXACT ? (({pos}) => [pos[0], pos[2]])(exactSpawn(seed))
    : S.legacy ? (o => [o.cx * 16, o.cz * 16])(findSpawnOrigin(gen)) : findSpawnChunk(createDensityContext(seed, S.loader, {}), S.settings).map(c => c * 16);
  const starts = new Map();
  const startsOf = n => {
    if (starts.has(n.id)) return starts.get(n.id);
    const set = n._set, p = set.placement, out = [], R = 4000;
    const anchor = n.at === 's' ? spawn : [0, 0];
    for (let gx = Math.floor((anchor[0] - R) / 16 / p.spacing); gx <= Math.floor((anchor[0] + R) / 16 / p.spacing); gx++)
      for (let gz = Math.floor((anchor[1] - R) / 16 / p.spacing); gz <= Math.floor((anchor[1] + R) / 16 / p.spacing); gz++) {
        const [cx, cz] = p.potentialChunk(seed, gx * p.spacing, gz * p.spacing), st = L.startAt(set.id, cx, cz);
        if (st && n._ids.has(st.id)) out.push(st);
      }
    starts.set(n.id, out); return out;
  };
  const anchors = n => n.at === 's' ? [spawn] : n.at === 'o' ? [[0, 0]] : Array.isArray(n.at) ? [n.at] : ev(S.byId.get(n.at.slice(1))).list.map(s => [s.lx, s.lz]);
  const surf = (x, z) => bs.getNoiseBiome(x >> 2, 64, z >> 2).slice(10);
  const memo = new Map();
  function ev(n) {
    if (memo.has(n.id)) return memo.get(n.id);
    let r;
    if (n.t === 'all') r = {v: n.c.every(c => ev(c).v)};
    else if (n.t === 'k') { const got = n.c.filter(c => ev(c).v).length; r = {v: got >= n.k, got}; }
    else if (n.t === 'any') r = {v: n.c.some(c => ev(c).v)};
    else if (n.t === 'none') r = {v: !n.c.some(c => ev(c).v)};
    else if (n.t === 's') { const A = anchors(n), list = startsOf(n).filter(s => A.some(a => Math.hypot(s.lx - a[0], s.lz - a[1]) <= n.r)); r = {v: list.length >= n.n, list}; }
    else {
      const A = anchors(n);
      if (n.m === 'at') r = {v: A.some(a => n.b.includes(surf(a[0], a[1])))};
      else { const st = gridStep(n.r), k = Math.floor(n.r / st); r = {v: A.some(a => { for (let j = -k; j <= k; j++) for (let i = -k; i <= k; i++) if (i * i + j * j <= k * k && n.b.includes(surf(a[0] + i * st, a[1] + j * st))) return true; return false; })}; }
    }
    memo.set(n.id, r); return r;
  }
  return {v: ev(q).v, spawn, got: q.c?.find(c => c.t === 'k') ? ev(q.c.find(c => c.t === 'k')).got : undefined};
}
let agree = 0, yes = 0;
const t0 = performance.now();
for (let i = 0; i < N; i++) {
  const seed = BigInt.asIntN(64, BigInt(Math.floor(Math.random() * 2 ** 32)) << 32n | BigInt(Math.floor(Math.random() * 2 ** 32)));
  const lay = S.layout(lowerOf(seed)), r = lay && S.evalSeed(lay, upperOf(seed)), mine = !!r, p = plain(seed), ref = p.v;
  const scoreOk = (!K || !ref || r?.score?.got === p.got) && (!EXACT || !r || (r.spawnExact && r.spawn[0] === p.spawn[0] && r.spawn[1] === p.spawn[1]));
  if (mine === ref && scoreOk) agree++; else console.log('DIFFERENT', seed, 'finder', mine, r?.score?.got, 'plain', ref, p.got);
  if (ref) yes++;
}
console.log(`finder = plain engine for ${agree} / ${N} random seeds (${yes} match the query${K ? ', scores included' : ''}${EXACT ? ', from the exact spawn block' : ''}) in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
process.exitCode = agree === N ? 0 : 1;
