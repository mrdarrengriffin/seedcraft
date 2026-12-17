// node parallel-diff.mjs <seed> <world> [--also=w2,w3] [--jobs=N] [--structures] [rects…|@areas.txt]
// feature-diff.mjs over many rectangles at once: one process per rectangle, N at a time (default: logical CPUs − 4), then
// the totals and mismatch lists added up. The rectangles are independent, so the result is the same as one long run.
import {spawn} from 'node:child_process'; import os from 'node:os'; import fs from 'node:fs';

const args = process.argv.slice(2), flags = args.filter(a => a.startsWith('--')), [seed, world, ...rest] = args.filter(a => !a.startsWith('--'));
let rects = rest;
if (rects[0]?.startsWith('@')) rects = fs.readFileSync(new URL(rects[0].slice(1), import.meta.url), 'utf8').trim().split(/\s+/);
const jobs = Number(flags.find(f => f.startsWith('--jobs='))?.slice(7)) || Math.max(1, os.availableParallelism() - 4);
const pass = flags.filter(f => !f.startsWith('--jobs='));
const script = new URL('./feature-diff.mjs', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');

const run = rect => new Promise(res => {
    let out = '';
    const p = spawn(process.execPath, [script, seed, world, rect, ...pass, '--top=200'], {env: process.env});
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('close', code => res({rect, code, out}));
});
const t0 = Date.now(), results = [], queue = [...rects];
await Promise.all(Array.from({length: Math.min(jobs, queue.length)}, async () => { while (queue.length) results.push(await run(queue.shift())); }));

const sum = {tot: 0, ok: 0, varies: 0, fixed: 0, fixedOk: 0, stable: 0, stableOk: 0, featTot: 0, featOk: 0}, bad = new Map(), byRect = [];
const num = (re, s) => { const m = re.exec(s); return m ? m.slice(1).map(Number) : null; };
for (const r of results) {
    if (r.code) { console.log(`${r.rect}: FAILED\n${r.out.slice(-600)}`); continue; }
    const b = num(/blocks: (\d+)\/(\d+)/, r.out), f = num(/fixed blocks \(every run agrees\): (\d+)\/(\d+)/, r.out), v = num(/varies between the \d+ server runs: (\d+) blocks/, r.out),
          ft = num(/feature blocks \(ref != no-features\): (\d+), reproduced (\d+)/, r.out);
    if (b) { sum.ok += b[0]; sum.tot += b[1]; }
    if (f) { sum.fixedOk += f[0]; sum.fixed += f[1]; }
    if (v) sum.varies += v[0];
    const st = num(/stable blocks \(every run and both our orders agree\): (\d+)\/(\d+)/, r.out);
    if (st) { sum.stableOk += st[0]; sum.stable += st[1]; }
    if (ft) { sum.featTot += ft[0]; sum.featOk += ft[1]; }
    byRect.push([r.rect, f ? f[1] - f[0] : b ? b[1] - b[0] : -1]);
    for (const m of r.out.matchAll(/^\s+(\d+)\s+(.+?)\s{3}e\.g\. (.+)$/gm)) { const e = bad.get(m[2]) ?? [0, m[3]]; e[0] += +m[1]; bad.set(m[2], e); }
}
const pct = (a, b) => (100 * a / Math.max(1, b)).toFixed(5) + '%';
console.log(`${results.length} rectangles, ${jobs} at a time, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`all blocks: ${sum.ok}/${sum.tot} = ${pct(sum.ok, sum.tot)}`);
if (sum.fixed) {
    console.log(`varies between server runs (set aside): ${sum.varies} blocks = ${pct(sum.varies, sum.tot)}`);
    console.log(`fixed blocks: ${sum.fixedOk}/${sum.fixed} = ${pct(sum.fixedOk, sum.fixed)}  (${sum.fixed - sum.fixedOk} differ: the port's)`);
    if (sum.stable) console.log(`stable blocks (every run and both our decoration orders agree): ${sum.stableOk}/${sum.stable} = ${pct(sum.stableOk, sum.stable)}  (${sum.stable - sum.stableOk} differ)`);
}
console.log(`feature blocks reproduced: ${sum.featOk}/${sum.featTot} = ${pct(sum.featOk, sum.featTot)}`);
console.log('differences per rectangle:', byRect.filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r}:${n}`).join('  ') || 'none');
if (bad.size) {
    console.log('\nmismatches (ref <- ours), count, first example:');
    for (const [k, [cnt, ex]] of [...bad].sort((a, b) => b[1][0] - a[1][0]).slice(0, 60)) console.log(`  ${String(cnt).padStart(7)}  ${k}   e.g. ${ex}`);
}
