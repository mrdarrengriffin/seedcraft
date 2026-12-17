// The 2D map's height layer (demo/height-map.js, #139): shading, contour lines and elevation colours from a tile's height grid.
// Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore: a plain ES module of the engine
import {heightPixels, contourStep} from '../demo/height-map.js';

const S = 64, HG = 9, NONE = [null, null, null, null], VOID = [1, 2, 3];
const grid = (f: (i: number, j: number) => number) => Float32Array.from({length: HG * HG}, (_, p) => f(p % HG, Math.floor(p / HG)));
const base = () => new Uint8ClampedArray(S * S * 4).fill(100);
const pixel = (px: Uint8ClampedArray, i: number, j: number) => [...px.slice((j * S + i) * 4, (j * S + i) * 4 + 3)];

test('flat ground: shading and contours leave the biome colours as they are', () => {
    const flat = grid(() => 90);
    for (const mode of ['shade', 'contours']) {
        const px = heightPixels(mode, base(), flat, HG, S, 4, 'overworld', 63, NONE, VOID);
        for (let p = 0; p < S * S; p++) assert.deepEqual(pixel(px, p % S, Math.floor(p / S)), [100, 100, 100], `${mode} at ${p}`);
    }
});

test('shading: a slope facing the north-west is lighter, one facing away darker', () => {
    const west = heightPixels('shade', base(), grid(i => 200 - i * 10), HG, S, 4, 'overworld', 63, NONE, VOID);   // falls to the east: faces east
    const east = heightPixels('shade', base(), grid(i => 70 + i * 10), HG, S, 4, 'overworld', 63, NONE, VOID);    // rises to the east: faces west
    assert.ok(pixel(west, 30, 30)[0] < 100);
    assert.ok(pixel(east, 30, 30)[0] > 100);
});

test('contours: lines where the height crosses a step, crisp (each pixel all or nothing)', () => {
    const px = heightPixels('contours', base(), grid(i => 70 + i * 4), HG, S, 4, 'overworld', 63, NONE, VOID);   // 0.5 blocks a pixel
    const row = Array.from({length: S}, (_, i) => pixel(px, i, 10)[0]);
    const lines = row.map((v, i) => v < 100 ? i : -1).filter(i => i >= 0);
    // heights 70 → 102 along the row: steps of 8 at 72, 80, 88, 96 (the pixel before each crossing)
    assert.deepEqual(lines, [3, 19, 35, 51]);
    assert.ok(row.every(v => v === 100 || v < 80), 'no half-tones');
    assert.ok(row[51] < row[3] && row[3] === row[19], 'every 4th line (96, a multiple of 32) stronger');
});

test('elevation: blue under the sea, land colours above, the End\'s void in its own colour', () => {
    const px = heightPixels('elevation', base(), grid(i => i < 4 ? 30 : 100), HG, S, 4, 'overworld', 63, NONE, VOID);
    const sea = pixel(px, 2, 2), land = pixel(px, 60, 2);
    assert.ok(sea[2] > sea[0] && sea[2] > sea[1], 'water is blue');
    assert.ok(land[1] > land[2], 'lowland is green');
    const end = heightPixels('elevation', base(), grid(() => -64), HG, S, 16, 'end', -1000, NONE, VOID);
    assert.deepEqual(pixel(end, 5, 5), VOID);
});

test('contour step widens as the map zooms out', () => {
    assert.deepEqual([4, 16, 64, 256, 4096].map(contourStep), [8, 16, 32, 64, 64]);
});
