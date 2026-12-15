// "Search my seed" (src/lib/my-seed.ts): the slower steps' links, estimates and results, on a stand-in engine (no game data:
// the finder and finds workers are replaced by fixed answers). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ChainSearch, PRESETS, FINDS, LAVA_LAKE_RATE, ORES, veinsOf, STRUCTURE_TABLES, neverIn, lootSources, lootDim, encodeChain, decodeChain, type Chain, type Found} from '../src/lib/my-seed.ts';
// @ts-ignore: the engine's plain JS module
import * as Q from '../demo/seedfinder/query.js';
// @ts-ignore: the engine's plain JS module
import {createCatalog, holds} from '../demo/loot-catalog.js';

/** A few made-up loot tables and enchantments in the game's own format (no game data), for the loot catalog. */
const ENCH = (max: number, supported: string[], extra: any = {}) => ({weight: 2, max_level: max, min_cost: {base: 1, per_level_above_first: 10}, max_cost: {base: 51, per_level_above_first: 10}, supported_items: supported, ...extra});
const FAKE: Record<string, any> = {
    'minecraft/loot_table/chests/desert_pyramid.json': {pools: [{rolls: {min: 2, max: 4}, entries: [
        {type: 'minecraft:item', name: 'minecraft:enchanted_golden_apple', weight: 3},
        {type: 'minecraft:item', name: 'minecraft:bread', weight: 15},
        {type: 'minecraft:item', name: 'minecraft:book', weight: 10, modifier: [{type: 'minecraft:enchant_randomly', options: ['minecraft:mending', 'minecraft:sharpness']}]}]}]},
    'minecraft/loot_table/chests/trial_chambers/reward.json': {pools: [{rolls: 1, entries: [{type: 'minecraft:loot_table', value: 'minecraft:chests/trial_chambers/reward_rare'}]}]},
    'minecraft/loot_table/chests/trial_chambers/reward_rare.json': {pools: [{rolls: 1, entries: [
        {type: 'minecraft:item', name: 'minecraft:diamond_axe', modifier: [{type: 'minecraft:enchant_with_levels', levels: 10, options: ['minecraft:efficiency', 'minecraft:sharpness', 'minecraft:mending']}]},
        {type: 'minecraft:item', name: 'minecraft:emerald'}]}]},
    'minecraft/loot_table/chests/village/village_weaponsmith.json': {pools: [{rolls: 3, entries: [
        {type: 'minecraft:item', name: 'minecraft:iron_sword'}, {type: 'minecraft:item', name: 'minecraft:bread'}]}]},
    'minecraft/enchantment/mending.json': ENCH(1, ['minecraft:diamond_axe', 'minecraft:iron_sword'], {min_cost: {base: 60, per_level_above_first: 0}}),
    'minecraft/enchantment/sharpness.json': ENCH(5, ['minecraft:diamond_axe', 'minecraft:iron_sword']),
    'minecraft/enchantment/efficiency.json': ENCH(5, ['minecraft:diamond_axe']),
};
let fakeCat: any = null;
const fakeCatalog = () => fakeCat ??= createCatalog((p: string) => FAKE[p] ?? null, Object.keys(FAKE).map(p => 'data/' + p));

/** A ChainSearch on fixed answers: `starts` for every structure search, `finds` (finds-job.js's records) for the finds workers. */
async function stand(starts: {x: number; z: number}[], finds: any[], blocks: any[] = [], chests: any[] = [], version = 'test') {
    const asked: any[] = [];
    const pool = {
        workers: [1],
        run: async (m: any) => { throw new Error('unexpected job ' + m.op); },
        nearest: async (q: any) => ({starts: starts.map((p, i) => ({...p, cx: p.x >> 4, cz: p.z >> 4, d: Math.hypot(p.x - q.x, p.z - q.z), id: 'minecraft:ruined_portal' + i})), ms: 5, reach: q.maxDist}),
        terminate() {},
    };
    const lootPool = async () => ({scan: async (q: any) => { asked.push({op: 'loot', ...q}); return {chests}; }, terminate() {}});
    const findsPool = async () => ({workers: [1], run: async (m: any) => { asked.push(m); const out = {finds, blocks}; finds = []; blocks = []; return out; }, terminate() {}});
    const s = new ChainSearch('1', version, () => {});
    await s.ready({pool, Q, VBIOMES: [], spiralLength: (r: number) => (2 * r + 1) ** 2, spawn: async () => ({x: 0, z: 0}), findsPool, lootPool, lootCatalog: async () => fakeCatalog()});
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

test('ore blocks that touch (faces, edges or corners) make one vein, highest block first', () => {
    const v = veinsOf([[0, 10, 0], [1, 11, 1], [5, 10, 5], [1, 12, 1], [0, 10, 3]]);
    assert.deepEqual(v.map(x => x.length).sort(), [1, 1, 3]);
    assert.deepEqual(v.find(x => x.length === 3)![0], [1, 12, 1]);
});

test('an ore step keeps its block and vein size in the link, and can\'t come first', () => {
    const back = decodeChain(encodeChain({start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'ore', s: 'ancient_debris', n: 3, r: 120}]}))!;
    assert.deepEqual([back.steps[1].k, back.steps[1].s, back.steps[1].n, back.steps[1].r], ['ore', 'ancient_debris', 3, 120]);
    assert.equal(decodeChain(encodeChain({start: 's', steps: [{k: 'ore', s: 'diamond', r: 100}]})), null);
});

test('the estimate counts ore veins of at least n blocks at their rate a chunk', async () => {
    const {s} = await stand([{x: 100, z: 100}], []);
    const e = await s.estimate({start: 's', steps: [{k: 'structure', s: 'village', r: 4000}, {k: 'ore', s: 'diamond', n: 4, r: 100}]});
    assert.ok(Math.abs(e.steps[1].expected - Math.PI * 100 ** 2 / 256 * ORES.diamond.veins[3]) < 1e-9);
});

test('diamond veins near the step before: nearest first, at their highest block, with every block listed', async () => {
    const blocks = [
        ['diamond', 110, -50, 100], ['diamond', 111, -51, 100], ['diamond', 111, -52, 101],   // a vein of 3, 10 blocks away
        ['diamond', 104, -58, 104],   // one block, 6 away
        ['diamond', 400, -58, 400],   // too far
        ['gold', 101, 0, 101],
    ];
    const {s} = await stand([{x: 100, z: 100}], [], blocks);
    const any = await run(s, {start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'ore', s: 'diamond', r: 50}]});
    assert.deepEqual(any.map(p => [p[1].x, p[1].y, p[1].z, p[1].label]), [[104, -58, 104, 'Diamond ore (one block)'], [110, -50, 100, 'Diamond ore (a vein of 3)']]);
    assert.match(any[1][1].detail!, /110 -50 100 · 111 -51 100 · 111 -52 101/);
    assert.match(any[1][1].detail!, /4 diamond ore blocks in 2 veins/);
    assert.equal(any[1][1].block, true);
    const {s: s2} = await stand([{x: 100, z: 100}], [], blocks);
    const big = await run(s2, {start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'ore', s: 'diamond', n: 2, r: 50}]});
    assert.deepEqual(big.map(p => p[1].label), ['Diamond ore (a vein of 3)']);
});

test('ancient debris is looked for in the Nether, from the step before divided by 8', async () => {
    const {s, asked} = await stand([{x: 800, z: 800}], [], [['ancient_debris', 105, 15, 100]]);
    const out = await run(s, {start: 's', steps: [{k: 'structure', s: 'village', r: 2000}, {k: 'ore', s: 'ancient_debris', r: 20}]});
    assert.deepEqual(out.map(p => [p[1].dim, p[1].x, p[1].y, p[1].z, Math.round(p[1].d)]), [['nether', 105, 15, 100, 5]]);
    assert.ok(asked.every(m => m.dim === 'nether'));
});

const book = (ench: string, level: number) => ({id: 'minecraft:enchanted_book', count: 1, enchantments: [['minecraft:' + ench, level]]});
const gapple = {id: 'minecraft:enchanted_golden_apple', count: 1}, bread = {id: 'minecraft:bread', count: 3};
const chest = (x: number, z: number, slots: any[], more: any = {}) => ({kind: 'chest', structure: 'desert_pyramid', x, y: 60, z, table: 'minecraft:chests/desert_pyramid', seed: '1', slots, ...more});

test('a chest step keeps its item, enchantment and dimension in the link, and can\'t come first', () => {
    const back = decodeChain(encodeChain({start: 's', steps: [{k: 'structure', s: 'bastion', r: 500}, {k: 'loot', s: 'enchanted_book', v: 'mending', w: 'nether', r: 80}]}))!;
    assert.deepEqual([back.steps[1].k, back.steps[1].s, back.steps[1].v, back.steps[1].w, back.steps[1].r], ['loot', 'enchanted_book', 'mending', 'nether', 80]);
    assert.equal(decodeChain(encodeChain({start: 's', steps: [{k: 'loot', s: 'diamond', r: 100}]})), null);
});

test('the estimate of a chest step after a structure counts that structure\'s own chests', async () => {
    const {s} = await stand([{x: 100, z: 100}], []);
    const e = await s.estimate({start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 4000}, {k: 'loot', s: 'enchanted_golden_apple', r: 30}]});
    const own = STRUCTURE_TABLES.desert_pyramid[0][1] * fakeCatalog().odds('chests/desert_pyramid', 'enchanted_golden_apple');
    assert.ok(own > 0.05 && e.steps[1].expected > own && e.steps[1].expected < own + 0.03);
    const {s: old} = await stand([{x: 100, z: 100}], [], [], [], '1.20.4');
    const e2 = await old.estimate({start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 4000}, {k: 'loot', s: 'enchanted_golden_apple', r: 30}]});
    assert.equal(e2.steps[1].expected, 0);
    assert.match(e2.steps[1].note, /1\.21 and later/);
});

test('chests holding the item near the step before: nearest first, with the chest\'s whole contents', async () => {
    const chests = [
        chest(110, 100, [bread, gapple]),
        chest(103, 100, [book('mending', 1)]),
        chest(400, 400, [gapple]),   // too far
        {...chest(101, 101, [gapple]), kind: 'brushable', items: [gapple], slots: undefined},   // suspicious sand: not a chest
    ];
    const {s, asked} = await stand([{x: 100, z: 100}], [], [], chests);
    const out = await run(s, {start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 1000}, {k: 'loot', s: 'enchanted_golden_apple', r: 30}]});
    assert.deepEqual(out.map(p => [p[1].x, p[1].y, p[1].z, p[1].label]), [[110, 60, 100, 'Desert temple chest with an enchanted golden apple']]);
    assert.match(out[0][1].detail!, /holds 3 bread, 1 enchanted golden apple when first opened/);
    assert.equal(out[0][1].block, true);
    assert.deepEqual(asked.filter(m => m.op === 'loot').map(m => [m.x, m.z, m.radius, m.dungeons, m.dim]), [[100, 100, 30, true, 'overworld']]);
    const {s: s2} = await stand([{x: 100, z: 100}], [], [], chests);
    const books = await run(s2, {start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 1000}, {k: 'loot', s: 'enchanted_book', v: 'mending', r: 30}]});
    assert.deepEqual(books.map(p => p[1].label), ['Desert temple chest with an enchanted book (mending I)']);
});

test('a chest whose loot depends on the chunk order counts either way, and says so', async () => {
    const chests = [
        chest(105, 100, [bread], {order: 'seed', alt: chest(105, 100, [gapple])}),
        chest(110, 100, [gapple], {order: 'seed', alt: chest(110, 100, [bread])}),
        chest(115, 100, [gapple], {order: 'alone'}),
        chest(120, 100, [gapple], {order: 'shared'}),
    ];
    const {s} = await stand([{x: 100, z: 100}], [], [], chests);
    const out = await run(s, {start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 1000}, {k: 'loot', s: 'enchanted_golden_apple', r: 30}]});
    assert.equal(out.length, 3);   // (the step keeps its 3 nearest)
    assert.match(out[0][1].detail!, /Only if the game builds the chunks next to it first/);
    assert.match(out[1][1].detail!, /it holds other loot, without the item/);
    assert.match(out[2][1].detail!, /only there if the game builds its chunk before the ones next to it/);
});

test('a chest step on 1.20 says chest loot needs 1.21', async () => {
    const {s} = await stand([{x: 100, z: 100}], [], [], [chest(110, 100, [gapple])], '1.20.4');
    await assert.rejects(run(s, {start: 's', steps: [{k: 'structure', s: 'desert_pyramid', r: 1000}, {k: 'loot', s: 'enchanted_golden_apple', r: 30}]}), /1\.21 and later/);
});

test('the loot catalog reads what each table can give, enchantments included, through nested tables', () => {
    const c = fakeCatalog();
    assert.deepEqual(c.tables, ['chests/desert_pyramid', 'chests/trial_chambers/reward', 'chests/trial_chambers/reward_rare', 'chests/village/village_weaponsmith']);
    assert.ok(c.can('chests/desert_pyramid', 'enchanted_book', 'mending'));   // a book, enchanted at random from its options
    assert.ok(!c.can('chests/desert_pyramid', 'book'));
    assert.ok(!c.can('chests/desert_pyramid', 'enchanted_book', 'efficiency'));
    assert.ok(c.can('chests/trial_chambers/reward', 'diamond_axe', '*'));     // through reward_rare
    assert.ok(c.can('chests/trial_chambers/reward', 'diamond_axe', 'efficiency'));
    assert.ok(!c.can('chests/trial_chambers/reward', 'diamond_axe', 'mending'));   // its cost is beyond what these levels reach
});

test('a village step before a diamond axe step says village chests never hold one, and where it comes from', async () => {
    const c = fakeCatalog(), s = {k: 'loot' as const, s: 'diamond_axe', v: '*', r: 60};
    assert.equal(neverIn(c, s, 'village'), 'Village chests never hold an enchanted diamond axe; it can come from trial chambers');
    assert.equal(neverIn(c, s, 'trial_chambers'), null);
    assert.equal(neverIn(c, s, 'swamp_hut'), 'Witch huts have no chests; it can come from trial chambers');
    assert.deepEqual(lootSources(c, 'diamond_axe').map(x => x[0]), ['trial_chambers']);   // (reward_rare is only used inside reward)
    const {s: search} = await stand([{x: 100, z: 100}], [], [], []);
    await assert.rejects(run(search, {start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'loot', s: 'diamond_axe', v: '*', r: 60}]}), /Village chests never hold an enchanted diamond axe/);
    const e = await search.estimate({start: 's', steps: [{k: 'structure', s: 'village', r: 1000}, {k: 'loot', s: 'diamond_axe', v: '*', r: 60}]});
    assert.equal(e.steps[1].expected, 0);
    assert.match(e.steps[1].note, /never hold/);
});

test('a chest step can ask for an enchanted tool: any enchantment, or one at a level or better', async () => {
    const axe = (e?: [string, number]) => ({id: 'minecraft:diamond_axe', count: 1, ...(e ? {enchantments: [['minecraft:' + e[0], e[1]]]} : {})});
    const chests = [chest(105, 100, [axe()]), chest(110, 100, [axe(['efficiency', 2])]), chest(115, 100, [axe(['efficiency', 4])]), chest(120, 100, [axe(['sharpness', 5])])];
    const ask = async (v?: string, n?: number) => {
        const {s} = await stand([{x: 100, z: 100}], [], [], chests);
        return (await run(s, {start: 's', steps: [{k: 'structure', s: 'trial_chambers', r: 1000}, {k: 'loot', s: 'diamond_axe', v, n, r: 60}]})).map(p => p[1].x);
    };
    assert.deepEqual(await ask(), [105, 110, 115]);   // the step keeps its 3 nearest
    assert.deepEqual(await ask('*'), [110, 115, 120]);
    assert.deepEqual(await ask('efficiency'), [110, 115]);
    assert.deepEqual(await ask('efficiency', 3), [115]);
    assert.ok(holds([axe(['efficiency', 4])], 'diamond_axe', 'efficiency', 3) && !holds([axe(['efficiency', 2])], 'diamond_axe', 'efficiency', 3));
    const back = decodeChain(encodeChain({start: 's', steps: [{k: 'structure', s: 'trial_chambers', r: 1000}, {k: 'loot', s: 'diamond_axe', v: 'efficiency', n: 3, r: 60}]}))!;
    assert.deepEqual([back.steps[1].s, back.steps[1].v, back.steps[1].n], ['diamond_axe', 'efficiency', 3]);
    assert.equal(lootDim({k: 'loot', s: 'diamond_axe', r: 60}, fakeCatalog()), 'overworld');
});
