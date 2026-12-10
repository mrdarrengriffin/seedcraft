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
