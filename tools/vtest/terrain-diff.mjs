// node terrain-diff.mjs [seed] [cx0 cz0 cx1 cz1]
// Compare demo/vanilla/terrain.js fillChunk (noise fill: air / stone / water / lava) with the real server's region files.
//
// Two references:
//  * stripped — tools/server-<seed>-stripped (refgen-stripped.mjs): every biome's carvers+features removed and
//    structures off. Only material rules ran after the noise fill, and they never change a block's class
//    (air / solid / water / lava), so this should agree 100%.
//  * full — tools/server-<seed> (refgen.mjs): the normal world. Reported two ways:
//      naive: every non-air, non-fluid block counts as solid;
//      fair:  blocks that later stages place but the noise fill can't (plants, leaves, logs, structure blocks,
//             lichen, flowing fluid…) are ignored; natural full blocks count as solid.
//    Remaining differences are carvers, features (lakes, springs, geodes, …) and structures (beardifier, pieces).
//  * optional attribution worlds (refgen-stripped.mjs <seed> … features,structures | carvers): carvers only / no carvers.
import { readChunk } from '../anvil.mjs';
import { createGenerator, AIR, SOLID, WATER, LAVA } from '../../demo/vanilla/terrain.js';
import { fileLoader } from './loader.mjs';
import fs from 'node:fs';

const args = process.argv.slice(2).map(Number);
const seed = process.argv[2] ?? '20261130';
const [cx0, cz0, cx1, cz1] = args.length >= 5 ? args.slice(1, 5) : [-8, -8, 7, 7];
const tools = new URL('../', import.meta.url);
const regionDir = name => decodeURIComponent(new URL(`${name}/world/dimensions/minecraft/overworld/region`, tools).pathname).replace(/^\/([A-Z]:)/, '$1');
const IGN = 4;
const NAMES = ['air', 'solid', 'water', 'lava'];

const NATURAL = new Set(['stone', 'deepslate', 'andesite', 'tuff', 'dirt', 'diorite', 'granite', 'bedrock', 'gravel', 'grass_block', 'smooth_basalt',
  'calcite', 'amethyst_block', 'budding_amethyst', 'dripstone_block', 'sand', 'red_sand', 'sandstone', 'red_sandstone', 'clay', 'magma_block', 'obsidian',
  'mud', 'podzol', 'mycelium', 'coarse_dirt', 'snow_block', 'powder_snow', 'ice', 'packed_ice', 'blue_ice', 'terracotta', 'sculk', 'moss_block',
  'rooted_dirt', 'basalt', 'blackstone', 'sulfur', 'cinnabar', 'dirt_path'].map(n => 'minecraft:' + n));
function classify(name, fair) {
  const base = name.replace(/\[.*/, ''), props = name.includes('[') ? name.slice(name.indexOf('[') + 1, -1).split(',') : [];
  if (base === 'minecraft:air' || base === 'minecraft:cave_air' || base === 'minecraft:void_air') return AIR;
  if (base === 'minecraft:water' || base === 'minecraft:lava') {
    if (fair && props.some(p => p.startsWith('level=') && p !== 'level=0')) return IGN;   // flowing — spread after generation
    return base === 'minecraft:water' ? WATER : LAVA;
  }
  if (['minecraft:bubble_column', 'minecraft:kelp', 'minecraft:kelp_plant', 'minecraft:seagrass', 'minecraft:tall_seagrass'].includes(base) || props.includes('waterlogged=true')) return fair ? IGN : WATER;
  if (!fair) return SOLID;
  if (NATURAL.has(base) || /_ore$|^minecraft:(infested_|raw_.*_block$)|terracotta$/.test(base)) return SOLID;
  return IGN;
}

const gen = createGenerator(BigInt(seed), fileLoader());
const refs = [['stripped', regionDir(`server-${seed}-stripped`), [false]], ['carvers only (no-features-structures)', regionDir(`server-${seed}-no-features-structures`), [false]],
  ['no carvers (features+structures)', regionDir(`server-${seed}-no-carvers`), [false, true]], ['full', regionDir(`server-${seed}`), [false, true]]]
  .filter(([, d]) => fs.existsSync(d));
const stats = {};
for (const [name, , modes] of refs) for (const fair of modes) stats[name + (fair ? '/fair' : '/naive')] = { total: 0, agree: 0, ignored: 0, conf: Array.from({ length: 4 }, () => [0, 0, 0, 0]), missing: 0 };
const caches = new Map();
let ms = 0, chunks = 0;
for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
  const t0 = performance.now();
  const { blocks, minY, height } = gen.fillChunk(cx, cz);
  ms += performance.now() - t0; chunks++;
  for (const [name, dir, modes] of refs) {
    const c = readChunk(dir, cx, cz);
    for (const fair of modes) {
      const st = stats[name + (fair ? '/fair' : '/naive')];
      if (!c || c.status !== 'minecraft:full') { st.missing++; continue; }
      const key = name + fair;
      let memo = caches.get(key); if (!memo) caches.set(key, memo = new Map());
      for (let y = 0; y < height; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        const b = c.blockAt(x, minY + y, z);
        let r = memo.get(b); if (r === undefined) memo.set(b, r = classify(b, fair));
        const ours = blocks[(y * 16 + z) * 16 + x];
        if (r === IGN) { st.ignored++; continue; }
        st.total++;
        if (r === ours) st.agree++;
        st.conf[ours][r]++;
      }
    }
  }
}
console.log(`seed ${seed}, chunks ${cx0},${cz0}..${cx1},${cz1} (${chunks}); fillChunk ${(ms / chunks).toFixed(1)} ms/chunk`);
for (const [k, st] of Object.entries(stats)) {
  console.log(`\n[${k}] agreement ${(100 * st.agree / st.total).toFixed(4)}%  (${st.agree}/${st.total} blocks, ${st.ignored} ignored${st.missing ? ', ' + st.missing + ' chunks missing' : ''})`);
  console.log('  ours \\ ref   ' + NAMES.map(n => n.padStart(10)).join(''));
  for (let o = 0; o < 4; o++) console.log('  ' + NAMES[o].padEnd(12) + st.conf[o].map(v => String(v).padStart(10)).join(''));
}
