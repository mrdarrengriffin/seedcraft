// node tools/vtest/map-profile.mjs [seed] [bpp,...] — where a 2D map tile's time goes: world set-up, the coarse height grid,
// the six climate functions, the biome search, the pixels; and how many distinct quarts a tile really asks for
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const T0 = performance.now();
const { packWorldgen, ExactWorld, mapPixels } = await import('../../demo/exact.js');
const { SamplerContext } = await import('../../demo/vanilla/density.js');
const tImport = performance.now() - T0;
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
let t = performance.now();
const pack = packWorldgen(files); const tPack = performance.now() - t;
t = performance.now();
const w = new ExactWorld(process.argv[2] ?? '4726041011110605446', pack, null, { features: false, structures: false, persist: false });
const tWorld = performance.now() - t;
t = performance.now(); w.biomeTile(0, 0, 4, 64); const tFirst = performance.now() - t;
console.log(`import ${tImport.toFixed(0)} ms · pack ${tPack.toFixed(0)} ms · world ${tWorld.toFixed(0)} ms (generator ${w.initMs.toFixed(0)}) · first tile ${tFirst.toFixed(0)} ms`);
const S = 64, HG = S / 8 + 1, r = w.gen.router, fns = [r.temperature, r.vegetation, r.continents, r.erosion, r.depth, r.ridges].map(f => f.sampler);
const levels = (process.argv[3] ?? '2,4,16,64,256,4096').split(',').map(Number), N = 8;
for (const bpp of levels) {
    for (let k = 0; k < 2; k++) w.biomeTile(50 + k, 9, bpp, S);   // warm
    let tH = 0, tC = 0, tF = 0, tP = 0, tT = 0, uq = 0, ucol = 0;
    const ctx = new SamplerContext({ caches: true });
    for (let k = 0; k < N; k++) {
        const tx = 3 + k * 7, tz = -2 - k * 5, x0 = tx * S * bpp, z0 = tz * S * bpp;
        t = performance.now(); const Hc = w.heights(x0, z0, HG, HG, 8 * bpp); tH += performance.now() - t;
        const qs = new Int32Array(S * S * 3); const seen = new Set(), cols = new Set();
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
            const fx = Math.min(HG - 1.001, i / 8), fz = Math.min(HG - 1.001, j / 8), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, ww = fz - b;
            const h = (Hc[b * HG + a] * (1 - u) + Hc[b * HG + a + 1] * u) * (1 - ww) + (Hc[(b + 1) * HG + a] * (1 - u) + Hc[(b + 1) * HG + a + 1] * u) * ww;
            const o = (j * S + i) * 3, qx = (x0 + i * bpp) >> 2, qy = Math.floor(Math.max(h, w.sea)) >> 2, qz = (z0 + j * bpp) >> 2;
            qs[o] = qx; qs[o + 1] = qy; qs[o + 2] = qz; seen.add(qx + ',' + qy + ',' + qz); cols.add(qx + ',' + qz);
        }
        uq += seen.size; ucol += cols.size;
        t = performance.now();   // the six climate functions alone, as the point path calls them
        let sink = 0;
        for (let p = 0; p < S * S; p++) { const x = qs[p * 3] << 2, y = qs[p * 3 + 1] << 2, z = qs[p * 3 + 2] << 2; for (let f = 0; f < 6; f++) sink += fns[f].sampleValue(ctx, x, y, z); }
        tC += performance.now() - t;
        t = performance.now();   // the full point path (climate + search)
        for (let p = 0; p < S * S; p++) sink += w.bs.getNoiseBiomeId(qs[p * 3], qs[p * 3 + 1], qs[p * 3 + 2]);
        tF += performance.now() - t;
        const ids = new Uint8Array(S * S);
        t = performance.now(); mapPixels(ids, Hc, HG, S); tP += performance.now() - t;
        t = performance.now(); w.biomeTile(tx + 1000, tz, bpp, S); tT += performance.now() - t;
        if (sink === 1.2345) console.log('');
    }
    ctx.close();
    const f = v => (v / N).toFixed(2);
    console.log(`bpp ${String(bpp).padStart(4)}: tile ${f(tT)} ms = heights ${f(tH)} + climate ${f(tC)} + search ~${f(tF - tC)} + pixels ${f(tP)} · ` +
        `${(1e3 * (tF / N) / (S * S)).toFixed(2)} µs/sample · distinct quarts ${(uq / N).toFixed(0)}, columns ${(ucol / N).toFixed(0)} of ${S * S}`);
}
