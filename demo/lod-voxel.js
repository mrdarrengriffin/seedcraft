// lod-voxel.js — far terrain as coarse voxels of real block states, straight from the world generator (worker side), the way
// Voxy (MCRcortex's LOD mod) draws a long render distance: every LOD voxel holds one block state (and its column's biome), its
// faces are drawn with that block's own textures, tiled once per block and mipmapped (lod-view.js). No chunk generation, no
// features, no carvers.
//
// A LOD node is a square of N x N voxel columns (N = 32) at one of several detail levels: level L has voxels of s = 2 << L
// blocks (2, 4, 8, 16, 32, 64), so a node covers 32 s blocks (64 … 2048) and each level covers 4x the area of the one below.
// The page picks the nodes as a quadtree around the camera, by each voxel's size on screen (lod-view.js); a worker makes one
// node per 'lod' job:
//
//   1. density: the dimension's final density at a coarse grid of noise-cell corners (cornerGrid: interpolated functions return
//      their input there, no interpolation work), every max(cell, s) blocks; trilinear in between, at every voxel centre. In the
//      End a voxel is solid if any grid point inside it is (Voxy's mipper keeps the most opaque child): small islands survive the
//      coarse levels.
//   2. classes: solid where the density is positive, else the default fluid reaching below the sea level (water; the nether's lava
//      sea), else air; the nether above its cut height (#cut) is air. Air and fluid not connected to the sky (caves, aquifers) are
//      filled in: they could never be seen and would only cost faces. Real overhangs, arches and floating islands stay.
//   3. biomes: one surface biome per column (point path, as the 2D map)
//   4. block states: the column's top block from a per-biome stand-in for the surface rules (exact.js topState), a few blocks of
//      its under-layer, then stone / deepslate (netherrack, end stone); water, lava, ice; forest canopies as leaf voxels (trees on a
//      jittered grid at the finest levels, a canopy layer at 8-block voxels, leaf-topped columns beyond)
//   5. mesh: the faces between voxels and what can be seen through (air, leaves, water), merged into rectangles of one state
//      (greedy, per slice; tinted states per biome). Water's top is drawn translucent over its floor.
//
// Steps 1-3 (the costly part) are kept in IndexedDB (chunk-cache.js), keyed by the world generator's id (version, code, data
// fingerprints, seed, dimension and cut), this format and this module's own fingerprint: a revisit only meshes.
//
// Output: quads as two u32 each, drawn as instanced quads (lod-view.js), opaque ones first, then `water` translucent ones:
//   word 0: x (6 bits) | z (6) << 6 | y (8) << 12 | face (3) << 20 | width - 1 (5) << 23 | fluid top (1) << 28 | skirt (1) << 29
//           | under water (1) << 30 | emissive (1) << 31
//   word 1: height - 1 (8) | block state (16) << 8 | biome (8) << 24
// x, y, z: the voxel the rectangle starts at; face 0..5 = +X -X +Y -Y +Z -Z; width along x (faces ±Y, ±Z) or z (±X); height
// along z (±Y) or y (±X, ±Z).
import {SamplerContext, makeVolume} from './vanilla/density.js';
import {cacheGet, cachePut, cacheKeys} from './chunk-cache.js';
import {VBIOMES} from './exact.js';

export const LOD_N = 32, LOD_LEVELS = 6;
/** Bump when the cached voxel data's meaning changes (the module's fingerprint changes with every edit anyway). */
export const LOD_FORMAT = 3;
export const lodVoxel = L => 2 << L;
export const lodSize = L => LOD_N * (2 << L);

const AIR = 0, SOLID = 1, WATER = 2, LAVA = 3, LEAVES = 4;
// interpolation cell sizes of each dimension's noise settings (xz, y): the corner grid's finest spacing
const CELL = {overworld: [4, 8], nether: [4, 8], end: [8, 4]};
const P = LOD_N + 2;   // a node's columns plus a ring of its neighbours' (faces at its edges, slopes)

/** One LOD node: cached voxel classes, else made from the density. tinted(state): whether the state's colour depends on the
 *  biome. Returns the mesh and the node's height / biome grids. */
export async function lodJob(world, m, tinted) {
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
    const r = meshNode(world, vox, tinted);
    return {msg: {id: m.id, quads: r.quads, count: r.count, water: r.water, hgrid: r.hgrid, bgrid: r.bgrid, y0: r.y0, y1: r.y1, cached, genMs: t1 - t0, meshMs: performance.now() - t1, dbMs: tDb, parts: vox.parts},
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
    const s = lodVoxel(L), x0 = nx * LOD_N * s, z0 = nz * LOD_N * s, {y0, ny} = frame(world, s), g = world.gen, end = world.dim === 'end';
    // density every 2 voxels (level 0: every noise cell), trilinear in between: the voxels are binary anyway, and a level's
    // detail is what its voxels can show. The End: every half voxel across, every noise cell up (its islands are small and thin),
    // and a voxel is solid if any of its grid points is
    const [cxz, cy] = CELL[world.dim] ?? [4, 8], G = end ? Math.max(cxz, s / 2) : Math.max(cxz, (L ? 2 : 1) * s), Gy = end ? cy : Math.max(cy, 8, (L ? 2 : 1) * s);
    // corner grid covering every voxel of the padded node: x0 - s .. x0 + (N + 1) s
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
    let den = (c, j) => {
        const iy = AY.i[j], fy = AY.f[j], b00 = B[c * 4] + iy, b10 = B[c * 4 + 1] + iy, b01 = B[c * 4 + 2] + iy, b11 = B[c * 4 + 3] + iy;
        const a = D[b00] + (D[b00 + 1] - D[b00]) * fy, b = D[b10] + (D[b10 + 1] - D[b10]) * fy, cc = D[b01] + (D[b01 + 1] - D[b01]) * fy, d = D[b11] + (D[b11 + 1] - D[b11]) * fy;
        const fx = FX[c], u = a + (b - a) * fx; return u + (cc + (d - cc) * fx - u) * FZ[c];
    };
    if (end) {   // the most solid of the grid points inside the voxel (not on its faces: a neighbour's), and its centre
        const span = (lo, n) => { const a = Math.floor(lo / n.G) + 1, b = Math.ceil((lo + s) / n.G) - 1; return [Math.max(0, a), Math.min(n.cnt - 1, b)]; };   // the points strictly inside
        const XS = Array.from({length: P}, (_, k) => span(x0 + (k - 1) * s - gx0, {G, cnt: gn})), ZS = Array.from({length: P}, (_, k) => span(z0 + (k - 1) * s - gz0, {G, cnt: gn}));
        const YS = Array.from({length: ny}, (_, j) => span(j * s, {G: Gy, cnt: gyn})), centre = den;
        den = (c, j) => {
            let m = centre(c, j);
            if (m > 0) return m;
            const i = c % P, k = (c - i) / P, [xa, xb] = XS[i], [za, zb] = ZS[k], [ya, yb] = YS[j];
            for (let gz = za; gz <= zb; gz++) for (let gx = xa; gx <= xb; gx++) { const o = (gx + gz * gn) * gyn; for (let gy = ya; gy <= yb; gy++) if (D[o + gy] > m) { m = D[o + gy]; if (m > 0) return m; } }
            return m;
        };
    }
    // the vertical range that can show anything: from a little under the lowest column top to the highest top (or the sea).
    // Below it everything is solid (caves the sky can't reach), above it air. (Not in the End: islands float over the void.)
    const top = new Int16Array(C);
    let hi = jSea, lo = ny;
    for (let c = 0; c < C; c++) { let j = jCut; while (j >= 0 && !(den(c, j) > 0)) j--; top[c] = j; if (j > hi) hi = j; if (j >= 0 && j < lo) lo = j; }
    const jHi = Math.max(0, Math.min(ny - 1, hi + 1)), jLo = end ? 0 : lo > jHi ? jHi : Math.max(0, lo - Math.max(2, Math.ceil(24 / s)));   // the End: void below the islands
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

// ---- block states ---------------------------------------------------------------------------------------
// forested biomes: [leaves block, share of the ground under canopy, tree spacing (blocks), canopy radius, canopy bottom and top
// above the ground (blocks), cone (spruces narrow towards the top)]
const CANOPY = [[/^dark_forest$/, 'dark_oak_leaves', 0.9, 6, 3, 4, 9], [/^pale_garden$/, 'pale_oak_leaves', 0.85, 6, 3, 4, 9],
    [/^(jungle|bamboo_jungle)$/, 'jungle_leaves', 0.85, 6, 3, 4, 13], [/^sparse_jungle$/, 'jungle_leaves', 0.45, 10, 3, 4, 10],
    [/^(old_growth_pine_taiga|old_growth_spruce_taiga)$/, 'spruce_leaves', 0.75, 6, 2, 5, 18, 1], [/^taiga$/, 'spruce_leaves', 0.7, 6, 2, 3, 10, 1],
    [/^snowy_taiga$/, 'spruce_leaves', 0.5, 7, 2, 3, 10, 1], [/^birch_forest$/, 'birch_leaves', 0.75, 6, 2, 4, 8], [/^old_growth_birch_forest$/, 'birch_leaves', 0.75, 6, 2, 7, 13],
    [/^forest$/, 'oak_leaves', 0.7, 6, 2, 3, 7], [/^flower_forest$/, 'oak_leaves', 0.5, 8, 2, 3, 7], [/^windswept_forest$/, 'spruce_leaves', 0.5, 8, 2, 3, 10, 1],
    [/^grove$/, 'spruce_leaves', 0.45, 8, 2, 3, 10, 1], [/^cherry_grove$/, 'cherry_leaves', 0.55, 9, 3, 4, 9], [/^swamp$/, 'oak_leaves', 0.4, 9, 3, 3, 7],
    [/^mangrove_swamp$/, 'mangrove_leaves', 0.7, 7, 3, 5, 11], [/^wooded_badlands$/, 'oak_leaves', 0.3, 11, 2, 3, 7],
    [/^(savanna|savanna_plateau|windswept_savanna)$/, 'acacia_leaves', 0.15, 16, 3, 5, 8], [/^dappled_forest$/, 'oak_leaves', 0.6, 7, 2, 3, 7]];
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
    M.canopy = names.map(n => { const c = CANOPY.find(([re]) => re.test(n)); return c ? {leaves: id(c[1]), cover: c[2], spacing: c[3], r: c[4], base: c[5], top: c[6], cone: !!c[7]} : null; });
    M.frozen = names.map(n => /frozen/.test(n));
    return world.lodMat = M;
}
const hash = (x, z, k) => { let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1) ^ Math.imul(k, 0x9e3779b1); h = Math.imul(h ^ h >>> 15, 0x85ebca6b); h ^= h >>> 13; return (h >>> 0) / 4294967296; };

/** Leaf voxels over forested columns (written into cls as LEAVES, on air only). Voxels of 2-4 blocks: trees on a jittered grid,
 *  each a blob of leaves (spruces a cone); 8 blocks: one canopy voxel over a share of the columns; coarser: none (the column's
 *  top block becomes the leaves instead: canopyTop). Returns the highest layer with leaves. */
function plantCanopy(v, M, topS) {
    const {s, x0, z0, y0, ny, cls, bio} = v, C = P * P;
    let jMax = -1;
    if (s > 8) return jMax;
    for (let k = 0; k < P; k++) for (let i = 0; i < P; i++) {
        const c = k * P + i, cn = M.canopy[bio[c]], t = topS[c];
        if (!cn || t < 0 || t + 1 >= ny || cls[(t + 1) * C + c] !== AIR) continue;   // under water / nothing to stand on
        const ground = y0 + (t + 1) * s, x = x0 + (i - 0.5) * s, z = z0 + (k - 0.5) * s;
        let lo, hi;
        if (s >= 8) {
            if (hash(Math.floor(x / s), Math.floor(z / s), 7) >= cn.cover) continue;
            lo = ground + cn.base; hi = ground + cn.top;
        } else {   // the nearest tree on a jittered grid
            const S = cn.spacing, gx = Math.floor(x / S), gz = Math.floor(z / S);
            let best = 1e9;
            for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
                const cx = gx + dx, cz = gz + dz;
                if (hash(cx, cz, 1) > 0.85) continue;
                const tx = (cx + 0.2 + 0.6 * hash(cx, cz, 2)) * S, tz = (cz + 0.2 + 0.6 * hash(cx, cz, 3)) * S;
                best = Math.min(best, Math.max(Math.abs(tx - x), Math.abs(tz - z)) - s / 2);
            }
            if (best > cn.r) continue;
            lo = ground + cn.base; hi = ground + cn.top - (cn.cone ? Math.max(0, best) * 3 : best > cn.r - 1 ? 1 : 0);
            if (cn.cone) lo += Math.max(0, best) * 1.5;
        }
        const ja = Math.max(t + 1, Math.round((lo - y0) / s)), jb = Math.min(ny - 1, Math.max(ja, Math.round((hi - y0) / s) - 1));
        for (let j = ja; j <= jb; j++) if (cls[j * C + c] === AIR) { cls[j * C + c] = LEAVES; if (j > jMax) jMax = j; }
    }
    return jMax;
}

// ---- mesh -----------------------------------------------------------------------------------------------
// a face in the greedy mask: state (16 bits) | biome (8) << 16 | flags << 24 (fluid top, skirt, under water, emissive) | HAS
const FLUID = 1 << 24, SKIRT = 1 << 25, WET = 1 << 26, EMIT = 1 << 27, HAS = 1 << 28;
let F = null, MASK = null;   // per-face buffers (reused between jobs)
function meshNode(world, v, tinted) {
    const {s, y0, ny, cls, bio, L} = v, N = LOD_N, M = materials(world), sea = world.gen.seaLevel, C = P * P, dim = world.dim;
    // column tops (highest solid voxel; for the biome readout, slopes and the trees)
    const topS = new Int16Array(C);
    for (let c = 0; c < C; c++) { let j = v.jHi; while (j >= 0 && cls[j * C + c] !== SOLID) j--; topS[c] = j; }
    const jLeaf = dim === 'overworld' ? plantCanopy(v, M, topS) : -1;
    const jA = Math.max(0, v.jLo - 1), jB = Math.max(v.jHi, jLeaf), R = jB - jA + 1;   // the layers that can hold faces
    const at = (i, j, k) => j < 0 ? SOLID : j >= ny ? AIR : cls[j * C + k * P + i];
    const hOf = (i, k) => y0 + (topS[k * P + i] + 1) * s;
    const hgrid = new Float32Array(N * N), bgrid = new Uint8Array(N * N);
    let yMin = 1e9, yMax = -1e9;
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
        const c = (k + 1) * P + i + 1, ts = topS[c];
        let tf = jB; while (tf >= 0 && (cls[tf * C + c] === AIR || cls[tf * C + c] === LEAVES)) tf--;
        hgrid[k * N + i] = tf > ts ? Math.max(sea, y0 + (ts + 1) * s) : y0 + (ts + 1) * s; bgrid[k * N + i] = bio[c];
        if (tf > ts) { yMax = Math.max(yMax, sea); yMin = Math.min(yMin, sea - 1); }
    }
    const size = N * N * R;
    if (!F || F.length < size * 6) F = new Uint32Array(size * 6);
    F.fill(0, 0, size * 6);
    const fi = (i, j, k) => ((j - jA) * N + k) * N + i;   // interior voxel index
    const face = (state, b, flags) => (state | (tinted(state) ? b << 16 : 0) | flags | HAS) >>> 0;
    const topBlock = (b, h, i, k) => {
        const ii = i + 1, kk = k + 1, dx = hOf(ii + 1, kk) - hOf(ii - 1, kk), dz = hOf(ii, kk + 1) - hOf(ii, kk - 1);
        return world.topState(b, h, Math.max(Math.abs(dx), Math.abs(dz)) / (2 * s));
    };
    // chunk borders inside the node get skirts (levels 0-2 only: coarser nodes never border exact chunks)
    const skirtRun = L <= 2 ? Math.max(1, Math.floor(8 / s)) : 0;
    const open = n => n === AIR || n === LEAVES;   // what a solid voxel's face can be seen through (water: below)
    const NB = [[1, 0], [-1, 0], null, null, [0, 1], [0, -1]];
    const edgeOf = (d, i, k) => d === 0 ? i === N - 1 : d === 1 ? i === 0 : d === 4 ? k === N - 1 : k === 0;
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
        const c0 = (k + 1) * P + i + 1, b = bio[c0], cn = M.canopy[b], own = topS[c0];
        // columns too coarse for leaf voxels: the canopy is the top block of a share of the forest's columns
        const leafTop = cn && s > 8 && hash(Math.floor((v.x0 + i * s) / s), Math.floor((v.z0 + k * s) / s), 7 + L) < cn.cover ? cn.leaves : 0;
        // the lowest a neighbouring node of another level may show of this column's edge: skirts reach below it
        const low = [0, 1, 4, 5].map(d => d < 2 || d > 3 ? Math.min(own, topS[(k + 1 + NB[d][1]) * P + i + 1 + NB[d][0]]) - 3 : 0);
        let run = -1, top = 0;   // run: solid voxels since the last open voxel above; top: the block the run starts with
        for (let j = jB; j >= jA; j--) {
            const c = at(i + 1, j, k + 1), above = at(i + 1, j + 1, k + 1), f = fi(i, j, k);
            if (c === LEAVES) {
                run = -1;
                const st = face(cn ? cn.leaves : M.grass, b, 0);
                if (above === AIR) F[2 * size + f] = st;
                if (at(i + 1, j - 1, k + 1) === AIR) F[3 * size + f] = st;
                for (const d of [0, 1, 4, 5]) if (at(i + 1 + NB[d][0], j, k + 1 + NB[d][1]) === AIR) F[d * size + f] = st;
                yMax = Math.max(yMax, y0 + (j + 1) * s);
                continue;
            }
            if (c !== SOLID) {
                run = -1;
                if (c !== AIR && above !== SOLID && above !== c) {   // the fluid's top
                    const st = c === LAVA ? face(M.lava, b, FLUID | EMIT) : M.frozen[b] ? face(M.ice, b, FLUID) : face(M.water, b, FLUID);
                    F[2 * size + f] = st;
                }
                continue;
            }
            run++;
            const h = y0 + (j + 1) * s;
            if (run === 0) top = topBlock(b, h, i, k);
            // exposed faces: air or leaves next to the voxel (at the node's edge, the neighbour's ring); water next to it (drawn
            // under the translucent water). At the node's edge the column's side shows down to below its neighbour's top (a
            // neighbouring node of another level can be lower). At a chunk border the top few voxels get a skirt face, drawn only
            // while the chunk beyond it is an exact one: it closes the seam where the exact ground is lower than the LOD's
            let any = 0, wet = 0, skirt = 0;
            const up = above;
            if (open(up)) any |= 4; else if (up === WATER) wet |= 4;
            if (at(i + 1, j - 1, k + 1) === AIR) any |= 8;
            for (let n = 0; n < 4; n++) {
                const d = [0, 1, 4, 5][n], ni = i + 1 + NB[d][0], nk = k + 1 + NB[d][1], nb = at(ni, j, nk);
                if (open(nb)) any |= 1 << d;
                else if (nb === WATER) wet |= 1 << d;
                else if (edgeOf(d, i, k) && j >= low[n]) any |= 1 << d;
                else if (nb === SOLID && run < skirtRun && (d === 0 ? v.x0 + (i + 1) * s : d === 1 ? v.x0 + i * s : d === 4 ? v.z0 + (k + 1) * s : v.z0 + k * s) % 16 === 0) skirt |= 1 << d;
            }
            if (!any && !wet && !skirt) continue;
            let state;
            if (run === 0) state = leafTop && !(wet & 4) ? leafTop : top === M.snowyGrass ? M.snow : top;
            else if (run * s < 4 || (run === 1 && s <= 4)) state = M.under.get(top) ?? (dim === 'overworld' ? M.stone : top);
            else state = dim === 'nether' ? (top === M.basalt ? M.basalt : M.netherrack) : dim === 'end' ? M.endStone : h <= 8 ? M.deepslate : M.stone;
            for (let d = 0; d < 6; d++) {
                const bit = 1 << d;
                if (any & bit) F[d * size + f] = face(state, b, 0);
                else if (wet & bit) F[d * size + f] = face(state, b, WET);
                else if (skirt & bit) F[d * size + f] = face(state, b, SKIRT);
            }
            yMin = Math.min(yMin, y0 + j * s); yMax = Math.max(yMax, h);
        }
    }
    // greedy: per face direction and slice, rectangles of one state (and biome, flags)
    const opaque = [], water = [];
    const emit = (d, x, y, z, w, hh, c) => {
        const a = (x | z << 6 | y << 12 | d << 20 | (w - 1) << 23 | (c & FLUID ? 1 << 28 : 0) | (c & SKIRT ? 1 << 29 : 0) | (c & WET ? 1 << 30 : 0) | (c & EMIT ? 1 << 31 : 0)) >>> 0;
        const bw = ((hh - 1) | (c & 0xffff) << 8 | (c >>> 16 & 255) << 24) >>> 0;
        ((c & FLUID) && !(c & EMIT) && (c & 0xffff) === M.water ? water : opaque).push(a, bw);
    };
    if (!MASK || MASK.length < N * Math.max(N, R)) MASK = new Uint32Array(N * Math.max(N, R));
    const greedy = (W, H, get, put) => {   // mask W (u) x H (v): fill, then merge
        for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) MASK[v * W + u] = get(u, v);
        for (let v = 0; v < H; v++) for (let u = 0; u < W;) {
            const c = MASK[v * W + u];
            if (!c) { u++; continue; }
            let w = 1; while (u + w < W && MASK[v * W + u + w] === c) w++;
            let h = 1;
            grow: while (v + h < H && h < 256) { for (let t = 0; t < w; t++) if (MASK[(v + h) * W + u + t] !== c) break grow; h++; }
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
    const quads = new Uint32Array(opaque.length + water.length); quads.set(opaque); quads.set(water, opaque.length);
    return {quads, count: quads.length / 2, water: water.length / 2, hgrid, bgrid, y0: yMin, y1: yMax};
}
