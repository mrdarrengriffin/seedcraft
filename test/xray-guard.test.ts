// X-ray (#134) is never available on a live server's world (the Server map, #8): the page flag (xrayAllowedOn) and the
// mesher's own lock (lockXray: once set, every mesh is made without x-ray, whatever a job asks). A tiny made-up block set:
// stone and diamond ore, each a plain cube. The 2D map's x-ray slice (world.js sliceChunk, xray-map.js) is held to the same lock.
import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore (plain ES module)
import {setAssets, meshChunk, sliceChunk, sliceColumns, lockXray, xrayIsLocked, xrayAllowedOn, P, PH, LAYER, MINY} from '../demo/world.js';
// @ts-ignore (plain ES module)
import {parseSlice, sliceLink, renderSlice, SLICE_SKY, SLICE_CAVE, SLICE_DIM} from '../demo/xray-map.js';

function payload() {
    const cube = 6;   // one quad per face, culled by the neighbour on that side
    return {
        N: 3, keys: ['minecraft:air', 'minecraft:stone', 'minecraft:diamond_ore'], blockNames: ['minecraft:air', 'minecraft:stone', 'minecraft:diamond_ore'],
        stateBlock: Uint16Array.from([0, 1, 2]), stateFlags: Uint8Array.from([0, 1, 1]), stateEmit: new Uint8Array(3),
        stateQuadStart: new Uint32Array(3), stateQuadCount: new Uint16Array(3), stateFluid: new Uint8Array(3), stateAmount: new Uint8Array(3), fluidQ0: new Uint32Array(3),
        stateSlot0: Uint32Array.from([0, 0, 1]), stateSlotN: Uint8Array.from([0, 1, 1]), stateOffset: new Uint8Array(3),
        slotOpt0: Uint32Array.from([0, 0]), slotOptN: Uint8Array.from([1, 1]), slotTotal: Uint16Array.from([1, 1]),
        optQ0: Uint32Array.from([0]), optQN: Uint16Array.from([cube]), optW: Uint16Array.from([1]),
        quadCull: Int8Array.from([0, 1, 2, 3, 4, 5]), quadDir: Int8Array.from([0, 1, 2, 3, 4, 5]), quadInfo: new Uint8Array(cube).fill(1 | 4 | 16),
        quadAO: new Uint8Array(cube), quadCodes: Uint32Array.from([0, 1, 2, 3, 4, 5]),
        terrain: {structureVoid: 0}, templates: {},
        stateTopColor: Uint8Array.from([0, 0, 0, 125, 125, 125, 120, 130, 130]), stateTopTint: new Uint8Array(3), tintTable: new Uint8Array(4 * 16), tintW: 16,
    };
}
// a 16 x 16 chunk of stone 21 blocks deep, one diamond ore buried in the middle
function chunk() {
    const vol = new Uint16Array(LAYER * PH), maxY = MINY + 20;
    for (let l = 1; l <= 21; l++) vol.fill(1, LAYER * l, LAYER * (l + 1));
    vol[8 + P * (8 + P * (10 + 1))] = 2;
    return {vol, maxY, biomes: new Uint8Array(400)};
}
const mesh = (xray: unknown) => { const {vol, maxY, biomes} = chunk(); return meshChunk(vol, maxY, biomes, 0, 0, null, 0, false, null, xray); };

test('pages: x-ray is offered on the Explorer, never on the Server map or a page that turns it off', () => {
    assert.equal(xrayAllowedOn({body: {dataset: {}}}), true);
    assert.equal(xrayAllowedOn({body: {dataset: {app: 'explorer'}}}), true);
    assert.equal(xrayAllowedOn({body: {dataset: {app: 'server-map'}}}), false);
    assert.equal(xrayAllowedOn({body: {dataset: {xray: 'off'}}}), false);
    assert.equal(xrayAllowedOn({body: {dataset: {app: 'server-map-embed'}}}), false, 'any server page');
    assert.equal(xrayAllowedOn({body: {dataset: {app: 'server'}}}), false);
    assert.equal(xrayAllowedOn({body: {dataset: {app: 'serverless-demo'}}}), true, '(only "server" itself and its variants)');
});

// The 3D slice (#134): a band mesh has only the layers y0..y1, and the blocks the cut goes through show their faces there.
// Before the lock; the lock is checked at the end of the file (it can't be undone).
test('3D slice: only the band, its cut faces capped', () => {
    setAssets(payload());
    const STONE = {mode: 'custom', blocks: ['stone'], key: 'custom:stone'}, b0 = MINY + 4, b1 = MINY + 7;
    const whole = mesh(STONE), band = mesh({...STONE, band: [b0, b1]});
    const ys = (r: {opaque: Uint32Array}) => { const out = new Set<number>(); for (let k = 0; k < r.opaque.length; k += 3) out.add(((r.opaque[k] >> 8) & 255) + MINY); return out; };
    assert.ok([...ys(band)].every(y => y >= b0 && y <= b1), 'nothing outside the band');
    // 4 layers of 16 x 16 stone: a top and bottom cap of 256 faces each, and 4 sides of 16 x 4
    assert.equal(band.opaque.length / 3, 256 * 2 + 4 * 16 * 4, 'the slab, closed: its cut faces drawn');
    // without the band, the same layers have no top or bottom faces (buried): what the GPU clip alone shows while dragging
    let inWhole = 0; for (let k = 0; k < whole.opaque.length; k += 3) { const y = ((whole.opaque[k] >> 8) & 255) + MINY; if (y >= b0 && y <= b1) inWhole++; }
    assert.equal(inWhole, 4 * 16 * 4, 'the whole mesh: only the chunk sides in those layers (hollow when clipped)');
    // ores mode: the ore at MINY + 10 is outside a band below it, inside one round it
    assert.equal(mesh({...ORES, band: [b0, b1]}).opaque.length, 0);
    assert.equal(mesh({...ORES, band: [MINY + 9, MINY + 11]}).opaque.length / 3, 6);
});

// the same chunk as final-chunk ids (y from MINY, 256 a layer), for the 2D slice
function finalIds() {
    const L = 21, ids = new Uint16Array(L * 256).fill(1);
    ids[10 * 256 + 8 * 16 + 8] = 2;   // the diamond ore at MINY + 10, column (8, 8)
    return {ids, L, colBiome: new Uint8Array(256)};
}
const slice = (y0: number, y1: number, xray: unknown) => { const {ids, L, colBiome} = finalIds(); return sliceChunk(ids, L, colBiome, y0, y1, xray); };
const ORES = {mode: 'ores', blocks: [], key: 'ores'};

test('2D slice: the heights in the link, kept inside the dimension and at most 64 blocks deep', () => {
    assert.deepEqual(parseSlice('-63..-56'), [-63, -56]);
    assert.deepEqual(parseSlice('-56..-63'), [-63, -56]);
    assert.deepEqual(parseSlice('-59'), [-59, -59]);
    assert.deepEqual(parseSlice('-200..500'), [256, 319]);
    assert.deepEqual(parseSlice('200', 'nether'), [127, 127]);
    assert.deepEqual(parseSlice('rubbish'), [-63, -56]);
    assert.equal(sliceLink([-63, -56]), '-63..-56');
    assert.equal(sliceLink([12, 12]), '12');
});

// The page cuts every slice from a chunk's columns (runs of cells, xray-map.js renderSlice). Checked against cutting the
// blocks cell by cell (as the first version did) for every height range, in a made-up chunk with caves, ores and sky.
test('2D slice: cutting from the columns matches cutting the blocks cell by cell, at every height', () => {
    setAssets(payload());
    const L = 40, ids = new Uint16Array(L * 256);
    let r = 12345; const rnd = () => (r = (Math.imul(r, 1103515245) + 12345) >>> 0) / 2 ** 32;
    for (let i = 0; i < 256; i++) {
        const h = 20 + Math.floor(rnd() * 18);   // the ground's top layer
        for (let l = 0; l <= h; l++) ids[l * 256 + i] = rnd() < 0.08 ? 2 : rnd() < 0.15 ? 0 : 1;   // ore, cave air, stone
    }
    const colour = (s: number) => s === 2 ? [92, 232, 240] : [125, 125, 125];   // (the payload's stone; diamond's own colour)
    function cellByCell(y0: number, y1: number, caves: boolean) {
        const out = new Uint8ClampedArray(1024), span = Math.max(1, y1 - y0), shade = (y: number) => Math.max(0.55, 1 - 0.4 * (y1 - y) / span);
        const at = (y: number, i: number) => { const l = y - MINY; return l >= 0 && l < L ? ids[l * 256 + i] : 0; };
        const shown = (s: number) => caves ? false : s === 2, open = (s: number) => s === 0;
        for (let i = 0; i < 256; i++) {
            let top = MINY - 1; for (let l = L - 1; l >= 0; l--) if (ids[l * 256 + i]) { top = l + MINY; break; }
            let c: number[] | null = null, k = 1, back = -1;
            for (let y = y1; y >= y0; y--) {
                const s = at(y, i);
                if (open(s)) {
                    if (y >= top) continue;
                    if (!caves) { if (back < 0) back = 0; continue; }
                    let f = 0, fy = y; while (fy > MINY && !(f = at(--fy, i))) { /* the floor */ }
                    c = f ? colour(f) : SLICE_CAVE; k = f ? shade(Math.max(fy, y0 - 6)) : 1; break;
                }
                if (shown(s)) { c = colour(s); k = shade(y); break; }
                if (back < 0) back = s;
            }
            if (!c) { if (back > 0) { c = colour(back); k = SLICE_DIM; } else if (back === 0) c = SLICE_CAVE; else c = SLICE_SKY; }
            out.set([c[0] * k, c[1] * k, c[2] * k, 255], i * 4);
        }
        return out;
    }
    for (const mode of ['ores', 'caves']) {
        const cols = sliceColumns(ids, L, new Uint8Array(256), {mode, blocks: [], key: mode});
        for (let y1 = MINY; y1 < MINY + L + 3; y1++) for (const depth of [1, 4, 8, 16]) {
            const y0 = Math.max(MINY, y1 - depth + 1);
            assert.deepEqual([...renderSlice(cols, y0, y1, mode === 'caves')], [...cellByCell(y0, y1, mode === 'caves')], `${mode} ${y0}..${y1}`);
        }
    }
});

test('mesher: x-ray uncovers the buried ore, until it is locked; then no job can turn it on', () => {
    setAssets(payload());
    const off = mesh(null), ores = mesh({mode: 'ores', blocks: [], key: 'ores'});
    assert.equal(xrayIsLocked(), false);
    assert.equal(ores.opaque.length / 3, 6, 'ores mode: only the ore, all six faces');
    assert.ok(ores.ghost && ores.ghost.length > 0, 'the stone as ghost faces');
    assert.ok(off.opaque.length / 3 > 6, 'without x-ray: the stone, the ore hidden inside it');
    // the 2D slice through the ore's level: the ore bright, the stone round it dim, open air above the ground left empty
    const cut = slice(MINY + 8, MINY + 12, ORES), ore = (8 * 16 + 8) * 4, rock = 0;
    assert.ok(cut, 'a slice before the lock');
    assert.ok(cut[ore + 1] > 150 && cut[ore + 2] > 150 && cut[ore + 3] === 255, 'the ore, bright (diamond blue)');
    assert.ok(cut[rock] < 60 && cut[rock + 3] === 255, 'the stone, dim');
    assert.deepEqual([...slice(MINY + 30, MINY + 40, ORES).subarray(0, 4)], [...SLICE_SKY, 255], 'over the ground: the open sky');
    lockXray();
    assert.equal(xrayIsLocked(), true);
    for (const x of [ORES, {mode: 'caves', blocks: [], key: 'caves'}]) assert.equal(slice(MINY + 8, MINY + 12, x), null, `${x.mode}: no slice once locked`);
    for (const x of [{mode: 'ores', blocks: [], key: 'ores'}, {mode: 'caves', blocks: [], key: 'caves'}, {mode: 'custom', blocks: ['diamond_ore'], key: 'custom:diamond_ore'},
        {mode: 'ores', blocks: [], key: 'ores', band: [MINY + 9, MINY + 11]}, {mode: 'custom', blocks: ['stone'], key: 'custom:stone', band: [MINY + 4, MINY + 7]}]) {   // (the 3D slice too)
        const r = mesh(x);
        assert.deepEqual(r.opaque, off.opaque, `${x.mode}: the same mesh as without x-ray`);
        assert.equal(r.ghost, null);
    }
});
