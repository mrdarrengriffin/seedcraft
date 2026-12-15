// X-ray (#134) is never available on a live server's world (the Server map, #8): the page flag (xrayAllowedOn) and the
// mesher's own lock (lockXray: once set, every mesh is made without x-ray, whatever a job asks). A tiny made-up block set:
// stone and diamond ore, each a plain cube.
import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore (plain ES module)
import {setAssets, meshChunk, lockXray, xrayIsLocked, xrayAllowedOn, P, PH, LAYER, MINY} from '../demo/world.js';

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

test('mesher: x-ray uncovers the buried ore, until it is locked; then no job can turn it on', () => {
    setAssets(payload());
    const off = mesh(null), ores = mesh({mode: 'ores', blocks: [], key: 'ores'});
    assert.equal(xrayIsLocked(), false);
    assert.equal(ores.opaque.length / 3, 6, 'ores mode: only the ore, all six faces');
    assert.ok(ores.ghost && ores.ghost.length > 0, 'the stone as ghost faces');
    assert.ok(off.opaque.length / 3 > 6, 'without x-ray: the stone, the ore hidden inside it');
    lockXray();
    assert.equal(xrayIsLocked(), true);
    for (const x of [{mode: 'ores', blocks: [], key: 'ores'}, {mode: 'caves', blocks: [], key: 'caves'}, {mode: 'custom', blocks: ['diamond_ore'], key: 'custom:diamond_ore'}]) {
        const r = mesh(x);
        assert.deepEqual(r.opaque, off.opaque, `${x.mode}: the same mesh as without x-ray`);
        assert.equal(r.ghost, null);
    }
});
