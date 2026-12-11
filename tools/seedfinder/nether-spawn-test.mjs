// node tools/seedfinder/nether-spawn-test.mjs [seeds] — Nether conditions measured from the spawn's Nether point (at: 's',
// the spawn ÷ 8: the speedrun tool's presets) against a plain evaluation: the spawn search without pruning, then the Nether's
// own locator (every candidate start generated) around that point. Random seeds; any difference is a bug in search.js.
// EXACT=1: the finder in exact mode (setExactSpawn), against the Nether point of the exact spawn block.
import { nodeSearcher } from './node-searcher.mjs';
import { createChunkGenerator } from '../../demo/vanilla/chunkgen.js';
import { createStructureGenerator } from '../../demo/vanilla/structures/index.js';
import { createLocator } from '../../demo/vanilla/structures/locate.js';
import { createDensityContext } from '../../demo/vanilla/density.js';
import { findSpawnChunk } from '../../demo/seedfinder/spawn.js';
import { lowerOf, upperOf } from '../../demo/seedfinder/rng.js';
import { createExactSpawn } from '../../demo/seedfinder/exact-spawn.js';

const S = nodeSearcher(), N = +(process.argv[2] ?? 40);
const R_B = 320, R_F = 420, R_F2 = 300;
const Q = {t: 'all', c: [
    {t: 's', id: 'b', s: 'bastion', n: 1, r: R_B, at: 's'},
    {t: 'any', c: [{t: 's', id: 'f', s: 'fortress', n: 1, r: R_F, at: 's'}, {t: 's', id: 'g', s: 'fortress', n: 1, r: R_F2, at: '#b'}]},
]};
S.setQuery(Q);
const exactSpawn = process.env.EXACT ? createExactSpawn(S.loader, S.templates) : null;
if (exactSpawn) S.setExactSpawn(exactSpawn);

function plain(seed) {
    const [cx, cz] = findSpawnChunk(createDensityContext(seed, S.loader, {}), S.settings);
    const sp = exactSpawn ? exactSpawn(seed).pos : [cx * 16, 0, cz * 16], p = [Math.floor(sp[0] / 8), Math.floor(sp[2] / 8)];
    const cg = createChunkGenerator(seed, S.loader, {dimension: 'nether'});
    const L = createLocator(createStructureGenerator({seed, loader: S.loader, generator: cg.gen, biomeSource: cg.biomes, templates: S.templates, dimension: 'nether'}));
    const near = (id, x, z) => L.nearest('minecraft:nether_complexes', x, z, 6, st => st.id === id, 2000).starts
        .map(st => ({...st, dd: Math.hypot(st.lx - x, st.lz - z)})).sort((a, b) => a.dd - b.dd);
    const bs = near('minecraft:bastion_remnant', p[0], p[1]).filter(s => s.dd <= R_B);
    if (!bs.length) return {ok: false, p};
    const f1 = near('minecraft:fortress', p[0], p[1]).some(s => s.dd <= R_F);
    const f2 = bs.some(b => near('minecraft:fortress', b.lx, b.lz).some(s => s.dd <= R_F2));
    return {ok: f1 || f2, p, bastion: [bs[0].lx, bs[0].lz]};
}

let bad = 0, yes = 0, x = 0x9E3779B97F4A7C15n;
for (let i = 0; i < N; i++) {
    x = BigInt.asUintN(64, x * 6364136223846793005n + 1442695040888963407n);
    const seed = BigInt.asIntN(64, x);
    const lay = S.layout(lowerOf(seed));
    const got = lay ? S.evalSeed(lay, upperOf(seed)) : null;
    const want = plain(seed);
    if (want.ok) yes++;
    const b = got?.items.find(i => i.node === 'b');
    const same = !!got === want.ok && (!got || (b.x === want.bastion[0] && b.z === want.bastion[1]));
    if (!same) { bad++; console.log('DIFF', seed.toString(), 'search', got ? JSON.stringify(got.items) : 'no', 'plain', JSON.stringify(want)); }
}
console.log(`${N} seeds, ${yes} match, ${bad} differences`);
process.exit(bad ? 1 : 0);
