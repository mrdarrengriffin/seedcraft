// X-ray (#134) is never available on a live server's world (the Server map, #8): the page flag (xrayAllowedOn) and the
// mesher's own lock (lockXray: once set, every mesh is made without x-ray, whatever a job asks). A tiny made-up block set:
// stone and diamond ore, each a plain cube. The 2D map's x-ray slice (world.js sliceChunk, xray-map.js) is held to the same lock.
import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore (plain ES module)
import {setAssets, meshChunk, sliceChunk, lockXray, xrayIsLocked, xrayAllowedOn, P, PH, LAYER, MINY} from '../demo/world.js';
// @ts-ignore (plain ES module)
import {parseSlice, sliceLink} from '../demo/xray-map.js';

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
    assert.equal(slice(MINY + 30, MINY + 40, ORES)[3], 0, 'over the ground: empty');
    lockXray();
    assert.equal(xrayIsLocked(), true);
    for (const x of [ORES, {mode: 'caves', blocks: [], key: 'caves'}]) assert.equal(slice(MINY + 8, MINY + 12, x), null, `${x.mode}: no slice once locked`);
    for (const x of [{mode: 'ores', blocks: [], key: 'ores'}, {mode: 'caves', blocks: [], key: 'caves'}, {mode: 'custom', blocks: ['diamond_ore'], key: 'custom:diamond_ore'}]) {
        const r = mesh(x);
        assert.deepEqual(r.opaque, off.opaque, `${x.mode}: the same mesh as without x-ray`);
        assert.equal(r.ghost, null);
    }
});
