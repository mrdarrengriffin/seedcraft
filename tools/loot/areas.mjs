// node tools/loot/areas.mjs <seed> [n] (SETS=villages,igloos… limits the structure sets) — chunk rectangles around the nearest chest-bearing structures of a seed, per dimension,
// for a reference world (tools/loot/ref.mjs). Prints JSON {overworld: [[cx0,cz0,cx1,cz1]…], the_nether: […], the_end: […]}.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createLocator } from '../../demo/vanilla/structures/locate.js';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from '../vtest/loader.mjs';
import { toolsUrl } from '../vtest/tools-dir.mjs';

const [seed = '20261130', nArg = '1'] = process.argv.slice(2), n = +nArg;
const loader = fileLoader();
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(toolsUrl(`vanilla/data/${ns}/structure/${p}.nbt`)))); };
const WANT = {
  overworld: ['abandoned_camp', 'buried_treasures', 'desert_pyramids', 'igloos', 'jungle_temples', 'mineshafts', 'ocean_ruins', 'pillager_outposts', 'ruined_portals',
    'shipwrecks', 'strongholds', 'trail_ruins', 'villages', 'ancient_cities', 'woodland_mansions'],
  nether: ['nether_complexes', 'ruined_portals'], end: ['end_cities'],
};
const out = {};
for (const [dim, sets] of Object.entries(WANT)) {
  const cg = createChunkGenerator(seed, loader, { dimension: dim });
  const sg = createStructureGenerator({ seed, loader, generator: cg.gen, biomeSource: cg.biomes, templates, dimension: dim });
  const L = createLocator(sg), rects = [];
  for (const s of sets.filter(s => !process.env.SETS || process.env.SETS.split(',').includes(s))) {
    const set = 'minecraft:' + s;
    const max = s === 'woodland_mansions' || s === 'igloos' ? 12000 : 3000;
    const fx = dim === 'end' ? 1200 : 0;   // End cities: outer islands
    const { starts } = L.nearest(set, fx, 0, s === 'nether_complexes' ? 3 : n, null, max);
    for (const st of starts) {
      const d = L.detail(st); if (!d) continue;
      let [x0, , z0, x1, , z1] = d.bb;
      let r = [(x0 >> 4) - 1, (z0 >> 4) - 1, (x1 >> 4) + 1, (z1 >> 4) + 1];
      // big ones (mineshafts, cities): at most 12 x 12 chunks around the start
      const cx = st.cx, cz = st.cz;
      r = [Math.max(r[0], cx - 6), Math.max(r[1], cz - 6), Math.min(r[2], cx + 6), Math.min(r[3], cz + 6)];
      rects.push(r);
      console.error(dim, s, st.id, st.x, st.z, r.join(','), (r[2] - r[0] + 1) * (r[3] - r[1] + 1), 'chunks');
    }
  }
  out[dim === 'overworld' ? 'overworld' : dim === 'nether' ? 'the_nether' : 'the_end'] = rects;
}
console.log(JSON.stringify(out));
