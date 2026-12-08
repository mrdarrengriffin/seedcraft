// node tools/vtest/noise-many-bench.mjs — NoiseStack.get one point at a time vs getMany (the batched WebAssembly call), on
// the climate noises at a map tile's points (4 blocks apart), and whether they agree bit for bit
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const w = new ExactWorld('4726041011110605446', packWorldgen(files), null, { features: false, structures: false, persist: false });
const r = w.gen.router;
const find = (s, d = 0) => { while (s && d++ < 8) { if (s.noise?.getMany) return s; s = s.orig ?? s.input; } return null; };
const N = 4096, bpp = Number(process.argv[2] ?? 4);
for (const name of ['temperature', 'vegetation', 'continents', 'erosion', 'ridges']) {
    const s = find(r[name].sampler), st = s.noise;
    const xs = new Float64Array(N), ys = new Float64Array(N), zs = new Float64Array(N);
    for (let p = 0; p < N; p++) { xs[p] = (5000 + (p & 63) * bpp) * s.xz + 1.37; ys[p] = 0; zs[p] = (-3000 + (p >> 6) * bpp) * s.xz - 0.71; }
    const a = new Float64Array(N), b = new Float64Array(N);
    let tg = Infinity, tm = Infinity;
    for (let k = 0; k < 30; k++) {
        let t = performance.now(); for (let p = 0; p < N; p++) a[p] = st.get(xs[p], ys[p], zs[p]); tg = Math.min(tg, performance.now() - t);
        t = performance.now(); st.getMany(xs, ys, zs, N, b); tm = Math.min(tm, performance.now() - t);
    }
    let diff = 0; for (let p = 0; p < N; p++) if (!Object.is(a[p], b[p])) diff++;
    console.log(`${name.padEnd(12)} ${st.n} octaves: get ${(1e6 * tg / N / st.n).toFixed(1)} ns/octave · getMany ${(1e6 * tm / N / st.n).toFixed(1)} ns/octave (${(tg / tm).toFixed(2)}x) · ${diff} differ`);
}
