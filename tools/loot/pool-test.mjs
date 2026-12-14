// node tools/loot/pool-test.mjs [seed] [x] [z] [radius] — loot-api.js LootPool's answer must not depend on how many workers
// there are or which of them makes which block: the area on one thread (loot-scan.js run) against N simulated workers (N=…,
// default 2,3,6) that share the jigsaw starts (a band each, structured-cloned as postMessage does) and take the blocks of 8 x 8
// chunks in a scrambled order, merged in the blocks' order. Every answer must be identical, chest for chest.
// OLD=<path of a frozen copy of loot-scan.js, beside it in demo/>: also lists every chest whose order flag ('alone', 'shared',
// 'seed') or seed differs from that code's answer (one worker and, with OLDPARTS=n, its n-worker split).
// env: DUNGEONS=1, DIM.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { createLootScan } from '../../demo/loot-scan.js';
import { TOOLS } from '../vtest/tools-dir.mjs';
const [seed = '20261130', x = '0', z = '0', radius = '256'] = process.argv.slice(2);
const DATA = path.join(TOOLS, 'vanilla/data'), cache = new Map();
const loader = {
  json(p) { let v = cache.get(p); if (v === undefined) { v = JSON.parse(fs.readFileSync(path.join(DATA, p), 'utf8')); cache.set(p, v); } return v; },
  has: p => fs.existsSync(path.join(DATA, p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(DATA, p))),
};
const lootJson = p => { try { return loader.json(p); } catch { return null; } };
const dim = process.env.DIM ?? 'overworld', q = {x: +x, z: +z, radius: +radius, dungeons: process.env.DUNGEONS === '1'};
const make = () => createLootScan({seed, loader, lootJson, dim});
const fp = chests => ({n: chests.length, h: crypto.createHash('sha256').update(JSON.stringify(chests)).digest('hex').slice(0, 16)});
const time = f => { const t = performance.now(), v = f(); return [v, performance.now() - t]; };
let bad = 0;
const [one, oneMs] = time(() => make().run(q));
const ref = fp(one.chests);
console.log(`one thread: ${ref.n} chests ${ref.h} · ${one.chunks} chunks · ${Math.round(oneMs)} ms`);
for (const n of (process.env.N ?? '2,3,6').split(',').map(Number)) {
  const W = Array.from({length: n}, make);
  const wired = W.map((s, i) => structuredClone(s.jigsawStarts(q, [i, n])));
  W.forEach((s, i) => s.addStarts(wired.flatMap((r, j) => j === i ? [] : r)));
  const bl = W[0].blocks(q), parts = new Array(bl.length), busy = new Array(n).fill(0);
  // scrambled: blocks taken last first, each by the worker with the least work so far (as free workers take them)
  for (let k = bl.length - 1; k >= 0; k--) {
    let w = 0; for (let j = 1; j < n; j++) if (busy[j] < busy[w]) w = j;
    const b = W[w].blocks(q)[k], [r, ms] = time(() => W[w].runBlock(q, b));
    parts[k] = structuredClone(r); busy[w] += ms;
  }
  const got = fp(W[0].merge(parts)), same = got.h === ref.h && got.n === ref.n;
  if (!same) bad++;
  console.log(`${n} workers: ${same ? 'identical' : 'DIFFERENT'} (${got.n} chests ${got.h}) · ${bl.length} blocks · busiest worker ${Math.round(Math.max(...busy))} ms`);
}
if (process.env.OLD) {
  const old = (await import(new URL('../../' + process.env.OLD, import.meta.url))).createLootScan;
  const key = c => c.x + ',' + c.y + ',' + c.z, desc = c => c ? `${c.order ?? 'both orders'}${c.order === 'seed' ? ` (${c.seed} / ${c.alt?.seed})` : ` (${c.seed})`}` : 'not found';
  const show = (label, chests) => {
    const a = new Map(chests.map(c => [key(c), c])), b = new Map(one.chests.map(c => [key(c), c])), lines = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const o = a.get(k), m = b.get(k);
      if (!o || !m || (o.order ?? '') !== (m.order ?? '') || o.seed !== m.seed || (o.alt?.seed ?? '') !== (m.alt?.seed ?? '') || JSON.stringify(o.slots ?? o.items) !== JSON.stringify(m.slots ?? m.items))
        lines.push(`  ${(m ?? o).table.replace('minecraft:chests/', '')} at ${k}: ${desc(o)} -> ${desc(m)}`);
    }
    console.log(`${label}: ${lines.length} of ${b.size} chests differ`); for (const l of lines) console.log(l);
  };
  show('old code, one worker', old({seed, loader, lootJson, dim}).run(q).chests);
  if (process.env.OLDPARTS) {
    const N = +process.env.OLDPARTS, seen = new Set(), chests = [];
    for (let i = 0; i < N; i++) for (const c of old({seed, loader, lootJson, dim}).run({...q, part: [i, N]}).chests) if (!seen.has(key(c))) { seen.add(key(c)); chests.push(c); }
    show(`old code, ${N} workers`, chests);
  }
}
process.exit(bad ? 1 : 0);
