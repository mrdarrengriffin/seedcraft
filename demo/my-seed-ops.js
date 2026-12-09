// my-seed-ops.js — the Seed finder's "Search my seed" steps that aren't structures or biomes, worked out in the finder workers
// (finder-job.js hands them here): slime chunks (pure seed maths, demo/slime.js) and the terrain's height from the generator's
// noise column (no chunks generated).
//
//   {op: 'slime', x, z, r, n, k, range}   → {found: [{x, z, count, d}]}: n = 1: the k slime chunks nearest x, z within r (each at
//       its middle); n > 1: the k nearest spots (on chunk corners, within r) with at least n slime chunks wholly within `range`
//       blocks (flat) of them, one spot per group of neighbouring spots (its best count, then the nearest)
//   {op: 'heights', x0, z0, nx, nz, step} → {top: Int16Array, wet: Uint8Array}: for columns x0 + i·step, z0 + j·step, the top
//       solid block (the game's OCEAN_FLOOR_WG heightmap − 1: the terrain before caves, features and structures) and whether
//       water (or lava) lies on it (WORLD_SURFACE_WG above OCEAN_FLOOR_WG)
import {slimeChecker} from './slime.js';

/** Chunk offsets (dx, dz from the chunk whose north-west corner is the spot) wholly within `range` of the spot, as one
 *  contiguous dx run per dz row: [[dz, lo, hi]…]. */
function farmRows(range) {
    const rows = [], R = Math.ceil(range / 16) + 1;
    for (let dz = -R; dz <= R; dz++) {
        let lo = Infinity, hi = -Infinity;
        for (let dx = -R; dx <= R; dx++) {
            const fx = Math.max(Math.abs(16 * dx), Math.abs(16 * (dx + 1))), fz = Math.max(Math.abs(16 * dz), Math.abs(16 * (dz + 1)));
            if (Math.hypot(fx, fz) <= range) { lo = Math.min(lo, dx); hi = Math.max(hi, dx); }
        }
        if (lo <= hi) rows.push([dz, lo, hi]);
    }
    return rows;
}

export function slimeJob(m) {
    const isSlime = slimeChecker(m.seed), {x, z, r} = m, k = m.k ?? 20, n = m.n ?? 1;
    const c0x = Math.floor((x - r) / 16) - 10, c0z = Math.floor((z - r) / 16) - 10, W = Math.ceil(2 * r / 16) + 22;
    if (n <= 1) {
        const out = [];
        for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
            const cx = c0x + i, cz = c0z + j, mx = cx * 16 + 8, mz = cz * 16 + 8, d = Math.hypot(mx - x, mz - z);
            if (d <= r && isSlime(cx, cz)) out.push({x: mx, z: mz, count: 1, d});
        }
        return {found: out.sort((a, b) => a.d - b.d).slice(0, k)};
    }
    // the slime chunks of the area, as running counts along each row
    const rows = farmRows(m.range ?? 128), pad = 12, A = W + 2 * pad, pre = new Int32Array(A * (A + 1));
    for (let j = 0; j < A; j++) { let s = 0; for (let i = 0; i < A; i++) { pre[j * (A + 1) + i] = s; if (isSlime(c0x - pad + i, c0z - pad + j)) s++; } pre[j * (A + 1) + A] = s; }
    const count = (ci, cj) => { let s = 0; for (const [dz, lo, hi] of rows) { const row = (cj + dz) * (A + 1); s += pre[row + ci + hi + 1] - pre[row + ci + lo]; } return s; };
    // every chunk corner within r: its count (grid index → count, kept when at least n)
    const hits = new Map();
    for (let j = pad; j < pad + W; j++) for (let i = pad; i < pad + W; i++) {
        const sx = (c0x - pad + i) * 16, sz = (c0z - pad + j) * 16;
        if (Math.hypot(sx - x, sz - z) > r) continue;
        const c = count(i, j);
        if (c >= n) hits.set(j * A + i, c);
    }
    // groups of neighbouring spots: one answer each
    const out = [], seen = new Set();
    for (const [key, c] of hits) {
        if (seen.has(key)) continue;
        let best = {key, c, d: Infinity};
        const stack = [key]; seen.add(key);
        while (stack.length) {
            const v = stack.pop(), cv = hits.get(v), vi = v % A, vj = (v - vi) / A, sx = (c0x - pad + vi) * 16, sz = (c0z - pad + vj) * 16, d = Math.hypot(sx - x, sz - z);
            if (cv > best.c || (cv === best.c && d < best.d)) best = {key: v, c: cv, d};
            for (const nb of [v + 1, v - 1, v + A, v - A]) if (hits.has(nb) && !seen.has(nb)) { seen.add(nb); stack.push(nb); }
        }
        const bi = best.key % A, bj = (best.key - bi) / A;
        out.push({x: (c0x - pad + bi) * 16, z: (c0z - pad + bj) * 16, count: best.c, d: best.d});
    }
    return {found: out.sort((a, b) => a.d - b.d).slice(0, k)};
}

export function heightsJob(world, m) {
    const {nx, nz, step} = m, top = new Int16Array(nx * nz), wet = new Uint8Array(nx * nz), g = world.gen, minY = g.minY;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const col = g.baseColumn(m.x0 + i * step, m.z0 + j * step);
        let y = col.length - 1;
        while (y >= 0 && col[y] === 0) y--;          // the first block that isn't air (WORLD_SURFACE_WG − 1)
        const surface = y;
        while (y >= 0 && col[y] !== 1) y--;          // the first solid block (OCEAN_FLOOR_WG − 1)
        top[j * nx + i] = minY + y; wet[j * nx + i] = surface > y ? 1 : 0;
    }
    return {top, wet};
}
