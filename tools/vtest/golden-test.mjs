// node golden-test.mjs <reference vanilla dir> [chunks per seed] — bit-for-bit comparison of the current demo/vanilla
// generator against a frozen copy of an earlier (verified) version: blocks, heightmaps, stored biomes, final density,
// router point samples, base columns, point-path biomes. Used to check that optimisations change nothing.
import { pathToFileURL } from 'node:url';
import { fileLoader } from './loader.mjs';
const refDir = process.argv[2]; const N = +(process.argv[3] ?? 40);
const A = await import(pathToFileURL(refDir + '/chunkgen.js'));
const B = await import('../../demo/vanilla/chunkgen.js');
let bad = 0, checked = 0;
const fail = (what) => { if (bad++ < 20) console.log('MISMATCH', what); };
for (const seed of ['20261130', '1', '-4172144997902289642']) {
  const a = A.createChunkGenerator(seed, fileLoader()), b = B.createChunkGenerator(seed, fileLoader());
  const pos = [];
  for (let i = 0; i < N; i++) pos.push([((i * 37) % 23) - 11 + (i > N / 2 ? 1000 : 0), ((i * 53) % 19) - 9]);
  pos.push([1800000, -1799990], [-1875000, 3], [5000, -7000]);
  for (const [cx, cz] of pos) {
    const ga = a.generateChunkNoFeatures(cx, cz), gb = b.generateChunkNoFeatures(cx, cz);
    for (let i = 0; i < ga.blocks.length; i++) if (ga.states[ga.blocks[i]] !== gb.states[gb.blocks[i]]) { fail(`${seed} ${cx},${cz} block ${i} ${ga.states[ga.blocks[i]]} vs ${gb.states[gb.blocks[i]]}`); break; }
    for (let i = 0; i < 256; i++) if (ga.heightmap[i] !== gb.heightmap[i]) { fail(`${seed} ${cx},${cz} hm ${i}`); break; }
    for (let i = 0; i < ga.biomes.length; i++) if (ga.biomes[i] !== gb.biomes[i]) { fail(`${seed} ${cx},${cz} biome ${i}`); break; }
    const da = ga.chunk.fill.density, db = gb.chunk.fill.density;
    for (let i = 0; i < da.length; i++) if (!Object.is(da[i], db[i])) { fail(`${seed} ${cx},${cz} density ${i} ${da[i]} vs ${db[i]}`); break; }
    ga.chunk.ctx.close(); gb.chunk.ctx.close();
    checked++;
  }
  for (const [k, ra] of Object.entries(a.gen.router)) {
    const rb = b.gen.router[k];
    for (let i = 0; i < 300; i++) {
      const x = ((i * 7919) % 20000) - 10000 + i * 0.25, y = (i % 400) - 70, z = ((i * 104729) % 20000) - 10000;
      const va = ra.sample(Math.floor(x), y, z), vb = rb.sample(Math.floor(x), y, z);
      if (!Object.is(va, vb)) { fail(`${seed} router ${k} @${x},${y},${z} ${va} vs ${vb}`); break; }
    }
  }
  for (let i = 0; i < 40; i++) {
    const x = (i * 1237) % 5000 - 2500, z = (i * 3571) % 5000 - 2500;
    const ca = a.gen.baseColumn(x, z), cb = b.gen.baseColumn(x, z);
    for (let y = 0; y < ca.length; y++) if (ca[y] !== cb[y]) { fail(`${seed} baseColumn ${x},${z}`); break; }
  }
  for (let i = 0; i < 400; i++) {
    const qx = (i * 7919) % 8000 - 4000, qy = (i % 96) - 16, qz = (i * 104729) % 8000 - 4000;
    if (a.biomes.getNoiseBiomeId(qx, qy, qz) !== b.biomes.getNoiseBiomeId(qx, qy, qz)) { fail(`${seed} pointBiome ${qx},${qy},${qz}`); break; }
  }
}
console.log(`golden: ${checked} chunks x 3 seeds + router/baseColumn/point biomes; ${bad ? bad + ' MISMATCHES' : 'all identical'}`);
process.exitCode = bad ? 1 : 0;
