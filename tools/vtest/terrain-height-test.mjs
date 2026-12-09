// node tools/vtest/terrain-height-test.mjs [seed] [world] [step]
// The Seed finder's height steps (demo/my-seed-ops.js heightsJob: the top solid block of the generator's noise column, the
// game's OCEAN_FLOOR_WG heightmap − 1, and whether water lies on it) against a server world with carvers, features and
// structures stripped (refgen-stripped.mjs: `server-<seed>-stripped`, chunks −8..7), where the terrain is the noise fill and
// the surface rules only: every `step`-th column (default 2) of the 256 × 256 blocks, its highest block that isn't air or a
// fluid, and whether water is above it.
import {readChunk} from '../anvil.mjs';
import {regionPath} from './tools-dir.mjs';
import {gameFiles} from './my-seed-engine.mjs';
import {packWorldgen, packLoader} from '../../demo/exact.js';
import {createChunkGenerator} from '../../demo/vanilla/chunkgen.js';
import {heightsJob} from '../../demo/my-seed-ops.js';

const seed = process.argv[2] ?? '20261130', world = process.argv[3] ?? 'stripped', step = +(process.argv[4] ?? 2);
const dir = regionPath(`server-${seed}-${world}`), cg = createChunkGenerator(seed, packLoader(packWorldgen(gameFiles())));
const FLUID = /^minecraft:(water|lava|bubble_column)$/, AIR = /^minecraft:(air|cave_air|void_air)$/;
const n = 256 / step, t0 = performance.now();
const {top, wet} = heightsJob({gen: cg.gen}, {x0: -128, z0: -128, nx: n, nz: n, step});
const ms = (performance.now() - t0) / (n * n);
let ok = 0, bad = 0, wetBad = 0, missing = 0;
const chunks = new Map(), chunk = (cx, cz) => { const k = cx + ',' + cz; if (!chunks.has(k)) chunks.set(k, readChunk(dir, cx, cz)); return chunks.get(k); };
for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -128 + i * step, z = -128 + j * step, c = chunk(x >> 4, z >> 4);
    if (!c) { missing++; continue; }
    let y = 319, b;
    while (y >= -64 && AIR.test(b = c.blockAt(x, y, z))) y--;
    const fluid = FLUID.test(b ?? '');
    while (y >= -64 && (AIR.test(b = c.blockAt(x, y, z)) || FLUID.test(b))) y--;
    const p = j * n + i;
    if (top[p] === y) ok++; else { bad++; if (bad <= 10) console.log(`DIFF ${x}, ${z}: server top solid ${y} (${c.blockAt(x, y, z)}), ours ${top[p]}`); }
    if (!!wet[p] !== fluid) { wetBad++; if (wetBad <= 5) console.log(`WET ${x}, ${z}: server ${fluid ? 'fluid' : 'dry'}, ours ${wet[p] ? 'wet' : 'dry'}`); }
}
console.log(`terrain heights (seed ${seed} ${world}): ${ok} of ${ok + bad} columns' top solid block match, ${ok + bad - wetBad} of ${ok + bad} agree on water` +
    `${missing ? `, ${missing} columns not in the world` : ''} (${ms.toFixed(2)} ms a column)`);
process.exitCode = bad || wetBad ? 1 : 0;
