// "Search my seed" (src/lib/my-seed.ts): the slower steps' links, estimates and results, on a stand-in engine (no game data:
// the finder and finds workers are replaced by fixed answers). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ChainSearch, PRESETS, FINDS, LAVA_LAKE_RATE, encodeChain, decodeChain, type Chain, type Found} from '../src/lib/my-seed.ts';
// @ts-ignore: the engine's plain JS module
import * as Q from '../demo/seedfinder/query.js';

/** A ChainSearch on fixed answers: `starts` for every structure search, `finds` (finds-job.js's records) for the finds workers. */
async function stand(starts: {x: number; z: number}[], finds: any[]) {
    const asked: any[] = [];
    const pool = {
        workers: [1],
        run: async (m: any) => { throw new Error('unexpected job ' + m.op); },
        nearest: async (q: any) => ({starts: starts.map((p, i) => ({...p, cx: p.x >> 4, cz: p.z >> 4, d: Math.hypot(p.x - q.x, p.z - q.z), id: 'minecraft:ruined_portal' + i})), ms: 5, reach: q.maxDist}),
        terminate() {},
    };
    const findsPool = async () => ({workers: [1], run: async (m: any) => { asked.push(m); const out = finds; finds = []; return {finds: out}; }, terminate() {}});
    const s = new ChainSearch('1', 'test', () => {});
    await s.ready({pool, Q, VBIOMES: [], spiralLength: (r: number) => (2 * r + 1) ** 2, spawn: async () => ({x: 0, z: 0}), findsPool});
    return {s, asked};
}
const run = async (s: ChainSearch, chain: Omit<Chain, 'seed'>) => { const out: Found[][] = []; await s.run({seed: '1', ...chain}, p => out.push(p)); return out; };

test('a lava lake step keeps its kind in the link', () => {
    const chain = {start: 's' as const, steps: [{k: 'structure' as const, s: 'ruined_portal', r: 1000}, {k: 'find' as const, s: 'lava_lake', v: 'surface', r: 200}]};
    const back = decodeChain(encodeChain(chain))!;
    assert.equal(back.steps[1].s, 'lava_lake');
    assert.equal(back.steps[1].v, 'surface');
    assert.equal(back.steps[1].r, 200);
    // a slower step can't be the first one
    assert.equal(decodeChain(encodeChain({start: 's', steps: [{k: 'find', s: 'lava_lake', r: 100}]})), null);
});

test('the lava lake preset is a ruined portal, then a lava lake near it', () => {
    const p = PRESETS.find(x => x.key === 'portal-lava')!;
    assert.deepEqual(p.chain.steps.map(s => [s.k, s.s]), [['structure', 'ruined_portal'], ['find', 'lava_lake']]);
    assert.ok(FINDS.lava_lake.kinds!.surface.share + FINDS.lava_lake.kinds!.underground.share > 0.999);
});

test('the estimate counts lava lakes at their rate a chunk, and their kind its share', async () => {
    const {s} = await stand([{x: 100, z: 100}], []);
    const steps = (v?: string) => ({start: 's' as const, steps: [{k: 'structure' as const, s: 'ruined_portal', r: 4000}, {k: 'find' as const, s: 'lava_lake', r: 150, ...(v ? {v} : {})}]});
    const any = await s.estimate(steps()), surface = await s.estimate(steps('surface'));
    const area = Math.PI * 150 ** 2 / 256;
    assert.ok(Math.abs(any.steps[1].expected - area * (LAVA_LAKE_RATE.underground + LAVA_LAKE_RATE.surface)) < 1e-9);
    assert.ok(Math.abs(surface.steps[1].expected - area * LAVA_LAKE_RATE.surface) < 1e-9);
    assert.ok(surface.chance < any.chance);
    assert.ok(any.seconds > 1, 'a slower step costs time');
});

test('lava lakes are found near the step before, nearest first, with their kind, size and order mark', async () => {
    const finds = [
        ['minecraft:lake_lava_underground', 140, 20, 100, undefined, undefined, 80],
        ['minecraft:lake_lava_surface', 100, 70, 160, undefined, undefined, 120],
        ['minecraft:lake_lava_underground', 105, -10, 105, undefined, '', 60],   // depends on the chunk order
        ['minecraft:lake_lava_underground', 600, 20, 600, undefined, undefined, 50],   // too far
        ['minecraft:monster_room', 101, 30, 101, 'ZOMBIE'],
    ];
    const {s, asked} = await stand([{x: 100, z: 100}], finds);
    const out = await run(s, {start: 's', steps: [{k: 'structure', s: 'ruined_portal', r: 1000}, {k: 'find', s: 'lava_lake', r: 100}]});
    assert.equal(out.length, 3);
    assert.deepEqual(out.map(p => [p[1].x, p[1].y, p[1].z]), [[105, -10, 105], [140, 20, 100], [100, 70, 160]]);
    assert.match(out[0][1].detail!, /60 lava blocks/);
    assert.match(out[0][1].detail!, /may not be there/);
    assert.equal(out[1][1].label, 'Lava lake (underground)');
    assert.equal(out[2][1].label, 'Lava lake (at the surface)');
    assert.ok(asked.length > 0 && asked.every(m => m.op === 'finds'));
});

test('a lava lake step can ask for lakes at the surface only', async () => {
    const finds = [
        ['minecraft:lake_lava_underground', 110, 20, 100, undefined, undefined, 80],
        ['minecraft:lake_lava_surface', 100, 70, 160, undefined, undefined, 120],
    ];
    const {s} = await stand([{x: 100, z: 100}], finds);
    const out = await run(s, {start: 's', steps: [{k: 'structure', s: 'ruined_portal', r: 1000}, {k: 'find', s: 'lava_lake', v: 'surface', r: 100}]});
    assert.deepEqual(out.map(p => p[1].label), ['Lava lake (at the surface)']);
});
