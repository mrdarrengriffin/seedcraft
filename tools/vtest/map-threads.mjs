// node tools/vtest/map-threads.mjs [bpp] [threads,...] [seconds] — 2D map tiles per second with 1..n worker threads (each its
// own ExactWorld, as the page's workers), batched path and per-point path (SLOW=1); start-up time per thread too
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs'; import path from 'node:path';
if (isMainThread) {
    const bpp = Number(process.argv[2] ?? 4), counts = (process.argv[3] ?? '1,2,4').split(',').map(Number), secs = Number(process.argv[4] ?? 4);
    for (const n of counts) {
        const res = await Promise.all(Array.from({ length: n }, (_, i) => new Promise((ok, no) => {
            const w = new Worker(new URL(import.meta.url), { workerData: { bpp, secs, i, slow: process.env.SLOW === '1' } });
            w.on('message', ok); w.on('error', no);
        })));
        const tiles = res.reduce((s, r) => s + r.tiles, 0), rate = tiles / secs;
        console.log(`${n} thread(s), bpp ${bpp}${process.env.SLOW === '1' ? ' (per point)' : ''}: ${rate.toFixed(0)} tiles/s (${(rate / n).toFixed(0)} per thread) · start-up ${res.map(r => r.setup.toFixed(0)).join('/')} ms`);
    }
} else {
    const { toolsPath } = await import('./tools-dir.mjs');
    const t0 = performance.now();
    const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
    const root = toolsPath('vanilla'), files = new Map();
    (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
    const t1 = performance.now();
    const w = new ExactWorld('4726041011110605446', packWorldgen(files), null, { features: false, structures: false, persist: false });
    w.slowMap = workerData.slow; w.biomeTile(0, 1000 + workerData.i, workerData.bpp, 64);
    const setup = performance.now() - t1 + (t1 - t0) * 0;   // world + first tile (file reading left out)
    let tiles = 0; const end = performance.now() + workerData.secs * 1000;
    while (performance.now() < end) { w.biomeTile(tiles % 37, workerData.i * 100 + Math.floor(tiles / 37), workerData.bpp, 64); tiles++; }
    parentPort.postMessage({ tiles, setup });
}
