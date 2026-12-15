// node my-seed-finds-test.mjs [seed] [world] [cx0,cz0,cx1,cz1] [--dim=nether]
// "Search my seed"'s slower steps (src/lib/my-seed.ts, demo/finds-job.js) against a reference world's region files
// (TOOLS_DIR/server-<seed>[-<world>]; default server-20261130, the full world, chunks -10..9, every one at FULL status).
//
// Lava lakes: every lake the finds job reports in the range, against the server's lava source blocks in the lake's box (16 ×
// 4 × 16 around its middle, under its top): the counts must agree (a lake marked order-dependent is listed, not scored).
// Then the other way: every group of 8 or more lava source blocks in the server's chunks that features placed (lava the
// server's world without features or structures, server-<seed>-no-features-structures, doesn't have there: not the aquifers')
// must be near a reported lake; a ruined portal's lava (next to netherrack or magma) is left out. (Overworld only.)
//
// Blocks (ores, spawners: finds-job.js BLOCKS): every one the job reports in the range's FULL chunks against the server's
// blocks there, position by position. Ore veins that cross chunk borders depend on the order the game decorates the chunks
// (decorate.js), so a few can differ: the share that agrees is reported, and the test fails below 99%.
// The Nether (--dim=nether): blocks only, e.g. against dims-struct (structures and features on) over its rectangles.
import fs from 'node:fs';
import { readChunk } from '../anvil.mjs';
import { toolsPath, regionPath } from './tools-dir.mjs';
import { nodeFindsPool } from './my-seed-engine.mjs';
import { BLOCKS } from '../../demo/finds-job.js';

const argv = process.argv.slice(2), opts = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const args = argv.filter(a => !a.startsWith('--')), dim = opts.dim === 'nether' ? 'nether' : 'overworld';
const [seed = '20261130', world = 'full', rect = '-10,-10,9,9'] = args;
const [x0, z0, x1, z1] = rect.split(',').map(Number);
const dir = regionPath(`server-${seed}${world === 'full' ? '' : '-' + world}`, dim === 'nether' ? 'the_nether' : 'overworld');
const bare = regionPath(`server-${seed}-no-features-structures`);
void toolsPath;

const pool = await nodeFindsPool();
const chunks = [];
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) chunks.push([cx, cz]);
const t0 = performance.now();
const { finds, blocks } = await pool.run({ seed, chunks, dim });
console.log(`decorated ${chunks.length} chunks in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// the server's chunks, kept
const cache = new Map();
const chunkAt = (cx, cz) => { const k = cx + ',' + cz; if (!cache.has(k)) cache.set(k, readChunk(dir, cx, cz)); return cache.get(k); };
const full = (cx, cz) => /full/.test(chunkAt(cx, cz)?.status ?? '');
// in the range and at FULL status in the server's world (with the chunks around it, for a lake's box)
const inside = (x, z) => x >> 4 >= x0 && x >> 4 <= x1 && z >> 4 >= z0 && z >> 4 <= z1 && full(x >> 4, z >> 4);
const around = (x, z) => [-10, 10].every(dx => [-10, 10].every(dz => inside(x + dx, z + dz)));
const hasBare = dim === 'overworld' && fs.existsSync(bare);
const isLava = (x, y, z) => { const c = chunkAt(x >> 4, z >> 4); return !!c && c.blockAt(x & 15, y, z & 15) === 'minecraft:lava'; };
const bareCache = new Map();
const bareChunk = (cx, cz) => { const k = cx + ',' + cz; if (!bareCache.has(k)) bareCache.set(k, readChunk(bare, cx, cz)); return bareCache.get(k); };
const bareFull = (cx, cz) => /full/.test(bareChunk(cx, cz)?.status ?? '');
const bareLava = (x, y, z) => bareChunk(x >> 4, z >> 4)?.blockAt(x & 15, y, z & 15) === 'minecraft:lava';

let fails = 0;
// ---- lava lakes
const lakes = dim === 'overworld' ? finds.filter(f => /lake_lava/.test(f[0]) && around(f[1], f[3])) : [];
let lakeOk = 0, lakeSure = 0;
for (const [id, x, y, z, , alone, n] of lakes) {
    let game = 0;
    for (let dx = -10; dx <= 10; dx++) for (let dz = -10; dz <= 10; dz++) for (let dy = -3; dy <= 0; dy++) if (isLava(x + dx, y + dy, z + dz)) game++;
    const sure = alone === undefined, ok = Math.abs(game - n) <= Math.max(2, n * 0.05);
    if (sure) { lakeSure++; if (ok) lakeOk++; else fails++; }
    console.log(`${ok ? 'ok  ' : sure ? 'FAIL' : 'odd '} ${id.slice(10)} at ${x}, ${y}, ${z}: ${n} lava blocks, game ${game}${sure ? '' : ' (order-dependent)'}`);
}
// the other way: the server's lava groups (6-connected source blocks) that features placed, each near a reported lake
const seen = new Set(), groups = [];
if (!hasBare && dim === 'overworld') console.log('(no world without features to compare with: the other way is not checked)');
for (let cz = z0; cz <= z1 && hasBare; cz++) for (let cx = x0; cx <= x1; cx++) {
    const c = chunkAt(cx, cz); if (!c || !full(cx, cz) || !bareFull(cx, cz)) continue;
    for (let y = -63; y < 320; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
        const x = cx * 16 + lx, z = cz * 16 + lz, k = `${x},${y},${z}`;
        if (seen.has(k) || c.blockAt(lx, y, lz) !== 'minecraft:lava') continue;
        const st = [[x, y, z]]; seen.add(k); let n = 0, sx = 0, sz = 0, top = y, placed = 0, portal = false;
        while (st.length) {
            const [px, py, pz] = st.pop(); n++; if (!bareLava(px, py, pz)) placed++; sx += px; sz += pz; top = Math.max(top, py);
            for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
                const qx = px + dx, qy = py + dy, qz = pz + dz, q = `${qx},${qy},${qz}`;
                if (qy < -63 || !inside(qx, qz) || !bareFull(qx >> 4, qz >> 4) || seen.has(q)) continue;
                if (!isLava(qx, qy, qz)) { if (/netherrack|magma/.test(chunkAt(qx >> 4, qz >> 4)?.blockAt(qx & 15, qy, qz & 15) ?? '')) portal = true; continue; }
                seen.add(q); st.push([qx, qy, qz]);
            }
        }
        if (placed >= 8 && portal) console.log(`(a ruined portal's lava at ${Math.round(sx / n)}, ${top}, ${Math.round(sz / n)}: left out)`);
        else if (placed >= 8) groups.push({ x: Math.round(sx / n), y: top, z: Math.round(sz / n), n });
    }
}
const allLakes = finds.filter(f => /lake_lava/.test(f[0]));
let missed = 0;
for (const g of groups) {
    if (allLakes.some(f => Math.hypot(f[1] - g.x, f[3] - g.z) <= 12 && Math.abs(f[2] - g.y) <= 4)) continue;
    missed++; fails++;
    console.log(`MISSING lava group at ${g.x}, ${g.y}, ${g.z}: ${g.n} blocks`);
}
if (dim === 'overworld') console.log(`lava lakes: ${lakeOk} of ${lakeSure} sure ones match the server's lava, ${lakes.length - lakeSure} order-dependent; ${groups.length - missed} of ${groups.length} server lava groups placed by features (8+ blocks) reported`);

// ---- blocks: the job's against the server's, in the range's FULL chunks
const NAME = new Map(Object.entries(BLOCKS).flatMap(([k, names]) => names.map(n => ['minecraft:' + n, k])));
const mine = new Map(), game = new Map();
for (const [k, x, y, z] of blocks) if (inside(x, z)) mine.set(`${x},${y},${z}`, k);
const [y0, y1] = dim === 'nether' ? [0, 128] : [-64, 320];
for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    const c = chunkAt(cx, cz); if (!c || !full(cx, cz)) continue;
    for (let y = y0; y < y1; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
        const k = NAME.get(String(c.blockAt(lx, y, lz)).split('[')[0]);
        if (k) game.set(`${cx * 16 + lx},${y},${cz * 16 + lz}`, k);
    }
}
for (const key of Object.keys(BLOCKS)) {
    const a = [...mine].filter(([, k]) => k === key).map(([p]) => p), b = new Set([...game].filter(([, k]) => k === key).map(([p]) => p));
    if (!a.length && !b.size) continue;
    const both = a.filter(p => b.has(p)).length, share = both / Math.max(1, a.length + b.size - both);
    if (share < 0.99) fails++;
    console.log(`${share >= 0.99 ? 'ok  ' : 'FAIL'} ${key}: ${a.length} reported, ${b.size} in the server's world, ${both} at the same block (${(share * 100).toFixed(2)}%)`);
    const aSet = new Set(a), extra = a.filter(p => !b.has(p)), gone = [...b].filter(p => !aSet.has(p));
    if (extra.length) console.log(`     only reported: ${extra.slice(0, 12).join(' · ')}${extra.length > 12 ? ' …' : ''}`);
    if (gone.length) console.log(`     only the server's: ${gone.slice(0, 12).join(' · ')}${gone.length > 12 ? ' …' : ''}`);
}
process.exitCode = fails ? 1 : 0;
