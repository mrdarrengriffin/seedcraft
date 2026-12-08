// node tools/vtest/browser/job-report.mjs <trace.json> — what job-trace.mjs recorded: per job type (count, worker ms, latency,
// waiting, bytes), worker occupancy per half second by job type, the near chunks' arrival, and the centre chunk's dependency chain.
import fs from 'node:fs';
const T = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const t0 = T.zoomAt || 0, r = v => v === undefined ? '-' : Math.round(v - t0);
const jobs = T.jobs.filter(j => j.done !== undefined);
console.log(`${T.scen}: ${T.nw} workers; t=0 is ${T.zoomAt ? 'the zoom start' : 'navigation'}; conductor ${JSON.stringify(T.conductor)}`);
console.log('marks:', T.marks.filter(([n]) => n.startsWith('sc:')).map(([n, t]) => `${n.slice(3)} ${r(t)}`).join(', '));
console.log('mode:', Object.entries(T.mode).map(([m, t]) => `${m} ${r(t)}`).join(', '));
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const by = {};
for (const j of jobs) (by[j.type] ??= []).push(j);
console.log('\ntype            n   worker ms: mean  p50   p90   max   total s | latency mean  wait mean | KB out  KB back (mean)');
for (const [k, a] of Object.entries(by).sort((x, y) => y[1].reduce((s, j) => s + j.wms, 0) - x[1].reduce((s, j) => s + j.wms, 0))) {
    const w = a.map(j => j.wms ?? 0), lat = a.map(j => j.done - j.sent), wait = a.map(j => j.done - j.sent - (j.wms ?? 0));
    const m = x => x.reduce((s, v) => s + v, 0) / x.length;
    console.log(`${k.padEnd(14)} ${String(a.length).padStart(4)}   ${m(w).toFixed(1).padStart(10)} ${pct(w, .5).toFixed(0).padStart(5)} ${pct(w, .9).toFixed(0).padStart(5)} ${Math.max(...w).toFixed(0).padStart(5)} ${(w.reduce((s, v) => s + v, 0) / 1000).toFixed(1).padStart(8)} | ${m(lat).toFixed(0).padStart(12)} ${m(wait).toFixed(0).padStart(10)} | ${(m(a.map(j => j.out)) / 1024).toFixed(0).padStart(6)} ${(m(a.map(j => j.back ?? 0)) / 1024).toFixed(0).padStart(7)}`);
}
// occupancy: each job's worker time placed at [done - wms, done]
const B = 500, end = Math.max(...jobs.map(j => j.done)), nb = Math.ceil((end - t0) / B) + 1, occ = Array.from({length: nb}, () => ({}));
for (const j of jobs) { const a = j.done - (j.wms ?? 0), b = j.done;
    for (let k = Math.max(0, Math.floor((a - t0) / B)); k <= Math.floor((b - t0) / B) && k < nb; k++) { const lo = Math.max(a, t0 + k * B), hi = Math.min(b, t0 + (k + 1) * B); if (hi > lo) occ[k][j.type] = (occ[k][j.type] ?? 0) + (hi - lo); } }
console.log(`\nworker occupancy per ${B} ms (workers busy, by type):`);
for (let k = 0; k < nb; k++) { const o = occ[k], tot = Object.values(o).reduce((s, v) => s + v, 0) / B; if (k * B > 45000) break;
    console.log(`${String(k * B).padStart(6)}  ${tot.toFixed(1).padStart(4)}  ` + Object.entries(o).sort((a, b) => b[1] - a[1]).map(([t, v]) => `${t} ${(v / B).toFixed(1)}`).join(', ')); }
// near chunks and the view
const cx = Math.floor(T.cam.x / 16), cz = Math.floor(T.cam.z / 16);
const dist = k => { const [x, z] = k.split(',').map(Number); return Math.hypot(x * 16 + 8 - T.cam.x, z * 16 + 8 - T.cam.z); };
const near = T.desired.filter(k => dist(k) < 56), fin = k => T.gpuFinal[k];
const arr = ks => ks.map(fin).filter(v => v !== undefined).sort((a, b) => a - b);
const nf = arr(near), vf = arr(T.desired);
console.log(`\nnear (${near.length} within 3.5 chunks): first final ${r(nf[0])}, half ${r(nf[nf.length >> 1])}, all ${nf.length === near.length ? r(nf[nf.length - 1]) : 'missing ' + (near.length - nf.length)}`);
console.log(`view (${T.desired.length}): first final ${r(vf[0])}, 90% ${r(vf[Math.floor(vf.length * 0.9)])}, all ${vf.length === T.desired.length ? r(vf[vf.length - 1]) : 'missing ' + (T.desired.length - vf.length)}`);
// the centre chunk's chain: the proto chunks of its 7x7, the decorations of its 5x5, finals of its 3x3, its mesh
const ring = (t, R) => jobs.filter(j => j.type === t && Math.abs(j.cx - cx) <= R && Math.abs(j.cz - cz) <= R);
console.log(`\ncentre chunk ${cx},${cz}:`);
for (const [t, R] of [['jstarts', 99], ['proto', 3], ['deco', 2], ['final', 1], ['gen', 1], ['chunk', 0], ['chunk-relight', 0]]) {
    const a = ring(t, R); if (!a.length) continue;
    console.log(`  ${t.padEnd(14)} ${String(a.length).padStart(3)} jobs: first sent ${r(Math.min(...a.map(j => j.sent)))}, last answered ${r(Math.max(...a.map(j => j.done)))}, worker ms sum ${a.reduce((s, j) => s + (j.wms ?? 0), 0).toFixed(0)}`);
}
console.log(`  on the GPU: ${r(T.gpu[cx + ',' + cz])} (final ${r(fin(cx + ',' + cz))})`);
const long = T.frames.filter(([t, d]) => d > 50 && t > t0);
console.log(`\nframes over 50 ms after t=0: ${long.length}, longest ${Math.max(0, ...long.map(f => f[1]))} ms`);
