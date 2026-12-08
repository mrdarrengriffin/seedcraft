// node tools/vtest/map-parts.mjs [seed] — the batched biome path's parts on map-tile point sets, per level: the noise batches
// (prepareMany), the whole biomeIdsMany without and with the neighbour hint, and the per-point path (getNoiseBiomeId)
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const { prepareMany } = await import('../../demo/vanilla/density.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const w = new ExactWorld(process.argv[2] ?? '4726041011110605446', packWorldgen(files), null, { features: false, structures: false, persist: false });
const r = w.gen.router, fns = [r.temperature, r.vegetation, r.continents, r.erosion, r.depth, r.ridges].map(f => f.sampler);
const S = 64, N = S * S, R = 10;
for (const bpp of [4, 16, 64, 256, 4096]) {
    const sets = [];
    for (let k = 0; k < R; k++) {
        const x0 = ((k * 7) % 31 - 15) * S * bpp, z0 = ((k * 11) % 29 - 14) * S * bpp, Hc = w.heights(x0, z0, 9, 9, 8 * bpp);
        const QX = new Int32Array(N), QY = new Int32Array(N), QZ = new Int32Array(N);
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
            const fx = Math.min(8 - 0.001, i / 8), fz = Math.min(8 - 0.001, j / 8), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, v = fz - b;
            const h = (Hc[b * 9 + a] * (1 - u) + Hc[b * 9 + a + 1] * u) * (1 - v) + (Hc[(b + 1) * 9 + a] * (1 - u) + Hc[(b + 1) * 9 + a + 1] * u) * v, p = j * S + i;
            QX[p] = (x0 + i * bpp) >> 2; QY[p] = Math.floor(Math.max(h, 63)) >> 2; QZ[p] = (z0 + j * bpp) >> 2;
        }
        sets.push([QX, QY, QZ]);
    }
    const out = new Int32Array(N), t = { prep: 0, nohint: 0, hint: 0, point: 0, oracle: 0 };
    for (const [QX, QY, QZ] of sets) {
        // the best a hint could do: each point's own answer as its hint (the search then only proves nothing is nearer)
        const leaves = new Int32Array(N); w.bs.biomeIdsMany(QX, QY, QZ, N, out, 0, leaves);
        let t1 = performance.now(); w.bs.biomeIdsMany(QX, QY, QZ, N, out, 0, null, leaves); t.oracle += performance.now() - t1;
        const X = Float64Array.from(QX, q => q << 2), Y = Float64Array.from(QY, q => q << 2), Z = Float64Array.from(QZ, q => q << 2);
        let t0 = performance.now(); const { stacks } = prepareMany(fns, X, Y, Z, N); t.prep += performance.now() - t0; stacks.forEach(s => s.forget());
        t0 = performance.now(); w.bs.biomeIdsMany(QX, QY, QZ, N, out, 0); t.nohint += performance.now() - t0;
        t0 = performance.now(); w.bs.biomeIdsMany(QX, QY, QZ, N, out, S); t.hint += performance.now() - t0;
        t0 = performance.now(); for (let p = 0; p < N; p++) out[p] = w.bs.getNoiseBiomeId(QX[p], QY[p], QZ[p]); t.point += performance.now() - t0;
    }
    const f = v => (v / R).toFixed(2);
    console.log(`bpp ${String(bpp).padStart(4)}: noise batches ${f(t.prep)} ms · batched, no hint ${f(t.nohint)} · batched + hint ${f(t.hint)} · per point ${f(t.point)} · own answer as hint ${f(t.oracle)}`);
}
