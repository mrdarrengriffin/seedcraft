// node prof-top.mjs <file.cpuprofile | dir> [n] — self time by function (and by file) from V8 CPU profiles (node --cpu-prof, wprof.mjs).
import fs from 'node:fs'; import path from 'node:path';
const arg = process.argv[2], N = +(process.argv[3] ?? 40);
const files = fs.statSync(arg).isDirectory() ? fs.readdirSync(arg).filter(f => f.endsWith('.cpuprofile')).map(f => path.join(arg, f)) : [arg];
const self = new Map(), byFile = new Map(); let total = 0;
for (const f of files) {
  const p = JSON.parse(fs.readFileSync(f, 'utf8')), nodes = new Map(p.nodes.map(n => [n.id, n]));
  const dt = new Map(); for (let i = 0; i < p.samples.length; i++) dt.set(p.samples[i], (dt.get(p.samples[i]) ?? 0) + (p.timeDeltas[i] ?? 0));
  for (const [id, us] of dt) {
    const n = nodes.get(id), cf = n.callFrame, file = cf.url.split('/').pop() || '(' + cf.functionName + ')';
    if (/^\((idle|program|garbage collector)\)$/.test(cf.functionName) && !cf.url) { const k = cf.functionName; self.set(k, (self.get(k) ?? 0) + us); total += us; continue; }
    const k = `${cf.functionName || '(anon)'} ${file}:${cf.lineNumber + 1}`;
    self.set(k, (self.get(k) ?? 0) + us); byFile.set(file, (byFile.get(file) ?? 0) + us); total += us;
  }
}
const idle = self.get('(idle)') ?? 0, busy = total - idle;
console.log(`${files.length} profile(s): ${(total / 1e6).toFixed(2)} s sampled, ${(busy / 1e6).toFixed(2)} s not idle`);
console.log('-- by file'); for (const [k, v] of [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`${(100 * v / busy).toFixed(1).padStart(5)}%  ${(v / 1e3).toFixed(0).padStart(7)} ms  ${k}`);
console.log('-- by function'); for (const [k, v] of [...self].filter(([k]) => k !== '(idle)').sort((a, b) => b[1] - a[1]).slice(0, N)) console.log(`${(100 * v / busy).toFixed(1).padStart(5)}%  ${(v / 1e3).toFixed(0).padStart(7)} ms  ${k}`);
