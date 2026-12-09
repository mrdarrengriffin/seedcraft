// Reading a save for the Explorer's "Open your world" (demo/save.js), on small saves made here. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {readSave, dimOf, uuidOf, worldTypeOf} from '../demo/save.js';

// ---- a little NBT writer: plain values become tags (numbers: int, unless wrapped) --------------------------------------
type V = any;
const long = (v: bigint) => ({long: v}), double = (v: number) => ({double: v}), ints = (a: number[]) => ({ints: a}), list = (t: number, a: V[]) => ({list: t, a});
function tagOf(v: V): number {
    if (typeof v === 'string') return 8;
    if (typeof v === 'number') return 3;
    if (v.long !== undefined) return 4;
    if (v.double !== undefined) return 6;
    if (v.ints) return 11;
    if (v.list !== undefined) return 9;
    return 10;
}
function nbt(root: Record<string, V>): Uint8Array {
    const out: number[] = [], dv = new DataView(new ArrayBuffer(8));
    const u8 = (n: number) => out.push(n & 255), i16 = (n: number) => { u8(n >> 8); u8(n); }, i32 = (n: number) => { dv.setInt32(0, n); for (let i = 0; i < 4; i++) u8(dv.getUint8(i)); };
    const str = (s: string) => { const b = new TextEncoder().encode(s); i16(b.length); b.forEach(u8); };
    const body = (t: number, v: V) => {
        if (t === 8) str(v);
        else if (t === 3) i32(v);
        else if (t === 4) { dv.setBigInt64(0, v.long); for (let i = 0; i < 8; i++) u8(dv.getUint8(i)); }
        else if (t === 6) { dv.setFloat64(0, v.double); for (let i = 0; i < 8; i++) u8(dv.getUint8(i)); }
        else if (t === 11) { i32(v.ints.length); v.ints.forEach(i32); }
        else if (t === 9) { u8(v.list); i32(v.a.length); for (const e of v.a) body(v.list, e); }
        else { for (const [k, e] of Object.entries(v)) { const tt = tagOf(e); u8(tt); str(k); body(tt, e); } u8(0); }
    };
    u8(10); str(''); body(10, root);
    return gzipSync(Uint8Array.from(out));
}
const file = (name: string, bytes: Uint8Array) => ({name, size: bytes.length, bytes: async () => bytes});
const text = (name: string, s: string) => file(name, new TextEncoder().encode(s));
const player = (x: number, y: number, z: number, dim: string) => nbt({Pos: list(6, [double(x), double(y), double(z)]), Dimension: dim});

test('UUIDs, dimensions and world types as the game writes them', () => {
    assert.equal(uuidOf(Int32Array.from([0x12345678, -1, 0, 1])), '12345678-ffff-ffff-0000-000000000001');
    assert.equal(dimOf('minecraft:the_nether'), 'nether');
    assert.equal(dimOf(1), 'end');
    assert.equal(dimOf(undefined), 'overworld');
    assert.deepEqual(worldTypeOf({type: 'minecraft:noise', settings: 'minecraft:large_biomes', biome_source: {type: 'minecraft:multi_noise', preset: 'minecraft:overworld'}}), {worldType: 'large_biomes'});
    assert.deepEqual(worldTypeOf({type: 'minecraft:noise', settings: 'minecraft:overworld', biome_source: {type: 'minecraft:fixed', biome: 'minecraft:desert'}}), {worldType: 'single_biome', biome: 'minecraft:desert'});
    // superflat: its settings come along (NBT booleans are bytes; a single structure set may be a plain string)
    assert.deepEqual(worldTypeOf({type: 'minecraft:flat', settings: {biome: 'minecraft:plains', features: 0, lakes: 1, structure_overrides: 'minecraft:villages',
        layers: [{block: 'minecraft:bedrock', height: 1}, {block: 'dirt', height: 2}, {block: 'minecraft:grass_block', height: 1}]}}),
        {worldType: 'flat', flat: {biome: 'minecraft:plains', features: false, lakes: true, structure_overrides: ['minecraft:villages'],
            layers: [{block: 'minecraft:bedrock', height: 1}, {block: 'minecraft:dirt', height: 2}, {block: 'minecraft:grass_block', height: 1}]}});
    assert.equal(worldTypeOf({type: 'minecraft:debug'})?.worldType, 'other');
});

test('a 26.x server world: seed and type in world_gen_settings.dat, players in players/data, names from usercache.json', async () => {
    const a = '0a1b2c3d-0000-4000-8000-000000000001', b = '0a1b2c3d-0000-4000-8000-000000000002';
    const save = await readSave([
        file('server/world/level.dat', nbt({Data: {LevelName: 'world', Version: {Name: '26.3', Snapshot: 0}, DataVersion: 5023,
            spawn: {pos: ints([0, 111, 0]), dimension: 'minecraft:overworld'}}})),
        file('server/world/data/minecraft/world_gen_settings.dat', nbt({data: {seed: long(-4172144997902289642n), dimensions: {
            'minecraft:overworld': {generator: {type: 'minecraft:noise', settings: 'minecraft:amplified', biome_source: {type: 'minecraft:multi_noise', preset: 'minecraft:overworld'}}}}}})),
        file(`server/world/players/data/${a}.dat`, player(10.5, 70, -20.25, 'minecraft:overworld')),
        file(`server/world/players/data/${b}.dat`, player(-5, 40, 3, 'minecraft:the_nether')),
        text('server/usercache.json', JSON.stringify([{name: 'Alex', uuid: a, expiresOn: 'x'}])),
    ]);
    assert.equal(save.seed, '-4172144997902289642');
    assert.equal(save.version, '26.3');
    assert.equal(save.worldType, 'amplified');
    assert.equal(save.typeFrom, 'world_gen_settings.dat');
    assert.deepEqual(save.spawn, {x: 0, y: 111, z: 0, dim: 'overworld'});
    assert.equal(save.players.length, 2);
    const alex = save.players.find(p => p.uuid === a)!, other = save.players.find(p => p.uuid === b)!;
    assert.deepEqual([alex.name, alex.x, alex.z, alex.dim, alex.host], ['Alex', 10.5, -20.25, 'overworld', false]);
    assert.deepEqual([other.name, other.dim], [null, 'nether']);
});

test('a 26.x singleplayer world: the player named by singleplayer_uuid; a data pack\'s single biome', async () => {
    const me = '00000000-0000-0000-0000-00000000002a';
    const save = await readSave([
        file('My world/level.dat', nbt({Data: {LevelName: 'My world', Version: {Name: '26.4'}, singleplayer_uuid: ints([0, 0, 0, 42]),
            spawn: {pos: ints([160, 70, 160]), dimension: 'minecraft:overworld'}}})),
        file('My world/data/minecraft/world_gen_settings.dat', nbt({data: {seed: long(1n), dimensions: {}}})),
        file(`My world/players/data/${me}.dat`, player(1, 2, 3, 'minecraft:the_end')),
        text('My world/datapacks/x/data/minecraft/dimension/overworld.json', JSON.stringify({type: 'minecraft:overworld', generator: {type: 'minecraft:noise', settings: 'minecraft:overworld', biome_source: {type: 'minecraft:fixed', biome: 'minecraft:desert'}}})),
    ]);
    assert.equal(save.seed, '1');
    assert.equal(save.worldType, 'single_biome');
    assert.equal(save.biome, 'minecraft:desert');
    assert.equal(save.typeFrom, 'data pack');
    assert.deepEqual(save.players.map(p => [p.uuid, p.host, p.dim]), [[me, true, 'end']]);
});

test('an older world: everything in level.dat (WorldGenSettings, Player), others in playerdata/', async () => {
    const save = await readSave([
        file('w/level.dat', nbt({Data: {Version: {Name: '1.21.4'}, SpawnX: 5, SpawnY: 64, SpawnZ: -7,
            WorldGenSettings: {seed: long(123n), dimensions: {'minecraft:overworld': {generator: {type: 'minecraft:noise', settings: 'minecraft:large_biomes', biome_source: {type: 'minecraft:multi_noise', preset: 'minecraft:overworld'}}}}},
            Player: {Pos: list(6, [double(1), double(2), double(3)]), Dimension: 'minecraft:overworld', UUID: ints([0, 0, 0, 7])}}})),
        file('w/playerdata/00000000-0000-0000-0000-000000000007.dat', player(9, 9, 9, 'minecraft:overworld')),
        file('w/playerdata/00000000-0000-0000-0000-000000000008.dat', player(-1, 60, -2, 'minecraft:overworld')),
    ]);
    assert.equal(save.seed, '123');
    assert.equal(save.worldType, 'large_biomes');
    assert.deepEqual(save.spawn, {x: 5, y: 64, z: -7, dim: 'overworld'});
    // the host once (level.dat's copy), then the other player
    assert.deepEqual(save.players.map(p => [p.x, p.host]), [[1, true], [-1, false]]);
});

test('no level.dat: a message for the visitor', async () => {
    await assert.rejects(readSave([text('a/readme.txt', 'hi')]), /no level\.dat/);
});
