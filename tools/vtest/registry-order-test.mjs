// node registry-order-test.mjs — the registry-driven structure lists (vanilla/ids.js registryOrder, structures/index.js
// possibleStructureSets) give the game's own data exactly the fixed vanilla lists the port used before data packs: the
// structure sets of each dimension, and the structure registry order that seeds each structure's decoration step.
// With DATA_OVERLAY=<packs> it prints what the packs add instead.
import { fileLoader } from './loader.mjs';
import { registryIds } from '../../demo/vanilla/ids.js';
import { ALL_STRUCTURES } from '../../demo/vanilla/structures/util.js';
import { STRUCTURE_SETS, possibleStructureSets } from '../../demo/vanilla/structures/index.js';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createTags } from '../../demo/vanilla/structures/tags.js';
import { resPath } from '../../demo/vanilla/ids.js';

const loader = fileLoader(), tags = createTags(loader), packs = !!process.env.DATA_OVERLAY;
const getStructure = id => ({ biomes: tags.biomeSet(loader.json(resPath(id, 'worldgen/structure')).biomes) });
let bad = 0;
const same = (what, a, b) => {
  const ok = a.length === b.length && a.every((x, i) => x === b[i]);
  if (!ok) { bad++; console.log(`${what}: differ\n  ours:  ${a.join(' ')}\n  fixed: ${b.join(' ')}`); }
  else console.log(`${what}: ${a.length} agree`);
};
const structures = registryIds(loader, 'worldgen/structure');
if (packs) console.log(`structures: ${structures.length}, added by the packs: ${structures.filter(s => !ALL_STRUCTURES.includes(s)).join(' ')}`);
else same('structure registry order', structures, ALL_STRUCTURES);
for (const dim of ['overworld', 'nether', 'end']) {
  const cg = createChunkGenerator(1, loader, { dimension: dim, carvers: false });
  const sets = possibleStructureSets(loader, cg.biomes, getStructure);
  if (packs) console.log(`${dim} sets: ${sets.join(' ')}`);
  else same(`${dim} structure sets`, sets, STRUCTURE_SETS[dim]);
}
console.log(bad ? `registry order: ${bad} lists differ` : 'registry order: every list agrees');
process.exit(bad ? 1 : 0);
