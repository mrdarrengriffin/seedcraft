// node pipeline-bench.mjs [seed] [cx] [cz] [radius] [workers] — the explorer's exact 3D pipeline (exact.js ExactWorld with
// features + structures, as the workers run it), simulated in one Node thread: every chunk of a radius-R view and the ring
// of neighbours its mesh needs, routed to N simulated workers the way the page does (main.js ownerOf / terrain owners), each
// worker's jobs run back to back on its own ExactWorld. Prints per-stage time, how many times each proto chunk was made,
// per-worker totals and the makespan (the slowest worker = the time to a complete view with N real cores).
// env: TERRAIN=0 skips the terrain-stage previews; STAGES=0 skips the per-stage timers (pure speed); PIPE=old|new (default:
// whatever exact.js does). Run with --cpu-prof for a profile.
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
import { packWorldgen, ExactWorld } from '../../demo/exact.js';

const [seed = '20261130', CX = '150', CZ = '30', RAD = '10', NW = '8'] = process.argv.slice(2);
const cx0 = +CX, cz0 = +CZ, R = +RAD, W = +NW, STAGES = process.env.STAGES !== '0';
// ---- the pack, as the page builds it (data/** of the client jar)
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const pack = packWorldgen(files);
const A = { keys: [], renderProps: {} };   // no block models here: every state resolves to 0 (meshing isn't part of this bench)
const warn = console.warn; console.warn = () => {};

// ---- the jobs, as main.js makes them for a fresh view at (cx0, cz0)
const want = [];
for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dz * dz <= R * R) want.push([cx0 + dx, cz0 + dz, Math.hypot(dx * 16, dz * 16)]);
want.sort((a, b) => a[2] - b[2]);
const hash = (a, b) => ((Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) >>> 0) % W;
const ownerOf = (cx, cz) => hash(cx >> 3, cz >> 3), termOwner = (cx, cz) => hash(cx >> 1, cz >> 1);
const genSeen = new Map();
for (const [cx, cz, d] of want) for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
  const k = (cx + dx) + ',' + (cz + dz), p = d + (dx || dz ? 8 : 0);
  if (!genSeen.has(k) || genSeen.get(k).p > p) genSeen.set(k, { cx: cx + dx, cz: cz + dz, p });
}
const gens = [...genSeen.values()].sort((a, b) => a.p - b.p);
console.log(`seed ${seed} at chunk ${cx0},${cz0} r${R}: ${want.length} chunks to show, ${gens.length} final chunks to make, ${W} workers`);

// ---- per-stage timers (wrapping the generator's entry points; nested stages are subtracted from their parents)
const T = {}, N = {}, stack = [];
function wrap(obj, name, label) {
  const f = obj[name]; if (typeof f !== 'function' || f.__w) return;
  const g = function (...a) {
    const t0 = performance.now(); stack.push(0);
    try { return f.apply(this, a); }
    finally { const dt = performance.now() - t0, inner = stack.pop(); T[label] = (T[label] ?? 0) + dt - inner; N[label] = (N[label] ?? 0) + 1; if (stack.length) stack[stack.length - 1] += dt; }
  };
  g.__w = true; obj[name] = g;
}
const protoCount = new Map();
function instrument(w) {
  const cg = w.cg;
  const gnf = cg.generateChunkNoFeatures;
  cg.generateChunkNoFeatures = (cx, cz, o) => { const k = cx + ',' + cz; protoCount.set(k, (protoCount.get(k) ?? 0) + 1); return gnf(cx, cz, o); };
  if (!STAGES) return;
  wrap(cg, 'generateChunkNoFeatures', 'proto (other)');
  wrap(cg.biomes, 'chunkBiomes', 'biomes'); wrap(cg.biomes, 'chunkZoom', 'biome zoom');
  wrap(cg.surface, 'newChunk', 'noise fill'); wrap(cg.surface, 'buildSurface', 'surface rules'); wrap(cg.surface, 'buildTerrain264', 'terrain 26.4');
  wrap(cg.carvers, 'carve', 'carvers'); wrap(cg.carvers, 'buildMask', 'carver mask');
  wrap(w, 'surfacePreview', 'terrain preview'); wrap(w, 'heights', 'heights'); wrap(w, 'toFinal', 'toFinal'); wrap(w, 'makeEntry', 'edges');
  wrap(w, 'terrainPadded', 'terrain pad');
}
async function instrumentDeco(w) {
  await w.ready();
  const d = w.deco, K = d.K;
  if (!STAGES) return;
  if (w.sg) { wrap(w.sg, 'beardifier', 'beardifier'); wrap(w.sg, 'startsFor', 'structure starts'); }
  for (const s of d.steps) for (const id of s) { const p = K.compilePlaced(id); wrap(p, 'place', 'f:' + id.replace('minecraft:', '')); }
  const pl = K.templatePlacer; if (pl) { wrap(pl, 'placeStep', 'structure pieces'); wrap(pl, 'finishChunk', 'structure finish'); }
  wrap(d, 'finish', 'postprocess+copy');
}

// ---- run each simulated worker's job list
const perWorker = [];
let allMs = 0;
if (process.env.PIPE === 'conductor') {
  // the page's proto-chunk store (demo/conductor.js): an event simulation of W workers taking its jobs; each job runs here for
  // real (on that worker's ExactWorld) and its measured time advances that worker's clock; a job's records come back at its end
  const { Conductor } = await import('../../demo/conductor.js');
  const worlds = [], free = new Array(W).fill(0), busyMs = new Array(W).fill(0), jobsN = new Array(W).fill(0);
  for (let wi = 0; wi < W; wi++) { const w = new ExactWorld(seed, pack, A, { features: true, structures: true, persist: false }); instrument(w); await instrumentDeco(w); worlds.push(w); }
  const C = new Conductor({ maxRecs: +(process.env.MAXRECS ?? 800) }), finals = new Set();
  // the page's targets: the view's chunks only (its meshes' outer neighbours stand in with their own edge; RING=1: also those)
  const targets = (process.env.RING === '1' ? gens.map(g => ({ cx: g.cx, cz: g.cz, pri: g.p })) : want.map(([cx, cz, d]) => ({ cx, cz, pri: d }))).sort((a, b) => a.pri - b.pri);
  C.want(targets, k => finals.has(k));
  const pend = [];   // {t, job, d}
  let nearAt = null, firstAt = null;
  const nearKeys = new Set(want.filter(w => w[2] < 6.5 * 16).map(w => w[0] + ',' + w[1]));
  for (;;) {
    let wi = 0; for (let i = 1; i < W; i++) if (free[i] < free[wi]) wi = i;
    const t = free[wi];
    pend.sort((a, b) => a.t - b.t);
    while (pend.length && pend[0].t <= t) {
      const e = pend.shift(); C.done(e.job, e.d);
      if (e.job.type === 'final') { const k = e.job.cx + ',' + e.job.cz; finals.add(k); firstAt ??= e.t; if (nearAt === null && [...nearKeys].every(k => finals.has(k))) nearAt = e.t; }
    }
    const job = C.next(process.env.AFFINITY === '0' ? -1 : wi, W);
    if (!job) { if (!pend.length) break; free[wi] = Math.max(t, pend[0].t); continue; }
    const w = worlds[wi], t0 = performance.now();
    let recs;
    if (process.env.SHAREBIO !== '0') { w.bs.takeFreshBiomes(); for (const [x, z, b] of job.bio ?? []) w.bs.putChunkBiomes(x, z, b); }
    if (job.type === 'proto') recs = [w.protoRec(job.cx, job.cz)];
    else if (job.type === 'deco') recs = w.decoRecs(job.recs, job.cx, job.cz);
    else { recs = w.finalRecs(job.recs, job.cx, job.cz); w.takeEdges(); }
    const dt = performance.now() - t0;
    busyMs[wi] += dt; jobsN[wi]++; free[wi] = t + dt;
    pend.push({ t: t + dt, job, d: { recs, bio: process.env.SHAREBIO !== '0' ? w.bs.takeFreshBiomes() : null } });
  }
  const end = Math.max(...free);
  allMs = busyMs.reduce((a, b) => a + b, 0);
  for (let wi = 0; wi < W; wi++) perWorker.push({ wi, init: 0, terrain: 0, gen: busyMs[wi] | 0, mesh: 0, finals: jobsN[wi], total: busyMs[wi] | 0, counters: worlds[wi].counters });
  console.log(`conductor: ${JSON.stringify(C.stats)}; first final ${(firstAt / 1000).toFixed(2)} s, near (6.5 chunks) ${(nearAt / 1000).toFixed(2)} s, all ${finals.size}/${targets.length} finals ${(end / 1000).toFixed(2)} s (simulated, ${W} workers)`);
} else for (let wi = 0; wi < W; wi++) {
  const t0 = performance.now();
  const w = new ExactWorld(seed, pack, A, { features: true, structures: true, persist: false });
  instrument(w); await instrumentDeco(w);
  const init = performance.now() - t0;
  const t1 = performance.now();
  if (process.env.TERRAIN !== '0') for (const [cx, cz] of want) if (termOwner(cx, cz) === wi) w.terrainPadded(cx, cz);
  const t2 = performance.now();
  let n = 0;
  for (const g of gens) if (ownerOf(g.cx, g.cz) === wi) { w.chunk(g.cx, g.cz); w.takeEdges(); n++; }
  const t3 = performance.now();
  // mesh jobs: the chunk itself (edges come from the main thread)
  for (const [cx, cz] of want) if (ownerOf(cx, cz) === wi) w.chunk(cx, cz);
  const t4 = performance.now();
  perWorker.push({ wi, init: init | 0, terrain: (t2 - t1) | 0, gen: (t3 - t2) | 0, mesh: (t4 - t3) | 0, finals: n, total: (t4 - t1) | 0, counters: { ...w.counters } });
  allMs += t4 - t1;
}
console.warn = warn;
const protos = [...protoCount.values()], made = protos.reduce((a, b) => a + b, 0);
console.log('per worker (ms):'); for (const p of perWorker) console.log(`  w${p.wi}: init ${p.init}, terrain ${p.terrain}, gen ${p.gen} (${p.finals} finals), mesh-lookups ${p.mesh}, total ${p.total}; rebuilt ${p.counters.rebuilt ?? 0}`);
console.log(`proto chunks: ${protoCount.size} distinct, ${made} made (${(made / protoCount.size).toFixed(2)}x each, ${(made / gens.length).toFixed(2)} per final chunk)`);
console.log(`total CPU ${(allMs / 1000).toFixed(2)} s; makespan (slowest worker) ${(Math.max(...perWorker.map(p => p.total)) / 1000).toFixed(2)} s; ideal (total / ${W}) ${(allMs / W / 1000).toFixed(2)} s`);
if (STAGES) {
  const rows = Object.entries(T).sort((a, b) => b[1] - a[1]);
  const feat = rows.filter(([k]) => k.startsWith('f:')), other = rows.filter(([k]) => !k.startsWith('f:'));
  const fsum = feat.reduce((a, [, v]) => a + v, 0);
  console.log('stages (ms, exclusive of nested stages):');
  for (const [k, v] of other) console.log(`  ${k.padEnd(22)} ${v.toFixed(0).padStart(7)}  (${N[k]} calls, ${(v / N[k]).toFixed(2)} ms each)`);
  console.log(`  ${'features (all)'.padEnd(22)} ${fsum.toFixed(0).padStart(7)}`);
  for (const [k, v] of feat.slice(0, +(process.env.TOP ?? 25))) console.log(`    ${k.padEnd(36)} ${v.toFixed(0).padStart(7)}  (${N[k]} calls)`);
  const staged = rows.reduce((a, [, v]) => a + v, 0);
  console.log(`  ${'(unattributed)'.padEnd(22)} ${(allMs - staged).toFixed(0).padStart(7)}`);
}
