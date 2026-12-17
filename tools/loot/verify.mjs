// node tools/loot/verify.mjs <seed> [--dims=overworld,the_nether,the_end] [--limit=N] [--two-orders] — the /loot/ tool against the official
// server: the reference world's loot containers (tools/loot/ref.mjs: their saved loot table and seed, then their contents once
// opened) next to what demo/loot-scan.js finds in the same chunks. Prints the match rate per table: seed (generation) and
// contents (loot.js), item for item and slot for slot.
// --two-orders: leaves out the scan's third decoration order (a neighbour decorated first, alone; #78), to compare.
import fs from 'node:fs'; import path from 'node:path';
import { createLootScan } from '../../demo/loot-scan.js';
import { TOOLS } from '../vtest/tools-dir.mjs';
import { legacyLoader } from '../../demo/vanilla/legacy/data.js';

const args = process.argv.slice(2), opts = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const [seed = '20261130'] = args.filter(a => !a.startsWith('--'));
const dir = path.join(TOOLS, `server-loot-${seed}`);
const ref = JSON.parse(fs.readFileSync(path.join(dir, 'loot-ref.json'), 'utf8'));
const areas = JSON.parse(fs.readFileSync(opts.areas ?? path.join(dir, 'areas.json'), 'utf8'));
const DATA = path.join(TOOLS, 'vanilla/data');
const cache = new Map();
const raw = {
  json(p) { let v = cache.get(p); if (v === undefined) { v = JSON.parse(fs.readFileSync(path.join(DATA, p), 'utf8')); cache.set(p, v); } return v; },
  has: p => fs.existsSync(path.join(DATA, p)), bytes: p => new Uint8Array(fs.readFileSync(path.join(DATA, p))),
};
// an older version's worldgen data is read as the Explorer reads it (legacy/data.js; VERSION=<version> names it)
const loader = raw.json('minecraft/worldgen/noise_settings/overworld.json').surface_rule !== undefined ? Object.assign(legacyLoader(raw), { version: process.env.VERSION }) : raw;
const lootJson = p => { try { return raw.json(p); } catch { return null; } };
const DIMS = { overworld: 'overworld', the_nether: 'nether', the_end: 'end' };

// a reference item (1.20.5+ item stack SNBT) → our stack's comparable form
const ench = c => Object.entries(c ?? {}).map(([k, v]) => k + '=' + v).sort().join(',');
function refKey(it) {
  const c = it.components ?? {};
  const parts = [it.id, it.count ?? 1];
  if (c['minecraft:enchantments']) parts.push('E[' + ench(c['minecraft:enchantments'].levels ?? c['minecraft:enchantments']) + ']');
  if (c['minecraft:stored_enchantments']) parts.push('E[' + ench(c['minecraft:stored_enchantments'].levels ?? c['minecraft:stored_enchantments']) + ']');
  if (c['minecraft:damage'] !== undefined) parts.push('D' + c['minecraft:damage']);
  if (c['minecraft:potion_contents']) parts.push('P' + (c['minecraft:potion_contents'].potion ?? c['minecraft:potion_contents']));
  // a goat horn's instrument is left out of the saved item when it is the item's default (ponder)
  if (c['minecraft:instrument'] || it.id === 'minecraft:goat_horn') parts.push('I' + (c['minecraft:instrument'] ?? 'minecraft:ponder_goat_horn'));
  if (c['minecraft:suspicious_stew_effects']) parts.push('S' + c['minecraft:suspicious_stew_effects'].map(e => e.id + ':' + (e.duration ?? 160)).join(','));
  if (c['minecraft:ominous_bottle_amplifier'] !== undefined) parts.push('A' + c['minecraft:ominous_bottle_amplifier']);
  return parts.join(' ');
}
function ourKey(s) {
  const parts = [s.id, s.count];
  if (s.enchantments?.length) parts.push('E[' + s.enchantments.map(([k, v]) => k + '=' + v).sort().join(',') + ']');
  if (s.damage) parts.push('D' + s.damage);
  if (s.potion) parts.push('P' + s.potion);
  if (s.instrument) parts.push('I' + s.instrument);
  if (s.stew) parts.push('S' + s.stew.map(([e, d]) => e + ':' + d).join(','));
  if (s.amplifier) parts.push('A' + s.amplifier);
  return parts.join(' ');
}

const stats = new Map(), bad = [], done = new Set();
const stat = t => { let s = stats.get(t); if (!s) stats.set(t, s = { n: 0, found: 0, ok: 0, any: 0, sure: 0, sureOk: 0 }); return s; };
for (const [dimKey, rects] of Object.entries(areas)) {
  if (opts.dims && !opts.dims.split(',').includes(dimKey)) continue;
  const scan = createLootScan({ seed, loader, lootJson, dim: DIMS[dimKey], neighbourFirst: !opts['two-orders'] });
  for (const [x0, z0, x1, z1] of rects) {
    // the reference containers in this rect (generation of chunks at the rect's edge may still have put chests in it)
    const refs = ref.filter(r => r.dim === dimKey && (Math.floor(r.x) >> 4) >= x0 && (Math.floor(r.x) >> 4) <= x1 && (Math.floor(r.z) >> 4) >= z0 && (Math.floor(r.z) >> 4) <= z1);
    if (!refs.length) continue;
    const cx = (x0 + x1 + 1) * 8, cz = (z0 + z1 + 1) * 8, rad = Math.max(x1 - x0 + 1, z1 - z0 + 1) * 8;
    const t0 = performance.now();
    const res = scan.run({ x: cx, z: cz, radius: rad, dungeons: true, maxChunks: 1e9 });
    const ours = new Map(res.chests.map(c => [Math.floor(c.x) + ',' + Math.floor(c.y) + ',' + Math.floor(c.z), c]));
    console.error(dimKey, [x0, z0, x1, z1].join(','), refs.length, 'reference,', res.chests.length, 'ours,', res.chunks, 'chunks', ((performance.now() - t0) / 1000).toFixed(0), 's');
    for (const r of refs) {
      const rk = r.dim + r.kind + r.x + ',' + r.y + ',' + r.z;
      if (done.has(rk)) continue;   // overlapping rects, and the reference lists a chunk once per rect
      done.add(rk);
      const s = stat(r.table); s.n++;
      const k = Math.floor(r.x) + ',' + Math.floor(r.y) + ',' + Math.floor(r.z);
      // a chest minecart is an entity: it may have rolled a little along its rail before the world was saved
      const near = (c, d) => c.kind === 'minecart' && Math.abs(c.x + 0.5 - r.x) < d && Math.abs(c.z + 0.5 - r.z) < d && Math.abs(c.y + 0.5 - r.y) < 1.5;
      const o = ours.get(k) ?? (r.kind === 'entity' ? [...ours.values()].find(c => near(c, 1)) ?? [...ours.values()].find(c => near(c, 4) && c.seed === r.seed) : null);
      const sure = o && !o.order;
      if (sure) s.sure++;
      if (!o) { bad.push(['missing', r.table, k, r.seed]); continue; }
      s.found++;
      const v = compare(r, o), va = v === 'ok' || !o.alt ? v : compare(r, o.alt);
      if (v === 'ok') { s.ok++; if (sure) s.sureOk++; }
      if (v === 'ok' || va === 'ok') s.any++;
      if (v !== 'ok') bad.push([v + (sure ? '' : ' (order: ' + o.order + (va === 'ok' ? ', the other order matches' : '') + ')'), r.table, k, r.seed, o.seed, ...(v === 'items' ? [JSON.stringify(r.items?.map(refKey).sort()), JSON.stringify((o.items ?? o.slots).filter(Boolean).map(ourKey).sort())] : [])]);
    }
  }
}
function compare(r, o) {
  if (o.table !== r.table || o.seed !== r.seed) return 'seed';
  if (!r.items) return 'no ref items';
  // contents: as a multiset, then slot for slot (brushables: the scratch chest's slots are its own fill; compare the item)
  const refItems = r.items.map(refKey).sort();
  const ourItems = o.items ? o.items.map(ourKey) : o.slots.filter(Boolean).map(ourKey);
  if (o.items) return refItems.length === 1 && ourItems.length === 1 && refItems[0] === ourItems[0] ? 'ok' : 'items';
  if (JSON.stringify(refItems) !== JSON.stringify([...ourItems].sort())) return 'items';
  const refSlots = new Map(r.items.map(it => [it.Slot, refKey(it)]));
  return o.slots.every((st, i) => (st ? ourKey(st) : undefined) === refSlots.get(i)) ? 'ok' : 'slots';
}
let N = 0, F = 0, O = 0, A = 0, SU = 0, SO = 0;
for (const [t, s] of [...stats].sort()) {
  console.log(`${t.padEnd(46)} ${String(s.n).padStart(4)}  found ${s.found}  exact ${s.ok}  either order ${s.any}  order-independent ${s.sureOk}/${s.sure}${s.ok === s.n ? '' : '  <--'}`);
  N += s.n; F += s.found; O += s.ok; A += s.any; SU += s.sure; SO += s.sureOk;
}
console.log(`loot: ${O}/${N} exact, slot for slot (found ${F}; ${A} with either decoration order; order-independent ones ${SO}/${SU})`);
for (const b of bad.slice(0, +(opts.show ?? 40))) console.log(...b);
