// node tools/vtest/climate-micro.mjs — the climate functions' parts, timed alone on a 64x64 grid of quarts: the shift noise,
// each shifted noise, the offset spline (depth), the whole point path; and the WebAssembly octave cost per evaluation
import fs from 'node:fs'; import path from 'node:path';
import { toolsPath } from './tools-dir.mjs';
const { packWorldgen, ExactWorld } = await import('../../demo/exact.js');
const { SamplerContext } = await import('../../demo/vanilla/density.js');
const root = toolsPath('vanilla'), files = new Map();
(function walk(d) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = d + '/' + e.name; if (e.isDirectory()) walk(p); else files.set(p, new Uint8Array(fs.readFileSync(path.join(root, p)))); } })('data');
const w = new ExactWorld('4726041011110605446', packWorldgen(files), null, { features: false, structures: false, persist: false });
const r = w.gen.router, names = ['temperature', 'vegetation', 'continents', 'erosion', 'depth', 'ridges'], fns = names.map(n => r[n].sampler);
const S = 64, N = S * S, bpp = 4, R = 20;
const desc = s => { let d = s.constructor.name; for (const k of ['input', 'noise', 'sx', 'sz', 'a', 'b', 'argument1', 'argument2']) if (s[k] && typeof s[k] === 'object' && s[k].constructor) d += ` ${k}:${s[k].constructor.name}${s[k].n !== undefined ? '(' + s[k].n + ')' : ''}`; return d; };
const unwrapAll = s => { let d = 0; while (s && (s.input || s.orig) && d++ < 6) { console.log('   ', desc(s)); s = s.orig ?? s.input; } console.log('   ', desc(s)); return s; };
for (let f = 0; f < 6; f++) { console.log(names[f]); unwrapAll(fns[f]); }
function time(label, fn) {
    fn(0); let best = Infinity;
    for (let k = 1; k <= R; k++) { const t = performance.now(); fn(k); best = Math.min(best, performance.now() - t); }
    console.log(label.padEnd(28), (best).toFixed(2), 'ms per tile', (1e3 * best / N).toFixed(3), 'µs/sample');
}
let sink = 0;
for (let f = 0; f < 6; f++) time(names[f] + ' (own context)', k => { const ctx = new SamplerContext({ caches: true }); for (let p = 0; p < N; p++) sink += fns[f].sampleValue(ctx, (k * 9000 + (p & 63) * bpp) & ~3, 64, ((p >> 6) * bpp) & ~3); });
time('all six, shared context', k => { const ctx = new SamplerContext({ caches: true }); for (let p = 0; p < N; p++) for (let f = 0; f < 6; f++) sink += fns[f].sampleValue(ctx, (k * 9000 + (p & 63) * bpp) & ~3, 64, ((p >> 6) * bpp) & ~3); });
time('getNoiseBiomeId', k => { for (let p = 0; p < N; p++) sink += w.bs.getNoiseBiomeId((k * 9000 >> 2) + (p & 63), 16, p >> 6); });
console.log(sink === 0.5 ? '' : 'ok');
