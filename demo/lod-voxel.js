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
//   4. trees (overworld, the finer levels): the game's own tree features at their real places (lod-trees.js), as voxels of their
//      wood and leaves; coarser levels show a forest's canopy as its top block
//   5. block states: the column's top block from a per-biome stand-in for the surface rules (exact.js topState), a few blocks of
//      its under-layer, then stone / deepslate (netherrack, end stone); water, lava, ice (frozen oceans)
//   6. light: every open voxel's sky light (15 under the sky, less under leaves and overhangs), and per face the game's smooth
//      ambient occlusion at its corners (the 3 voxels in front of each corner)
//   7. mesh: the faces between voxels and what can be seen through (air, water), merged into rectangles of one state and shading
//      (greedy, per slice; tinted states per biome). Water's and ice's tops are drawn translucent over their floor.
//
// Steps 1-4 (the costly part) are kept in IndexedDB (chunk-cache.js), keyed by the world generator's id (version, code, data
// fingerprints, seed, dimension and cut), this format and this module's own fingerprint: a revisit only meshes.
//
// Output: quads as three u32 each, drawn as instanced quads (lod-view.js), opaque ones first, then `water` translucent ones:
//   word 0: x (5 bits) | z (5) << 5 | y (8) << 10 | face (3) << 18 | width - 1 (5) << 21 | fluid top (1) << 26 | skirt (1) << 27
//           | under water (1) << 28 | emissive (1) << 29 | node-edge wall (1) << 30 (hidden next to a node of the same level)
//   word 1: height - 1 (8) | block state (16) << 8 | biome (8) << 24
//   word 2: corner AO (4 x 2 bits: (u0 v0) (u1 v0) (u0 v1) (u1 v1), 3 = open) | sky light (4) << 8
// x, y, z: the voxel the rectangle starts at; face 0..5 = +X -X +Y -Y +Z -Z; width along x (faces ±Y, ±Z) or z (±X); height
// along z (±Y) or y (±X, ±Z).
import {SamplerContext, makeVolume} from './vanilla/density.js';
import {cacheGet, cachePut, cacheKeys} from './chunk-cache.js';
import {VBIOMES} from './exact.js';
import {plantTrees, TREE_BLOCKS, TREE_LEAF_COUNT} from './lod-trees.js';

export const LOD_N = 32, LOD_LEVELS = 6;
/** Bump when the cached voxel data's meaning changes (the module's fingerprint changes with every edit anyway). */
export const LOD_FORMAT = 4;
export const lodVoxel = L => 2 << L;
export const lodSize = L => LOD_N * (2 << L);

export const AIR = 0, SOLID = 1, WATER = 2, LAVA = 3, TREE = 16;   // TREE + k: lod-trees.js TREE_BLOCKS[k]
const TREE_L = 2;   // the levels up to this one get tree voxels (voxels of 2, 4: the trees themselves; 8: their crowns where they grow)
// interpolation cell sizes of each dimension's noise settings (xz, y): the corner grid's finest spacing
const CELL = {overworld: [4, 8], nether: [4, 8], end: [8, 4]};
const P = LOD_N + 2;   // a node's columns plus a ring of its neighbours' (faces at its edges, slopes)

/** A node's voxels: kept in this worker's memory (made ahead of the game data: lodPrefetch), else cached in IndexedDB, else made
 *  from the density (and planted with trees, then cached). */
async function nodeVoxels(world, m) {
    const t0 = performance.now(), cut = m.cut ?? world.cut, prefix = world.mapKey + `lod${LOD_FORMAT}|${m.fp ?? ''}|${world.dim === 'nether' ? cut : ''}|`, key = world.persist ? prefix + `${m.L},${m.nx},${m.nz}` : null;
    const mem = world.lodMem ??= new Map(), mk = prefix + `${m.L},${m.nx},${m.nz}`;
    let vox = mem.get(mk) ?? null, cached = !!vox, known = null;
    if (vox) mem.delete(mk);   // used once: the page keeps the mesh
    if (key && !vox) {
        // which nodes are stored at all: read once per worker world (a lookup that misses would cost a transaction)
        if (world.lodKnown?.prefix !== prefix) world.lodKnown = {prefix, keys: cacheKeys(prefix)};
        known = await world.lodKnown.keys;
        const b = known.has(key) ? await cacheGet(key) : null;
        if (b) { vox = decodeVox(b, m.L, world); cached = !!vox; }
    }
    const tDb = performance.now() - t0;
    let tTrees = 0;
    if (!vox) {
        vox = voxelize(world, m.L, m.nx, m.nz, cut);
        if (world.dim === 'overworld' && m.L <= TREE_L) { const t = performance.now(); vox.trees = await plantTrees(world, vox, tops(vox), P, m.L > 1) >= 0; tTrees = performance.now() - t; }
        if (key) { cachePut(key, encodeVox(vox)); (known ?? await world.lodKnown?.keys)?.add(key); }
    }
    vox.cut = cut;
    return {vox, cached, tDb, tTrees, t0, mk, mem};
}
/** One LOD node: its voxels (nodeVoxels), meshed. tinted(state): whether the state's colour depends on the biome. Returns the
 *  mesh and the node's height / biome grids. */
export async function lodJob(world, m, tinted) {
    const {vox, cached, tDb, tTrees, t0} = await nodeVoxels(world, m);
    const t1 = performance.now();
    const r = meshNode(world, vox, tinted);
    return {msg: {id: m.id, quads: r.quads, count: r.count, water: r.water, hgrid: r.hgrid, bgrid: r.bgrid, y0: r.y0, y1: r.y1, cached, genMs: t1 - t0, meshMs: performance.now() - t1, dbMs: tDb, parts: vox.parts && {...vox.parts, trees: tTrees}},
        transfer: [r.quads.buffer, r.hgrid.buffer, r.bgrid.buffer]};
}
/** A node's voxels made ahead (while the block models and textures still load: the world generator is all they need), kept in
 *  memory for the 'lod' job that will mesh them once they have arrived (and in IndexedDB). */
export async function lodPrefetch(world, m) {
    const {vox, mk, mem} = await nodeVoxels(world, m);
    mem.set(mk, vox);
    while (mem.size > 96) mem.delete(mem.keys().next().value);
    return {msg: {id: m.id, done: true}, transfer: []};
}

// ---- voxels ---------------------------------------------------------------------------------------------
/** The vertical frame of a dimension's voxels: block y of layer 0 and the layer count (the noise range only: above it the
 *  generator places nothing). */
function frame(world, s) {
    const g = world.gen, y0 = g.noiseMinY, top = g.noiseMinY + g.noiseHeight;
    return {y0, ny: Math.ceil((top - y0) / s)};
}
export function voxelize(world, L, nx, nz, cutY = world.cut) {   // cutY: the nether's cut (the page's #cut; the job carries it)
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
    const sea = fluid === AIR ? -1e9 : g.lodSea ?? g.seaLevel, cut = world.dim === 'nether' ? cutY : Infinity;   // (lodSea: a superflat world's water layers' top, vanilla/flat.js)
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
    dv.setInt32(0, v.L | (v.trees ? 256 : 0)); dv.setInt32(4, v.nx); dv.setInt32(8, v.nz); dv.setInt32(12, v.ny); dv.setInt16(16, v.jLo); dv.setInt16(18, v.jHi);
    out.set(v.bio, 20); out.set(v.cls, 20 + P * P);
    return out;
}
function decodeVox(b, L, world) {
    try {
        const dv = new DataView(b.buffer, b.byteOffset), s = lodVoxel(L), {y0, ny} = frame(world, s);
        if ((dv.getInt32(0) & 255) !== L || dv.getInt32(12) !== ny || b.length !== 20 + P * P + P * P * ny) return null;
        const nx = dv.getInt32(4), nz = dv.getInt32(8);
        return {L, nx, nz, s, x0: nx * LOD_N * s, z0: nz * LOD_N * s, y0, ny, jLo: dv.getInt16(16), jHi: dv.getInt16(18), trees: !!(dv.getInt32(0) & 256), bio: b.slice(20, 20 + P * P), cls: b.slice(20 + P * P)};
    } catch { return null; }
}

// ---- block states ---------------------------------------------------------------------------------------
// forested biomes: [leaves block, share of the ground under canopy]. Levels with tree voxels (lod-trees.js) don't need it; the
// coarser ones show a forest's canopy as its columns' top block (every column: a coherent canopy, no leaves-or-grass speckle)
const CANOPY = [[/^dark_forest$/, 'dark_oak_leaves', 0.9], [/^pale_garden$/, 'pale_oak_leaves', 0.85], [/^(jungle|bamboo_jungle)$/, 'jungle_leaves', 0.85],
    [/^sparse_jungle$/, 'jungle_leaves', 0.45], [/^(old_growth_pine_taiga|old_growth_spruce_taiga)$/, 'spruce_leaves', 0.75], [/^taiga$/, 'spruce_leaves', 0.7],
    [/^snowy_taiga$/, 'spruce_leaves', 0.5], [/^birch_forest$/, 'birch_leaves', 0.75], [/^old_growth_birch_forest$/, 'birch_leaves', 0.75], [/^forest$/, 'oak_leaves', 0.7],
    [/^flower_forest$/, 'oak_leaves', 0.5], [/^windswept_forest$/, 'spruce_leaves', 0.5], [/^grove$/, 'spruce_leaves', 0.45], [/^cherry_grove$/, 'cherry_leaves', 0.55],
    [/^swamp$/, 'oak_leaves', 0.4], [/^mangrove_swamp$/, 'mangrove_leaves', 0.7], [/^wooded_badlands$/, 'oak_leaves', 0.3],
    [/^(savanna|savanna_plateau|windswept_savanna)$/, 'acacia_leaves', 0.15], [/^dappled_forest$/, 'oak_leaves', 0.6]];
function materials(world) {
    if (world.lodMat) return world.lodMat;
    const id = n => world.idOf('minecraft:' + n), names = VBIOMES.map(n => n.replace(/^minecraft:/, ''));
    const M = {stone: id('stone'), deepslate: id('deepslate'), dirt: id('dirt'), sandstone: id('sandstone'), redSandstone: id('red_sandstone'), terracotta: id('terracotta'),
        gravel: id('gravel'), mud: id('mud'), snow: id('snow_block'), water: id('water'), lava: id('lava'), ice: id('ice'), packedIce: id('packed_ice'), netherrack: id('netherrack'),
        soulSoil: id('soul_soil'), basalt: id('basalt'), endStone: id('end_stone'), grass: id('grass_block'), snowyGrass: world.resolveName('minecraft:grass_block[snowy=true]'),
        sand: id('sand'), redSand: id('red_sand'), podzol: id('podzol'), mycelium: id('mycelium'), clay: id('clay'), calcite: id('calcite')};
    // the block under a top block (a few blocks of it before stone), as the surface rules lay them
    M.under = new Map([[M.grass, M.dirt], [M.snowyGrass, M.dirt], [M.podzol, M.dirt], [M.mycelium, M.dirt], [M.sand, M.sandstone], [M.redSand, M.redSandstone],
        [M.mud, M.mud], [M.gravel, M.gravel], [M.terracotta, M.terracotta], [M.snow, M.snow], [M.calcite, M.calcite], [M.packedIce, M.packedIce]]);
    M.canopy = names.map(n => { const c = CANOPY.find(([re]) => re.test(n)); return c && c[2] >= 0.4 ? id(c[1]) : 0; });
    M.frozen = names.map(n => /frozen/.test(n));
    M.tree = TREE_BLOCKS.map(n => id(n));
    return world.lodMat = M;
}
/** The highest solid (terrain) layer of every padded column (-1: none). */
export function tops(v) {
    const C = P * P, t = new Int16Array(C);
    for (let c = 0; c < C; c++) { let j = v.jHi; while (j >= 0 && v.cls[j * C + c] !== SOLID) j--; t[c] = j; }
    return t;
}

// ---- mesh -----------------------------------------------------------------------------------------------
// a face in the greedy mask: state (16 bits) | biome (8) << 16 | flags << 24 (fluid top, skirt, under water, emissive, glass, HAS, edge);
// and its shading: corner AO (4 x 2 bits) | sky light << 8
const FLUID = 1 << 24, SKIRT = 1 << 25, WET = 1 << 26, EMIT = 1 << 27, GLASS = 1 << 28, HAS = 1 << 29, EDGE = 1 << 30;
let F = null, F2 = null, MASK = null, MASK2 = null;   // per-face buffers (reused between jobs)
// per face direction: the normal, then the face's width (u) and height (v) axes as the vertex shader lays them out
const NRM = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const UAX = [[0, 0, 1], [0, 0, 1], [1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0]], VAX = [[0, 1, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1], [0, 1, 0], [0, 1, 0]];
const FULL = 0xff | 15 << 8;   // no occlusion, full sky light
function meshNode(world, v, tinted) {
    const {s, y0, ny, cls, bio, L} = v, N = LOD_N, M = materials(world), sea = world.gen.seaLevel, C = P * P, dim = world.dim;
    const topS = tops(v);   // column tops (highest terrain voxel: the biome readout, slopes, skirts)
    const jCut = dim === 'nether' ? Math.floor(((v.cut ?? world.cut) + 1 - y0) / s - 0.5) : 1e9;   // voxels reaching the nether's cut (voxelize)
    let jT = v.jHi;   // trees reach above the terrain
    for (let j = ny - 1; j > jT; j--) { let any = false; for (let c = 0; c < C && !any; c++) any = cls[j * C + c] >= TREE; if (any) { jT = j; break; } }
    const jA = Math.max(0, v.jLo - 1), jB = jT, R = jB - jA + 1;   // the layers that can hold faces
    const at = (i, j, k) => j < 0 ? SOLID : j >= ny ? AIR : cls[j * C + Math.max(0, Math.min(P - 1, k)) * P + Math.max(0, Math.min(P - 1, i))];
    const opaque = c => c === SOLID || c >= TREE;
    const hOf = (i, k) => y0 + (topS[k * P + i] + 1) * s;
    const hgrid = new Float32Array(N * N), bgrid = new Uint8Array(N * N);
    let yMin = 1e9, yMax = -1e9;
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
        const c = (k + 1) * P + i + 1, ts = topS[c];
        let tf = jB; while (tf >= 0 && (cls[tf * C + c] === AIR || cls[tf * C + c] >= TREE)) tf--;
        hgrid[k * N + i] = tf > ts ? Math.max(sea, y0 + (ts + 1) * s) : y0 + (ts + 1) * s; bgrid[k * N + i] = bio[c];
        if (tf > ts) { yMax = Math.max(yMax, sea); yMin = Math.min(yMin, sea - 1); }
    }
    // sky light of every open voxel (Voxy keeps the light of the voxel in front of a face): 15 under the open sky, 1 less a block
    // through leaves (as the game), and sideways a block's worth less per block; inside solid ground and wood 0
    const SL = new Uint8Array((R + 1) * C);   // layers jA .. jB + 1
    SL.fill(15, R * C);
    for (let j = jB; j >= jA; j--) {
        const o = (j - jA) * C, up = o + C, row = j * C;
        for (let c = 0; c < C; c++) { const cl = cls[row + c]; SL[o + c] = cl === SOLID || cl >= TREE + TREE_LEAF_COUNT ? 0 : cl >= TREE ? Math.max(0, SL[up + c] - s) : SL[up + c]; }
        for (let k = 0; k < P; k++) {   // sideways: four sweeps over the open voxels
            const r = o + k * P, q = row + k * P;
            for (let i = 1; i < P; i++) if (cls[q + i] === AIR && SL[r + i - 1] - s > SL[r + i]) SL[r + i] = SL[r + i - 1] - s;
            for (let i = P - 2; i >= 0; i--) if (cls[q + i] === AIR && SL[r + i + 1] - s > SL[r + i]) SL[r + i] = SL[r + i + 1] - s;
        }
        for (let i = 0; i < P; i++) {
            for (let k = 1; k < P; k++) { const a = o + k * P + i; if (cls[row + k * P + i] === AIR && SL[a - P] - s > SL[a]) SL[a] = SL[a - P] - s; }
            for (let k = P - 2; k >= 0; k--) { const a = o + k * P + i; if (cls[row + k * P + i] === AIR && SL[a + P] - s > SL[a]) SL[a] = SL[a + P] - s; }
        }
    }
    // the nether and the End have no sky light (the game lights them evenly): their faces are all lit, only the AO shades them
    const light = (i, j, k) => dim !== 'overworld' || j > jB ? 15 : j < jA ? 0 : SL[(j - jA) * C + Math.max(0, Math.min(P - 1, k)) * P + Math.max(0, Math.min(P - 1, i))];
    // a face's shading: smooth AO at its 4 corners (the game's rule over the 3 voxels in front of each corner) and its sky light
    const occ = (i, j, k) => opaque(at(i, j, k)) ? 1 : 0;
    const shade = (d, ii, j, kk) => {
        const n = NRM[d], U = UAX[d], V = VAX[d], fi = ii + n[0], fj = j + n[1], fk = kk + n[2];
        let ao = 0;
        for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
            const du = 2 * a - 1, dv = 2 * b - 1;
            const s1 = occ(fi + du * U[0], fj + du * U[1], fk + du * U[2]), s2 = occ(fi + dv * V[0], fj + dv * V[1], fk + dv * V[2]);
            const cc = occ(fi + du * U[0] + dv * V[0], fj + du * U[1] + dv * V[1], fk + du * U[2] + dv * V[2]);
            ao |= (s1 && s2 ? 0 : 3 - s1 - s2 - cc) << 2 * (a + 2 * b);
        }
        return ao | light(fi, fj, fk) << 8;
    };
    const size = N * N * R;
    if (!F || F.length < size * 6) { F = new Uint32Array(size * 6); F2 = new Uint16Array(size * 6); }
    F.fill(0, 0, size * 6);
    const fi = (i, j, k) => ((j - jA) * N + k) * N + i;   // interior voxel index
    const face = (state, b, flags) => (state | (tinted(state) ? b << 16 : 0) | flags | HAS) >>> 0;
    const topBlock = (b, h, i, k) => {
        const ii = i + 1, kk = k + 1, dx = hOf(ii + 1, kk) - hOf(ii - 1, kk), dz = hOf(ii, kk + 1) - hOf(ii, kk - 1);
        return world.topState(b, h, Math.max(Math.abs(dx), Math.abs(dz)) / (2 * s));
    };
    // chunk borders inside the node get skirts (levels 0-2 only: coarser nodes never border exact chunks), drawn only while the
    // chunk beyond is an exact one: from the voxel's top down to a margin below the lower of the two columns' tops (the exact
    // ground there is within about a voxel of the LOD's), so a cliff's foot leaves no crack either
    const skirtM = L <= 2 ? Math.max(8, 2 * s) : -1;
    const SIDES = [0, 1, 4, 5];
    const edgeOf = (d, i, k) => d === 0 ? i === N - 1 : d === 1 ? i === 0 : d === 4 ? k === N - 1 : k === 0;
    for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) {
        const ii = i + 1, kk = k + 1, c0 = kk * P + ii, b = bio[c0], own = topS[c0];
        const canopy = L > TREE_L || !v.trees ? M.canopy[b] : 0;   // no tree voxels at this level: the forest's canopy as the top block
        // the lowest a neighbouring node of another level may show of this column's edge: its side reaches below it
        const low = SIDES.map(d => Math.min(own, topS[(kk + NRM[d][2]) * P + ii + NRM[d][0]]) - 3);
        let run = -1, top = 0;   // run: solid voxels since the last open voxel above; top: the block the run starts with
        for (let j = jB; j >= jA; j--) {
            const c = at(ii, j, kk), f = fi(i, j, k);
            if (c === AIR) { run = -1; continue; }
            if (c === WATER || c === LAVA) {
                run = -1;
                const above = at(ii, j + 1, kk);
                if (above === AIR || above >= TREE && above < TREE + TREE_LEAF_COUNT) {   // the fluid's top (frozen oceans: ice, translucent too)
                    F[2 * size + f] = c === LAVA ? face(M.lava, b, FLUID | EMIT) : M.frozen[b] ? face(M.ice, b, FLUID | GLASS) : face(M.water, b, FLUID);
                    F2[2 * size + f] = FULL;
                }
                continue;
            }
            let state;
            const tree = c >= TREE, vTop = y0 + (j + 1) * s;
            if (tree) { run = -1; state = M.tree[c - TREE]; }
            else {
                run++;
                if (run === 0) {
                    top = topBlock(b, vTop, i, k); state = canopy && at(ii, j + 1, kk) === AIR ? canopy : top === M.snowyGrass ? M.snow : top;
                    if (j >= jCut) { top = top === M.basalt ? M.basalt : M.netherrack; state = top; }   // the nether's cut: a cross-section, not its floor
                }
                else if (run * s < 4 || (run === 1 && s <= 4)) state = M.under.get(top) ?? (dim === 'overworld' ? M.stone : top);
                else state = dim === 'nether' ? (top === M.basalt ? M.basalt : M.netherrack) : dim === 'end' ? M.endStone : vTop <= 8 ? M.deepslate : M.stone;
            }
            // exposed faces: air next to the voxel (at the node's edge, the neighbour's ring); water or lava next to it (drawn under
            // the translucent water). At the node's edge a column's side shows down to below its neighbour's top (a neighbouring
            // node of another level can be lower); at a chunk border the skirt (above)
            let drawn = false;
            for (let d = 0; d < 6; d++) {
                const n = NRM[d], nb = at(ii + n[0], j + n[1], kk + n[2]);
                let flags = -1;
                if (nb === AIR) flags = 0;
                else if (nb === WATER || nb === LAVA) flags = WET;
                else if (!tree && d !== 2 && d !== 3) {
                    if (edgeOf(d, i, k) && j >= low[SIDES.indexOf(d)]) flags = EDGE;   // drawn only next to a node of another level (lod-view.js)
                    else if (skirtM > 0 && nb === SOLID && (d === 0 ? v.x0 + (i + 1) * s : d === 1 ? v.x0 + i * s : d === 4 ? v.z0 + (k + 1) * s : v.z0 + k * s) % 16 === 0
                        && vTop > Math.min(hOf(ii, kk), hOf(ii + n[0], kk + n[2])) - skirtM) flags = SKIRT;
                }
                if (flags < 0) continue;
                F[d * size + f] = face(state, b, flags); F2[d * size + f] = flags === SKIRT ? FULL : shade(d, ii, j, kk);
                drawn = true;
            }
            if (drawn) { yMin = Math.min(yMin, y0 + j * s); yMax = Math.max(yMax, vTop); }
        }
    }
    // greedy: per face direction and slice, rectangles of one state (and biome, flags, shading)
    const opaqueQ = [], glass = [];
    const emit = (d, x, y, z, w, hh, c, sh) => {
        const a = (x | z << 5 | y << 10 | d << 18 | (w - 1) << 21 | (c & FLUID ? 1 << 26 : 0) | (c & SKIRT ? 1 << 27 : 0) | (c & WET ? 1 << 28 : 0) | (c & EMIT ? 1 << 29 : 0) | (c & EDGE ? 1 << 30 : 0)) >>> 0;
        const bw = ((hh - 1) | (c & 0xffff) << 8 | (c >>> 16 & 255) << 24) >>> 0;
        ((c & FLUID) && !(c & EMIT) ? glass : opaqueQ).push(a, bw, sh);
    };
    const MS = N * Math.max(N, R);
    if (!MASK || MASK.length < MS) { MASK = new Uint32Array(MS); MASK2 = new Uint16Array(MS); }
    const greedy = (W, H, base, idx, put) => {   // mask W (u) x H (v): fill, then merge
        for (let vv = 0; vv < H; vv++) for (let u = 0; u < W; u++) { const q = base + idx(u, vv); MASK[vv * W + u] = F[q]; MASK2[vv * W + u] = F2[q]; }
        for (let vv = 0; vv < H; vv++) for (let u = 0; u < W;) {
            const c = MASK[vv * W + u], sh = MASK2[vv * W + u];
            if (!c) { u++; continue; }
            let w = 1; while (u + w < W && MASK[vv * W + u + w] === c && MASK2[vv * W + u + w] === sh) w++;
            let h = 1;
            grow: while (vv + h < H && h < 256) { for (let t = 0; t < w; t++) if (MASK[(vv + h) * W + u + t] !== c || MASK2[(vv + h) * W + u + t] !== sh) break grow; h++; }
            for (let r = 0; r < h; r++) MASK.fill(0, (vv + r) * W + u, (vv + r) * W + u + w);
            put(u, vv, w, h, c, sh); u += w;
        }
    };
    for (let d = 0; d < 6; d++) {
        const base = d * size;
        if (d === 2 || d === 3) for (let j = jA; j <= jB; j++) greedy(N, N, base, (u, vv) => fi(u, j, vv), (u, vv, w, h, c, sh) => emit(d, u, j, vv, w, h, c, sh));
        else if (d === 0 || d === 1) for (let i = 0; i < N; i++) greedy(N, R, base, (u, vv) => fi(i, vv + jA, u), (u, vv, w, h, c, sh) => emit(d, i, vv + jA, u, w, h, c, sh));
        else for (let k = 0; k < N; k++) greedy(N, R, base, (u, vv) => fi(u, vv + jA, k), (u, vv, w, h, c, sh) => emit(d, u, vv + jA, k, w, h, c, sh));
    }
    if (yMin > yMax) { yMin = y0; yMax = y0; }
    const quads = new Uint32Array(opaqueQ.length + glass.length); quads.set(opaqueQ); quads.set(glass, opaqueQ.length);
    return {quads, count: quads.length / 3, water: glass.length / 3, hgrid, bgrid, y0: yMin, y1: yMax};
}
