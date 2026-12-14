// lod-trees.js — trees for the far terrain's voxels (lod-voxel.js), from the game's own tree placement and tree features.
//
// The decoration step's vegetal features (demo/vanilla/decorate.js) are run per chunk with the game's feature seeds, but only the
// ones that grow trees (tree, huge mushrooms and the selectors that pick them), and on a stand-in world instead of real chunks:
// its ground is the LOD node's voxel column tops (grass, mud, sand per biome; water up to the sea), its biomes the node's surface
// biomes, and the blocks the trees write go into a sparse map (so trees still see each other, as in the game). The trees come
// out where the exact chunks will have them, in their real shapes (oaks, fancy oaks, birches, spruces and pines, dark oaks,
// jungle giants, acacias, cherries, mangroves, pale oaks…), give or take a block or two of ground height. Then every LOD voxel
// a tree reaches takes its most common wood or leaves (a coarser voxel keeps its most opaque child: any leaf fills a voxel).
//
// Per chunk this costs about as much as the trees have blocks, so only the finer levels run it (lod-voxel.js); coarser levels
// use the biome's canopy as the top block.
import {DecoRandom} from './vanilla/features/rand.js';

/** Wood and leaves the far terrain knows (voxel class 16 + index). */
export const TREE_BLOCKS = ['oak_leaves', 'spruce_leaves', 'birch_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves', 'cherry_leaves',
    'azalea_leaves', 'flowering_azalea_leaves', 'pale_oak_leaves', 'brown_mushroom_block', 'red_mushroom_block',
    'oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log', 'pale_oak_log', 'mangrove_roots', 'muddy_mangrove_roots', 'mushroom_stem',
    'oak_wood', 'spruce_wood', 'birch_wood', 'jungle_wood', 'acacia_wood', 'dark_oak_wood', 'mangrove_wood', 'cherry_wood', 'pale_oak_wood'];
export const TREE_LEAF_COUNT = 13;   // the first 13 are canopy (leaves, mushroom caps)
const TREE_TYPES = new Set(['tree', 'huge_red_mushroom', 'huge_brown_mushroom']);
const SELECTORS = new Set(['random_selector', 'simple_random_selector', 'random_boolean_selector', 'weighted_random_selector']);
const VEGETAL = 9;   // GenerationStep.Decoration.VEGETAL_DECORATION

// canopy of a tree feature for the placement-only mode: [foliage placer, radius (blocks), depth below the top, extra height]
const CROWN = {blob_foliage_placer: [2, 3, 1], fancy_foliage_placer: [3, 5, 1], spruce_foliage_placer: [2.5, 0.65, 1], pine_foliage_placer: [1.5, 4, 1],
    acacia_foliage_placer: [3, 2, 1], dark_oak_foliage_placer: [3.5, 4, 1], jungle_foliage_placer: [4, 4, 1], mega_pine_foliage_placer: [4, 0.7, 1],
    cherry_foliage_placer: [4.5, 5, 1], random_spread_foliage_placer: [3, 3, 1], bush_foliage_placer: [2, 2, 0]};
const nameOf = p => { const n = p?.id ?? p?.Name ?? p?.state?.Name ?? p?.state?.id ?? p?.entries?.[0]?.data?.Name ?? p?.entries?.[0]?.data?.id; return typeof n === 'string' ? (n.includes(':') ? n : 'minecraft:' + n) : null; };
const mean = v => typeof v === 'number' ? v : v?.type?.endsWith('uniform') ? (v.min_inclusive + v.max_inclusive) / 2 : v?.type?.endsWith('constant') ? v.value : v?.distribution ? v.distribution.reduce((a, e) => a + e.data * e.weight, 0) / v.distribution.reduce((a, e) => a + e.weight, 0) : 2;
/** A tree feature's crown for the placement-only mode: {k (leaves), kw (wood), h (trunk height), r, d (depth)}. */
function crownOf(j, kOf) {
    if (j.crown) return j.crown;
    const t = j.type.replace('minecraft:', '');
    if (t !== 'tree') return j.crown = {k: kOf.get(t === 'huge_red_mushroom' ? 'minecraft:red_mushroom_block' : 'minecraft:brown_mushroom_block'), kw: kOf.get('minecraft:mushroom_stem'), h: 6, r: t === 'huge_red_mushroom' ? 2.5 : 3.5, d: t === 'huge_red_mushroom' ? 4 : 1};
    const c = j.config ?? j, tp = c.trunk_placer ?? {}, fp = c.foliage_placer ?? {}, [r, d, up] = CROWN[fp.type?.replace('minecraft:', '')] ?? [2, 3, 1];
    const h = (tp.base_height ?? 5) + ((tp.height_rand_a ?? 0) + (tp.height_rand_b ?? 0)) / 2;
    return j.crown = {k: kOf.get(nameOf(c.foliage_provider)) ?? 0, kw: kOf.get(nameOf(c.trunk_provider)) ?? 13, h: h + up, r: Math.max(r, mean(fp.radius) + 0.5), d: d < 1 ? d * h : d};
}

/** The tree features' context of a worker world (lazy; null when the feature code can't load). On a stand-in world with grow()
 *  (placement only: cheap, for the coarser levels) a tree feature records where it would grow instead of growing. */
async function context(world) {
    const slot = 'treeCtx';
    if (world[slot] !== undefined) return world[slot];
    try {
        const [{createFeatureContext}, {HM}] = await Promise.all([import('./vanilla/features/index.js'), import('./vanilla/features/world.js')]);
        const cg = world.cg, G = cg.gen, loader = world.loader;
        const genCtx = {minY: Math.max(G.minY, G.settings.noise.min_y), height: Math.min(G.height, G.genDepth ?? G.height), seaLevel: G.seaLevel};
        const K = createFeatureContext(loader, cg.biomes, {seaLevel: G.seaLevel, worldSeed: BigInt.asIntN(64, BigInt(G.seed)), gen: genCtx, genDepth: G.genDepth ?? G.height});
        const B = K.B, json = id => loader.json(`minecraft/worldgen/feature/${id.slice(10)}.json`);
        // does a configured feature (JSON or id) grow trees, directly or through a selector
        const placedJson = p => typeof p === 'string' ? loader.json(`minecraft/worldgen/placed_feature/${(p.includes(':') ? p : 'minecraft:' + p).slice(10)}.json`) : p;
        const grows = (f, depth = 0) => {
            const j = typeof f === 'string' ? json(f.includes(':') ? f : 'minecraft:' + f) : f, t = j?.type?.replace('minecraft:', '');
            if (!t || depth > 5) return false;
            if (TREE_TYPES.has(t)) return true;
            if (!SELECTORS.has(t)) return false;
            const subs = t === 'random_selector' ? [...j.features.map(w => w.feature), j.default] : t === 'simple_random_selector' ? j.features
                : t === 'random_boolean_selector' ? [j.feature_true, j.feature_false] : j.features.map(e => e.data);
            return subs.some(p => grows(placedJson(p).feature, depth + 1));
        };
        // only tree features and the selectors leading to them are compiled; anything else a selector picks places nothing
        const orig = K.compileFeature;
        K.compileFeature = f => {
            const j = typeof f === 'string' ? json(f.includes(':') ? f : 'minecraft:' + f) : f, t = j?.type?.replace('minecraft:', '');
            if (TREE_TYPES.has(t)) { const real = orig(f); return (L, r, x, y, z) => L.grow ? (L.grow(x, y, z, j), true) : real(L, r, x, y, z); }
            return SELECTORS.has(t) && grows(j) ? orig(f) : () => false;
        };
        const list = K.featureOrder[VEGETAL] ?? [];
        const trees = list.map(id => { try { return grows(placedJson(id).feature) ? K.compilePlaced(id) : null; } catch { return null; } });
        // per generator biome: its vegetal features' global indices that grow trees
        const perBiome = K.biomeFeatures.map(bf => (bf[VEGETAL] ?? []).map(f => list.indexOf(f)).filter(i => i >= 0 && trees[i]));
        const names = TREE_BLOCKS.map(n => 'minecraft:' + n), kOf = new Map(names.map((n, k) => [n, k]));
        const ground = {grass: B.state('minecraft:grass_block'), dirt: B.state('minecraft:dirt'), stone: B.state('minecraft:stone'), sand: B.state('minecraft:sand'),
            mud: B.state('minecraft:mud'), water: B.state('minecraft:water'), air: 0, podzol: B.state('minecraft:podzol')};
        const pageToGen = new Int16Array(256).fill(-1); world.gid.forEach((p, g) => { if (p >= 0 && pageToGen[p] < 0) pageToGen[p] = g; });
        const kind = cg.biomes.names.map(n => /mangrove/.test(n) ? 'mud' : /desert|beach|badlands/.test(n) ? 'sand' : /old_growth_(pine|spruce)/.test(n) ? 'podzol' : 'grass');
        return world[slot] = {K, B, HM, trees, perBiome, kOf, ground, pageToGen, kind, minY: G.minY, maxY: G.minY + G.height, seed: BigInt.asIntN(64, BigInt(G.seed)), sea: G.seaLevel};
    } catch (e) {
        console.warn('lod: tree features unavailable', e);
        return world[slot] = null;
    }
}

/** Trees over a voxelized node v (lod-voxel.js voxelize: cls, bio, s, x0, z0, y0, ny, P padded columns). top(c): the column's
 *  highest solid layer (-1: none). Writes tree voxels (16 + TREE_BLOCKS index) into v.cls over air and water. Returns the number
 *  of trees placed (or -1 without the feature code). */
export async function plantTrees(world, v, top, P, stamp = false) {
    const T = await context(world);
    if (!T) return -1;
    const {K, B, HM, trees, perBiome, kOf, ground, pageToGen, kind, minY, maxY, sea} = T;
    const {s, x0, z0, y0, ny, cls, bio} = v, C = P * P, span = (P - 2) * s;
    // the stand-in ground: a column's top (first free y), clamped to the padded node
    const col = (x, z) => { const i = Math.max(0, Math.min(P - 1, Math.floor((x - x0) / s) + 1)), k = Math.max(0, Math.min(P - 1, Math.floor((z - z0) / s) + 1)); return k * P + i; };
    const hOf = c => top[c] < 0 ? minY : y0 + (top[c] + 1) * s;
    const wetOf = c => { const t = top[c]; return t + 1 < ny && cls[(t + 1) * C + c] === 2; };
    const gb = c => { const g = pageToGen[bio[c]]; return g < 0 ? 0 : g; };
    // blocks the trees write: key = local x | local z << 11 | (y - minY) << 22 (x, z within the node and a 2-chunk margin)
    const ox = x0 - 32, oz = z0 - 32, placed = new Map();
    const key = (x, y, z) => (x - ox) + (z - oz) * 2048 + (y - minY) * 4194304;
    const terrain = (x, y, z) => {
        const c = col(x, z), h = hOf(c);
        if (y >= h) return y < sea && wetOf(c) ? ground.water : ground.air;
        if (y < h - 4) return ground.stone;
        return y === h - 1 ? ground[kind[gb(c)]] : ground.dirt;
    };
    const L = {
        lod: true, minY, maxY, height: maxY - minY, B, seaLevel: sea, cx: 0, cz: 0,
        getBlock(x, y, z) { if (y < minY || y >= maxY) return 0; const b = placed.get(key(x, y, z)); return b === undefined ? terrain(x, y, z) : b; },
        isOutsideBuildHeight: y => y < minY || y >= maxY,
        isInsideBuildHeight: y => y >= minY && y < maxY,
        canWrite: () => true,
        setBlock(x, y, z, id) { if (y >= minY && y < maxY && x >= ox && z >= oz && x < ox + 2048 && z < oz + 2048) placed.set(key(x, y, z), id); return true; },
        setBlockRaw(x, y, z, id) { L.setBlock(x, y, z, id); },
        getHeight(type, x, z) {
            const c = col(x, z), h = hOf(c);
            return type === HM.OCEAN_FLOOR || type === HM.OCEAN_FLOOR_WG || type === HM.MOTION_BLOCKING_NO_LEAVES && !wetOf(c) ? h : wetOf(c) ? Math.max(h, sea) : h;
        },
        biomeId: (x, y, z) => gb(col(x, z)),
        biomeName: (x, y, z) => world.cg.biomes.names[gb(col(x, z))],
        random: () => rnd,
        rawBrightness: () => 15,
        markPost() {},
    };
    if (stamp) L.grow = (x, y, z, j) => { grown.push(x, y, z, j); };   // placement only
    const grown = [];
    const rnd = new DecoRandom(), random = new DecoRandom();
    // every chunk whose trees can reach into the node (a chunk's trees stay within ~1 chunk of it)
    const c0x = Math.floor(x0 / 16) - 1, c1x = Math.floor((x0 + span - 1) / 16) + 1, c0z = Math.floor(z0 / 16) - 1, c1z = Math.floor((z0 + span - 1) / 16) + 1;
    let n = 0;
    for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
        // the biomes the game would decorate this chunk with (its 3x3 chunks' biomes): the node's surface biomes there
        const idx = new Set();
        for (let z = cz * 16 - 16; z < cz * 16 + 32; z += Math.min(8, s)) for (let x = cx * 16 - 16; x < cx * 16 + 32; x += Math.min(8, s)) for (const i of perBiome[gb(col(x, z))]) idx.add(i);
        if (!idx.size) continue;
        const dec = random.setDecorationSeed(T.seed, cx << 4, cz << 4);
        for (const i of [...idx].sort((a, b) => a - b)) {
            random.setFeatureSeed(dec, i, VEGETAL);
            try { if (trees[i].place(L, random, cx << 4, minY, cz << 4, true)) n++; } catch { /* a feature that needs more of the world than the stand-in has */ }
        }
    }
    if (stamp) {   // each tree's crown as a box of leaves voxels (any voxel it touches: the most opaque child), the trunk below it
        for (let t = 0; t < grown.length; t += 4) {
            const x = grown[t], y = grown[t + 1], z = grown[t + 2], cr = crownOf(grown[t + 3], kOf);
            const i0 = Math.floor((x - cr.r - x0) / s) + 1, i1 = Math.floor((x + 1 + cr.r - x0) / s) + 1, k0 = Math.floor((z - cr.r - z0) / s) + 1, k1 = Math.floor((z + 1 + cr.r - z0) / s) + 1;
            const ja = Math.floor((y + cr.h - cr.d - y0) / s), jb = Math.floor((y + cr.h - y0) / s);
            for (let j = Math.max(0, ja); j <= Math.min(ny - 1, jb); j++) for (let k = Math.max(0, k0); k <= Math.min(P - 1, k1); k++) for (let i = Math.max(0, i0); i <= Math.min(P - 1, i1); i++) {
                const vi = j * C + k * P + i; if (cls[vi] === 0 || cls[vi] === 2) cls[vi] = 16 + cr.k;
            }
        }
        return n;
    }
    if (!placed.size) return n;
    // into voxels: per voxel the counts of wood and leaves blocks and the most recent kind of each
    const R = new Map();
    for (const [k, id] of placed) {
        const t = kOf.get(B.blockName(id));
        if (t === undefined) continue;
        const x = k % 2048 + ox, z = Math.floor(k / 2048) % 2048 + oz, y = Math.floor(k / 4194304) + minY;
        const i = Math.floor((x - x0) / s) + 1, kk = Math.floor((z - z0) / s) + 1, j = Math.floor((y - y0) / s);
        if (i < 0 || kk < 0 || i >= P || kk >= P || j < 0 || j >= ny) continue;
        const vi = j * C + kk * P + i;
        let r = R.get(vi); if (!r) R.set(vi, r = [0, 0, 0, 0]);
        if (t < TREE_LEAF_COUNT) { r[0]++; r[1] = t; } else { r[2]++; r[3] = t; }
    }
    for (const [vi, r] of R) {
        const c = cls[vi];
        if (c !== 0 && c !== 2) continue;   // air and water only (never into the ground)
        cls[vi] = 16 + (r[2] > r[0] ? r[3] : r[0] ? r[1] : r[3]);   // leaves, unless the voxel is mostly wood
    }
    return n;
}
