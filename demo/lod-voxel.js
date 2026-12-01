// lod-voxel.js — far terrain as coarse voxels, straight from the world generator (worker side), the way Distant Horizons and
// Voxy fake a long render distance: no chunk generation, no features, no carvers.
//
// A LOD node is a square of N x N voxel columns (N = 32) at one of several detail levels: level L has voxels of s = 2 << L
// blocks (2, 4, 8, 16, 32, 64), so a node covers 32 s blocks (64 … 2048) and each level covers 4x the area of the one below.
// The page picks the nodes as a quadtree around the camera (lod-view.js); a worker makes one node per 'lod' job:
//
//   1. density: the dimension's final density at a coarse grid of noise-cell corners (cornerGrid: interpolated functions return
//      their input there, no interpolation work), every max(cell, s) blocks; trilinear in between, at every voxel centre
//   2. classes: solid where the density is positive, else the default fluid reaching below the sea level (water; the nether's lava sea),
//      else air; the nether above its cut height (#cut) is air. Air and fluid not connected to the sky (caves, aquifers) are
//      filled in: they could never be seen and would only cost faces. Real overhangs, arches and floating islands stay.
//   3. biomes: one surface biome per column (point path, as the 2D map)
//   4. mesh: the faces between solid voxels and open air, plus the fluid's top, merged into rectangles (greedy, per slice
//      and colour) and coloured from the blocks' averaged texture colours with the biome tint: the column's top block from a
//      per-biome stand-in for the surface rules (exact.js topState), a few blocks of its under-layer, then stone / deepslate.
//
// Steps 1-3 (the costly part) are kept in IndexedDB (chunk-cache.js), keyed by the world generator's id (version, code, data
// fingerprints, seed, dimension and cut) plus this module's own fingerprint: a revisit only meshes.
//
// Output: quads as two u32 each, drawn as instanced quads (lod-view.js):
//   word 0: x (6 bits) | z (6) << 6 | y (8) << 12 | face (3) << 20 | width - 1 (5) << 23 | fluid top (1) << 28 | skirt (1) << 29
//   word 1: height - 1 (8) | r << 8 | g << 16 | b << 24
// x, y, z: the voxel the rectangle starts at; face 0..5 = +X -X +Y -Y +Z -Z; width along x (faces ±Y, ±Z) or z (±X); height
// along z (±Y) or y (±X, ±Z).
import {SamplerContext, makeVolume} from './vanilla/density.js';
import {cacheGet, cachePut, cacheKeys} from './chunk-cache.js';
import {VBIOMES} from './exact.js';

export const LOD_N = 32, LOD_LEVELS = 6;
/** Bump when the cached voxel data's meaning changes (the module's fingerprint changes with every edit anyway). */
export const LOD_FORMAT = 2;
export const lodVoxel = L => 2 << L;
export const lodSize = L => LOD_N * (2 << L);

const AIR = 0, SOLID = 1, WATER = 2, LAVA = 3;
// interpolation cell sizes of each dimension's noise settings (xz, y): the corner grid's finest spacing
const CELL = {overworld: [4, 8], nether: [4, 8], end: [8, 4]};
const P = LOD_N + 2;   // a node's columns plus a ring of its neighbours' (faces at its edges, slopes)

/** One LOD node: cached voxel classes, else made from the density. Returns the mesh and the node's height / biome grids. */
export async function lodJob(world, m, colorOf) {
    const t0 = performance.now(), prefix = world.mapKey + `lod${LOD_FORMAT}|${m.fp ?? ''}|${world.dim === 'nether' ? world.cut : ''}|`, key = world.persist ? prefix + `${m.L},${m.nx},${m.nz}` : null;
    let vox = null, cached = false, known = null;
    if (key) {
        // which nodes are stored at all: read once per worker world (a lookup that misses would cost a transaction)
        if (world.lodKnown?.prefix !== prefix) world.lodKnown = {prefix, keys: cacheKeys(prefix)};
        known = await world.lodKnown.keys;
        const b = known.has(key) ? await cacheGet(key) : null;
        if (b) { vox = decodeVox(b, m.L, world); cached = !!vox; }
    }
    const tDb = performance.now() - t0;
    if (!vox) {
        vox = voxelize(world, m.L, m.nx, m.nz);
        if (key) { cachePut(key, encodeVox(vox)); known.add(key); }
    }
    const t1 = performance.now();
    const r = meshNode(world, vox, colorOf);
    return {msg: {id: m.id, quads: r.quads, count: r.count, hgrid: r.hgrid, bgrid: r.bgrid, y0: r.y0, y1: r.y1, cached, genMs: t1 - t0, meshMs: performance.now() - t1, dbMs: tDb, parts: vox.parts},
        transfer: [r.quads.buffer, r.hgrid.buffer, r.bgrid.buffer]};
}

// ---- voxels ---------------------------------------------------------------------------------------------
/** The vertical frame of a dimension's voxels: block y of layer 0 and the layer count (the noise range only: above it the
 *  generator places nothing). */
function frame(world, s) {
    const g = world.gen, y0 = g.noiseMinY, top = g.noiseMinY + g.noiseHeight;
    return {y0, ny: Math.ceil((top - y0) / s)};
}
function voxelize(world, L, nx, nz) {
    const s = lodVoxel(L), x0 = nx * LOD_N * s, z0 = nz * LOD_N * s, {y0, ny} = frame(world, s), g = world.gen;
    // density every 2 voxels (level 0: every noise cell), trilinear in between: the voxels are binary anyway, and a level's
    // detail is what its voxels can show
    const [cxz, cy] = CELL[world.dim] ?? [4, 8], k2 = L && world.dim !== 'end' ? 2 : 1, G = Math.max(cxz, k2 * s), Gy = Math.max(cy, 8, k2 * s);   // the End's islands are thin: every voxel
    // corner grid covering every voxel centre of the padded node: x0 - s/2 .. x0 + (N + 0.5) s
    const gx0 = Math.floor((x0 - s) / G) * G, gz0 = Math.floor((z0 - s) / G) * G, gn = Math.ceil((x0 + (LOD_N + 1) * s - gx0) / G) + 1;
    const gyn = Math.ceil(ny * s / Gy) + 1;
    const vol = makeVolume(gn, gyn, gn, gx0, y0, gz0, G, Gy, G), D = new Float32Array(vol.size);
    const ctx = new SamplerContext({caches: true, cornerGrid: true, pool: world.lodPool ??= new Map()});
    const tA = performance.now();
    g.finalDensity.sampleVolume(ctx, D, vol); ctx.close();
    const tB = performance.now();
    // per axis: the grid cell and weight of every voxel centre
    const ax = (n, o, step, cnt) => { const i = new Int32Array(n), f = new Float32Array(n); for (let k = 0; k < n; k++) { const t = o(k) / step, c = Math.max(0, Math.min(Math.floor(t), cnt - 2)); i[k] = c; f[k] = t - c; } return {i, f}; };
    const AX = ax(P, k => x0 + (k - 0.5) * s - gx0, G, gn), AZ = ax(P, k => z0 + (k - 0.5) * s - gz0, G, gn), AY = ax(ny, j => (j + 0.5) * s, Gy, gyn);
    const fl = String(g.settings.default_fluid?.Name ?? g.settings.default_fluid ?? ''), fluid = /lava/.test(fl) ? LAVA : /air/.test(fl) ? AIR : WATER;
    const sea = fluid === AIR ? -1e9 : g.seaLevel, cut = world.dim === 'nether' ? world.cut : Infinity;
    const jCut = Math.min(ny - 1, Math.floor((cut + 1 - y0) / s - 0.5)), jSea = Math.min(ny - 1, Math.ceil((sea - y0) / s) - 1);   // highest voxel below the cut / reaching below the sea level
    const C = P * P, B = new Int32Array(C * 4), FX = new Float32Array(C), FZ = new Float32Array(C);
    for (let k = 0; k < P; k++) for (let i = 0; i < P; i++) {
        const c = k * P + i, b00 = (AX.i[i] + AZ.i[k] * gn) * gyn;
        B[c * 4] = b00; B[c * 4 + 1] = b00 + gyn; B[c * 4 + 2] = b00 + gyn * gn; B[c * 4 + 3] = b00 + gyn * gn + gyn; FX[c] = AX.f[i]; FZ[c] = AZ.f[k];
    }
    const den = (c, j) => {
        const iy = AY.i[j], fy = AY.f[j], b00 = B[c * 4] + iy, b10 = B[c * 4 + 1] + iy, b01 = B[c * 4 + 2] + iy, b11 = B[c * 4 + 3] + iy;
        const a = D[b00] + (D[b00 + 1] - D[b00]) * fy, b = D[b10] + (D[b10 + 1] - D[b10]) * fy, cc = D[b01] + (D[b01 + 1] - D[b01]) * fy, d = D[b11] + (D[b11 + 1] - D[b11]) * fy;
        const fx = FX[c], u = a + (b - a) * fx; return u + (cc + (d - cc) * fx - u) * FZ[c];
    };
    // the vertical range that can show anything: from a little under the lowest column top to the highest top (or the sea).
    // Below it everything is solid (caves the sky can't reach), above it air. (Not in the End: islands float over the void.)
    const top = new Int16Array(C);
    let hi = jSea, lo = ny;
    for (let c = 0; c < C; c++) { let j = jCut; while (j >= 0 && !(den(c, j) > 0)) j--; top[c] = j; if (j > hi) hi = j; if (j >= 0 && j < lo) lo = j; }
    const jHi = Math.max(0, Math.min(ny - 1, hi + 1)), jLo = world.dim === 'end' ? 0 : lo > jHi ? jHi : Math.max(0, lo - Math.max(2, Math.ceil(24 / s)));   // the End: void below the islands
    const cls = new Uint8Array(C * ny);
    cls.fill(SOLID, 0, jLo * C);
    for (let c = 0; c < C; c++) for (let j = jLo; j <= jHi; j++) cls[j * C + c] = j > jCut ? AIR : j <= top[c] && den(c, j) > 0 ? SOLID : j <= jSea ? fluid : AIR;
    const tC = performance.now();
    seal(cls, jLo, jHi);
    const tD = performance.now();
    // the surface biome of every column (point path; level 0: neighbours in one quart share a lookup; else every 2 columns)
    const bio = new Uint8Array(C), memo = new Map(), st = L ? 2 : 1;
    for (let k = 0; k < P; k += st) for (let i = 0; i < P; i += st) {
        let t = jHi; while (t >= jLo && cls[t * C + k * P + i] === AIR) t--;
        const x = x0 + (i - 0.5) * s, z = z0 + (k - 0.5) * s, h = t < jLo ? y0 : y0 + (t + 1) * s;
        const q = (x >> 2) + ',' + (Math.floor(Math.max(h, world.sea)) >> 2) + ',' + (z >> 2);
        let b = memo.get(q); if (b === undefined) memo.set(q, b = world.biomeAt(x, z, h));
        for (let dk = 0; dk < st; dk++) for (let di = 0; di < st; di++) bio[(k + dk) * P + i + di] = b;
    }
    return {L, nx, nz, s, x0, z0, y0, ny, jLo, jHi, cls, bio, parts: {density: tB - tA, classes: tC - tB, seal: tD - tC, biomes: performance.now() - tD, samples: vol.size, layers: jHi - jLo + 1}};
}
/** Fill in air and fluid that the sky can't reach (caves, aquifers) between layers jLo and jHi: a flood from the open top
 *  layer and from the neighbours' ring columns above their highest solid voxel. */
function seal(cls, jLo, jHi) {
    const C = P * P, n0 = jLo * C, n1 = (jHi + 1) * C, ext = new Uint8Array(n1 - n0), q = new Int32Array(n1 - n0);
    let qt = 0;
    const push = v => { if (!ext[v - n0] && cls[v] !== SOLID) { ext[v - n0] = 1; q[qt++] = v; } };
    for (let k = 0; k < P; k++) for (let i = 0; i < P; i++) {
        push(jHi * C + k * P + i);
        if (i === 0 || k === 0 || i === P - 1 || k === P - 1) for (let j = jHi; j >= jLo && cls[j * C + k * P + i] !== SOLID; j--) push(j * C + k * P + i);
    }
    for (let h = 0; h < qt; h++) {
        const v = q[h], i = v % P, k = ((v - i) / P) % P;
        if (i > 0) push(v - 1); if (i < P - 1) push(v + 1);
        if (k > 0) push(v - P); if (k < P - 1) push(v + P);
        if (v - C >= n0) push(v - C); if (v + C < n1) push(v + C);
    }
    for (let v = n0; v < n1; v++) if (!ext[v - n0]) cls[v] = SOLID;
}
function encodeVox(v) {
    const out = new Uint8Array(20 + P * P + v.cls.length), dv = new DataView(out.buffer);
    dv.setInt32(0, v.L); dv.setInt32(4, v.nx); dv.setInt32(8, v.nz); dv.setInt32(12, v.ny); dv.setInt16(16, v.jLo); dv.setInt16(18, v.jHi);
    out.set(v.bio, 20); out.set(v.cls, 20 + P * P);
    return out;
}
function decodeVox(b, L, world) {
    try {
        const dv = new DataView(b.buffer, b.byteOffset), s = lodVoxel(L), {y0, ny} = frame(world, s);
        if (dv.getInt32(0) !== L || dv.getInt32(12) !== ny || b.length !== 20 + P * P + P * P * ny) return null;
        const nx = dv.getInt32(4), nz = dv.getInt32(8);
        return {L, nx, nz, s, x0: nx * LOD_N * s, z0: nz * LOD_N * s, y0, ny, jLo: dv.getInt16(16), jHi: dv.getInt16(18), bio: b.slice(20, 20 + P * P), cls: b.slice(20 + P * P)};
    } catch { return null; }
}

// ---- materials ------------------------------------------------------------------------------------------
// forested biomes: their tops are seen through a canopy; [leaves block, share of the top covered]
const CANOPY = [[/^dark_forest$/, 'dark_oak_leaves', 0.9], [/^pale_garden$/, 'pale_oak_leaves', 0.85], [/^(jungle|bamboo_jungle)$/, 'jungle_leaves', 0.85],
    [/^sparse_jungle$/, 'jungle_leaves', 0.45], [/^(old_growth_pine_taiga|old_growth_spruce_taiga|taiga)$/, 'spruce_leaves', 0.7], [/^snowy_taiga$/, 'spruce_leaves', 0.5],
    [/birch_forest$/, 'birch_leaves', 0.75], [/^forest$/, 'oak_leaves', 0.7], [/^flower_forest$/, 'oak_leaves', 0.5], [/^windswept_forest$/, 'spruce_leaves', 0.5],
    [/^grove$/, 'spruce_leaves', 0.45], [/^cherry_grove$/, 'cherry_leaves', 0.55], [/^swamp$/, 'oak_leaves', 0.4], [/^mangrove_swamp$/, 'mangrove_leaves', 0.7],
    [/^wooded_badlands$/, 'oak_leaves', 0.3], [/^(savanna|savanna_plateau|windswept_savanna)$/, 'acacia_leaves', 0.15], [/^dappled_forest$/, 'oak_leaves', 0.6]];
function materials(world) {
    if (world.lodMat) return world.lodMat;
    const id = n => world.idOf('minecraft:' + n), names = VBIOMES.map(n => n.replace(/^minecraft:/, ''));
    const M = {stone: id('stone'), deepslate: id('deepslate'), dirt: id('dirt'), sandstone: id('sandstone'), redSandstone: id('red_sandstone'), terracotta: id('terracotta'),
        gravel: id('gravel'), mud: id('mud'), snow: id('snow_block'), water: id('water'), lava: id('lava'), ice: id('packed_ice'), netherrack: id('netherrack'),
        soulSoil: id('soul_soil'), basalt: id('basalt'), endStone: id('end_stone'), grass: id('grass_block'), snowyGrass: world.resolveName('minecraft:grass_block[snowy=true]'),
        sand: id('sand'), redSand: id('red_sand'), podzol: id('podzol'), mycelium: id('mycelium'), clay: id('clay'), calcite: id('calcite')};
    // the block under a top block (a few blocks of it before stone), as the surface rules lay them
    M.under = new Map([[M.grass, M.dirt], [M.snowyGrass, M.dirt], [M.podzol, M.dirt], [M.mycelium, M.dirt], [M.sand, M.sandstone], [M.redSand, M.redSandstone],
        [M.mud, M.mud], [M.gravel, M.gravel], [M.terracotta, M.terracotta], [M.snow, M.snow], [M.calcite, M.calcite], [M.ice, M.ice]]);
    M.canopy = names.map(n => { const c = CANOPY.find(([re]) => re.test(n)); return c ? [id(c[1]), c[2]] : null; });
    M.frozen = names.map(n => /frozen/.test(n));
    return world.lodMat = M;
}
const pack = c => (Math.max(0, Math.min(255, c[0] | 0)) | Math.max(0, Math.min(255, c[1] | 0)) << 8 | Math.max(0, Math.min(255, c[2] | 0)) << 16) >>> 0;

// ---- mesh -----------------------------------------------------------------------------------------------
/** The game's light curve at its default brightness (main.js FACE_FS curve): sky light l (0..15) → brightness. */
const lightCurve = l => { const f = l / 15, b = f / (4 - 3 * f), g = 1 - b; return (b + 1 - g * g * g * g) / 2; };
const HAS = 0x04000000, FLUID = 0x01000000, SKIRT = 0x02000000;   // face word flags (above the colour's 24 bits)
let F = null, MASK = null;   // per-face colour buffers (reused between jobs)
function meshNode(world, v, colorOf) {
    const {s, y0, ny, cls, bio, L} = v, N = LOD_N, M = materials(world), sea = world.gen.seaLevel, C = P * P;
    const jA = Math.max(0, v.jLo - 1), jB = v.jHi, R = jB - jA + 1;   // the layers that can hold faces
    const at = (i, j, k) => j < 0 ? SOLID : j >= ny ? AIR : cls[j * C + k * P + i];
    // column tops (highest solid voxel; for the biome readout and slopes) and the fluid's floor
    const topS = new Int16Array(C);
    for (let c = 0; c < C; c++) { let j = jB; while (j >= 0 && cls[j * C + c] !== SOLID) j--; topS[c] = j; }
    const hOf = (i, k) => y0 + (topS[k * P + i] + 1) * s;
    const hgrid = new Float32Array(N * N), bgrid = new Uint8Array(N * N);
    let yMin = 1e9, yMax = -1e9;
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
        const c = (k + 1) * P + i + 1, ts = topS[c];
        let tf = jB; while (tf >= 0 && cls[tf * C + c] === AIR) tf--;
        hgrid[k * N + i] = tf > ts ? Math.max(sea, y0 + (ts + 1) * s) : y0 + (ts + 1) * s; bgrid[k * N + i] = bio[c];
        if (tf > ts) { yMax = Math.max(yMax, sea); yMin = Math.min(yMin, sea - 1); }
    }
    const size = N * N * R;
    if (!F || F.length < size * 6) F = new Uint32Array(size * 6);
    F.fill(0, 0, size * 6);
    const fi = (i, j, k) => ((j - jA) * N + k) * N + i;   // interior voxel index
    const colors = new Map();
    const colour = (state, b) => { const k = state * 4096 + b; let c = colors.get(k); if (c === undefined) { c = (pack(colorOf(state, 16 + b)) | HAS) >>> 0; colors.set(k, c); } return c; };
    const topBlock = (b, h, i, k) => {
        const ii = i + 1, kk = k + 1, dx = hOf(ii + 1, kk) - hOf(ii - 1, kk), dz = hOf(ii, kk + 1) - hOf(ii, kk - 1);
        return world.topState(b, h, Math.max(Math.abs(dx), Math.abs(dz)) / (2 * s));
    };
    // chunk borders inside the node get skirts (levels 0-2 only: coarser nodes never border exact chunks)
    const skirtRun = L <= 2 ? Math.max(1, Math.floor(8 / s)) : 0;
    const isFluidTop = (i, j, k) => { const c = at(i, j, k); return c !== SOLID && c !== AIR && at(i, j + 1, k) === AIR; };
    const NB = [[2, 1], [0, 1], null, null, [1, 2], [1, 0]];
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
        const b = bio[(k + 1) * P + i + 1];
        let run = -1, top = 0;   // run: solid voxels since the last open voxel above; top: the block the run starts with
        for (let j = jB; j >= jA; j--) {
            const c = at(i + 1, j, k + 1);
            if (c !== SOLID) {
                run = -1;
                if (c !== AIR && at(i + 1, j + 1, k + 1) === AIR) {   // the fluid's top
                    let f = j; while (f >= 0 && at(i + 1, f, k + 1) !== SOLID) f--;
                    let col;
                    if (c === LAVA) col = colour(M.lava, b);
                    else if (M.frozen[b]) col = colour(M.ice, b);
                    else {   // water as the exact renderer draws it: its texture (~70 % opaque) over the floor, lit less with depth
                        const fy = y0 + (f + 1) * s, depth = Math.max(0, Math.min(16, Math.round((sea - fy) / 2) * 2)), w = colorOf(M.water, 16 + b);
                        const fl = colorOf(world.topState(b, fy, 0), 16 + b), k2 = 0.3 * lightCurve(Math.max(0, 15 - depth));
                        col = (pack([w[0] * 0.7 + fl[0] * k2, w[1] * 0.7 + fl[1] * k2, w[2] * 0.7 + fl[2] * k2]) | HAS) >>> 0;
                    }
                    F[2 * size + fi(i, j, k)] = (col | FLUID) >>> 0;
                }
                continue;
            }
            run++;
            const h = y0 + (j + 1) * s;
            if (run === 0) top = topBlock(b, h, i, k);
            // exposed faces: air next to the voxel (at the node's edge, the neighbour's ring), and beside the fluid's top layer
            // (the voxel stands above the water line). At a chunk border the top few voxels get a skirt face, drawn only while
            // the chunk beyond it is an exact one: it closes the seam where the exact ground is lower than the LOD's
            let any = 0, skirt = 0;
            if (at(i + 1, j + 1, k + 1) === AIR) any |= 4;
            if (at(i + 1, j - 1, k + 1) === AIR) any |= 8;
            for (let d = 0; d < 6; d++) {
                if (d === 2 || d === 3) continue;
                const ni = i + NB[d][0], nk = k + NB[d][1], n = at(ni, j, nk);
                if (n === AIR || (n !== SOLID && isFluidTop(ni, j, nk))) any |= 1 << d;
                // the node's own edge: the top few voxels always get a side face (a neighbour node of another level can be lower)
                else if (run < 3 && (d === 0 ? i === N - 1 : d === 1 ? i === 0 : d === 4 ? k === N - 1 : k === 0)) any |= 1 << d;
                else if (n === SOLID && run < skirtRun && (d === 0 ? v.x0 + (i + 1) * s : d === 1 ? v.x0 + i * s : d === 4 ? v.z0 + (k + 1) * s : v.z0 + k * s) % 16 === 0) skirt |= 1 << d;
            }
            if (!any && !skirt) continue;
            let col;
            if (run === 0) {
                const state = top === M.snowyGrass ? M.snow : top, cn = M.canopy[b];
                if (cn) {   // the canopy over the ground (forests seen from afar)
                    const a = colorOf(state, 16 + b), l = colorOf(cn[0], 16 + b), w = cn[1];
                    col = (pack([(a[0] * (1 - w) + l[0] * w) * 0.85, (a[1] * (1 - w) + l[1] * w) * 0.85, (a[2] * (1 - w) + l[2] * w) * 0.85]) | HAS) >>> 0;
                } else col = colour(state, b);
            } else if (run * s < 4 || (run === 1 && s <= 4)) col = colour(M.under.get(top) ?? (world.dim === 'overworld' ? M.stone : top), b);
            else col = colour(world.dim === 'nether' ? (top === M.basalt ? M.basalt : M.netherrack) : world.dim === 'end' ? M.endStone : h <= 8 ? M.deepslate : M.stone, b);
            for (let d = 0; d < 6; d++) if (any & 1 << d) F[d * size + fi(i, j, k)] = col; else if (skirt & 1 << d) F[d * size + fi(i, j, k)] = (col | SKIRT) >>> 0;
            yMin = Math.min(yMin, y0 + j * s); yMax = Math.max(yMax, h);
        }
    }
    // greedy: per face direction and slice, rectangles of one colour
    const out = [];
    const emit = (d, x, y, z, w, hh, c) => { out.push((x | z << 6 | y << 12 | d << 20 | (w - 1) << 23 | (c >>> 24 & 3) << 28) >>> 0, ((hh - 1) | (c & 0xffffff) << 8) >>> 0); };
    if (!MASK || MASK.length < N * Math.max(N, R)) MASK = new Uint32Array(N * Math.max(N, R));
    const greedy = (W, H, get, put) => {   // mask W (u) x H (v): fill, then merge
        for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) MASK[v * W + u] = get(u, v);
        for (let v = 0; v < H; v++) for (let u = 0; u < W;) {
            const c = MASK[v * W + u];
            if (!c) { u++; continue; }
            let w = 1; while (u + w < W && MASK[v * W + u + w] === c) w++;
            let h = 1;
            grow: while (v + h < H) { for (let t = 0; t < w; t++) if (MASK[(v + h) * W + u + t] !== c) break grow; h++; }
            for (let r = 0; r < h; r++) MASK.fill(0, (v + r) * W + u, (v + r) * W + u + w);
            put(u, v, w, h, c); u += w;
        }
    };
    for (let d = 0; d < 6; d++) {
        const base = d * size;
        if (d === 2 || d === 3) for (let j = jA; j <= jB; j++) greedy(N, N, (u, vv) => F[base + fi(u, j, vv)], (u, vv, w, h, c) => emit(d, u, j, vv, w, h, c));
        else if (d === 0 || d === 1) for (let i = 0; i < N; i++) greedy(N, R, (u, vv) => F[base + fi(i, vv + jA, u)], (u, vv, w, h, c) => emit(d, i, vv + jA, u, w, h, c));
        else for (let k = 0; k < N; k++) greedy(N, R, (u, vv) => F[base + fi(u, vv + jA, k)], (u, vv, w, h, c) => emit(d, u, vv + jA, k, w, h, c));
    }
    if (yMin > yMax) { yMin = y0; yMax = y0; }
    return {quads: Uint32Array.from(out), count: out.length / 2, hgrid, bgrid, y0: yMin, y1: yMax};
}
