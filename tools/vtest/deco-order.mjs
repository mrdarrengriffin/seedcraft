// node deco-order.mjs [seed] [world] [cx0,cz0,cx1,cz1]
// Infers the server's chunk decoration order from overlapping feature writes: every chunk is decorated alone on the
// no-features world; where two chunks wrote different ore blocks at the same position, the reference block tells which
// decoration ran later. Prints the votes per pair of neighbouring chunks and the "strong" relations (>= 5 votes, >= 4:1).
import fs from 'node:fs';
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { defaultState } from '../../demo/vanilla/block-defaults.js';
import { STATES } from '../../demo/vanilla/surface.js';
import { fileLoader } from './loader.mjs';

const [seed = '20261130', world = 'nostruct', rect = '-6,-6,5,5'] = process.argv.slice(2);
const [x0, z0, x1, z1] = rect.split(',').map(Number);
const dir = decodeURIComponent(new URL(`../server-${seed}-${world}/world/dimensions/minecraft/overworld/region`, import.meta.url).pathname).replace(/^\/([A-Z]:)/, '$1');
const loader = fileLoader();
const cg = createChunkGenerator(seed, loader);
const deco = createDecorator(cg, loader, { mode: 'shared' });
const minY = cg.gen.minY;
const norm = new Map();
const refName = n => { let v = norm.get(n); if (v === undefined) norm.set(n, v = n.includes('[') ? n : defaultState(n)); return v; };
const ORE = /^minecraft:(granite|diorite|andesite|tuff|dirt|gravel|[a-z_]*_ore)(\[.*)?$/;

const writes = new Map();   // pos key → [[chunkKey, stateId], …]
const base = new Map();
const baseOf = (cx, cz) => { const k = cx + ',' + cz; let b = base.get(k); if (!b) base.set(k, b = cg.generateChunkNoFeatures(cx, cz, { keepChunk: false }).blocks); return b; };
for (let cx = x0 - 1; cx <= x1 + 1; cx++) for (let cz = z0 - 1; cz <= z1 + 1; cz++) {
  const W = deco.newWorld();
  deco.decorateOnly(W, cx, cz);
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    const ncx = cx + dx, ncz = cz + dz;
    if (ncx < x0 || ncx > x1 || ncz < z0 || ncz > z1) continue;
    const after = W.chunk(ncx, ncz).blocks, before = baseOf(ncx, ncz);
    for (let i = 0; i < after.length; i++) if (after[i] !== before[i] && ORE.test(STATES.names[after[i]])) {
      const key = `${ncx},${ncz},${i}`;
      let l = writes.get(key); if (!l) writes.set(key, l = []);
      l.push([cx + ',' + cz, after[i]]);
    }
  }
}
const votes = new Map();
const refCache = new Map();
const ref = (cx, cz) => { const k = cx + ',' + cz; let c = refCache.get(k); if (c === undefined) refCache.set(k, c = readChunk(dir, cx, cz)); return c; };
for (const [key, l] of writes) {
  if (l.length < 2 || new Set(l.map(e => e[1])).size < 2) continue;
  const [cx, cz, i] = key.split(',').map(Number);
  const c = ref(cx, cz); if (!c) continue;
  const x = i & 15, z = (i >> 4) & 15, y = (i >> 8) + minY;
  const r = refName(c.blockAt(x, y, z));
  const winners = l.filter(e => STATES.names[e[1]] === r).map(e => e[0]);
  if (winners.length !== 1) continue;
  for (const [k] of l) if (k !== winners[0]) { const v = winners[0] + '>' + k; votes.set(v, (votes.get(v) ?? 0) + 1); }
}
const pairs = new Map();
for (const [v, n] of votes) {
  const [a, b] = v.split('>'); const key = [a, b].sort().join('|');
  const e = pairs.get(key) ?? {}; e[a] = (e[a] ?? 0) + n; pairs.set(key, e);
}
let consistent = 0, conflict = 0;
const strong = [];
for (const [k, e] of pairs) {
  const [a, b] = k.split('|'); const va = e[a] ?? 0, vb = e[b] ?? 0;
  if (va && vb) conflict++; else consistent++;
  if (Math.max(va, vb) >= 5 && Math.max(va, vb) >= 4 * Math.min(va, vb)) strong.push(va > vb ? [a, b] : [b, a]);
}
console.log(`pairs: ${pairs.size}, consistent ${consistent}, with conflicting votes ${conflict}, strong ${strong.length}`);
const dirStat = new Map();
for (const [a, b] of strong) { const [ax, az] = a.split(',').map(Number), [bx, bz] = b.split(',').map(Number); const k = `${ax - bx},${az - bz}`; dirStat.set(k, (dirStat.get(k) ?? 0) + 1); }
console.log('later-minus-earlier offsets:', [...dirStat].sort((p, q) => q[1] - p[1]).map(([k, v]) => k + ':' + v).join(' '));
fs.writeFileSync(new URL('./ref/deco-order-strong.json', import.meta.url), JSON.stringify(strong));
