// node tools/vtest/map-ab.mjs [seed] [bpp,...] [tiles] — 2D map tiles with the batched climate path (biomeIdsMany) and without
// (world.slowMap), interleaved in one process; per level: ms per tile, and the coarse height grid's share
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const w = new ExactWorld(process.argv[2] ?? '4726041011110605446', packWorldgen(files), null, { features: false, structures: false, persist: false });
const S = 64, HG = 9, levels = (process.argv[3] ?? '4,16,64,256,4096').split(',').map(Number), N = Number(process.argv[4] ?? 12), only = process.env.ONLY;
for (let k = 0; k < 4; k++) { w.slowMap = k & 1; w.biomeTile(k, 99, 4, S); }
for (const bpp of levels) {
    let tf = 0, ts = 0, th = 0;
    for (let k = 0; k < N; k++) {
        const tx = (k * 7) % 31 - 15, tz = (k * 11) % 29 - 14;
        let t;
        if (only !== 'slow') { w.slowMap = false; t = performance.now(); w.biomeTile(tx, tz, bpp, S); tf += performance.now() - t; }
        if (only !== 'fast') { w.slowMap = true; t = performance.now(); w.biomeTile(tx, tz, bpp, S); ts += performance.now() - t; }
        t = performance.now(); w.heights(tx * S * bpp, tz * S * bpp, HG, HG, 8 * bpp); th += performance.now() - t;
    }
    console.log(`bpp ${String(bpp).padStart(4)}: batched ${(tf / N).toFixed(2)} ms · per point ${(ts / N).toFixed(2)} ms · (heights ${(th / N).toFixed(2)} ms of each)`);
}
