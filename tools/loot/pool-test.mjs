// node tools/loot/pool-test.mjs [seed] [x] [z] [radius] — loot-api.js LootPool's shared phases (jigsaw starts and no-features
// chunks made once, then handed round: loot-scan.js jigsawStarts / addStarts / protoKeys / makeProtos / addProtos) must not
// change any worker's answer. For 1, 2 and 3 workers (N=…), simulated one after another in this process: each worker's share
// found alone (the old way) and after the shared phases, merged as LootPool merges them; the two answers must be identical, chest
// for chest. Also prints each phase's time per worker, and the wall time with the workers side by side (the slowest worker of
// each phase). env: DUNGEONS=1, DIM, N (e.g. 3).
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { createLootScan } from '../../demo/loot-scan.js';
import { splitProtos } from '../../demo/loot-api.js';
// OLD=<path of a frozen copy of loot-scan.js, beside it in demo/>: the old way runs that code instead
const createOld = process.env.OLD ? (await import(new URL('../../' + process.env.OLD, import.meta.url))).createLootScan : createLootScan;
import { TOOLS } from '../vtest/tools-dir.mjs';
const [seed = '20261130', x = '0', z = '0', radius = '256'] = process.argv.slice(2);
const DATA = path.join(TOOLS, 'vanilla/data'), cache = new Map();
const loader = {
  json(p) { let v = cache.get(p); if (v === undefined) { v = JSON.parse(fs.readFileSync(path.join(DATA, p), 'utf8')); cache.set(p, v); } return v; },
  has: p => fs.existsSync(path.join(DATA, p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(DATA, p))),
};
const lootJson = p => { try { return loader.json(p); } catch { return null; } };
const dim = process.env.DIM ?? 'overworld', q = {x: +x, z: +z, radius: +radius, dungeons: process.env.DUNGEONS === '1'};
const clone = v => structuredClone(v);   // as postMessage
const fp = parts => {
  const seen = new Set(), chests = [];
  for (const r of parts) for (const c of r.chests) { const k = c.x + ',' + c.y + ',' + c.z; if (!seen.has(k)) { seen.add(k); chests.push(c); } }
  return {n: chests.length, h: crypto.createHash('sha256').update(JSON.stringify(chests)).digest('hex').slice(0, 16)};
};
const time = f => { const t = performance.now(), v = f(); return [v, performance.now() - t]; };
let bad = 0;
for (const n of (process.env.N ?? '1,2,3').split(',').map(Number)) {
  const part = i => n > 1 ? [i, n] : null;
  // the old way: every worker on its own
  const old = [], oldMs = [];
  for (let i = 0; i < n; i++) { const s = createOld({seed, loader, lootJson, dim}); const [r, ms] = time(() => s.run({...q, part: part(i)})); old.push(r); oldMs.push(ms); }
  // the shared phases
  const W = Array.from({length: n}, () => createLootScan({seed, loader, lootJson, dim}));
  const ph = {starts: [], protos: [], run: []};
  const wired = W.map((s, i) => { const [v, ms] = time(() => clone(s.jigsawStarts(q, [i, n]))); ph.starts.push(ms); return v; });
  W.forEach((s, i) => { for (let j = 0; j < n; j++) if (j !== i) s.addStarts(clone(wired[j])); });
  const keys = W.map((s, i) => s.protoKeys({...q, part: part(i)}));
  const fits = keys.every(k => k.length <= W[0].protoCache);
  const plan = splitProtos(keys, n);
  const made = W.map((s, i) => { const [v, ms] = time(() => fits ? clone(s.makeProtos(plan.make[i], plan.send[i])) : []); ph.protos.push(ms); return v; });
  if (fits) W.forEach((s, i) => s.addProtos(made.flat().filter(p => keys[i].includes(p.k) && !plan.make[i].includes(p.k))));
  const now = W.map((s, i) => { const [r, ms] = time(() => s.run({...q, part: part(i)})); ph.run.push(ms); return r; });
  const a = fp(old), b = fp(now), max = l => Math.round(Math.max(...l));
  const same = a.h === b.h && a.n === b.n;
  if (!same) bad++;
  console.log(`${n} worker${n > 1 ? 's' : ''}: ${same ? 'identical' : 'DIFFERENT'} (${a.n} chests ${a.h} / ${b.n} ${b.h}) · old: slowest worker ${max(oldMs)} ms [${oldMs.map(Math.round).join(', ')}]` +
    ` · shared: starts ${max(ph.starts)} + chunks ${max(ph.protos)} (${fits ? plan.total + ' made once, of ' + keys.reduce((s, k) => s + k.length, 0) : 'too many to share'}) + decorations ${max(ph.run)} = ${max(ph.starts) + max(ph.protos) + max(ph.run)} ms`);
}
process.exit(bad ? 1 : 0);

