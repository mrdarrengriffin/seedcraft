// Data packs over the game's data (demo/datapack.js): the game's load rules, and what the checker flags. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore: a plain ES module of the engine
import {readPack, mergePacks, checkPack} from '../demo/datapack.js';

const enc = new TextEncoder(), dec = new TextDecoder();
const j = (o: unknown) => enc.encode(JSON.stringify(o));
const parse = (b: Uint8Array) => JSON.parse(dec.decode(b));
const pack = (meta: object, files: Record<string, unknown>) =>
    readPack(new Map([['pack.mcmeta', j(meta)], ...Object.entries(files).map(([k, v]) => [k, j(v)] as [string, Uint8Array])]));
const base = new Map([
    ['data/minecraft/tags/block/t.json', j({values: ['a']})],
    ['data/minecraft/worldgen/noise/n.json', j({v: 0})],
    ['data/minecraft/worldgen/biome/b.json', j({v: 0})],
]);
const T = 'data/minecraft/tags/block/t.json', N = 'data/minecraft/worldgen/noise/n.json';

test('the root is where pack.mcmeta is (a zipped folder has it one level down)', async () => {
    const p = await readPack(new Map([['My pack/pack.mcmeta', j({pack: {id: 'mine'}})], ['My pack/data/x/worldgen/noise/a.json', j({})]]));
    assert.equal(p.name, 'mine');
    assert.deepEqual([...p.files.keys()], ['data/x/worldgen/noise/a.json']);
    await assert.rejects(readPack(new Map([['data/x/a.json', j({})]])), /pack\.mcmeta/);
});

test('tags add up in load order; "replace": true starts again', async () => {
    const p1 = await pack({pack: {}}, {[T]: {values: ['b']}}), p2 = await pack({pack: {}}, {[T]: {values: ['c']}});
    const r = await pack({pack: {}}, {[T]: {replace: true, values: ['z']}});
    assert.deepEqual(parse(mergePacks(base, [p1, p2], '26.3').get(T)).values, ['a', 'b', 'c']);
    assert.deepEqual(parse(mergePacks(base, [p1, r], '26.3').get(T)).values, ['z']);
    assert.deepEqual(parse(mergePacks(base, [r, p1], '26.3').get(T)).values, ['z', 'b']);
});

test('other files: the last pack wins', async () => {
    const p1 = await pack({pack: {}}, {[N]: {v: 1}}), p2 = await pack({pack: {}}, {[N]: {v: 2}});
    assert.equal(parse(mergePacks(base, [p1, p2], '26.3').get(N)).v, 2);
    assert.equal(parse(mergePacks(base, [p2, p1], '26.3').get(N)).v, 1);
});

test("overlays apply to the versions they name; a filter hides the files below the pack", async () => {
    const p = await pack({pack: {}, filter: {block: [{path: 'worldgen/biome/'}]},
        overlays: {entries: [{directory: 'o264', min_format: 129, max_format: 129}, {directory: 'o263', formats: [121, 121]}]}},
        {'o263/data/minecraft/worldgen/noise/n.json': {v: 3}, 'o264/data/minecraft/worldgen/noise/n.json': {v: 4}});
    assert.equal(parse(mergePacks(base, [p], '26.3').get(N)).v, 3);
    assert.equal(parse(mergePacks(base, [p], '26.4').get(N)).v, 4);
    assert.equal(mergePacks(base, [p], '26.3').has('data/minecraft/worldgen/biome/b.json'), false);
});

test('the checker names mods and unknown types, and not mod loaders\' conditions', async () => {
    const p = await pack({pack: {min_format: 121, max_format: 121}}, {
        'data/x/worldgen/structure/a.json': {type: 'somemod:big_jigsaw'},
        'data/x/worldgen/feature/b.json': {type: 'minecraft:made_up_feature'},
        'data/minecraft/dimension/overworld.json': {type: 'x:own_dimension_type', 'neoforge:conditions': [{type: 'neoforge:mod_loaded'}], generator: {type: 'minecraft:noise'}},
    });
    const text = checkPack(p, '26.3').map((i: {level: string, text: string}) => `${i.level}: ${i.text}`);
    assert.ok(text.some((t: string) => t.startsWith('error') && t.includes('"somemod"')));
    assert.ok(text.some((t: string) => t.startsWith('error') && t.includes('made_up_feature')));
    assert.ok(!text.some((t: string) => t.includes('"neoforge"') || t.includes('"x"')));
    assert.ok(!text.some((t: string) => t.includes('different game version')));
    assert.ok(checkPack(p, '26.4').some((i: {text: string}) => i.text.includes('different game version')));
});
