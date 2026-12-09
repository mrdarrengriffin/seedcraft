// node tools/vtest/my-seed-estimate.mjs [seed chain-json …]
// The Seed finder's "Search my seed" estimate (src/lib/my-seed.ts ChainSearch.estimate) against what the search then finds, on
// a few chains: the expected matches per step, the expected chains and chance, the estimated and the real time. It runs the
// finder worker in Node (my-seed-engine.mjs; game data from TOOLS_DIR). It checks nothing: it prints, to judge by eye whether
// the estimate is roughly right (a chance near 100% should find places, one near 0% shouldn't, the time within a few times).
import {mySeedSearch} from './my-seed-engine.mjs';

const CASES = process.argv.length > 3 ? [[process.argv[2], JSON.parse(process.argv[3])]] : [
    ['12345', {start: 's', steps: [{k: 'structure', s: 'village', r: 1500}, {k: 'structure', s: 'ruined_portal', r: 150}]}],
    ['12345', {start: 's', steps: [{k: 'biome', b: 'cherry_grove', r: 3000}, {k: 'structure', s: 'village', r: 1000}, {k: 'structure', s: 'stronghold', r: 2500}]}],
    ['19', {start: 'o', steps: [{k: 'cluster', s: 'swamp_hut', n: 2, r: 8000}]}],
    ['12345', {start: 's', steps: [{k: 'structure', s: 'village', r: 500}, {k: 'biome', b: 'mushroom_fields', r: 2500}, {k: 'structure', s: 'stronghold', r: 2500}]}],
    ['12345', {start: 's', steps: [{k: 'structure', s: 'stronghold', r: 3000}, {k: 'structure', s: 'village', r: 150}]}],
    ['12345', {start: 'o', steps: [{k: 'cluster', s: 'swamp_hut', n: 3, r: 5000}]}],
    ['12345', {start: 'o', steps: [{k: 'cluster', s: 'monument', n: 2, r: 5000}]}],
    ['12345', {start: 's', steps: [{k: 'structure', s: 'village', v: 'zombie', r: 3000}, {k: 'structure', s: 'ruined_portal', v: 'giant', r: 1000, f: 'start'}]}],
    ['12345', {start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'structure', s: 'fortress', r: 300}]}],
    ['12345', {start: 's', steps: [{k: 'biome', b: 'mushroom_fields', r: 3000}]}],
];
for (const [seed, chain] of CASES) {
    const s = await mySeedSearch(seed);
    let t = performance.now();
    const e = await s.estimate(chain);
    const sampleS = (performance.now() - t) / 1000;
    t = performance.now();
    let n = 0;
    await s.run({seed, ...chain}, () => n++);
    const real = (performance.now() - t) / 1000;
    console.log(`seed ${seed} ${JSON.stringify(chain)}`);
    console.log(`  steps: ${e.steps.map(x => x.expected.toFixed(2) + ' (' + x.note + ')').join(' → ')}`);
    console.log(`  estimate: ${e.chains.toFixed(2)} chains, chance ${(100 * e.chance).toFixed(0)}%, ~${e.seconds.toFixed(1)} s (sampling ${sampleS.toFixed(1)} s)`);
    console.log(`  search:   ${n} chain${n === 1 ? '' : 's'} in ${real.toFixed(1)} s`);
}
