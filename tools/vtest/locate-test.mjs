// node locate-test.mjs <seed> <answers.txt>
// The finder's /locate (demo/vanilla/structures/locate.js, demo/vanilla/biome-locate.js) against the official server's answers
// (tools/locate-ref.mjs writes them: "<x> <y> <z> structure|biome <id or #tag> => The nearest … is at [x, y, z] (d blocks away)").
// VANILLA_DATA=<dir with minecraft/…> as finder-test.mjs. DIM=nether|end for answers locate-ref.mjs got in that dimension.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { createBiomeSource } from '../../demo/vanilla/biomes.js';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createLocator } from '../../demo/vanilla/structures/locate.js';
import { searchRange, spiralLength, locateBiomeDist, LOCATE_BIOME } from '../../demo/vanilla/biome-locate.js';
import { parseNBT } from '../../demo/nbt.js';
import { fileLoader } from './loader.mjs';
import { toolsUrl } from './tools-dir.mjs';

const [seed, file] = process.argv.slice(2);
const here = new URL('.', import.meta.url);
const dataRoot = process.env.VANILLA_DATA ? new URL('file:///' + process.env.VANILLA_DATA.replace(/\\/g, '/').replace(/\/?$/, '/')) : toolsUrl('vanilla/data/');
const loader = fileLoader(dataRoot);
const templates = id => { const [ns, p] = id.split(':'); return parseNBT(zlib.gunzipSync(fs.readFileSync(new URL(`${ns}/structure/${p}.nbt`, dataRoot)))); };
// DIM=nether|end: answers locate-ref.mjs got in that dimension (its generator, biome source and structure sets)
const dim = process.env.DIM ?? 'overworld';
let generator, bs;
if (dim === 'overworld' && !loader.flat) { generator = createGenerator(BigInt(seed), loader); bs = createBiomeSource(generator); }   // (FLAT=1: a Superflat world's, below)
else { const cg = createChunkGenerator(seed, loader, { dimension: dim }); generator = cg.gen; bs = cg.biomes; }
const sg = createStructureGenerator({ seed, loader, generator, biomeSource: bs, templates, dimension: dim });
const L = createLocator(sg);
const setOfStructure = id => [...sg.sets.values()].find(s => s.structures.some(o => o.id === id))?.id;

let ok = 0, bad = 0;
for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const [q, answer] = line.split(' => ');
  const [x, y, z] = q.split(' ').slice(0, 3).map(Number), kind = q.split(' ')[3], what = q.split(' ')[4];
  const m = answer.match(/at \[(-?\d+), (~|-?\d+), (-?\d+)\] \((\d+) blocks away\)/);
  const t0 = performance.now();
  let mine;
  if (kind === 'structure') {
    const ids = what.startsWith('#') ? sg.tags.resolve('worldgen/structure', what.slice(1)) : new Set([what]);
    const setId = setOfStructure([...ids][0]);
    const r = L.locate(setId, ids, x, y, z, 100);
    mine = r ? `[${r.pos[0]}, ~, ${r.pos[1]}] (${r.dist} blocks away)` : 'none';
  } else {
    const id = bs.names.indexOf(what);
    const r = searchRange(bs.getNoiseBiomeId, new Set([id]), x, y, z, 0, spiralLength(LOCATE_BIOME.radius / LOCATE_BIOME.step));
    mine = r ? `[${r.x}, ${r.y}, ${r.z}] (${locateBiomeDist(r.x, r.y, r.z, x, y, z)} blocks away)` : 'none';
  }
  const theirs = m ? `[${m[1]}, ${m[2]}, ${m[3]}] (${m[4]} blocks away)` : 'none';
  const good = mine === theirs;
  good ? ok++ : bad++;
  console.log(good ? 'OK  ' : 'DIFF', q.padEnd(58), 'game', theirs.padEnd(36), good ? '' : 'mine ' + mine, `${(performance.now() - t0).toFixed(0)} ms`);
}
console.log(`seed ${seed} ${dim}: ${ok} of ${ok + bad} /locate answers match the official server`);
process.exitCode = bad ? 1 : 0;
