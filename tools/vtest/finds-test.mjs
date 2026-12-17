// node finds-test.mjs [seed] [world] [cx0,cz0,cx1,cz1] [--also=<world>,…]
// The finder's decoration finds (dungeons with their spawner's mob, plus wells, fossils, geodes) as the Explorer reports them
// (demo/exact.js ExactWorld.takeFinds: decorate.js's K.onPlaced, each dungeon checked against its chunk decorated alone,
// vanilla/alone.js), against the reference world's region files: every spawner block and its block entity's mob in the chunk
// range. Same reference worlds as feature-diff.mjs (default: server-<seed>-nostruct, features on, structures off; -7..6); a
// world name without "nostruct" is generated with structures. --also: more server runs of the same area (their spawners are
// listed beside the first run's).
//
// The game decorates a chunk once its neighbours have terrain, in whatever order its threads get there, so a dungeon can
// depend on which neighbours went first (see alone.js). The check: every dungeon reported without that mark is at a game
// spawner with the game's mob; every game spawner is reported; a dungeon marked as order-dependent may be in the game or not
// (listed, not scored). Also listed: dungeons the chunk would have alone that the shared order doesn't place (not reported).
import fs from 'node:fs'; import path from 'node:path';
import { readChunk } from '../anvil.mjs';
import { packWorldgen, ExactWorld } from '../../demo/exact.js';
import { createAlone } from '../../demo/vanilla/alone.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { toolsPath, regionPath } from './tools-dir.mjs';

const args = process.argv.slice(2), opts = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const [seed = '20261130', world = 'nostruct', rect = '-7,-7,6,6'] = args.filter(a => !a.startsWith('--'));
const [x0, z0, x1, z1] = rect.split(',').map(Number);
const worlds = [world, ...(opts.also ? String(opts.also).split(',') : [])];
const dirOf = w => regionPath(`server-${seed}${w === 'full' ? '' : '-' + w}`);

// the game data as the page packs it (exact.js packWorldgen), templates included
const root = toolsPath('vanilla/data'), files = new Map();
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/minecraft[\\/](worldgen|tags|structure)[\\/]/.test(p)) files.set('data/' + path.relative(root, p).split(path.sep).join('/'), new Uint8Array(fs.readFileSync(p))); } };
walk(root);
const W = new ExactWorld(seed, packWorldgen(files), null, { features: true, structures: !world.includes('nostruct'), persist: false });
await W.ready();
if (!W.deco) throw new Error('no feature stage: ' + W.setupLast);
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) W.deco.decorateChunk(cx, cz);
const inRange = f => f.x >> 4 >= x0 && f.x >> 4 <= x1 && f.z >> 4 >= z0 && f.z >> 4 <= z1;
const finds = W.takeFinds().map(([id, x, y, z, mob, alone]) => ({ id, x, y, z, mob: mob?.toLowerCase(), alone: alone?.toLowerCase() })).filter(inRange);
const key = f => `${f.x},${f.y},${f.z}`;

// the reference: dungeon spawners (block entity and its mob) inside the range, per server run
const DUNGEON_MOBS = new Set(['skeleton', 'zombie', 'spider']);
const refs = worlds.map(w => {
  const ref = new Map();
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    const c = readChunk(dirOf(w), cx, cz); if (!c) continue;
    for (const be of c.raw?.block_entities ?? []) {
      if (be.id !== 'minecraft:mob_spawner') continue;
      const m = String(be.SpawnData?.entity?.id ?? '?').replace('minecraft:', '');
      if (DUNGEON_MOBS.has(m)) ref.set(`${be.x},${be.y},${be.z}`, m);   // (not a mineshaft's cave spiders or a stronghold's silverfish)
    }
  }
  return ref;
});
const ref = refs[0], game = k => refs.map(r => r.get(k) ?? 'none').join(' / ');
const dungeons = finds.filter(f => f.mob);
const sure = dungeons.filter(f => f.alone === undefined), unsure = dungeons.filter(f => f.alone !== undefined);
let pos = 0, mob = 0;
for (const f of sure) {
  const m = ref.get(key(f));
  if (m === undefined) console.log('EXTRA dungeon', key(f), f.mob, '(game:', game(key(f)) + ')');
  else { pos++; if (m === f.mob) mob++; else console.log('MOB', key(f), 'game', m, 'mine', f.mob); }
}
for (const f of unsure) console.log('order-dependent dungeon', key(f), f.mob, `(its chunk alone: ${f.alone || 'none'}; game: ${game(key(f))})`);
const missing = [...ref].filter(([k]) => !dungeons.some(f => key(f) === k));
for (const [k, m] of missing) console.log('MISSING spawner', k, m);

// dungeons the chunks would have decorated alone that the shared order doesn't place (the finds can't report these)
const MOBS = ['skeleton', 'zombie', 'zombie', 'spider'];
const copy = r => Object.assign(Object.create(Object.getPrototypeOf(r)), r, { x: Object.assign(Object.create(Object.getPrototypeOf(r.x)), r.x) });
const alone = createAlone({ cg: W.cg, loader: W.loader, setup: d => {
  const own = W.structures ? W.newStructureGen() : W.sg, p = createPlacer(own, d.B);
  if (W.structures) d.setStructures({ sg: own, placer: p }); else d.setTemplatePlacer(p);
} });
let onlyAlone = 0;
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++)
  for (const f of alone.placed(cx, cz, (id, x, y, z, r) => /monster_room/.test(id) ? { x, y, z, mob: MOBS[copy(r).nextIntBound(4)] } : undefined))
    if (!dungeons.some(g => key(g) === key(f))) { onlyAlone++; console.log('alone only (not reported)', key(f), f.mob, '(game:', game(key(f)) + ')'); }

const kinds = {}; for (const f of finds) kinds[f.id.slice(10)] = (kinds[f.id.slice(10)] ?? 0) + 1;
console.log('finds in range:', JSON.stringify(kinds));
console.log(`dungeons: ${pos} of ${ref.size} game spawners found at their position, ${mob} with the game's mob; ${sure.length} reported as sure, ${unsure.length} as order-dependent; ${onlyAlone} only when a chunk goes first`);
process.exitCode = pos === sure.length && mob === pos && missing.length === 0 ? 0 : 1;
