// node cold-worker-bench.mjs [seed] [cx] [cz] [n] — what a fresh worker pays before its proto chunks run at full speed: in a new
// worker thread (its own isolate: cold JIT, cold caches), ExactWorld set-up, the feature stage's set-up (ready()), then n proto
// chunks spiralling out from (cx, cz), each timed. The jigsaw starts around are made first on another thread and handed in
// (exact.js addSharedStarts), as main.js does. WARM=1 runs one throwaway proto chunk far away first (a warm-up job).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const me = fileURLToPath(import.meta.url);
if (isMainThread) {
  const { toolsPath } = await import('./tools-dir.mjs');
  const { packWorldgen } = await import('../../demo/exact.js');
  const { sharedRegistry } = await import('../../demo/vanilla/surface.js');
  const [seed = '20261130', CX = '9', CZ = '1', N = '40'] = process.argv.slice(2);
  const root = toolsPath('vanilla'), files = new Map();
  (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
  const pack = packWorldgen(files), reg = sharedRegistry();
  const run = data => new Promise((res, rej) => { const w = new Worker(me, { workerData: { ...data, seed, pack, reg } }); w.once('message', res); w.once('error', rej); });
  const starts = await run({ role: 'starts', cx: +CX, cz: +CZ });
  console.log(`jigsaw starts: ${starts.lists.length} blocks, ${starts.ms.map(m => m.toFixed(0)).join(' ')} ms each`);
  const r = await run({ role: 'proto', cx: +CX, cz: +CZ, n: +N, lists: starts.lists, warm: process.env.WARM === '1' });
  console.log(`fresh worker: ExactWorld ${r.ctor.toFixed(0)} ms, ready() ${r.ready.toFixed(0)} ms${r.warm ? `, warm-up chunk ${r.warm.toFixed(0)} ms` : ''}`);
  console.log('proto chunks (ms, in order): ' + r.ms.map(m => m.toFixed(0)).join(' '));
  const s = r.ms.slice(-10); console.log(`first ${r.ms[0].toFixed(0)}, 2-5 mean ${(r.ms.slice(1, 5).reduce((a, b) => a + b, 0) / 4).toFixed(0)}, last 10 mean ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)}`);
  process.exit(0);
} else {
  const { ExactWorld, addSharedStarts, startsKeyOf } = await import('../../demo/exact.js');
  const { STATES } = await import('../../demo/vanilla/surface.js');
  const { seed, pack, reg, role, cx, cz } = workerData;
  STATES.share(reg); console.warn = () => {};
  const A = { keys: [], renderProps: {} };
  if (role === 'starts') {
    const w = new ExactWorld(seed, pack, A, { features: true, structures: true, persist: false });
    const lists = [], ms = [];
    for (let bz = (cz - 8) >> 3; bz <= (cz + 8 + 8) >> 3; bz++) for (let bx = (cx - 8) >> 3; bx <= (cx + 8 + 8) >> 3; bx++) { const t = performance.now(); lists.push(await w.jigsawStarts(bx * 8, bz * 8, 8)); ms.push(performance.now() - t); }
    parentPort.postMessage({ lists, ms });
  } else {
    for (const l of workerData.lists) if (l?.length) addSharedStarts(startsKeyOf(seed, 'overworld'), l);
    let t = performance.now();
    const w = new ExactWorld(seed, pack, A, { features: true, structures: true, persist: false });
    const ctor = performance.now() - t; t = performance.now();
    await w.ready(); const ready = performance.now() - t;
    let warm = 0; if (workerData.warm) { t = performance.now(); w.protoRec(-3000, 4000); warm = performance.now() - t; }
    const ms = [], order = [];
    for (let r = 0; order.length < workerData.n; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r && order.length < workerData.n) order.push([cx + dx, cz + dz]);
    for (const [x, z] of order) { STATES.sync(); t = performance.now(); w.protoRec(x, z); ms.push(performance.now() - t); }
    parentPort.postMessage({ ctor, ready, warm, ms });
  }
}
