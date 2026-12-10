// The 3D skin viewer's boxes are textured as the game's model cubes are (ModelPart.Cube): each face's corners take the
// texture's corners the game's way. Issue #62: the bottom face was laid like the top seen from below, so it showed flipped
// front to back. Model space here: y up, the wearer faces +z, their right is -x.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {box} from '../src/lib/skin3d.ts';

// a 8×8×8 box at the head's texture position on a 64×64 skin
const W = 64, U = 0, V = 0, S = 8;
const faces = (mirror = false) => {
    const t = box([-4, 24, -4], [4, 32, 4], U, V, S, S, S, W, W, 0, mirror);
    const out: {p: number[]; uv: number[]}[][] = [];
    for (let f = 0; f < 6; f++) {
        const tri = t.slice(f * 36, f * 36 + 36), pts: {p: number[]; uv: number[]}[] = [];
        // (rounded: each face's texture rectangle is pulled in by a hundredth of a pixel at its edges)
        for (let i = 0; i < 6; i++) pts.push({p: tri.slice(i * 6, i * 6 + 3), uv: tri.slice(i * 6 + 3, i * 6 + 5).map(x => Math.round(x * W))});
        out.push(pts);
    }
    return out;   // front, back, right, left, top, bottom
};
/** The texture position at a face's corner. */
const at = (face: {p: number[]; uv: number[]}[], x: number, y: number, z: number) =>
    face.find(c => c.p[0] === x && c.p[1] === y && c.p[2] === z)!.uv;

test('the top face: its texture\'s top row at the back, left at the wearer\'s right (-x)', () => {
    const top = faces()[4];
    assert.deepEqual(at(top, -4, 32, -4), [S, 0]);        // back right: the region's top left (u + d, v)
    assert.deepEqual(at(top, 4, 32, -4), [2 * S, 0]);     // back left
    assert.deepEqual(at(top, -4, 32, 4), [S, S]);         // front right: the region's bottom row
});

test('the bottom face is laid the game\'s way: its texture\'s top row at the back (#62)', () => {
    const bottom = faces()[5];
    // the bottom region is (u + d + w, v), w × d; the game puts its v0 row at the back and v1 at the front
    assert.deepEqual(at(bottom, -4, 24, -4), [2 * S, 0]);       // back right: top left of the region
    assert.deepEqual(at(bottom, 4, 24, -4), [3 * S, 0]);        // back left: top right
    assert.deepEqual(at(bottom, -4, 24, 4), [2 * S, S]);        // front right: bottom left
    assert.deepEqual(at(bottom, 4, 24, 4), [3 * S, S]);         // front left: bottom right
});

test('a mirrored box flips the bottom left to right, as the game mirrors a part', () => {
    const bottom = faces(true)[5];
    assert.deepEqual(at(bottom, -4, 24, -4), [3 * S, 0]);
    assert.deepEqual(at(bottom, 4, 24, 4), [2 * S, S]);
});

// Loading a skin as the game does (SkinTextureDownloader): the inner layer made opaque, an old 64×32 skin converted.
import {convertLegacySkin, opaqueInnerLayer} from '../src/lib/skin3d.ts';
const px = (w: number, h: number, f: (x: number, y: number) => [number, number, number, number]) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4);
    return d;
};
const get = (d: Uint8ClampedArray, x: number, y: number) => [...d.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];

test('the inner layer is made opaque, keeping each pixel\'s colour; the second layer is left alone', () => {
    const d = opaqueInnerLayer(px(64, 64, (x, y) => [x, y, 7, 0]));
    assert.deepEqual(get(d, 3, 2), [3, 2, 7, 255]);      // head's unused corner (0,0)-(8,8)
    assert.deepEqual(get(d, 60, 20), [60, 20, 7, 255]);  // beside the right arm (in the game's area 0,16 - 64,32)
    assert.deepEqual(get(d, 20, 50), [20, 50, 7, 255]);  // left leg
    assert.deepEqual(get(d, 40, 5), [40, 5, 7, 0]);      // hat
    assert.deepEqual(get(d, 20, 36), [20, 36, 7, 0]);    // jacket
    assert.deepEqual(get(d, 4, 52), [4, 52, 7, 0]);      // left trouser leg
});

test('an old 64×32 skin: the right arm and leg are copied mirrored to the left, the bottom half is otherwise empty', () => {
    const d = convertLegacySkin(px(64, 32, (x, y) => [x, y, 1, y < 16 && x >= 32 ? 0 : 255]));
    assert.deepEqual(get(d, 20, 52), [7, 20, 1, 255]);   // left leg front's left column = right leg front's right column
    assert.deepEqual(get(d, 16, 52), [11, 20, 1, 255]);  // left leg's outer side = right leg's inner side, mirrored
    assert.deepEqual(get(d, 36, 48), [47, 16, 1, 255]);  // left arm top
    assert.deepEqual(get(d, 44, 63), [55, 31, 1, 255]);  // left arm back
    assert.deepEqual(get(d, 4, 40), [0, 0, 0, 0]);       // the second layer of the body and legs: empty
    assert.deepEqual(get(d, 40, 8), [40, 8, 1, 0]);      // the hat is kept (it has transparent pixels)
});

test('the "Notch hack": an old skin solid all over x 32-63, y 0-31 has no hat, keeping the colours', () => {
    const d = convertLegacySkin(px(64, 32, (x, y) => [x, y, 1, 255]));
    assert.deepEqual(get(d, 40, 8), [40, 8, 1, 0]);
    assert.deepEqual(get(d, 60, 20), [60, 20, 1, 0]);    // the whole area (the viewer then makes the arm opaque again)
    assert.deepEqual(get(d, 8, 8), [8, 8, 1, 255]);
    // one half-transparent pixel beside the arm (in the area, but outside the hat) is enough to keep the hat
    const k = convertLegacySkin(px(64, 32, (x, y) => [x, y, 1, x === 60 && y === 20 ? 100 : 255]));
    assert.deepEqual(get(k, 40, 8), [40, 8, 1, 255]);
});
