// node tools/vtest/cpuprof-top.mjs <dir with .cpuprofile files> [rows] — self time by function in the newest profile
// (node --cpu-prof --cpu-prof-dir=<dir> …)
import fs from 'node:fs';
const dir = process.argv[2];
const f = fs.readdirSync(dir).filter(n => n.endsWith('.cpuprofile')).map(n => dir + '/' + n).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
const p = JSON.parse(fs.readFileSync(f));
const self = new Map(), dt = new Map();
for (let i = 0; i < p.samples.length; i++) dt.set(p.samples[i], (dt.get(p.samples[i]) ?? 0) + (p.timeDeltas[i] ?? 0));
let total = 0;
for (const n of p.nodes) {
    const t = (dt.get(n.id) ?? 0) / 1000, cf = n.callFrame, k = `${cf.functionName || '(anon)'} ${cf.url.split('/').at(-1)}:${cf.lineNumber + 1}`;
    total += t; self.set(k, (self.get(k) ?? 0) + t);
}
console.log('total', total.toFixed(0), 'ms', f);
[...self].sort((a, b) => b[1] - a[1]).slice(0, +(process.argv[3] ?? 40)).forEach(([k, t]) => console.log(t.toFixed(0).padStart(7), (100 * t / total).toFixed(1).padStart(5) + '%', k));
