// Reading a save's own chunks for "Show my world's blocks" (demo/save-blocks.js, demo/schematic.js chunk decoding), on a
// small region file made here. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {regionFileOf} from '../demo/save.js';
import {SaveBlocks, NONE, WAIT, SAVED} from '../demo/save-blocks.js';
import {chunkNBT, chunkSections, chunkStatus, lz4Stream} from '../demo/schematic.js';

// ---- a little NBT writer (uncompressed): strings, ints, compounds, lists and long arrays ----------------------------------
type V = any;
const longs = (a: bigint[]) => ({longs: a}), list = (t: number, a: V[]) => ({list: t, a});
const tagOf = (v: V) => typeof v === 'string' ? 8 : typeof v === 'number' ? 3 : v.longs ? 12 : v.list !== undefined ? 9 : 10;
function nbt(root: Record<string, V>): Uint8Array {
    const out: number[] = [], dv = new DataView(new ArrayBuffer(8));
    const u8 = (n: number) => out.push(n & 255), i16 = (n: number) => { u8(n >> 8); u8(n); }, i32 = (n: number) => { dv.setInt32(0, n); for (let i = 0; i < 4; i++) u8(dv.getUint8(i)); };
    const str = (s: string) => { const b = new TextEncoder().encode(s); i16(b.length); b.forEach(u8); };
    const body = (t: number, v: V) => {
        if (t === 8) str(v);
        else if (t === 3) i32(v);
        else if (t === 12) { i32(v.longs.length); for (const l of v.longs) { dv.setBigInt64(0, l); for (let i = 0; i < 8; i++) u8(dv.getUint8(i)); } }
        else if (t === 9) { u8(v.list); i32(v.a.length); for (const e of v.a) body(v.list, e); }
        else { for (const [k, e] of Object.entries(v)) { const tt = tagOf(e); u8(tt); str(k); body(tt, e); } u8(0); }
    };
    u8(10); str(''); body(10, root);
    return Uint8Array.from(out);
}
// a 26.x chunk: one section at y 64..79 of stone with a glass block at its corner (x 0, y 64, z 0), plains and a river quart
function chunk(status: string) {
    const data = new Array(256).fill(0n); data[0] = 1n;   // 4 bits an entry: entry 0 (x 0, y 0, z 0) is palette entry 1
    return nbt({DataVersion: 4700, Status: status, xPos: 0, zPos: 0, yPos: -4, sections: list(10, [
        {Y: 4, block_states: {palette: list(8, ['minecraft:stone', 'minecraft:glass']), data: longs(data)},
            biomes: {palette: list(8, ['minecraft:plains', 'minecraft:river']), data: longs([2n])}},   // 1 bit an entry: quart 1 is river
    ])});
}
/** A region file with chunks at local (0, 0) (full, zlib) and (1, 0) (not finished). */
function region() {
    const parts = [chunk('minecraft:full'), chunk('minecraft:features')].map(b => deflateSync(b));
    const sectors = parts.map(p => Math.ceil((p.length + 5) / 4096));
    const out = new Uint8Array(8192 + sectors.reduce((a, b) => a + b, 0) * 4096);
    let at = 2;
    parts.forEach((p, i) => {
        out.set([at >> 16, at >> 8 & 255, at & 255, sectors[i]], i * 4);
        new DataView(out.buffer).setUint32(at * 4096, p.length + 1); out[at * 4096 + 4] = 2; out.set(p, at * 4096 + 5);
        at += sectors[i];
    });
    return out;
}

test('region and chunk files of every layout, and which dimension they belong to', () => {
    assert.deepEqual(regionFileOf('My World/region/r.-1.2.mca'), {root: 'My World/', dim: 'overworld', kind: 'r', x: -1, z: 2});
    assert.deepEqual(regionFileOf('w/DIM-1/region/r.0.0.mca'), {root: 'w/', dim: 'nether', kind: 'r', x: 0, z: 0});
    assert.deepEqual(regionFileOf('srv/world/dimensions/minecraft/the_end/region/r.0.-1.mca'), {root: 'srv/world/', dim: 'end', kind: 'r', x: 0, z: -1});
    assert.deepEqual(regionFileOf('w/region/c.5.-7.mcc'), {root: 'w/', dim: 'overworld', kind: 'c', x: 5, z: -7});
    assert.equal(regionFileOf('w/entities/r.0.0.mca'), null);
    assert.equal(regionFileOf('w/region/r.0.0.mcc'), null);
});

test('a region file is read lazily: its header, then only the chunks asked for; unfinished chunks stay generated', async () => {
    const bytes = region(), reads: [number, number][] = [];
    const sb = new SaveBlocks([{root: 'w/', dim: 'overworld', kind: 'r', x: 0, z: 0, name: 'w/region/r.0.0.mca', size: bytes.length,
        slice: async (a: number, b: number) => { reads.push([a, b]); return bytes.slice(a, b); }}], 'w/');
    const settle = () => new Promise(r => setTimeout(r, 10));
    assert.equal(sb.has('overworld'), true); assert.equal(sb.has('nether'), false);
    assert.equal(sb.state('overworld', 40, 0), NONE);             // no region file there
    assert.equal(sb.state('overworld', 0, 0), WAIT); await settle();
    assert.deepEqual(reads, [[0, 8192]]);                          // the header only
    assert.equal(sb.state('overworld', 5, 5), NONE);              // not in the region file
    assert.equal(sb.state('overworld', 0, 0), WAIT); await settle();
    assert.equal(reads.length, 2);                                 // and then that chunk's sectors
    assert.equal(sb.state('overworld', 0, 0), SAVED);
    const p = sb.payload('overworld', 0, 0)!;
    assert.equal(p.comp, 2);
    const n = await chunkNBT(p.comp, p.body), secs = chunkSections(n);
    assert.equal(chunkStatus(n), 'full');
    assert.equal(chunkStatus({status: 'minecraft:full'}), 'full');   // 26.x writes it in lower case
    assert.equal(secs.length, 1); assert.equal(secs[0].y0, 64);
    assert.deepEqual(secs[0].keys, ['minecraft:stone', 'minecraft:glass']);
    assert.equal(secs[0].idx[0], 1); assert.equal(secs[0].idx[1], 0); assert.equal(secs[0].idx[4095], 0);
    assert.deepEqual(secs[0].bio.keys, ['minecraft:plains', 'minecraft:river']);
    assert.equal(secs[0].bio.full, false); assert.equal(secs[0].bio.idx[0], 0); assert.equal(secs[0].bio.idx[1], 1);
    // a worker's answer: finished chunks are shown, the others go back to the generator
    sb.result('overworld', 0, 0, true); sb.result('overworld', 1, 0, false);
    assert.equal(sb.full('overworld', 0, 0), true); assert.equal(sb.state('overworld', 1, 0), NONE); assert.equal(sb.shown('overworld'), 1);
    // the unfinished one, decoded, says so
    sb.state('overworld', 1, 0);
    const other = new SaveBlocks([{root: 'w/', dim: 'overworld', kind: 'r', x: 0, z: 0, name: 'r', size: bytes.length, slice: async (a: number, b: number) => bytes.slice(a, b)}], 'w/');
    other.state('overworld', 1, 0); await settle(); other.state('overworld', 1, 0); await settle();
    const q = other.payload('overworld', 1, 0)!;
    assert.equal(chunkStatus(await chunkNBT(q.comp, q.body)), 'features');
});

test('LZ4-compressed chunks (region-file-compression=lz4) unpack', async () => {
    // "abcabcabcabcX": literals "abc", a 9-byte match 3 back, then the last literal; then a stored block "YZ" and the end block
    const block = Uint8Array.from([0x35, 0x61, 0x62, 0x63, 3, 0, 0x10, 0x58]);
    const head = (method: number, c: number, o: number) => { const h = new Uint8Array(21); h.set(new TextEncoder().encode('LZ4Block')); h[8] = method; new DataView(h.buffer).setUint32(9, c, true); new DataView(h.buffer).setUint32(13, o, true); return h; };
    const stream = Uint8Array.from([...head(0x20, block.length, 13), ...block, ...head(0x10, 2, 2), 0x59, 0x5a, ...head(0x10, 0, 0)]);
    assert.equal(new TextDecoder().decode(lz4Stream(stream)), 'abcabcabcabcXYZ');
    // a whole chunk as stored blocks
    const raw = chunk('minecraft:full');
    const n = await chunkNBT(4, Uint8Array.from([...head(0x10, raw.length, raw.length), ...raw, ...head(0x10, 0, 0)]));
    assert.equal(chunkStatus(n), 'full');
});
