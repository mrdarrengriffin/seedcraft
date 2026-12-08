// node tools/vtest/climate-batch-test.mjs [seed] — the batched climate path (density.js prepareMany: noise batches, compiled
// splines, pointwise nodes) against the point path (sampleValue), value for value, bit for bit: the six climate functions
// at scattered points and on map-tile grids, for 26.3 and 26.4 data and the world types. Prints the time of each path.
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const { prepareMany, SamplerContext } = await import('../../demo/vanilla/density.js');
const seed = process.argv[2] ?? '20261130';
let bad = 0, total = 0;
for (const [label, rel] of [['26.3', 'vanilla'], ['26.4', 'mc-26.4/vanilla']]) {
    const root = toolsPath(rel); if (!fs.existsSync(path.join(root, 'data'))) { console.log(`${label}: no data, skipped`); continue; }
    const files = new Map();
    (function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
    for (const type of ['normal', 'large_biomes', 'amplified']) {
        const pack = packWorldgen(files); if (type !== 'normal') pack.worldType = type;
        const w = new ExactWorld(seed, pack, null, { features: false, structures: false, persist: false }), r = w.gen.router;
        const fns = [r.temperature, r.vegetation, r.continents, r.erosion, r.depth, r.ridges].map(f => f.sampler);
        const n = 8192, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
        let s = 7; const rnd = m => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % m; };
        for (let p = 0; p < n; p++) {
            if (p < 4096) { X[p] = 4 * (p & 63) * 4 + 1024; Z[p] = 4 * (p >> 6) * 4 - 2048; Y[p] = 4 * (rnd(40) - 4); }   // a tile at 4 blocks a sample
            else { X[p] = 4 * (rnd(2000000) - 1000000); Z[p] = 4 * (rnd(2000000) - 1000000); Y[p] = 4 * (rnd(96) - 16); }
        }
        let t = performance.now(); const { stacks, values } = prepareMany(fns, X, Y, Z, n); const tb = performance.now() - t; stacks.forEach(st => st.forget());
        const ctx = new SamplerContext({ caches: true }); let diff = 0;
        t = performance.now();
        for (let p = 0; p < n; p++) for (let f = 0; f < 6; f++) { const v = fns[f].sampleValue(ctx, X[p], Y[p], Z[p]); total++; if (!values[f] || !Object.is(v, values[f][p])) diff++; }
        const tp = performance.now() - t;
        bad += diff;
        console.log(`${label} ${type}: ${6 * n - diff}/${6 * n} values identical · batch ${tb.toFixed(1)} ms, point path ${tp.toFixed(1)} ms${values.some(v => !v) ? ' (some functions not batched)' : ''}`);
    }
}
process.exit(bad ? 1 : 0);
