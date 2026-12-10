// FLAT=1 (or FLAT_STRING=…, loader.mjs) node flat-starts.mjs [seed] [r] — a Superflat world's structure starts within r chunks of the origin (port), and
// its stronghold rings: where to point a reference world (refgen-features.mjs with LEVEL_TYPE=flat) and locate-ref.mjs.
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { fileLoader } from './loader.mjs';
const [seed = '20261130', R = '40'] = process.argv.slice(2), r = +R;
const loader = fileLoader(), cg = createChunkGenerator(seed, loader);
const sg = createStructureGenerator({ seed: BigInt(seed), loader, generator: cg.gen, biomeSource: cg.biomes, templates: () => null });
console.log('sets:', [...sg.sets.keys()].join(' '));
for (const set of sg.sets.values()) {
  if (set.placement.type === 'concentric_rings') {
    const rings = sg.state.ringPositions(set.placement).slice(0, 6).map(p => p.resolve());
    console.log(set.id, 'first rings (chunks):', rings.map(([x, z]) => `${x},${z}`).join(' '));
    continue;
  }
  for (let cz = -r; cz <= r; cz++) for (let cx = -r; cx <= r; cx++) {
    if (!set.placement.isStructureChunk(sg.state, cx, cz)) continue;
    console.log(set.id, 'candidate chunk', cx, cz, 'block', cx * 16 + 8, cz * 16 + 8);
  }
}
