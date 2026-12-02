// node tools/vtest/slime-test.mjs
// demo/slime.js against the game's own slime chunk test: slime-vectors.json holds what WorldgenRandom.seedSlimeChunk(x, z,
// seed, 987234911L).nextInt(10) == 0 answers in the 26.3 server jar (run on a JDK: an 80×80-chunk grid round the origin and a
// few 4×4 blocks far out, where the int products wrap, for 8 seeds including 0, -1 and the long's extremes). Both the fast
// 48-bit path and the BigInt reference are checked. To regenerate: a class calling that method with the server jar on the
// classpath, printing '1'/'0' per chunk row by row.
import fs from 'node:fs';
import {slimeChecker, isSlimeChunkBig} from '../../demo/slime.js';

const V = JSON.parse(fs.readFileSync(new URL('./slime-vectors.json', import.meta.url), 'utf8'));
const bitsOf = h => [...h].map(c => parseInt(c, 16).toString(2).padStart(4, '0')).join('');
let ok = 0, bad = 0, slimes = 0;
for (const {seed, grid, far} of V.seeds) {
    const want = bitsOf(grid), f = slimeChecker(seed);
    const {x0, z0, w, h} = V.grid;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const e = want[j * w + i] === '1', a = f(x0 + i, z0 + j), b = isSlimeChunkBig(seed, x0 + i, z0 + j);
        if (a === e && b === e) ok++; else { bad++; if (bad < 10) console.log('DIFF seed', seed, 'chunk', x0 + i, z0 + j, 'game', e, 'fast', a, 'big', b); }
        slimes += e;
    }
    let k = 0;
    for (const [fx, fz] of V.far) for (let dz = 0; dz < 4; dz++) for (let dx = 0; dx < 4; dx++) {
        const e = far[k++] === '1', a = f(fx + dx, fz + dz), b = isSlimeChunkBig(seed, fx + dx, fz + dz);
        if (a === e && b === e) ok++; else { bad++; if (bad < 10) console.log('DIFF seed', seed, 'chunk', fx + dx, fz + dz, 'game', e, 'fast', a, 'big', b); }
    }
}
console.log(`slime chunks: ${ok} of ${ok + bad} chunks match the game (${slimes} slime chunks in the grids, ${(100 * slimes / (V.seeds.length * V.grid.w * V.grid.h)).toFixed(1)}%)`);
process.exitCode = bad ? 1 : 0;
