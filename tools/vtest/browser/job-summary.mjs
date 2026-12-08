// node tools/vtest/browser/job-summary.mjs <trace.json>... — one line per job-trace.mjs run: the moments that matter (ms from
// navigation or the zoom's start), worker time per job type, and each worker's first proto chunk.
import fs from 'node:fs';
for (const f of process.argv.slice(2)) {
    const T = JSON.parse(fs.readFileSync(f, 'utf8')), t0 = T.zoomAt || 0, r = v => v === undefined ? '-' : Math.round(v - t0);
    const near = T.desired.filter(k => { const [x, z] = k.split(',').map(Number); return Math.hypot(x * 16 + 8 - T.cam.x, z * 16 + 8 - T.cam.z) < 56; });
    const fin = ks => ks.map(k => T.gpuFinal[k]).filter(v => v !== undefined).sort((a, b) => a - b);
    const nf = fin(near), vf = fin(T.desired), J = T.jobs.filter(j => j.done !== undefined);
    const mark = n => { const m = T.marks.find(([k]) => k === 'sc:' + n); return m ? r(m[1]) : '-'; };
    const tot = t => (J.filter(j => j.type === t).reduce((s, j) => s + (j.wms ?? 0), 0) / 1000).toFixed(1);
    const avg = t => { const a = J.filter(j => j.type === t); return a.length ? (a.reduce((s, j) => s + (j.wms ?? 0), 0) / a.length).toFixed(0) : '-'; };
    const firstProto = []; for (let w = 0; w < T.nw; w++) { const p = J.filter(j => j.wi === w && j.type === 'proto').sort((a, b) => a.done - b.done)[0]; if (p) firstProto.push(Math.round(p.wms)); }
    const gen = T.marks.some(([k]) => k === 'sc:sameGen') ? ' sameGen' : T.marks.some(([k]) => k === 'sc:newGen') ? ' newGen' : '';
    console.log(`${f.split(/[\\/]/).pop().padEnd(22)} cond1 ${mark('cond1')}, first final ${r(nf[0])}, near ${nf.length === near.length ? r(nf.at(-1)) : 'x'}, 3d ${r(T.mode['3d'])}, view ${vf.length === T.desired.length ? r(vf.at(-1)) : 'x'} | ` +
        `proto ${avg('proto')} ms avg (${tot('proto')} s), deco ${tot('deco')}, mesh ${tot('chunk')}, relight ${tot('chunk-relight')}, lod ${tot('lod')}, jstarts ${tot('jstarts')} | first protos ${firstProto.sort((a, b) => a - b).join(' ')}${gen}`);
}
