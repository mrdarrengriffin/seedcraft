// node tools/seedfinder/stage-test.mjs [seeds] — checks the assumptions the seed finder's cheap stages rest on:
//  1. the biome table's surface entries cover the climate space (so a surface biome is its cell's);
//  2. the five climate parameters the cheap stage reads are independent of y;
//  3. phase A never rules out a structure start the engine makes (every overworld set, every candidate near 0, 0);
//  4. Nether and End structure starts depend only on the lower 48 bits.
import { nodeSearcher } from './node-searcher.mjs';
import { createGenerator } from '../../demo/vanilla/terrain.js';
import { SamplerContext } from '../../demo/vanilla/density.js';
import { seedOf } from '../../demo/seedfinder/rng.js';
const S = nodeSearcher(), N = +(process.argv[2] ?? 12);
let fail = 0;
const rnd = k => Math.floor(Math.random() * k);
// 1
{
  const E = S.table.ENTRIES, I = S.table.INTERVALS, surf = [];
  for (let e = 0; e < E.length; e += 8) if (I[E[e + 5] * 2] === 0 && I[E[e + 5] * 2 + 1] === 0) surf.push(e);
  let miss = 0;
  for (let t = 0; t < 20000; t++) {
    const p = [0, 1, 2, 3, 5].map(d => S.cover[d][0] + rnd(S.cover[d][1] - S.cover[d][0] + 1));
    const inside = surf.some(e => [0, 1, 2, 3, 5].every((d, k) => { const i = E[e + 1 + d]; return p[k] >= I[i * 2] && p[k] <= I[i * 2 + 1]; }));
    if (!inside) miss++;
  }
  console.log(`1. surface cells cover ${20000 - miss} / 20000 random climate points`); if (miss) fail++;
}
// 2
{
  let diff = 0;
  for (let t = 0; t < 5; t++) {
    const g = createGenerator(BigInt(rnd(1e9)), S.loader);
    for (const k of ['temperature', 'vegetation', 'continents', 'erosion', 'ridges']) for (let i = 0; i < 40; i++) {
      const x = rnd(20000) - 10000, z = rnd(20000) - 10000, s = g.router[k].sampler;
      const a = s.sampleValue(new SamplerContext(), x, 0, z), b = s.sampleValue(new SamplerContext(), x, -64, z), c = s.sampleValue(new SamplerContext(), x, 300, z);
      if (a !== b || a !== c) diff++;
    }
  }
  console.log(`2. y-independent climate parameters: ${diff} differences`); if (diff) fail++;
}
// 3
{
  const q = {t: 'any', c: S.info().structures.filter(k => !['end_city', 'end_ship', 'fortress', 'bastion', 'nether_portal', 'stronghold'].includes(k)).map(k => ({t: 's', s: k, n: 1, r: 2500, at: 'o'}))};
  S.setQuery(q);
  let checked = 0, ruled = 0, wrong = 0, real = 0;
  const t0 = performance.now();
  for (let t = 0; t < N; t++) {
    const L = rnd(2 ** 24) * 2 ** 24 + rnd(2 ** 24), U = rnd(65536), lay = S.layout(L);
    const seed = seedOf(L, U);
    const cxA = {lay, phase: 'A', memo: new Map(), seed: null};
    const { SeedCtxFor } = S;
    const sc = S.seedCtx(seed); cxA.seed = sc;
    for (const n of S.all.filter(n => n.t === 's')) {
      for (const c of S.candidates(n, lay)) {
        const may = S.possible(n, c, cxA), st = sc.full().L.startAt(n._set.id, c.cx, c.cz), ok = !!st && n._ids.has(st.id);
        checked++; if (!may) ruled++; if (ok) real++;
        if (ok && !may) { wrong++; console.log('WRONG: ruled out a real start', seed, n.s, c.cx, c.cz, st.id); }
      }
    }
  }
  console.log(`3. ${checked} candidates, ${real} real starts, ${ruled} ruled out by phase A, ${wrong} wrongly (${((performance.now() - t0) / 1000).toFixed(1)} s)`); if (wrong) fail++;
}
// 4
{
  S.setQuery({t: 'all', c: [{t: 's', s: 'fortress', n: 1, r: 1500, at: 'o'}, {t: 's', s: 'bastion', n: 1, r: 1500, at: 'o'}, {t: 's', s: 'end_city', n: 1, r: 3000, at: [2000, 0]}]});
  let same = 0, total = 0;
  const { createChunkGenerator } = await import('../../demo/vanilla/chunkgen.js');
  const { createStructureGenerator } = await import('../../demo/vanilla/structures/index.js');
  const { createLocator } = await import('../../demo/vanilla/structures/locate.js');
  for (let t = 0; t < 3; t++) {
    const L = rnd(2 ** 24) * 2 ** 24 + rnd(2 ** 24);
    const sig = U => {
      const seed = seedOf(L, U), out = [];
      for (const dim of ['nether', 'end']) {
        const cg = createChunkGenerator(seed, S.loader, {dimension: dim});
        const sg = createStructureGenerator({seed, loader: S.loader, generator: cg.gen, biomeSource: cg.biomes, templates: S.templates, dimension: dim});
        const Lc = createLocator(sg), set = dim === 'nether' ? 'minecraft:nether_complexes' : 'minecraft:end_cities';
        for (let gx = -2; gx <= 2; gx++) for (let gz = -2; gz <= 2; gz++) for (const st of Lc.cells(set, gx, gz, 1)) out.push(`${st.id}@${st.x},${st.y},${st.z}`);
        out.push(cg.generateChunkNoFeatures(3, -2).blocks.reduce((a, b, i) => (a * 31 + b * (i % 7 + 1)) % 1000000007, 7));
      }
      return out.join(' ');
    };
    const a = sig(rnd(65536)), b = sig(rnd(65536)); total++; if (a === b) same++;
  }
  console.log(`4. Nether and End starts and terrain equal across sister seeds: ${same} / ${total}`); if (same !== total) fail++;
}
process.exitCode = fail ? 1 : 0;
