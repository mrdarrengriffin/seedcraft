// tools/schematic-test.mjs — checks for the Schematic viewer's file reader (demo/schematic.js).
//   node tools/schematic-test.mjs [out-dir]
// Writes small schematics with a tiny NBT writer (Sponge v2 and v3, Litematica with two regions, one of them with a
// negative size, and a structure file), reads them back and checks every block's position and state. With TOOLS_DIR set
// (the main checkout's tools/, with its reference worlds) it also reads a real 26.3 world's level.dat and region file. It
// reads a few of the game's own structure templates from Mojang's jar (demo/jar.js, Range requests) and checks them against
// a plain reading of the same NBT; nothing of Mojang's is written anywhere. With out-dir, the test files (and a 256³ one for
// the browser) are written there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {openFiles, openOne, materials, materialsCSV, canonicalKey, displayName, stacksText, SchematicError} from '../demo/schematic.js';
import {parseNBT, stateKeyOf} from '../demo/nbt.js';

let passed = 0;
const ok = async (name, fn) => { await fn(); passed++; console.log('ok  ' + name); };
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (OUT) fs.mkdirSync(OUT, {recursive: true});
const save = (name, bytes) => { if (OUT) fs.writeFileSync(path.join(OUT, name), bytes); };

// ---- a small NBT writer ---------------------------------------------------------------------------------------------------
const tag = (t, v, of) => ({t, v, of});
const N = {byte: v => tag(1, v), short: v => tag(2, v), int: v => tag(3, v), long: v => tag(4, BigInt(v)), float: v => tag(5, v), double: v => tag(6, v),
    bytes: v => tag(7, v), str: v => tag(8, v), list: (of, v) => tag(9, v, of), comp: v => tag(10, v), ints: v => tag(11, v), longs: v => tag(12, v)};
function writeNBT(root, rootName = '') {
    const parts = [], enc = new TextEncoder();
    const u8 = n => parts.push(Uint8Array.of(n & 255));
    const be = (n, size, f) => { const b = new Uint8Array(size), d = new DataView(b.buffer); d[f](0, n); parts.push(b); };
    const str = s => { const b = enc.encode(s); be(b.length, 2, 'setUint16'); parts.push(b); };
    const body = x => {
        switch (x.t) {
            case 1: u8(x.v); break; case 2: be(x.v, 2, 'setInt16'); break; case 3: be(x.v, 4, 'setInt32'); break; case 4: be(x.v, 8, 'setBigInt64'); break;
            case 5: be(x.v, 4, 'setFloat32'); break; case 6: be(x.v, 8, 'setFloat64'); break;
            case 7: be(x.v.length, 4, 'setInt32'); parts.push(Uint8Array.from(x.v)); break;
            case 8: str(x.v); break;
            case 9: u8(x.v.length ? x.of : 0); be(x.v.length, 4, 'setInt32'); x.v.forEach(body); break;
            case 10: for (const [k, c] of Object.entries(x.v)) { u8(c.t); str(k); body(c); } u8(0); break;
            case 11: be(x.v.length, 4, 'setInt32'); for (const n of x.v) be(n, 4, 'setInt32'); break;
            case 12: be(x.v.length, 4, 'setInt32'); for (const n of x.v) be(BigInt.asIntN(64, n), 8, 'setBigInt64'); break;
        }
    };
    u8(10); str(rootName); body(root);
    return new Uint8Array(Buffer.concat(parts));
}
const gz = b => new Uint8Array(zlib.gzipSync(b));
const fileOf = (name, bytes) => ({name, size: bytes.length, bytes: async () => bytes, slice: async (a, b) => bytes.subarray(a, b)});

// ---- the test build: a known block at known places, with enough states for multi-byte varints and 9-bit packing ------------
const W = 7, H = 5, L = 6;
const NOTE = ['harp', 'basedrum', 'snare', 'hat', 'bass', 'flute', 'bell', 'guitar', 'chime', 'xylophone', 'iron_xylophone', 'cow_bell', 'didgeridoo', 'bit', 'banjo', 'pling'];
const expected = new Array(W * H * L).fill('minecraft:air');
const at = (x, y, z) => x + W * (z + L * y);
for (let x = 0; x < W; x++) for (let z = 0; z < L; z++) expected[at(x, 0, z)] = (x + z) % 2 ? 'minecraft:stone' : 'minecraft:deepslate[axis=y]';
expected[at(6, 1, 5)] = 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]';
expected[at(0, 1, 0)] = 'minecraft:glass';
expected[at(3, 4, 2)] = 'minecraft:glowstone';
expected[at(1, 1, 4)] = 'minecraft:oak_door[facing=north,half=lower,hinge=left,open=false,powered=false]';
expected[at(1, 2, 4)] = 'minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]';
expected[at(5, 1, 1)] = 'minecraft:stone_slab[type=double,waterlogged=false]';
// many states (note blocks), so palettes pass 128 (two-byte varints) and 256 (9 bits)
let k = 0;
for (let y = 2; y < 4; y++) for (let z = 0; z < L; z++) for (let x = 2; x < W; x++) { expected[at(x, y, z)] = `minecraft:note_block[instrument=${NOTE[k % 16]},note=${(k * 7) % 25},powered=false]`; k++; }
// fill up with more distinct states until the palette is over 256
for (let x = 0; x < W; x++) for (let z = 0; z < L; z++) for (const y of [1]) if (expected[at(x, y, z)] === 'minecraft:air' && (x + z) % 3 === 0) expected[at(x, y, z)] = `minecraft:redstone_wire[east=side,north=none,power=${(x * 3 + z) % 16},south=up,west=none]`;
const keysUsed = [...new Set(expected)];
// pad the palettes with unused entries (as editors do) so the bit width really is over 8
const filler = Array.from({length: 300}, (_, i) => `minecraft:note_block[instrument=${NOTE[i % 16]},note=${i % 25},powered=true]`);
const paletteList = ['minecraft:air', ...keysUsed.filter(s => s !== 'minecraft:air'), ...filler];
const pIndex = new Map(paletteList.map((s, i) => [s, i]));
const shuffledProps = s => { const m = /^(.*)\[(.*)\]$/.exec(s); return m ? `${m[1].replace('minecraft:', '')}[${m[2].split(',').reverse().join(',')}]` : s; };   // unsorted, no namespace

function varints(vals) { const out = []; for (let v of vals) { do { let b = v & 127; v >>>= 7; if (v) b |= 128; out.push(b); } while (v); } return Uint8Array.from(out); }
const spongePalette = () => N.comp(Object.fromEntries(paletteList.map((s, i) => [i % 2 ? shuffledProps(s) : s, N.int(i)])));
function schemV2() {
    return gz(writeNBT(N.comp({Version: N.int(2), DataVersion: N.int(3955), Width: N.short(W), Height: N.short(H), Length: N.short(L),
        PaletteMax: N.int(paletteList.length), Palette: spongePalette(), BlockData: N.bytes(varints(expected.map(s => pIndex.get(s)))),
        Metadata: N.comp({Name: N.str('Test v2'), Author: N.str('tester'), Date: N.long(1767225600000)}), Offset: N.ints([1, 2, 3]), BlockEntities: N.list(10, [])}), 'Schematic'));
}
function schemV3() {
    return gz(writeNBT(N.comp({Schematic: N.comp({Version: N.int(3), DataVersion: N.int(4325), Width: N.short(W), Height: N.short(H), Length: N.short(L),
        Offset: N.ints([0, 0, 0]), Metadata: N.comp({Name: N.str('Test v3')}),
        Blocks: N.comp({Palette: spongePalette(), Data: N.bytes(varints(expected.map(s => pIndex.get(s)))), BlockEntities: N.list(10, [])})})})));
}
const entryOf = s => { const m = /^([^[]+)(?:\[(.*)\])?$/.exec(s), props = m[2] ? Object.fromEntries(m[2].split(',').map(kv => kv.split('='))) : null;
    return N.comp({Name: N.str(m[1]), ...(props ? {Properties: N.comp(Object.fromEntries(Object.entries(props).map(([a, b]) => [a, N.str(b)])))} : {})}); };
function packSpanning(vals, bits) {
    const longs = new BigInt64Array(Math.ceil(vals.length * bits / 64));
    vals.forEach((v, i) => { const p = i * bits, li = p >> 6, o = BigInt(p & 63); longs[li] = BigInt.asIntN(64, BigInt.asUintN(64, longs[li]) | (BigInt(v) << o) & 0xffffffffffffffffn);
        if ((p & 63) + bits > 64) longs[li + 1] = BigInt.asIntN(64, BigInt.asUintN(64, longs[li + 1]) | BigInt(v) >> BigInt(64 - (p & 63))); });
    return longs;
}
/** Two regions: x 0..3 at the origin (positive size), x 4..6 placed at x = 6 with size -3 (it grows towards -x). */
function litematic() {
    const region = (x0, x1, pos, size) => {
        const w = x1 - x0, vals = [];
        for (let y = 0; y < H; y++) for (let z = 0; z < L; z++) for (let x = 0; x < w; x++) vals.push(pIndex.get(expected[at(x0 + x, y, z)]));
        const bits = Math.max(2, 32 - Math.clz32(paletteList.length - 1));
        return N.comp({Position: N.comp({x: N.int(pos[0]), y: N.int(pos[1]), z: N.int(pos[2])}), Size: N.comp({x: N.int(size[0]), y: N.int(size[1]), z: N.int(size[2])}),
            BlockStatePalette: N.list(10, paletteList.map(entryOf)), BlockStates: N.longs(packSpanning(vals, bits)),
            TileEntities: N.list(10, []), Entities: N.list(10, []), PendingBlockTicks: N.list(10, [])});
    };
    return gz(writeNBT(N.comp({Version: N.int(6), MinecraftDataVersion: N.int(3955),
        Metadata: N.comp({Name: N.str('Test litematic'), Author: N.str('tester'), RegionCount: N.int(2), EnclosingSize: N.comp({x: N.int(W), y: N.int(H), z: N.int(L)}), TimeCreated: N.long(1767225600000)}),
        Regions: N.comp({Left: region(0, 4, [10, 64, 20], [4, H, L]), Right: region(4, 7, [16, 64, 20], [-3, H, L])})})));
}
function structureNBT() {
    const pal = [...new Set(expected.filter(s => s !== 'minecraft:air'))], blocks = [];
    expected.forEach((s, i) => { if (s === 'minecraft:air') return; const x = i % W, z = Math.floor(i / W) % L, y = Math.floor(i / (W * L)); blocks.push(N.comp({pos: N.list(3, [N.int(x), N.int(y), N.int(z)]), state: N.int(pal.indexOf(s))})); });
    return gz(writeNBT(N.comp({DataVersion: N.int(5023), size: N.list(3, [N.int(W), N.int(H), N.int(L)]), palette: N.list(10, pal.map(entryOf)), blocks: N.list(10, blocks), entities: N.list(10, [])})));
}
function check(vol, label) {
    assert.equal(vol.kind, 'blocks', label);
    assert.deepEqual(vol.size, [W, H, L], label + ' size');
    let n = 0;
    for (let y = 0; y < H; y++) for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        const got = vol.palette[vol.blocks[x + W * (z + L * y)]];
        assert.equal(got, canonicalKey(expected[at(x, y, z)]), `${label}: block at ${x},${y},${z}`); n++;
    }
    return n;
}

await ok('palette over 256 states (two-byte varints, 9-bit packing)', () => { assert.ok(paletteList.length > 256, String(paletteList.length)); });
for (const [name, make, label] of [['test-v2.schem', schemV2, 'Sponge v2'], ['test-v3.schem', schemV3, 'Sponge v3'], ['test.litematic', litematic, 'Litematica, two regions'], ['test.nbt', structureNBT, 'structure file']]) {
    const bytes = make(); save(name, bytes);
    await ok(`${label}: every block's position and state`, async () => { const vol = await openFiles([fileOf(name, bytes)]); check(vol, label); });
}
await ok('Sponge v2 metadata', async () => {
    const vol = await openOne('test-v2.schem', schemV2()), m = Object.fromEntries(vol.meta);
    assert.equal(vol.name, 'Test v2'); assert.equal(m.Author, 'tester'); assert.equal(m['Data version'], '3955 (1.21.1)'); assert.equal(m.Offset, '1, 2, 3'); assert.equal(m.Date, '2026-01-01');
});
await ok('Litematica regions', async () => {
    const vol = await openOne('test.litematic', litematic());
    assert.deepEqual(vol.regions.map(r => [r.name, r.min, r.size]), [['Left', [0, 0, 0], [4, H, L]], ['Right', [4, 0, 0], [3, H, L]]]);
});
await ok('uncompressed NBT works too', async () => { const vol = await openOne('raw.nbt', new Uint8Array(zlib.gunzipSync(structureNBT()))); check(vol, 'raw'); });
await ok('zip with one schematic inside', async () => {
    // a stored (method 0) zip, written by hand
    const data = schemV3(), name = new TextEncoder().encode('build/test.schem'), crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28);
    const cdOff = 30 + name.length + data.length, eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(46 + name.length, 12); eocd.writeUInt32LE(cdOff, 16);
    const zip = new Uint8Array(Buffer.concat([lh, name, data, cd, name, eocd]));
    check(await openFiles([fileOf('test.zip', zip)]), 'zip');
});
await ok('materials: doors and beds count once, double slabs twice; CSV', async () => {
    const vol = await openOne('test-v2.schem', schemV2()), list = materials(vol), m = Object.fromEntries(list.map(e => [e.name, e]));
    assert.equal(m['minecraft:oak_door'].count, 1); assert.equal(m['minecraft:oak_door'].blocks, 2);
    assert.equal(m['minecraft:stone_slab'].count, 2);
    assert.equal(m['minecraft:note_block'].count, 2 * L * (W - 2));
    assert.equal(list.reduce((s, e) => s + e.blocks, 0), expected.filter(s => s !== 'minecraft:air').length);
    const csv = materialsCSV(list);
    assert.ok(csv.startsWith('Block,ID,Count,Stacks of 64,Block spaces\r\n'));
    assert.ok(csv.includes('Oak door,minecraft:oak_door,1,0.02,2'));
    assert.equal(displayName('minecraft:oak_stairs[facing=east]'), 'Oak stairs'); assert.equal(stacksText(200), '3 stacks + 8'); assert.equal(stacksText(64), '1 stack');
});
await ok('friendly errors: empty, too big, not NBT, MCEdit', async () => {
    const rejects = async (bytes, re, name = 'x.schem') => { await assert.rejects(() => openOne(name, bytes), e => e instanceof SchematicError && re.test(e.message), String(re)); };
    await rejects(new Uint8Array(0), /empty/);
    await rejects(new TextEncoder().encode('hello there'), /isn't an NBT file/);
    await rejects(gz(new Uint8Array([10, 0, 0, 3])), /damaged/);
    await rejects(gz(writeNBT(N.comp({Version: N.int(2), Width: N.short(2000), Height: N.short(300), Length: N.short(2000), Palette: N.comp({}), BlockData: N.bytes([])}))), /million block spaces/);
    await rejects(gz(writeNBT(N.comp({Version: N.int(2), Width: N.short(10), Height: N.short(500), Length: N.short(10), Palette: N.comp({}), BlockData: N.bytes([])}))), /blocks tall/);
    await rejects(gz(writeNBT(N.comp({Width: N.short(2), Height: N.short(2), Length: N.short(2), Materials: N.str('Alpha'), Blocks: N.bytes([1, 1, 1, 1, 1, 1, 1, 1]), Data: N.bytes([0, 0, 0, 0, 0, 0, 0, 0])}))), /MCEdit/, 'old.schematic');
});

// ---- a 256³ test for the browser (a hollow sphere, a floor and a staircase), only when writing files --------------------
if (OUT) {
    const S = 256, vals = new Uint8Array(0), pal = ['minecraft:air', 'minecraft:stone_bricks', 'minecraft:oak_planks', 'minecraft:glass', 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]', 'minecraft:water[level=0]', 'minecraft:oak_leaves[distance=7,persistent=true,waterlogged=false]'];
    const data = new Uint8Array(S * S * S);
    for (let y = 0; y < S; y++) for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
        const d = Math.hypot(x - 127.5, y - 127.5, z - 127.5), i = x + S * (z + S * y);
        if (y === 0) data[i] = 2;
        else if (d < 120 && d > 117) data[i] = (x + y + z) % 37 === 0 ? 3 : y > 200 ? 6 : 1;
        else if (d <= 117 && y < 40) data[i] = 5;
        else if (x === 128 + Math.floor(y / 2) % 40 - 20 && z < 8) data[i] = 4;
    }
    void vals;
    save('big-256.schem', gz(writeNBT(N.comp({Schematic: N.comp({Version: N.int(3), DataVersion: N.int(4325), Width: N.short(S), Height: N.short(S), Length: N.short(S),
        Metadata: N.comp({Name: N.str('Big test sphere')}), Blocks: N.comp({Palette: N.comp(Object.fromEntries(pal.map((s, i) => [s, N.int(i)]))), Data: N.bytes(data)})})}))));
    await ok('256³ file reads back', async () => {
        const vol = await openOne('big-256.schem', new Uint8Array(fs.readFileSync(path.join(OUT, 'big-256.schem'))));
        assert.deepEqual(vol.size, [S, S, S]); assert.equal(vol.palette[vol.blocks[5 + S * 5]], 'minecraft:oak_planks');
    });
}

// ---- a real 26.3 world (the reference worlds in TOOLS_DIR) ------------------------------------------------------------------
const TOOLS = process.env.TOOLS_DIR;
const worldDir = TOOLS && path.join(TOOLS, 'server-20261130', 'world');
if (worldDir && fs.existsSync(path.join(worldDir, 'level.dat'))) {
    const real = rel => { const p = path.join(worldDir, rel), b = new Uint8Array(fs.readFileSync(p)); return fileOf('world/' + rel.replace(/\\/g, '/'), b); };
    await ok('26.3 level.dat alone: version, spawn; the seed is elsewhere', async () => {
        const r = await openFiles([real('level.dat')]);
        assert.equal(r.kind, 'level'); assert.equal(r.level.version, '26.3'); assert.equal(r.level.seed, null); assert.equal(r.level.gameMode, 'Survival');
        assert.equal(r.level.difficulty, 'Peaceful'); assert.ok(r.level.spawn?.length === 3); assert.deepEqual(r.level.dataPacks.enabled, ['vanilla']);
    });
    await ok('26.3 level.dat + data/minecraft/*.dat: seed 20261130 and game rules', async () => {
        const r = await openFiles([real('level.dat'), real('data/minecraft/world_gen_settings.dat'), real('data/minecraft/game_rules.dat')]);
        assert.equal(r.level.seed, '20261130'); assert.equal(r.level.seedWhere, 'world_gen_settings.dat');
        const rules = Object.fromEntries(r.level.gameRules);
        assert.equal(rules.mob_griefing, 'true'); assert.equal(rules.max_entity_cramming, '24'); assert.equal(rules.immediate_respawn, 'false');
    });
    await ok('26.3 region file: chunks around the spawn, checked block by block against tools/anvil.mjs', async () => {
        const {readChunk} = await import(path.join(TOOLS, 'anvil.mjs').replace(/^([A-Z]):/, 'file:///$1:'));
        const regionDir = path.join(worldDir, 'dimensions/minecraft/overworld/region');
        const r = await openFiles([real('level.dat'), real('data/minecraft/world_gen_settings.dat'), real('dimensions/minecraft/overworld/region/r.0.0.mca'),
            real('dimensions/minecraft/overworld/region/r.-1.0.mca'), real('dimensions/minecraft/overworld/region/r.0.-1.mca'), real('dimensions/minecraft/overworld/region/r.-1.-1.mca')]);
        assert.equal(r.kind, 'blocks'); assert.equal(r.level.seed, '20261130');
        const [W2, H2, L2] = r.size, [ox, oy, oz] = r.origin;
        let checked = 0;
        for (let n = 0; n < 4000; n++) {
            const x = (n * 7919) % W2, z = (n * 104729) % L2, y = (n * 31) % H2;
            const c = readChunk(regionDir, (ox + x) >> 4, (oz + z) >> 4); if (!c) continue;
            let want = c.blockAt(ox + x, oy + y, oz + z);
            if (/^minecraft:(air|cave_air|void_air)$/.test(want)) want = 'minecraft:air';
            assert.equal(r.palette[r.blocks[x + W2 * (z + L2 * y)]], canonicalKey(want), `block at ${ox + x},${oy + y},${oz + z}`);
            checked++;
        }
        assert.ok(checked > 3000, String(checked));
    });
} else console.log('--  skipped the 26.3 world checks (set TOOLS_DIR to the main checkout\'s tools/)');

// ---- the game's own structure templates, from Mojang's jar (read, checked, never written) -----------------------------------
if (!process.env.NO_NETWORK) {
    const {readJarFiles} = await import('../demo/jar.js');
    const {files} = await readJarFiles({version: '26.3', tag: 'schematic-test', match: /^data\/minecraft\/structure\/(igloo\/top|village\/plains\/houses\/plains_small_house_1|shipwreck\/with_mast)\.nbt$/});
    for (const [name, bytes] of files) {
        await ok(`game template ${name.slice(25)}: every listed block in place`, async () => {
            const vol = await openOne(name, bytes), raw = parseNBT(new Uint8Array(zlib.gunzipSync(bytes)));
            const pal = (raw.palette ?? raw.palettes[0]).map(stateKeyOf);   // nbt.js's own reading, as the Explorer's structures use
            const [w, , l] = vol.size;
            for (const b of raw.blocks) {
                let want = pal[b.state]; if (/^minecraft:(air|cave_air|void_air|structure_void)$/.test(want)) want = 'minecraft:air';
                assert.equal(vol.palette[vol.blocks[b.pos[0] + w * (b.pos[2] + l * b.pos[1])]], want);
            }
        });
    }
}
console.log(`\n${passed} passed`);
