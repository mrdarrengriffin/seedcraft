// node finds-test.mjs [seed] [world] [cx0,cz0,cx1,cz1]
// The finder's decoration finds (dungeons with their spawner's mob, plus wells, fossils, geodes) as decorate.js reports
// them through features/placement.js K.onPlaced, against the reference world's region files: every spawner block and
// its block entity's mob in the chunk range. Same reference worlds as feature-diff.mjs (default: server-<seed>-nostruct,
// features on, structures off; -7..6). VANILLA_DATA as the other tests.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createPlacer } from '../../demo/vanilla/structures/place.js';
import { parseNBT } from '../../demo/nbt.js';
import { readChunk } from '../anvil.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createDecorator } from '../../demo/vanilla/decorate.js';
import { fileLoader } from './loader.mjs';

const [seed = '20261130', world = 'nostruct', rect = '-7,-7,6,6'] = process.argv.slice(2);
const [x0, z0, x1, z1] = rect.split(',').map(Number);
const dir = decodeURIComponent(new URL(`../server-${seed}${world === 'full' ? '' : '-' + world}/world/dimensions/minecraft/overworld/region`, import.meta.url).pathname).replace(/^\/([A-Z]:)/, '$1');
const loader = fileLoader();
const cg = createChunkGenerator(seed, loader);
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(new URL(`../vanilla/data/${ns}/structure/${p}.nbt`, import.meta.url)))); };
const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates });
const deco = createDecorator(cg, loader, { mode: 'shared' });
deco.setTemplatePlacer(createPlacer(sg, deco.B));
// the same hook and mob pick as demo/exact.js
const MOBS = ['skeleton', 'zombie', 'zombie', 'spider'];
const copy = r => Object.assign(Object.create(Object.getPrototypeOf(r)), r, { x: Object.assign(Object.create(Object.getPrototypeOf(r.x)), r.x) });
const finds = new Map();
deco.K.onPlaced = (id, x, y, z, r) => {
  if (!/monster_room|desert_well|fossil_|amethyst_geode/.test(id)) return;
  finds.set(`${x},${y},${z}`, { id, x, y, z, mob: id.includes('monster_room') ? MOBS[copy(r).nextIntBound(4)] : undefined });
};
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) deco.decorateChunk(cx, cz);

// the reference: spawners (block + block entity) inside the range
const ref = new Map();
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
  const c = readChunk(dir, cx, cz); if (!c) continue;
  for (const be of c.raw?.block_entities ?? []) if (/spawner/.test(be.id)) ref.set(`${be.x},${be.y},${be.z}`, String(be.SpawnData?.entity?.id ?? '?').replace('minecraft:', ''));
}
const inRange = f => f.x >> 4 >= x0 && f.x >> 4 <= x1 && f.z >> 4 >= z0 && f.z >> 4 <= z1;
const dungeons = [...finds.values()].filter(f => f.mob && inRange(f));
let pos = 0, mob = 0;
for (const f of dungeons) { const m = ref.get(`${f.x},${f.y},${f.z}`); if (m !== undefined) { pos++; if (m === f.mob) mob++; else console.log('MOB', f.x, f.y, f.z, 'game', m, 'mine', f.mob); } else console.log('EXTRA dungeon', f.x, f.y, f.z, f.mob); }
for (const [k, m] of ref) if (!dungeons.some(f => `${f.x},${f.y},${f.z}` === k)) console.log('MISSING spawner', k, m);
const kinds = {}; for (const f of finds.values()) if (inRange(f)) kinds[f.id.slice(10)] = (kinds[f.id.slice(10)] ?? 0) + 1;
console.log('finds in range:', JSON.stringify(kinds));
console.log(`dungeons: ${pos} of ${ref.size} game spawners found at their position (${dungeons.length} reported), ${mob} with the game's mob`);
process.exitCode = pos === ref.size && mob === pos && dungeons.length === ref.size ? 0 : 1;
