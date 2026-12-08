// node pipeline-threads.mjs [seed] [cx] [cz] [radius] [threads] — the page's exact pipeline (demo/conductor.js on this thread,
// proto / deco / final jobs on worker threads with chunk records transferred between them and one shared block-state registry,
// as main.js and the browser workers do it), for the chunks of a radius-R view plus the ring its meshes need. Prints the wall
// time to the first final chunk, to every chunk within 6.5 chunks of the centre, and to all of them.
// CHECK=1 also makes every final chunk on this thread with a single decorator in the same nearest-first order and compares the
// blocks (by name): only decoration-order differences across chunk borders may remain (the jobs finish in timing order).
// CHECK=2 replays the jobs in the order they were handed out, on this thread with one decorator over records kept here (its own
// structure templates loader, no shared biomes): every final chunk must come out identical (what moving records between
// threads, the shared block-state registry, shared biomes and the workers' template cache may not change).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

if (isMainThread) {
  const { toolsPath } = await import('./tools-dir.mjs');
  const { packWorldgen } = await import('../../demo/exact.js');
  const { STATES, sharedRegistry } = await import('../../demo/vanilla/surface.js');
  const { Conductor } = await import('../../demo/conductor.js');
  const [seed = '20261130', CX = '9', CZ = '1', RAD = '10', NT = '8'] = process.argv.slice(2);
  const cx0 = +CX, cz0 = +CZ, R = +RAD, W = +NT;
  const root = toolsPath('vanilla'), files = new Map();
  (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
  const pack = packWorldgen(files), reg = sharedRegistry();
  if (!STATES.share(reg)) throw new Error('registry');
  const want = [];
  for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dz * dz <= R * R) want.push([cx0 + dx, cz0 + dz, Math.hypot(dx * 16, dz * 16)]);
  const seen = new Map();
  for (const [cx, cz, d] of want) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    const k = (cx + dx) + ',' + (cz + dz), p = d + (dx || dz ? 8 : 0);
    if (!seen.has(k) || seen.get(k).pri > p) seen.set(k, { cx: cx + dx, cz: cz + dz, pri: p });
  }
  const targets = (process.env.RING === '1' ? [...seen.values()] : want.map(([cx, cz, pri]) => ({ cx, cz, pri }))).sort((a, b) => a.pri - b.pri), nearKeys = new Set(want.filter(w => w[2] < 6.5 * 16).map(w => w[0] + ',' + w[1]));
  const threads = [];
  const tInit = performance.now();
  await Promise.all(Array.from({ length: W }, (_, i) => new Promise((res, rej) => {
    const t = new Worker(fileURLToPath(import.meta.url), { workerData: { seed, pack, reg } });
    t.busy = 0; t.idx = i; t.once('message', m => m.ready ? res() : rej(new Error(m.error))); t.on('error', rej); threads.push(t);
  })));
  console.log(`${W} threads ready in ${((performance.now() - tInit) / 1000).toFixed(1)} s; ${want.length} chunks to show, ${targets.length} final chunks to make`);
  const C = new Conductor({ maxRecs: +(process.env.MAXRECS ?? 800) }), finals = new Map();
  C.want(targets, k => finals.has(k));
  if (process.env.NEAR === '1') C.nearKeys = new Set(targets.filter(t => t.pri < 56 + 24).map(t => t.cx + ',' + t.cz));   // main.js: near chunks first
  const t0 = performance.now();
  let first = null, near = null, near35 = null, busyMs = 0; const seq = [], typeMs = {};
  await new Promise(done => {
    const pump = () => {
      for (const t of threads) while (t.busy < +(process.env.INFLIGHT ?? 2)) {
        const j = C.next(t.idx, W); if (!j) break;
        t.busy++;
        const transfer = j.recs.flatMap(r => [r.blocks.buffer, r.hm.buffer]);
        t.postMessage({ type: j.type, cx: j.cx, cz: j.cz, recs: j.recs, bio: j.bio }, transfer); seq.push(j);
        t.jobs ??= []; t.jobs.push(j);
      }
      if (finals.size === targets.length) done();
    };
    for (const t of threads) t.on('message', d => {
      t.busy--; const j = t.jobs.shift(); busyMs += d.ms; const ty = (typeMs[j.type] ??= [0, 0, 0, 0]); ty[0]++; ty[1] += d.ms; if ((t.done = (t.done ?? 0) + 1) <= 10) { ty[2]++; ty[3] += d.ms; }
      C.done(j, d);
      if (j.type === 'final' && d.blocks) {
        const k = j.cx + ',' + j.cz; finals.set(k, d.blocks);
        const now = performance.now() - t0;
        first ??= now; if (near === null && [...nearKeys].every(k => finals.has(k))) near = now;
        if (near35 === null && want.filter(w => w[2] < 56).every(w => finals.has(w[0] + ',' + w[1]))) near35 = now;
      }
      pump();
    });
    pump();
  });
  const all = performance.now() - t0;
  console.log(`conductor ${JSON.stringify(C.stats)}; wall: first final ${(first / 1000).toFixed(2)} s, near (3.5 chunks) ${(near35 / 1000).toFixed(2)} s, near (6.5 chunks) ${(near / 1000).toFixed(2)} s, all ${finals.size} ${(all / 1000).toFixed(2)} s; ` +
    `busy ${(busyMs / 1000).toFixed(1)} s (${(100 * busyMs / all / W).toFixed(0)}% of ${W} threads)`);
  console.log('jobs: ' + Object.entries(typeMs).map(([k, [n, ms, n0, ms0]]) => `${k} ${n} x ${(ms / n).toFixed(1)} ms` + (n0 ? ` (a thread's first 10 jobs: ${(ms0 / n0).toFixed(1)} ms)` : '')).join(', '));
  for (const t of threads) t.terminate();
  if (process.env.CHECK) {
    STATES.sync();
    const { fileLoader } = await import('./loader.mjs'), { createChunkGenerator } = await import('../../demo/vanilla/chunkgen.js'), { createDecorator } = await import('../../demo/vanilla/decorate.js');
    const { createStructureGenerator } = await import('../../demo/vanilla/structures/index.js'), { createPlacer } = await import('../../demo/vanilla/structures/place.js');
    const { parseNBT } = await import('../../demo/nbt.js'), zlib = await import('node:zlib');
    const loader = fileLoader(), cg = createChunkGenerator(seed, loader), d = createDecorator(cg, loader);
    const templates = id => { const p = toolsPath('vanilla/data/minecraft/structure/' + id.replace('minecraft:', '') + '.nbt'); return fs.existsSync(p) ? parseNBT(zlib.gunzipSync(fs.readFileSync(p))) : null; };
    const sg = createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates });
    d.setStructures({ sg, placer: createPlacer(sg, d.B) });
    let same = 0, total = 0, chunksSame = 0;
    const refs = new Map();
    if (process.env.CHECK === '2') {
      const store = new Map(), K = (x, z) => x + ',' + z, around = (x, z) => { const o = []; for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) o.push(store.get(K(x + dx, z + dz))); return o; };
      for (const j of seq) {
        if (j.type === 'proto') store.set(K(j.cx, j.cz), d.protoRecord(j.cx, j.cz));
        else if (j.type === 'deco') d.decorateLent(around(j.cx, j.cz), j.cx, j.cz);
        else refs.set(K(j.cx, j.cz), d.finishLent(around(j.cx, j.cz), j.cx, j.cz));
      }
    }
    for (const t of targets) {
      const ref = refs.get(t.cx + ',' + t.cz) ?? d.decorateChunk(t.cx, t.cz), got = finals.get(t.cx + ',' + t.cz);
      let eq = 0; for (let i = 0; i < ref.blocks.length; i++) if (STATES.names[ref.blocks[i]] === STATES.names[got[i]]) eq++;
      same += eq; total += ref.blocks.length; if (eq === ref.blocks.length) chunksSame++;
    }
    console.log(`check vs one decorator, ${process.env.CHECK === '2' ? 'replaying the job order' : 'nearest first'}: blocks ${same}/${total} = ${(100 * same / total).toFixed(4)}%, ${chunksSame}/${targets.length} chunks identical`);
  }
  process.exit(0);
} else {
  const { ExactWorld } = await import('../../demo/exact.js');
  const { STATES } = await import('../../demo/vanilla/surface.js');
  const { seed, pack, reg } = workerData;
  try {
    if (!STATES.share(reg)) throw new Error('registry prefix differs');
    console.warn = () => {};
    const w = new ExactWorld(seed, pack, { keys: [], renderProps: {} }, { features: true, structures: true, persist: false });
    await w.ready();
    parentPort.postMessage({ ready: true });
    parentPort.on('message', m => {
      const t0 = performance.now();
      STATES.sync(); w.bs.takeFreshBiomes();
      for (const [x, z, b] of m.bio ?? []) w.bs.putChunkBiomes(x, z, b);
      let recs, blocks = null;
      if (m.type === 'proto') recs = [w.protoRec(m.cx, m.cz)];
      else if (m.type === 'deco') recs = w.decoRecs(m.recs, m.cx, m.cz);
      else {
        // finalRecs, keeping the generator's own blocks for the check
        const toFinal = w.toFinal; w.toFinal = (c, cx, cz) => { blocks = c.blocks; return toFinal.call(w, c, cx, cz); };
        recs = w.finalRecs(m.recs, m.cx, m.cz); w.takeEdges(); w.toFinal = toFinal;
      }
      const transfer = recs.flatMap(r => [r.blocks.buffer, r.hm.buffer]);
      if (blocks) transfer.push(blocks.buffer);
      parentPort.postMessage({ recs, blocks, bio: w.bs.takeFreshBiomes(), ms: performance.now() - t0 }, transfer);
    });
  } catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); }
}
