// node tools/vtest/map-bench.mjs [seed] — how long 2D map tiles take (biomes vs heights), at a few zoom levels
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const w = new ExactWorld(process.argv[2] ?? '4726041011110605446', packWorldgen(files), { keys: [], renderProps: {} }, { features: true, structures: true, persist: false });
const S = 64;
for (const bpp of [4, 32, 256, 4096]) {
    for (let k = 0; k < 2; k++) w.biomeTile(k, 7, bpp, S);   // warm
    const N = 6; let tH = 0, tB = 0, tT = 0;
    for (let k = 0; k < N; k++) {
        const tx = 3 + k, tz = -2 - k, x0 = tx * S * bpp, z0 = tz * S * bpp, HG = S / 8 + 1;
        let t = performance.now(); w.heights(x0, z0, HG, HG, 8 * bpp); tH += performance.now() - t;
        t = performance.now(); for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) w.biomeAt(x0 + i * bpp, z0 + j * bpp, 64); tB += performance.now() - t;
        t = performance.now(); w.biomeTile(tx + 100, tz, bpp, S); tT += performance.now() - t;
    }
    console.log(`bpp ${bpp}: tile ${(tT / N).toFixed(1)} ms · heights ${(tH / N).toFixed(1)} · biomes ${(tB / N).toFixed(1)}`);
}
