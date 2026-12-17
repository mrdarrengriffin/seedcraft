// world.js — the deterministic world generator, shared by every worker and the main thread.
//
// The approximate generator: the same *shape* of pipeline as the game's, much smaller:
//   1. 2D climate noise -> column height + biome           (Minecraft: continentalness, erosion, …)
//   2. 3D density on a coarse 4x8x4 grid, interpolated     (Minecraft's "noise cells") + caves, lava, ores
//   3. surface rules, trees, plants, kelp and seagrass
//   4. structures from the game's own templates            (structures.js)
//   5. sky + block light (flood fill, settled across chunk edges), then meshing: one 12-byte instance per visible model quad
// Blocks are real Minecraft block states (ids from assets.js), so every block draws with the
// game's own model and textures — or the procedural stand-ins when no jar is loaded.
import {piecesIn, stampPieces, setStructureAssets} from './structures.js';
import {ExactWorld, NB_OFFSETS as NB_OFFSETS_W, recBuffers, VBIOMES} from './exact.js';
import {chunkNBT, chunkSections, chunkStatus} from './schematic.js';
import {STATES} from './vanilla/surface.js';
import {seed32} from './seed.js';
import {lodJob, lodPrefetch} from './lod-voxel.js';
import {renderSlice} from './xray-map.js';

export const CHUNK = 16, MINY = -64, HEIGHT = 384, SEA = 63;   // Minecraft 1.18+: Y -64 .. 319
export const DEEP_OCEAN = 0, OCEAN = 1, BEACH = 2, PLAINS = 3, FOREST = 4, DESERT = 5, SNOWY_PLAINS = 6,
    TAIGA = 7, STONY_PEAKS = 8, SNOWY_PEAKS = 9, RIVER = 10;
export const BIOMES = [
    {name: 'Deep Ocean', color: [0, 0, 80], trees: 0}, {name: 'Ocean', color: [0, 0, 112], trees: 0},
    {name: 'Beach', color: [250, 222, 85], trees: 0}, {name: 'Plains', color: [141, 179, 96], trees: 0.004},
    {name: 'Forest', color: [5, 102, 33], trees: 0.05}, {name: 'Desert', color: [250, 148, 24], trees: 0},
    {name: 'Snowy Plains', color: [255, 255, 255], trees: 0.006}, {name: 'Taiga', color: [11, 102, 89], trees: 0.04},
    {name: 'Stony Peaks', color: [123, 143, 116], trees: 0}, {name: 'Snowy Peaks', color: [196, 196, 196], trees: 0},
    {name: 'River', color: [0, 0, 255], trees: 0},
];

// ---- assets (block states, quads) from assets.js ----------------------------------------------
let QE = null, A = null, S = null, SF = null, QC = null, QI = null, QS = null, QN = null, EM = null, QA = null, QD = null, SFL = null, SAM = null, FQ0 = null, SS0, SSN, SO0, SON, ST, OQ0, OQN, OW, SOFF;
export function setAssets(payload) {
    A = payload; S = A.terrain; SF = A.stateFlags; QC = A.quadCull; QI = A.quadInfo; QS = A.stateQuadStart; QN = A.stateQuadCount; EM = A.stateEmit; QA = A.quadAO;
    QD = A.quadDir; SFL = A.stateFluid; SAM = A.stateAmount; FQ0 = A.fluidQ0; QE = A.quadCodes;
    SS0 = A.stateSlot0; SSN = A.stateSlotN; SO0 = A.slotOpt0; SON = A.slotOptN; ST = A.slotTotal; OQ0 = A.optQ0; OQN = A.optQN; OW = A.optW; SOFF = A.stateOffset;
    setStructureAssets(payload); volCache.clear(); xrayMasks.clear(); sliceOre = null;
}
export const assetsLoaded = () => !!A;

// ---- x-ray (#134): the mesher leaves common filler out, so ores, caves and structures show through -----------------------
// Only the mesh changes: the chunk's blocks, its light (computed on the real blocks, so the light across chunk edges settles
// exactly as without x-ray) and every cache key stay as they are. A mesh job's xray = {mode, blocks, key}:
//   'ores'   filler (rock, soil, sand, plants, trees, water…) meshed as if it were air: everything else shows, all its faces
//   'caves'  natural blocks (the filler and the ores) drawn only on their faces to cave air (air or water under the top full
//            block of its column): the floors and walls of caves seen through the ground; structures as usual; water left
//            out. (Not "air the sky can't reach": that spreads from chunk to chunk with every relight, so caves with a mouth
//            somewhere showed at first and then vanished one by one as the light pass went on.)
//   'custom' only the blocks listed (names, minecraft: optional; * matches any letters: diamond*, *amethyst*), the rest air
// Per-state masks (0 shown, 1 air, 2 natural), made once per mode in each worker. Whatever a mode leaves out (the hidden
// blocks' faces as they'd be drawn without x-ray, water, natural faces to the open air) goes into a separate "ghost" mesh,
// drawn faintly over the rest at the page's x-ray ghost opacity (main.js draw3D, a uniform: no remesh when it changes).
const XRAY_PLANTS = /_leaves$|^(?!stripped_).*_(log|wood)$|_sapling$|_mushroom(_block)?$|^mushroom_stem$|_tulip$|_petals$|^(short_grass|tall_grass|fern|large_fern|dead_bush|bush|firefly_bush|short_dry_grass|tall_dry_grass|leaf_litter|wildflowers|seagrass|tall_seagrass|kelp|kelp_plant|sea_pickle|vine|glow_lichen|moss_carpet|pale_moss_carpet|pale_hanging_moss|hanging_roots|cave_vines|cave_vines_plant|big_dripleaf|big_dripleaf_stem|small_dripleaf|azalea|flowering_azalea|spore_blossom|sweet_berry_bush|dandelion|poppy|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|torchflower|sunflower|lilac|rose_bush|peony|pitcher_plant|open_eyeblossom|closed_eyeblossom|cactus|cactus_flower|sugar_cane|bamboo|lily_pad|pumpkin|melon|cocoa|mangrove_roots|muddy_mangrove_roots|mangrove_propagule|weeping_vines|weeping_vines_plant|twisting_vines|twisting_vines_plant|crimson_roots|warped_roots|nether_sprouts|crimson_fungus|warped_fungus|nether_wart_block|warped_wart_block|shroomlight|chorus_plant|chorus_flower|bee_nest|snow|creaking_heart|resin_clump)$/;
const XRAY_FILLER = /_terracotta$|^(stone|deepslate|tuff|granite|diorite|andesite|calcite|smooth_basalt|dripstone_block|pointed_dripstone|dirt|coarse_dirt|rooted_dirt|grass_block|podzol|mycelium|dirt_path|farmland|mud|clay|gravel|sand|red_sand|sandstone|red_sandstone|suspicious_sand|suspicious_gravel|moss_block|pale_moss_block|snow_block|powder_snow|ice|packed_ice|blue_ice|terracotta|sculk|sculk_vein|bedrock|water|bubble_column|netherrack|soul_sand|soul_soil|basalt|blackstone|magma_block|crimson_nylium|warped_nylium|end_stone)$/;
const XRAY_ORES = /_ore$|^(raw_iron_block|raw_copper_block|amethyst_block|budding_amethyst|small_amethyst_bud|medium_amethyst_bud|large_amethyst_bud|amethyst_cluster|ancient_debris)$/;
const xrayMasks = new Map();
// Never on a live server's world (the Server map, issue #8): there x-ray would show other players' hidden ores and bases, which
// is cheating. A page that shows one says so on its <body> (data-app="server-map", or data-xray="off" on any page that should
// never offer it); main.js then calls lockXray() on the main thread and sends noXray with every worker's 'setup', and from
// then on every mesh is made without x-ray, whatever a job, a link or the console asks. There is no unlock.
let xrayLocked = false;
export function lockXray() { xrayLocked = true; xrayMasks.clear(); }
export const xrayIsLocked = () => xrayLocked;
/** Whether a page may offer x-ray at all (main thread: its document). */
// (any server page: data-app="server-map" and its variants, e.g. an embedded one; it covers every x-ray view: 3D, its height
// slice in 3D and fly, and the 2D map's slice)
export const xrayAllowedOn = doc => { const d = doc?.body?.dataset ?? {}; return !/^server(-|$)/.test(String(d.app ?? '')) && d.xray !== 'off'; };
function xrayMask(x) {
    let m = xrayMasks.get(x.key);
    if (m) return m;
    const N = A.keys.length, names = A.blockNames, sb = A.stateBlock, per = new Uint8Array(names.length);
    const want = x.mode === 'custom' ? (x.blocks ?? []).map(b => String(b).trim().toLowerCase().replace(/^minecraft:/, '')).filter(Boolean)
        .map(w => new RegExp('^' + w.split('*').map(s => s.replace(/[^a-z0-9_]/g, '')).join('.*') + '$')) : null;
    names.forEach((full, b) => {
        const n = full.replace(/^minecraft:/, ''), fill = XRAY_FILLER.test(n) || XRAY_PLANTS.test(n);
        if (n === 'air' || n === 'cave_air' || n === 'void_air') return;
        if (want) per[b] = want.some(w => w.test(n)) ? 0 : 1;
        else if (x.mode === 'caves') per[b] = n === 'water' || n === 'bubble_column' ? 1 : fill || XRAY_ORES.test(n) ? 2 : 0;
        else per[b] = fill ? 1 : 0;
    });
    m = {mask: new Uint8Array(N), flags: null, noWater: x.mode !== 'custom' || !want.some(w => w.test('water'))};
    for (let s = 1; s < N; s++) m.mask[s] = per[sb[s]];
    // ores / custom: the flags the mesher culls by, the hidden states as air (computeLight and skyConnected keep the real ones)
    if (x.mode !== 'caves') { m.flags = SF.slice(); for (let s = 1; s < N; s++) if (m.mask[s] === 1) m.flags[s] = 0; }
    xrayMasks.set(x.key, m);
    return m;
}
// ---- x-ray on the 2D map (#134): a final chunk's columns for the height slice (xray-map.js renders them) ---------------------
// Each column as runs of cells, top down, each run one palette entry: open (air; caves mode: water too, kind 3), a block the
// x-ray mode shows (kind 1) or one it leaves out (kind 2), with its colour; and the column's top full block (air under it is
// cave air, over it the open sky). None of it depends on the slice's heights: the page cuts any slice from it at once, so
// dragging the height slider needs no new jobs (xray-map.js renderSlice).
// Ores get colours of their own: their textures' average is mostly the rock round the specks.
const SLICE_ORES = [[/diamond/, [92, 232, 240]], [/emerald/, [40, 220, 100]], [/gold/, [250, 214, 60]], [/iron/, [226, 172, 140]],
    [/copper/, [232, 124, 76]], [/lapis/, [64, 104, 232]], [/redstone/, [240, 44, 44]], [/coal/, [112, 112, 120]], [/quartz/, [240, 236, 226]],
    [/ancient_debris/, [176, 116, 96]], [/amethyst/, [180, 124, 240]]];
let sliceOre = null;
function sliceColour(s, biome) {
    if (!sliceOre) {
        const per = A.blockNames.map(full => { const n = full.replace(/^minecraft:/, ''); return XRAY_ORES.test(n) ? SLICE_ORES.find(([re]) => re.test(n))?.[1] ?? null : null; });
        sliceOre = Array.from({length: A.keys.length}, (_, t) => per[A.stateBlock[t]]);
    }
    return sliceOre[s] ?? colorOf(s, biome);
}
/** A chunk's slice columns (ids: renderer states, L layers from MINY; colBiome: page biome ids) for x-ray mode x
 *  ({mode, blocks, key}): {pal: Uint8Array (r, g, b, kind) per entry (0: air), top: Int16Array(256), off: each column's first
 *  run (257), runs: per run, top down, (top y − base) << pb | palette entry, pb, base}. null without x-ray, or once it's locked
 *  (a live server). */
export function sliceColumns(ids, L, colBiome, x) {
    if (xrayLocked || !x || !A?.stateTopColor) return null;
    const M = xrayMask(x).mask, caves = x.mode === 'caves', T = A.stateTopTint;
    const palIx = new Map(), pal = [0, 0, 0, 0], top = new Int16Array(256), off = new Uint32Array(257);
    let runs = new Int16Array(4096), n = 0;
    const entry = (s, b) => {
        const key = T[s] ? s * 256 + b : s;
        let p = palIx.get(key);
        if (p === undefined) {
            const kind = caves && M[s] === 1 ? 3 : M[s] === 0 ? 1 : 2, c = sliceColour(s, b);
            palIx.set(key, p = pal.length >> 2); pal.push(c[0], c[1], c[2], kind);
        }
        return p;
    };
    for (let i = 0; i < 256; i++) {
        let t = MINY - 1;
        for (let l = L - 1; l >= 0; l--) if (SF[ids[l * 256 + i]] & 1) { t = l + MINY; break; }
        top[i] = t; off[i] = n >> 1;
        const b = colBiome[i];
        let last = -1;
        for (let l = L - 1; l >= 0; l--) {
            const s = ids[l * 256 + i], p = s ? entry(s, b) : 0;
            if (p === last) continue;
            if (n + 2 > runs.length) { const r = new Int16Array(runs.length * 2); r.set(runs); runs = r; }
            runs[n++] = l + MINY; runs[n++] = p; last = p;
        }
        if (last < 0) { if (n + 2 > runs.length) { const r = new Int16Array(runs.length * 2); r.set(runs); runs = r; } runs[n++] = MINY; runs[n++] = 0; }   // (an empty column: air)
    }
    off[256] = n >> 1;
    // packed, one number a run: (y − MINY) << pb | palette entry (16 bits when the palette has at most 128 entries: most chunks)
    const nr = n >> 1, pb = pal.length >> 2 <= 128 ? 7 : 16, packed = pb === 7 ? new Uint16Array(nr) : new Uint32Array(nr);
    for (let j = 0; j < nr; j++) packed[j] = (runs[2 * j] - MINY) * (1 << pb) + runs[2 * j + 1];
    return {pal: Uint8Array.from(pal), top, off: nr <= 65535 ? Uint16Array.from(off) : off, runs: packed, pb, base: MINY};
}
/** The slice's colours for one final chunk as 16 x 16 RGBA (tests; the page renders the columns itself). */
export function sliceChunk(ids, L, colBiome, y0, y1, x) {
    const d = sliceColumns(ids, L, colBiome, x);
    return d && renderSlice(d, y0, y1, x.mode === 'caves');
}
/** A worker's world: the exact 26.3 / 26.4 generator (needs the game's worldgen data, packed by exact.js) or the approximate one. */
/** Never a silent mix: when the exact generator was asked for and can't be built in this worker, the worker does NOT
 *  fall back to the approximate one (its chunks would be painted among exact ones). It answers every job with
 *  `exactUnavailable` instead and the page switches the whole world (see main.js / Pool). */
export function makeWorld(seed, exact, genPack, opts = {}) {
    if (exact) {
        // without the block assets (still loading) a world can still draw the 2D map: map jobs only (main.js asks for nothing else)
        if (!genPack) return new UnavailableWorld(seed, 'no worldgen data in this worker', opts);
        let err;
        for (let attempt = 0; attempt < 2; attempt++) {   // one retry: a transient allocation failure while 8 workers start at once
            try { return new ExactWorld(seed, genPack, A, opts); }
            catch (e) { err = e; console.warn('exact generator: construction failed', attempt ? '(retry)' : '', e?.message ?? e); }
        }
        return new UnavailableWorld(seed, String(err?.message ?? err), opts);
    }
    return new World(seed);
}
/** Stand-in for an exact world that couldn't be built: every job fails, flagged, so nothing approximate is painted. */
class UnavailableWorld {
    constructor(seed, reason, opts = {}) { this.seed = seed; this.seedKey = String(seed); this.exact = true; this.unavailable = reason; this.genId = 'unavailable'; this.features = !!opts.features; this.structures = opts.structures !== false; this.dim = opts.dim ?? 'overworld'; }
}

// ---- noise -------------------------------------------------------------------------------------
function mulberry32(a) {
    return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export function hashInt(a, b) {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
    h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d); h = Math.imul(h ^ h >>> 12, 0x297a2d39); return (h ^ h >>> 15) | 0;
}
export function hash2(seed, x, z) {
    let h = seed ^ Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1);
    h = Math.imul(h ^ h >>> 15, 0x85ebca6b); h = Math.imul(h ^ h >>> 13, 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}
const hash3 = (seed, x, y, z) => hash2(seed ^ Math.imul(y, 0x9e3779b1), x, z);
const fade = t => t * t * t * (t * (t * 6 - 15) + 10), lerp = (t, a, b) => a + t * (b - a);
function grad3(h, x, y, z) { h &= 15; const u = h < 8 ? x : y, v = h < 4 ? y : (h === 12 || h === 14 ? x : z); return ((h & 1) ? -u : u) + ((h & 2) ? -v : v); }
function grad2(h, x, y) { switch (h & 7) { case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y; case 4: return x; case 5: return -x; case 6: return y; default: return -y; } }
export class Perlin {
    constructor(seed) {
        const r = mulberry32(seed), p = new Uint8Array(256);
        for (let i = 0; i < 256; i++) p[i] = i;
        for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
        this.p = new Uint8Array(512); for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
        this.ox = r() * 256; this.oy = r() * 256; this.oz = r() * 256;
    }
    noise3(x, y, z) {
        x += this.ox; y += this.oy; z += this.oz;
        const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), p = this.p; x -= X; y -= Y; z -= Z;
        const xi = X & 255, yi = Y & 255, zi = Z & 255, u = fade(x), v = fade(y), w = fade(z);
        const A_ = p[xi] + yi, AA = p[A_] + zi, AB = p[A_ + 1] + zi, B = p[xi + 1] + yi, BA = p[B] + zi, BB = p[B + 1] + zi;
        return lerp(w, lerp(v, lerp(u, grad3(p[AA], x, y, z), grad3(p[BA], x - 1, y, z)), lerp(u, grad3(p[AB], x, y - 1, z), grad3(p[BB], x - 1, y - 1, z))),
            lerp(v, lerp(u, grad3(p[AA + 1], x, y, z - 1), grad3(p[BA + 1], x - 1, y, z - 1)), lerp(u, grad3(p[AB + 1], x, y - 1, z - 1), grad3(p[BB + 1], x - 1, y - 1, z - 1))));
    }
    noise2(x, y) {
        x += this.ox; y += this.oy;
        const X = Math.floor(x), Y = Math.floor(y), p = this.p; x -= X; y -= Y;
        const xi = X & 255, yi = Y & 255, u = fade(x), v = fade(y), a = p[xi] + yi, b = p[xi + 1] + yi;
        return lerp(v, lerp(u, grad2(p[a], x, y), grad2(p[b], x - 1, y)), lerp(u, grad2(p[a + 1], x, y - 1), grad2(p[b + 1], x - 1, y - 1)));
    }
}
function fbm2(n, x, z, octaves) { let sum = 0, amp = 1, norm = 0, f = 1; for (let o = 0; o < octaves; o++) { sum += amp * n.noise2(x * f, z * f); norm += amp; amp *= 0.5; f *= 2.03; } return sum / norm; }
const smooth = (a, b, x) => { let t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

// ---- climate -> height + biome -------------------------------------------------------------------
export class World {
    constructor(seed) { this.seedKey = String(seed); this.seed = seed32(seed); this.genId = 'approx|' + this.seedKey;   // seed: 64-bit (decimal string); the stand-in generator folds it to 32 bits
    this.n = Array.from({length: 10}, (_, k) => new Perlin(hashInt(this.seed, k))); this.b = 0; this.m = 0; }
    sample(x, z) {
        const n = this.n;
        const cont = fbm2(n[0], x / 1400, z / 1400, 5) * 2.2, ero = fbm2(n[1], x / 700, z / 700, 4) * 2.2;
        const rdg = 1 - Math.abs(fbm2(n[2], x / 380, z / 380, 5) * 2.4), det = fbm2(n[3], x / 90, z / 90, 3) * 2;
        const land = smooth(-0.18, 0.06, cont), inland = smooth(0, 0.75, cont), mount = smooth(-0.05, -0.5, ero) * inland;
        const oceanFloor = 62 + Math.min(cont, 0.06) * 42, lowland = 64.5 + inland * 16 + det * (3 + 4 * inland);
        let h = oceanFloor + (lowland - oceanFloor) * land;
        const r = rdg < 0 ? 0 : rdg;
        h += mount * (r * r * 100 + det * 8 + 6);
        const rv = Math.abs(fbm2(n[6], x / 520, z / 520, 4) * 2.2), riv = smooth(0.07, 0.015, rv) * land * (1 - smooth(0.1, 0.4, mount));
        if (riv > 0 && h > 58) h += (58 - h) * riv;
        if (h > 225) h = 225; else if (h < 14) h = 14;
        const temp = fbm2(n[4], x / 1100, z / 1100, 3) * 2.2 - Math.max(0, h - 95) / 70, hum = fbm2(n[5], x / 850, z / 850, 3) * 2.2;
        let b;
        if (riv > 0.55 && h < SEA - 1) b = RIVER;
        else if (h < SEA - 1.5) b = cont < -0.42 ? DEEP_OCEAN : OCEAN;
        else if (h < SEA + 1.2 && mount < 0.15) b = temp > 0.5 && hum < 0 ? DESERT : BEACH;
        else if (h > 124) b = temp < -0.2 ? SNOWY_PEAKS : STONY_PEAKS;
        else if (temp < -0.42) b = hum > 0.1 ? TAIGA : SNOWY_PLAINS;
        else if (temp > 0.42 && hum < 0.1) b = DESERT;
        else if (hum > 0.12) b = temp < -0.1 ? TAIGA : FOREST;
        else b = PLAINS;
        this.b = b; this.m = mount;
        return h;
    }
}
/** The exact surface height of one column: the same density and the same float32 rounding as
 *  generateChunk, evaluated for a single column (caves aside). Structures use it to sit on the real
 *  ground rather than on the 2D estimate, which can be a few blocks off where the 3D noise is strong. */
World.prototype.surfaceY = function (x, z) {
    const f = Math.fround, h = f(this.sample(x, z)), m = f(this.m), b = this.b, amp = 0.35 + 1.6 * m, n = this.n;
    const x0 = Math.floor(x / 4) * 4, z0 = Math.floor(z / 4) * 4, fx = (x - x0) * 0.25, fz = (z - z0) * 0.25;
    const G = (gx, y, gz) => f(n[7].noise3(gx / 52, y / 30, gz / 52) + 0.5 * n[8].noise3(gx / 22, y / 14, gz / 22));
    const levels = new Map(), lv = j => { let v = levels.get(j); if (v === undefined) { const y = MINY + j * 8;
        const a = G(x0, y, z0), b1 = G(x0 + 4, y, z0), c = G(x0, y, z0 + 4), d = G(x0 + 4, y, z0 + 4);
        const r0 = a + (b1 - a) * fx, r1 = c + (d - c) * fx; v = f(r0 + (r1 - r0) * fz); levels.set(j, v); } return v; };
    let top = Math.floor(h);
    for (let y = Math.ceil(h + amp * 9) + 1; y >= Math.floor(h - amp * 9) - 1; y--) {
        const gy = (y - MINY) >> 3, fy = ((y - MINY) & 7) * 0.125;
        let d = (h - y) / 9;
        if (d < amp && d > -amp) d += (lv(gy) + (lv(gy + 1) - lv(gy)) * fy) * amp;
        if (d > 0) { top = y; break; }
    }
    this.b = b; this.m = m;
    return top;
};

/** Surface rules: [top block, the 3 under it]. */
export function surfaceFor(b, y, under, steep) {
    if (under) return b === DEEP_OCEAN ? [S.gravel, S.gravel] : b === RIVER && (y & 3) === 0 ? [S.clay, S.sand] : [S.sand, S.sand];
    if (y >= 170) return [S.snowBlock, S.stone];
    if (b === BEACH || b === DESERT) return [S.sand, S.sand];
    if (steep || b === STONY_PEAKS) return [S.stone, S.stone];
    if (b === SNOWY_PEAKS) return [S.snowBlock, S.stone];
    if (b === SNOWY_PLAINS) return [S.grassSnowy, S.dirt];
    return [S.grass, S.dirt];
}

// ---- chunk generation ----------------------------------------------------------------------------
// 18x18 columns (the chunk + a 1-block border it computes itself) x (HEIGHT+2) layers.
export const P = 18, PH = HEIGHT + 2, LAYER = P * P;
function tri(G, i, j, k, fx, fy, fz) {
    const b = i + 7 * (k + 7 * j);
    const x00 = G[b] + (G[b + 1] - G[b]) * fx, x01 = G[b + 7] + (G[b + 8] - G[b + 7]) * fx, x10 = G[b + 49] + (G[b + 50] - G[b + 49]) * fx, x11 = G[b + 56] + (G[b + 57] - G[b + 56]) * fx;
    const z0 = x00 + (x01 - x00) * fz, z1 = x10 + (x11 - x10) * fz; return z0 + (z1 - z0) * fy;
}

export function generateChunk(world, cx, cz) {
    const bx = cx * 16, bz = cz * 16, seed = world.seed, n = world.n;
    const HS = new Float32Array(400), BS = new Uint8Array(400), MS = new Float32Array(400);
    let maxH = -1e9;
    for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) { const k = j * 20 + i, h = world.sample(bx + i - 2, bz + j - 2); HS[k] = h; BS[k] = world.b; MS[k] = world.m; if (h > maxH) maxH = h; }
    const yTop = Math.min(MINY + HEIGHT - 1, Math.ceil(maxH + 18)), NY = ((yTop - MINY) >> 3) + 2;
    const G = new Float32Array(49 * NY), CA = new Float32Array(49 * NY), CB = new Float32Array(49 * NY), CC = new Float32Array(49 * NY);
    for (let j = 0; j < NY; j++) { const y = MINY + j * 8;
        for (let k = 0; k < 7; k++) for (let i = 0; i < 7; i++) {
            const x = bx - 4 + i * 4, z = bz - 4 + k * 4, idx = i + 7 * (k + 7 * j);
            G[idx] = n[7].noise3(x / 52, y / 30, z / 52) + 0.5 * n[8].noise3(x / 22, y / 14, z / 22);
            CA[idx] = n[9].noise3(x / 60, y / 34, z / 60); CB[idx] = n[9].noise3(x / 60 + 71.3, y / 34 + 13.7, z / 60 - 29.1);
            CC[idx] = n[8].noise3(x / 38 + 300, y / 22, z / 38 - 300);   // "cheese" caverns
        } }
    const cG = new Float32Array(NY), cA = new Float32Array(NY), cB = new Float32Array(NY), cC = new Float32Array(NY);
    const colLerp = (F, out, gx, gz, fx, fz) => { for (let j = 0; j < NY; j++) { const b = gx + 7 * (gz + 7 * j);
        const x0 = F[b] + (F[b + 1] - F[b]) * fx, x1 = F[b + 7] + (F[b + 8] - F[b + 7]) * fx; out[j] = x0 + (x1 - x0) * fz; } };
    const vol = new Uint16Array(LAYER * PH);
    vol.fill(S.bedrock, 0, LAYER);
    let maxY = MINY;
    for (let pz = 0; pz < P; pz++) { const gz = (pz + 3) >> 2, fz = ((pz + 3) & 3) * 0.25;
        for (let px = 0; px < P; px++) { const gx = (px + 3) >> 2, fx = ((px + 3) & 3) * 0.25;
            const k = (pz + 1) * 20 + (px + 1), h = HS[k], amp = 0.35 + 1.6 * MS[k], shallow = h < SEA + 3, col = px + P * pz;
            const wx = bx + px - 1, wz = bz + pz - 1, deep = Math.floor(hash2(seed, wx, wz) * 8);   // stone turns to deepslate between Y 0 and 8
            colLerp(G, cG, gx, gz, fx, fz); colLerp(CA, cA, gx, gz, fx, fz); colLerp(CB, cB, gx, gz, fx, fz); colLerp(CC, cC, gx, gz, fx, fz);
            for (let y = MINY; y <= yTop; y++) {
                const i = col + LAYER * (y - MINY + 1);
                if (y < MINY + 5 && hash3(seed ^ 3, wx, y, wz) * 5 < MINY + 5 - y) { vol[i] = S.bedrock; continue; }   // bedrock floor, ragged like the game's
                const gy = (y - MINY) >> 3, fy = ((y - MINY) & 7) * 0.125;
                let d = (h - y) / 9;
                if (d < amp && d > -amp) d += (cG[gy] + (cG[gy + 1] - cG[gy]) * fy) * amp;
                if (d <= 0) continue;
                if (!(shallow && y > h - 8)) {
                    const a = cA[gy] + (cA[gy + 1] - cA[gy]) * fy, c = cB[gy] + (cB[gy + 1] - cB[gy]) * fy;
                    const cheese = y < h - 20 && y < 50 ? cC[gy] + (cC[gy + 1] - cC[gy]) * fy : 0;
                    if (a * a + c * c < 0.0032 || cheese > 0.32) { if (y <= -55) vol[i] = S.lava; continue; }   // lava fills caves below Y -55, as in the game
                }
                let s = y < deep ? S.deepslate : S.stone;
                const o = hash3(seed ^ 77, wx >> 1, y >> 1, wz >> 1), o2 = hash3(seed ^ 91, wx, y, wz);
                if (o < 0.035 && o2 < 0.55) {
                    if (y < deep) s = o < 0.006 ? S.diamondOre : o < 0.016 ? S.redstoneOre : o < 0.024 ? S.goldOre : S.deepIronOre;
                    else if (y < 72 && o < 0.012) s = S.ironOre;
                    else if (y > 40 && y < 100 && o < 0.02) s = S.copperOre;
                    else if (y > 0) s = S.coalOre;
                }
                vol[i] = s; if (y > maxY) maxY = y;
            }
        } }
    // water + surface rules; tops = surface height per column (for structures & plants)
    const tops = new Int16Array(LAYER), topIds = new Uint16Array(LAYER);
    for (let pz = 0; pz < P; pz++) for (let px = 0; px < P; px++) {
        const col = px + P * pz, k = (pz + 1) * 20 + (px + 1), h = HS[k], b = BS[k];
        let top = MINY;
        for (let y = maxY; y >= MINY; y--) { const v = vol[col + LAYER * (y - MINY + 1)]; if (v && v !== S.lava) { top = y; break; } }
        for (let y = top + 1; y < SEA; y++) if (!vol[col + LAYER * (y - MINY + 1)]) vol[col + LAYER * (y - MINY + 1)] = S.water;
        tops[col] = top; topIds[col] = 0;
        const steep = Math.max(Math.abs(HS[k + 1] - HS[k - 1]), Math.abs(HS[k + 20] - HS[k - 20])) > 3.2;
        let depth = -1, sub = S.dirt;
        for (let y = top; y > MINY && y >= h - 12; y--) {
            const i = col + LAYER * (y - MINY + 1), id = vol[i];
            if (!id || id === S.water || id === S.lava) { depth = -1; continue; }
            depth++;
            if (depth === 0) { const s = surfaceFor(b, y, vol[i + LAYER] === S.water, steep); vol[i] = s[0]; sub = s[1]; if (!topIds[col]) topIds[col] = s[0]; }
            else if (depth <= 3) vol[i] = depth === 3 && sub === S.sand ? S.sandstone : sub;
        }
    }
    if (SEA - 1 > maxY) maxY = SEA - 1;
    // structures that touch this chunk: keep trees and plants out of their footprint
    const pieces = piecesIn(world, bx - 1, bz - 1, bx + 16, bz + 16);
    const covered = new Uint8Array(LAYER);
    for (const pc of pieces) if (pc.y > (tops[0] ?? 0) - 20)
        for (let wz = pc.z - 2; wz < pc.z + pc.d + 2; wz++) for (let wx = pc.x - 2; wx < pc.x + pc.w + 2; wx++) {
            const px = wx - bx + 1, pz = wz - bz + 1; if (px >= 0 && px < P && pz >= 0 && pz < P) covered[px + P * pz] = 1; }

    const put = (px, y, pz, id) => { const i = px + P * (pz + P * (y - MINY + 1)); if (!vol[i]) { vol[i] = id; if (y > maxY) maxY = y; } };
    // trees (rooted 3+ blocks inside the chunk so leaves never cross its edge)
    for (let pz = 4; pz <= 13; pz++) for (let px = 4; px <= 13; px++) {
        const col = px + P * pz, b = BS[(pz + 1) * 20 + px + 1], dens = BIOMES[b].trees, wx = bx + px - 1, wz = bz + pz - 1;
        if (!dens || covered[col] || hash2(seed, wx, wz) >= dens) continue;
        const y = tops[col], ground = vol[col + LAYER * (y - MINY + 1)];
        if ((ground !== S.grass && ground !== S.grassSnowy) || y < SEA - 1 || y > MINY + HEIGHT - 14) continue;
        const spruce = b === TAIGA || b === SNOWY_PLAINS, birch = !spruce && b === FOREST && hash2(seed + 5, wx, wz) < 0.3;
        const th = 4 + Math.floor(hash2(seed + 1, wx, wz) * 3) + (spruce ? 2 : birch ? 1 : 0);
        const log = spruce ? S.spruceLog : birch ? S.birchLog : S.oakLog, leaf = spruce ? S.spruceLeaves : birch ? S.birchLeaves : S.oakLeaves;
        vol[col + LAYER * (y - MINY + 1)] = S.dirt;
        for (let t = 1; t <= th; t++) vol[col + LAYER * (y + t - MINY + 1)] = log;
        if (y + th > maxY) maxY = y + th;
        if (spruce) {
            for (let ly = y + 2; ly <= y + th + 1; ly++) { const rad = ly >= y + th ? (ly === y + th + 1 ? 0 : 1) : ((y + th - ly) % 2 === 0 ? 1 : 2);
                for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) {
                    if (rad === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
                    if (rad === 1 && dx && dz && ly >= y + th) continue;
                    put(px + dx, ly, pz + dz, leaf); } }
        } else {
            for (let ly = y + th - 2; ly <= y + th + 1; ly++) { const rad = ly >= y + th ? 1 : 2;
                for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) {
                    if (Math.abs(dx) === rad && Math.abs(dz) === rad && (rad === 1 || hash2(seed + ly, wx + dx, wz + dz) < 0.5)) continue;
                    put(px + dx, ly, pz + dz, leaf); } }
        }
    }
    // plants: grass, ferns, flowers, dead bushes, cacti, sugar cane, seagrass, kelp
    const FLOWERS = [S.dandelion, S.poppy, S.cornflower, S.oxeye, S.bluet];
    for (let pz = 1; pz <= 16; pz++) for (let px = 1; px <= 16; px++) {
        const col = px + P * pz; if (covered[col]) continue;
        const b = BS[(pz + 1) * 20 + px + 1], wx = bx + px - 1, wz = bz + pz - 1, y = tops[col];
        const at = yy => col + LAYER * (yy - MINY + 1), ground = vol[at(y)], above = vol[at(y + 1)];
        const r = hash2(seed + 7, wx, wz), r2 = hash2(seed + 8, wx, wz);
        if (above === S.water && (ground === S.sand || ground === S.gravel || ground === S.clay)) {
            const depth = SEA - 1 - y;
            if ((b === OCEAN || b === DEEP_OCEAN) && r < 0.09 && depth >= 4) {
                const len = 1 + Math.floor(r2 * Math.min(14, depth - 2));
                for (let t = 1; t < len; t++) vol[at(y + t)] = S.kelpPlant;
                vol[at(y + len)] = S.kelp;
            } else if (r < 0.3 && depth >= 2) vol[at(y + 1)] = S.seagrass;
            continue;
        }
        if (above) continue;
        // the game always covers snowy grass with a snow layer: its own top is the untinted (grey) grass texture
        if (ground === S.grassSnowy) { if (S.snowLayer) vol[at(y + 1)] = S.snowLayer; continue; }
        if (ground === S.grass) {
            const nearWater = [1, -1, P, -P].some(o => vol[at(y) + o] === S.water);
            if (nearWater && r < 0.18) { const hgt = 1 + Math.floor(r2 * 3); for (let t = 1; t <= hgt; t++) if (!vol[at(y + t)]) vol[at(y + t)] = S.sugarCane; continue; }
            const [g, tall, fl] = b === PLAINS ? [0.24, 0.29, 0.34] : b === FOREST ? [0.12, 0.14, 0.17] : b === TAIGA ? [0.16, 0.18, 0.19] : [0.08, 0.09, 0.1];
            if (r < g) vol[at(y + 1)] = b === TAIGA && r2 < 0.5 ? S.fern : S.shortGrass;
            else if (r < tall && !vol[at(y + 2)]) { vol[at(y + 1)] = S.tallGrassLo; vol[at(y + 2)] = S.tallGrassHi; }
            else if (r < fl) vol[at(y + 1)] = FLOWERS[Math.floor(r2 * FLOWERS.length)];
        } else if (ground === S.sand && b === DESERT) {
            if (r < 0.006) vol[at(y + 1)] = S.deadBush;
            else if (r < 0.011 && [1, -1, P, -P].every(o => !vol[at(y + 1) + o])) { const hgt = 1 + Math.floor(r2 * 3); for (let t = 1; t <= hgt; t++) vol[at(y + t)] = S.cactus; }
        }
    }
    if (pieces.length) {
        stampPieces(vol, pieces, bx, bz, P, LAYER, (px, pz) => tops[px + P * pz], seed, (px, pz) => { const t = topIds[px + P * pz]; return t && t !== S.stone ? t : S.grass; });
        for (const pc of pieces) maxY = Math.max(maxY, Math.min(MINY + HEIGHT - 1, pc.y + pc.h + 2));
    }
    return {vol, maxY, biomes: BS, structures: pieces.length};
}

// ---- light -------------------------------------------------------------------------------------
// Sky light pours down each column (dimmed by leaves and water) and spreads sideways, losing a level
// per block; block light spreads out from torches, lava, lanterns… Both are solved inside the padded
// volume. Light that crosses a chunk edge is handled by a second pass: every chunk reports the light
// on its outer ring of cells (and what it assumed in its 1-block padding); when a neighbour's ring
// is brighter than what this chunk assumed there, the main thread asks for this chunk again, its
// padding seeded with the neighbour's values (relightSeeds). Values only ever rise, so it settles.
let lightBuf = null;
const ringOf = (inner) => { const r = []; const lo = inner ? 1 : 0, hi = inner ? 16 : 17;
    for (let pz = lo; pz <= hi; pz++) for (let px = lo; px <= hi; px++) if (px === lo || px === hi || pz === lo || pz === hi) r.push(px + P * pz); return Int32Array.from(r); };
export const PAD_RING = ringOf(false), INNER_RING = ringOf(true);   // 68 and 60 columns
/** seeds: light (sky | blk << 4) for the padding ring, layer-major ((l - 1) * 68 + k), for layers 1..seedL. */
export function computeLight(vol, maxY, seeds = null, seedL = 0) {
    // one set of buffers per worker, reused for every chunk
    const N = LAYER * PH;
    if (!lightBuf) lightBuf = {sky: new Uint8Array(N), blk: new Uint8Array(N), q: new Int32Array(N * 2)};
    const {sky, blk, q} = lightBuf; sky.fill(0); blk.fill(0);
    const top = Math.min(PH - 1, maxY - MINY + 3);
    let qh = 0, qt = 0;
    // 1. straight down each column; note the highest layer where any column's light is cut or dimmed
    const stopAt = new Int16Array(LAYER); let hi = 0;
    for (let c = 0; c < LAYER; c++) {
        let L = 15, l = PH - 1, dim = 0;
        for (; l >= 1; l--) {
            const i = c + LAYER * l, f = SF[vol[i]];
            if (f & 1) break;
            if (f & 26) { L = Math.max(0, L - 1); if (!dim) dim = l; }   // leaves and water dim the light under them
            sky[i] = L;
            if (!L) break;
        }
        stopAt[c] = l; if (l > hi) hi = l; if (dim > hi) hi = dim;
    }
    // 2. only cells at or below that height can light anything new sideways; the open sky above is all 15 already
    for (let c = 0; c < LAYER; c++) for (let l = Math.min(hi + 1, PH - 1); l > stopAt[c]; l--) { const i = c + LAYER * l; if (sky[i] > 1) q[qt++] = i; }
    const seed = (arr, shift) => {
        if (!seeds) return;
        for (let l = 1, le = Math.min(seedL, top); l <= le; l++) for (let k = 0; k < PAD_RING.length; k++) {
            const v = (seeds[(l - 1) * PAD_RING.length + k] >> shift) & 15, i = PAD_RING[k] + LAYER * l;
            if (v > arr[i] && !(SF[vol[i]] & 1)) { arr[i] = v; q[qt++] = i; }
        }
    };
    const spread = (arr) => {
        while (qh < qt) {
            const i = q[qh++], L = arr[i] - 1;
            if (L <= 0) continue;
            const l = (i / LAYER) | 0, c = i - l * LAYER, z = (c / P) | 0, x = c - z * P;
            for (let d = 0; d < 6; d++) {
                const j = d === 0 ? (x > 0 ? i - 1 : -1) : d === 1 ? (x < P - 1 ? i + 1 : -1) : d === 2 ? (z > 0 ? i - P : -1) : d === 3 ? (z < P - 1 ? i + P : -1) : d === 4 ? (l > 1 ? i - LAYER : -1) : (l < PH - 1 ? i + LAYER : -1);
                if (j < 0) continue;
                const f = SF[vol[j]];
                if (f & 1) continue;
                const v = L - ((f & 26) ? 1 : 0);
                if (v > arr[j]) { arr[j] = v; q[qt++] = j; }
            }
        }
    };
    seed(sky, 0);
    spread(sky);
    qh = qt = 0;
    for (let l = 1; l <= top; l++) for (let c = 0; c < LAYER; c++) { const i = c + LAYER * l, e = EM[vol[i]]; if (e) { blk[i] = e; q[qt++] = i; } }
    seed(blk, 4);
    spread(blk);
    return {sky, blk, top};
}
/** Light (sky | blk << 4) on a ring of columns, layers 1..L, layer-major. */
function ringBits(a, ring, L) {
    const out = new Uint8Array(ring.length * L);
    for (let l = 1; l <= L; l++) for (let k = 0; k < ring.length; k++) out[(l - 1) * ring.length + k] = a[ring[k] + LAYER * l];
    return out;
}
function ringLight(sky, blk, ring, L) {
    const out = new Uint8Array(ring.length * L);
    for (let l = 1; l <= L; l++) for (let k = 0; k < ring.length; k++) { const i = ring[k] + LAYER * l; out[(l - 1) * ring.length + k] = sky[i] | blk[i] << 4; }
    return out;
}
// For the main thread: where each padding-ring cell of a chunk lives in its neighbour (dcx, dcz, inner-ring index)
const innerIndex = new Map(); INNER_RING.forEach((c, k) => innerIndex.set(c, k));
export const PAD_SOURCE = Array.from(PAD_RING, c => {
    const px = c % P, pz = (c / P) | 0, dx = px === 0 ? -1 : px === 17 ? 1 : 0, dz = pz === 0 ? -1 : pz === 17 ? 1 : 0;
    return [dx, dz, innerIndex.get((px - 16 * dx) + P * (pz - 16 * dz))];
});
/** Main thread: the seeds a chunk needs from its loaded neighbours, or null if its own solve already had them.
 *  get(cx, cz) -> {ring: {L, inner, pad}} | undefined. force: the seeds even when nothing is brighter (a mesh made again
 *  as it is, for x-ray: the same light as its last build) */
export function relightSeeds(cx, cz, get, force = false) {
    const me = get(cx, cz); if (!me?.ring) return null;
    const {L, pad, padConn} = me.ring, R = PAD_RING.length, IR = INNER_RING.length, seeds = new Uint8Array(R * L), conn = padConn ? new Uint8Array(R * L) : null;
    let brighter = false;
    // every padding cell gets its owner's light (a rebuild starts from scratch, so it needs all of it, not just what changed)
    for (let k = 0; k < R; k++) {
        const [dx, dz, ik] = PAD_SOURCE[k], nb = get(cx + dx, cz + dz)?.ring;
        if (!nb) continue;
        for (let l = 1; l <= L; l++) {
            const v = l <= nb.L ? nb.inner[(l - 1) * IR + ik] : 15, a = pad[(l - 1) * R + k];
            if ((v & 15) > (a & 15) || (v >> 4) > (a >> 4)) brighter = true;
            seeds[(l - 1) * R + k] = v;
            if (conn && nb.innerConn) {   // the sky reaches this padding cell through the neighbour, and this chunk didn't know
                const cv = l <= nb.L ? nb.innerConn[(l - 1) * IR + ik] : 1;
                if (cv && !padConn[(l - 1) * R + k]) brighter = true;
                conn[(l - 1) * R + k] = cv;
            }
        }
    }
    return brighter || force ? {seeds, seedL: L, connSeeds: conn} : null;
}
/** Main thread: for a chunk's first build, the light its loaded neighbours already give its padding (as relightSeeds would
 *  give a relight right after it: every padding cell its owner's light, open sky above the owner's top), or null with no
 *  neighbour loaded. Built with them, the chunk needn't be lit again for them: a relight starts from scratch with the same
 *  seeds (light a neighbour gives that the chunk had anyway changes nothing), so the result is the one it would have had.
 *  The chunk's own top isn't known yet: every layer is given (computeLight takes those up to the chunk's top). */
export function firstSeeds(cx, cz, get) {
    const R = PAD_RING.length, IR = INNER_RING.length, L = PH - 1, nbs = [];
    let any = false, conns = false;
    for (let k = 0; k < R; k++) {
        const [dx, dz] = PAD_SOURCE[k], nb = get(cx + dx, cz + dz)?.ring ?? null;
        nbs.push(nb); if (nb) { any = true; if (nb.innerConn) conns = true; }
    }
    if (!any) return null;
    const seeds = new Uint8Array(R * L), conn = conns ? new Uint8Array(R * L) : null;
    for (let k = 0; k < R; k++) {
        const nb = nbs[k], ik = PAD_SOURCE[k][2];
        if (!nb) continue;
        for (let l = 1; l <= L; l++) {
            seeds[(l - 1) * R + k] = l <= nb.L ? nb.inner[(l - 1) * IR + ik] : 15;
            if (conn && nb.innerConn) conn[(l - 1) * R + k] = l <= nb.L ? nb.innerConn[(l - 1) * IR + ik] : 1;
        }
    }
    return {seeds, seedL: L, connSeeds: conn};
}

// ---- Minecraft's per-block randomness ---------------------------------------------------------------
// The game picks a block's weighted model variant (grass/stone/sand/dirt… rotated or mirrored) with
//   random = new LegacyRandomSource(Mth.getSeed(x, y, z));  variant = weighted[random.nextInt(totalWeight)]
// and nudges plants by bits of Mth.getSeed(x, 0, z). Both are 64-bit integer maths; here in 16-bit limbs,
// because BigInt is far too slow to run for every block.
const R = new Float64Array(4), Ta = new Float64Array(4), Tb = new Float64Array(4), Tc = new Float64Array(4), Td = new Float64Array(4);
const K1 = [116129781 & 0xffff, 116129781 >>> 16, 0, 0], K2 = [42317861 & 0xffff, 42317861 >>> 16, 0, 0], K11 = [11, 0, 0, 0];
function setI32(o, v) { o[0] = v & 0xffff; o[1] = (v >>> 16) & 0xffff; o[2] = o[3] = v < 0 ? 0xffff : 0; }
function mul64(a, b, o) {
    let c = a[0] * b[0]; const r0 = c % 65536; c = Math.floor(c / 65536) + a[0] * b[1] + a[1] * b[0];
    const r1 = c % 65536; c = Math.floor(c / 65536) + a[0] * b[2] + a[1] * b[1] + a[2] * b[0];
    const r2 = c % 65536; c = Math.floor(c / 65536) + a[0] * b[3] + a[1] * b[2] + a[2] * b[1] + a[3] * b[0];
    o[0] = r0; o[1] = r1; o[2] = r2; o[3] = c % 65536;
}
/** Mth.getSeed(x, y, z) -> R (64-bit, 4 x 16-bit limbs). */
export function mcSeed(x, y, z) {
    setI32(Ta, Math.imul(x, 3129871)); setI32(Tb, z); mul64(Tb, K1, Tc); setI32(Tb, y);
    for (let i = 0; i < 4; i++) Td[i] = Ta[i] ^ Tc[i] ^ Tb[i];                  // l = (long)(x*3129871) ^ (long)z*116129781L ^ (long)y
    mul64(Td, Td, Ta); mul64(Ta, K2, Tb); mul64(Td, K11, Tc);                    // l*l*42317861L + l*11L
    let c = 0; for (let i = 0; i < 4; i++) { c += Tb[i] + Tc[i]; R[i] = c % 65536; c = Math.floor(c / 65536); }
    return R;                                                                     // getSeed = l >> 16: limbs 1..3 (+ sign)
}
// java.util.Random (LegacyRandomSource): 48-bit LCG, seeded with (seed ^ 0x5DEECE66D)
let s0 = 0, s1 = 0, s2 = 0;
function seedRandom() { s0 = R[1] ^ 0xE66D; s1 = R[2] ^ 0xDEEC; s2 = R[3] ^ 0x0005; }
function next31() {
    let c = s0 * 0xE66D + 0xB; const n0 = c % 65536;
    c = Math.floor(c / 65536) + s0 * 0xDEEC + s1 * 0xE66D; const n1 = c % 65536;
    c = Math.floor(c / 65536) + s0 * 0x0005 + s1 * 0xDEEC + s2 * 0xE66D;
    s0 = n0; s1 = n1; s2 = c % 65536;
    return s2 * 32768 + (s1 >> 1);                                                // seed >>> 17
}
export function nextInt(bound) {
    let r = next31(); const m = bound - 1;
    if ((bound & m) === 0) return Math.floor(bound * r / 2147483648);
    for (let u = r; ((u - (r = u % bound) + m) | 0) < 0; u = next31());
    return r;
}
export function mcRandom(x, y, z) { mcSeed(x, y, z); seedRandom(); }

// ---- meshing -------------------------------------------------------------------------------------
// One 12-byte instance per visible quad of each block's model:
//   word 0: x(4) z(4) y(8) | AO: 4 corners x 2 bits | block light bits 3-4 of each corner (4 x 2 bits)
//   word 1: quad index (15 bits) | y bit 8 | biome (4 bits) | plant offset (3 x 4 bits)
//   word 2: sky light per corner (4 x 5 bits) | block light bits 0-2 per corner (4 x 3 bits)
// Light is Minecraft's smooth lighting: each corner averages the 4 cells around it in front of the face
// (sky and block light separately, opaque cells standing in with the centre value), kept to half a level.
// Fluid quads reuse the AO byte and the offset bits: 4 corner heights (4 bits each) and a flow angle (4 bits).
const DIR_OFF = [1, -1, LAYER, -LAYER, P, -P];
const AXIS_OFF = [[P, LAYER], [1, P], [1, LAYER]];   // per face axis (X, Y, Z): its two in-plane axes (z,y) (x,z) (x,y)
class Grow {
    constructor(n = 12288, keyed = false) { this.a = new Uint32Array(n); this.n = 0; this.k = keyed ? new Uint16Array(n / 3) : null; this.key = 0; }
    push3(x, y, z) {
        if (this.n + 3 > this.a.length) { const b = new Uint32Array(this.a.length * 2); b.set(this.a); this.a = b; if (this.k) { const k = new Uint16Array(b.length / 3); k.set(this.k); this.k = k; } }
        if (this.k) this.k[this.n / 3] = this.key;
        this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z;
    }
    done() { return this.a.slice(0, this.n); }
    /** Faces sorted by key (counting sort) and where each key's run starts: off[k] .. off[k + 1] (in faces). */
    sorted(nkeys) {
        const n = this.n / 3, off = new Uint32Array(nkeys + 1), out = new Uint32Array(this.n), k = this.k;
        for (let i = 0; i < n; i++) off[k[i] + 1]++;
        for (let i = 0; i < nkeys; i++) off[i + 1] += off[i];
        const at = off.slice(0, nkeys), a = this.a;
        for (let i = 0; i < n; i++) { const o = at[k[i]]++ * 3, j = i * 3; out[o] = a[j]; out[o + 1] = a[j + 1]; out[o + 2] = a[j + 2]; }
        return {faces: out, off};
    }
}
// Opaque faces are drawn in groups (main.js draw3D): key = group * SECTIONS + section (16-block slice of the chunk's height).
// Groups 0-5: faces whose normal is +X -X +Y -Y +Z -Z (skipped when the camera is behind all of them); 6: other faces;
// 7-10: "edge" faces on the chunk's +X -X +Z -Z border that a neighbour hides (drawn only while that neighbour isn't).
// With caves on (the Explorer's overworld), faces whose open side is air the sky can't reach through this chunk's
// non-opaque cells (or any cell with sky light) get keys CAVE_KEY + group * SECTIONS + section (groups 0-6 only): drawn
// only when the camera is underground or close to the ground (main.js caveView); from above nothing of them can be seen.
export const SECTIONS = 24, GROUPS = 11, EDGE_GROUP = 7, CAVE_KEY = GROUPS * SECTIONS, ALL_KEYS = 2 * GROUPS * SECTIONS;
const EDGE_SIDE = [0, 1, -1, -1, 2, 3];   // cull direction -> edge side (+X -X +Z -Z)
// Section visibility (main.js): which pairs of a section's 6 faces are connected through cells that aren't full opaque cubes
// (as the game's VisGraph): bit PAIR[a * 6 + b] of a section's mask.
export const PAIR = new Int8Array(36).fill(-1);
{ let k = 0; for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) { PAIR[a * 6 + b] = PAIR[b * 6 + a] = k++; } }
export const ALL_PAIRS = 0x7fff;
let connBuf = null;
function sectionConnectivity(vol) {
    const out = new Uint16Array(SECTIONS);
    connBuf ??= {seen: new Uint8Array(4096), stack: new Int16Array(4096)};
    const {seen, stack} = connBuf;
    for (let sy = 0; sy < SECTIONS; sy++) {
        const l0 = 1 + sy * 16;
        let opaque = 0;
        for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) { const o = 1 + P * (z + 1 + P * (l0 + y)); for (let x = 0; x < 16; x++) opaque += SF[vol[o + x]] & 1; }
        if (opaque === 0) { out[sy] = ALL_PAIRS; continue; }
        if (opaque === 4096) continue;
        for (let i = 0; i < 4096; i++) seen[i] = SF[vol[1 + (i & 15) + P * (((i >> 4) & 15) + 1 + P * (l0 + (i >> 8)))]] & 1;   // opaque cells count as seen
        let mask = 0;
        for (let s0 = 0; s0 < 4096; s0++) {
            if (seen[s0]) continue;
            seen[s0] = 1; let sp = 0, faces = 0; stack[sp++] = s0;
            while (sp) {
                const i = stack[--sp], x = i & 15, z = (i >> 4) & 15, y = i >> 8;
                if (x === 15) faces |= 1; if (x === 0) faces |= 2; if (y === 15) faces |= 4; if (y === 0) faces |= 8; if (z === 15) faces |= 16; if (z === 0) faces |= 32;
                if (x < 15 && !seen[i + 1]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
                if (x > 0 && !seen[i - 1]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
                if (z < 15 && !seen[i + 16]) { seen[i + 16] = 1; stack[sp++] = i + 16; }
                if (z > 0 && !seen[i - 16]) { seen[i - 16] = 1; stack[sp++] = i - 16; }
                if (y < 15 && !seen[i + 256]) { seen[i + 256] = 1; stack[sp++] = i + 256; }
                if (y > 0 && !seen[i - 256]) { seen[i - 256] = 1; stack[sp++] = i - 256; }
            }
            for (let a = 0; a < 6; a++) if (faces & 1 << a) for (let b = a + 1; b < 6; b++) if (faces & 1 << b) mask |= 1 << PAIR[a * 6 + b];
            if (mask === ALL_PAIRS) break;
        }
        out[sy] = mask;
    }
    return out;
}
// fluids (LiquidBlockRenderer): own height = amount / 9, or 1 under the same fluid; corners average their neighbours
let FT = 0;
function fh(vol, j) { const v = vol[j]; if (SFL[v] === FT) return SFL[vol[j + LAYER]] === FT ? 1 : (SAM[v] & 15) / 9; return SF[v] & 1 ? -1 : 0; }
function fcorner(vol, h0, ha, hb, dj) {
    if (ha >= 1 || hb >= 1) return 1;
    let sum = 0, n = 0;
    if (ha > 0 || hb > 0) { const hd = fh(vol, dj); if (hd >= 1) return 1; if (hd >= 0.8) { sum += hd * 10; n += 10; } else if (hd >= 0) { sum += hd; n++; } }
    for (let k = 0; k < 3; k++) { const h = k === 0 ? h0 : k === 1 ? ha : hb; if (h >= 0.8) { sum += h * 10; n += 10; } else if (h >= 0) { sum += h; n++; } }
    return n ? sum / n : 0;
}
const q15 = h => Math.round(Math.min(1, h) * 15);
function emitFluid(vol, sky, blk, i, s, ft, faces, pos, w1, out, sec, cave = 0) {
    FT = ft;
    const own = (SAM[s] & 15) / 9, up = SFL[vol[i + LAYER]] === ft;
    let hb = 0xffff;   // corner heights (x0,z0) (x1,z0) (x0,z1) (x1,z1), 4 bits each
    if (!up) {
        const hN = fh(vol, i - P), hS = fh(vol, i + P), hE = fh(vol, i + 1), hW = fh(vol, i - 1);
        hb = q15(fcorner(vol, own, hN, hW, i - P - 1)) | q15(fcorner(vol, own, hN, hE, i - P + 1)) << 4 | q15(fcorner(vol, own, hS, hW, i + P - 1)) << 8 | q15(fcorner(vol, own, hS, hE, i + P + 1)) << 12;
    }
    const L = Math.max(sky[i], sky[i + LAYER]) * 2, B = Math.max(blk[i], blk[i + LAYER]) * 2;   // fluids: flat light, the brighter of the cell and the one above
    const lw2 = (L * 0x8421 | (B & 7) * 0x249 << 20) >>> 0, lw0 = (B >> 3) * 0x55 << 24, q0 = FQ0[ft];
    for (let d = 0; d < 6; d++) {
        if (!(faces & 1 << d)) continue;
        let q = q0 + d, ang = 0;
        if (d !== 2 && d !== 3 && faces & 8) q = q0 + 7 + (d < 2 ? d : d - 2);   // a side over a drawn bottom: its lower edge lifted with it (assets.js)
        if (d === 2) {   // flowing? (FlowingFluid.getFlow, horizontally)
            let fx = 0, fz = 0;
            for (let e = 0; e < 4; e++) {
                const ej = i + DIR_OFF[e < 2 ? e : e + 2], ev = vol[ej], dx = e === 0 ? 1 : e === 1 ? -1 : 0, dz = e === 2 ? 1 : e === 3 ? -1 : 0;
                if (SFL[ev] && SFL[ev] !== ft) continue;
                let f = SFL[ev] === ft ? (SAM[ev] & 15) / 9 : 0, d1 = 0;
                if (f === 0) { if (!(SF[ev] & 1)) { const bv = vol[ej - LAYER]; if (SFL[bv] === ft) { f = (SAM[bv] & 15) / 9; if (f > 0) d1 = own - (f - 0.8888889); } } }
                else d1 = own - f;
                fx += dx * d1; fz += dz * d1;
            }
            if (Math.abs(fx) > 1e-6 || Math.abs(fz) > 1e-6) { q = q0 + 6; ang = Math.round(((Math.atan2(fz, fx) - Math.PI / 2) / (2 * Math.PI)) * 16) & 15; }
        }
        out.key = cave + d * SECTIONS + sec;
        out.push3((pos | (hb & 255) << 16 | lw0) >>> 0, (QE[q] | w1 | (hb >> 8) << 20 | ang << 28) >>> 0, lw2);
    }
}
let skyBuf = null;
/** Cells (padded volume) the sky reaches: every cell with sky light, then flood-filled through non-opaque cells. */
function skyConnected(vol, sky, top, conn0 = null, connL = 0) {
    const N = LAYER * PH;
    skyBuf ??= {conn: new Uint8Array(N), q: new Int32Array(N)};
    const {conn, q} = skyBuf, lim = Math.min(PH - 1, top) * LAYER + LAYER;
    let qt = 0;
    conn.fill(1, lim); conn.fill(0, 0, lim);
    for (let i = LAYER; i < lim; i++) if (sky[i]) { conn[i] = 1; q[qt++] = i; }
    // padding cells a neighbour found connected to the sky (through its own chunk: a cave mouth over there, relightSeeds)
    if (conn0) for (let l = 1, le = Math.min(connL, top); l <= le; l++) for (let k = 0; k < PAD_RING.length; k++) {
        const i = PAD_RING[k] + LAYER * l;
        if (conn0[(l - 1) * PAD_RING.length + k] && !conn[i] && !(SF[vol[i]] & 1)) { conn[i] = 1; q[qt++] = i; }
    }
    for (let qh = 0; qh < qt; qh++) {
        const i = q[qh], l = (i / LAYER) | 0, c = i - l * LAYER, z = (c / P) | 0, x = c - z * P;
        if (x > 0) { const j = i - 1; if (!conn[j] && !(SF[vol[j]] & 1)) { conn[j] = 1; q[qt++] = j; } }
        if (x < P - 1) { const j = i + 1; if (!conn[j] && !(SF[vol[j]] & 1)) { conn[j] = 1; q[qt++] = j; } }
        if (z > 0) { const j = i - P; if (!conn[j] && !(SF[vol[j]] & 1)) { conn[j] = 1; q[qt++] = j; } }
        if (z < P - 1) { const j = i + P; if (!conn[j] && !(SF[vol[j]] & 1)) { conn[j] = 1; q[qt++] = j; } }
        if (l > 1) { const j = i - LAYER; if (!conn[j] && !(SF[vol[j]] & 1)) { conn[j] = 1; q[qt++] = j; } }
        if (l < PH - 1) { const j = i + LAYER; if (!conn[j] && !(SF[vol[j]] & 1)) { conn[j] = 1; q[qt++] = j; } }
    }
    return conn;
}
export function meshChunk(vol, maxY, biomes, cx = 0, cz = 0, seeds = null, seedL = 0, caves = false, connSeeds = null, xray = null) {
    if (!xray || xrayLocked) return meshChunk0(vol, maxY, biomes, cx, cz, seeds, seedL, caves, connSeeds, null);   // (locked: a live server)
    // x-ray: light and sky connection from the real blocks, then (ores, custom) the mesh culled with the hidden states as air
    const xr = xrayMask(xray), real = SF;
    xr.real = real;
    try { return meshChunk0(vol, maxY, biomes, cx, cz, seeds, seedL, caves, connSeeds, xr, xray.band ?? null); }
    finally { SF = real; }
}
// x-ray's height slice in 3D (#134, main.js 'band' meshes): only the layers y0..y1 meshed, everything above and below as air,
// so the blocks the cut goes through show their faces there (caves mode: natural blocks' faces to the cut go faint, as their
// faces to the open air do). No light pass: x-ray is drawn full bright, so every cell counts as open sky.
let bandLight = null;
function bandCut(vol, y0, y1) {
    const out = new Uint16Array(vol.length), a = Math.max(1, y0 - MINY + 1) * LAYER, b = Math.min(PH, y1 - MINY + 2) * LAYER;
    if (b > a) out.set(vol.subarray(a, b), a);
    return out;
}
function meshChunk0(vol, maxY, biomes, cx, cz, seeds, seedL, caves, connSeeds, xr, band = null) {
    const bx = cx * 16, bz = cz * 16;
    if (band && !bandLight) bandLight = {sky: new Uint8Array(LAYER * PH).fill(15), blk: new Uint8Array(LAYER * PH), top: PH - 1};
    const {sky, blk, top} = band ? bandLight : computeLight(vol, maxY, seeds, seedL);
    const skyC = caves && !band ? skyConnected(vol, sky, top, connSeeds, seedL) : null;
    const XM = xr?.mask, RF = xr?.real, keyCaves = caves && !xr;   // x-ray: every face in the plain groups (no cave keys)
    const ghost = xr ? new Grow() : null, GHOST_L = 30 * 0x8421;   // (ghost faces: lit as open sky; the shader draws x-ray full bright)
    if (xr?.flags) SF = xr.flags;
    // whether a face whose open side is cell o (else its own cell i) shows cave air only
    const caveFace = (o, i) => {
        if (!(SF[vol[o]] & 1)) return !skyC[o];
        if (!(SF[vol[i]] & 1)) return !skyC[i];
        for (let d = 0; d < 6; d++) { const j = i + DIR_OFF[d]; if (!(SF[vol[j]] & 1) && skyC[j]) return false; }
        return true;
    };
    const opaque = new Grow(12288, true), trans = new Grow();
    let solids = 0, quads = 0;
    const yMax = Math.min(MINY + HEIGHT - 1, maxY);
    // the top full opaque cube of every column (padding included): edge faces are kept from 16 blocks under the lower of a border
    // column and its neighbour up to the column's top (the part a coarser far-terrain tile beside it can leave open)
    const colTop = new Int16Array(LAYER).fill(MINY - 1);
    for (let c = 0; c < LAYER; c++) for (let l = Math.min(PH - 1, yMax - MINY + 2); l >= 1; l--) if (SF[vol[c + LAYER * l]] & 1) { colTop[c] = l - 1 + MINY; break; }
    if (band) vol = bandCut(vol, band[0], band[1]);   // (after the column tops: cave air stays what it is in the real chunk)
    let lw0 = 0, lw2 = 0;   // the light words of the quad being emitted
    // smooth light for the 4 corners of a face whose light cell is j and in-plane axes (ua, va), corner sides from bits
    const smooth = (j, ua, va, bits) => {
        const cs = sky[j], cb = blk[j]; lw0 = 0; lw2 = 0;
        for (let c = 0; c < 4; c++) {
            const a = j + (bits >> (c * 2) & 1 ? ua : -ua), b = j + (bits >> (c * 2) & 2 ? va : -va), d = a + b - j;
            let sa = sky[a], ba = blk[a], sb = sky[b], bb = blk[b], sd, bd;
            if (!(sa | ba)) { sa = cs; ba = cb; }
            if (!(sb | bb)) { sb = cs; bb = cb; }
            if ((SF[vol[a]] & SF[vol[b]] & 1) || !(sky[d] | blk[d])) { sd = cs; bd = cb; } else { sd = sky[d]; bd = blk[d]; }
            const s5 = (sa + sb + sd + cs + 1) >> 1, b5 = (ba + bb + bd + cb + 1) >> 1;
            lw2 |= s5 << (c * 5) | (b5 & 7) << (20 + c * 3); lw0 |= (b5 >> 3) << (24 + c * 2);
        }
    };
    // a hidden block's faces as the mesh without x-ray would have them (the real blocks culling), into the ghost mesh
    const emitGhost = (i, s, pos, w1, y) => {
        for (let sl = SS0[s], se = sl + SSN[s]; sl < se; sl++) for (let q = OQ0[SO0[sl]], qe = q + OQN[SO0[sl]]; q < qe; q++) {
            const cull = QC[q];
            if (cull >= 0) { if (cull === 3 && y === MINY) continue; const n = vol[i + DIR_OFF[cull]]; if (RF[n] & 1 || ((RF[s] & 16) && n === s)) continue; }
            ghost.push3((pos | 0xff << 16) >>> 0, (QE[q] | w1) >>> 0, GHOST_L);
        }
    };
    // a fluid cell's faces against the real blocks, into the ghost mesh (water x-ray leaves out)
    const ghostFluid = (i, s, ft, pos, w1, y, sec) => {
        let faces = 0;
        for (let d = 0; d < 6; d++) { const nv = vol[i + DIR_OFF[d]]; if (SFL[nv] !== ft && (d === 2 || !(RF[nv] & 1)) && !(d === 3 && y === MINY)) faces |= 1 << d; }
        if (faces) emitFluid(vol, sky, blk, i, s, ft, faces, pos, w1, ghost, sec, 0);
    };
    // caves: whether cell j is cave air (under the top full block of its column; the padding's columns included)
    const caveAir = j => { const l = (j / LAYER) | 0, y = l - 1 + MINY; return y < colTop[j - l * LAYER] && !(band && (y < band[0] || y > band[1])); };
    const flat = (s, b) => { const s5 = s * 2, b5 = b * 2; lw2 = s5 * 0x8421 | (b5 & 7) * 0x249 << 20; lw0 = (b5 >> 3) * 0x55 << 24; };
    for (let y = band ? Math.max(MINY, band[0]) : MINY, ye = band ? Math.min(yMax, band[1]) : yMax; y <= ye; y++) for (let pz = 1; pz <= 16; pz++) for (let px = 1; px <= 16; px++) {
        const i = px + P * (pz + P * (y - MINY + 1)), s = vol[i];
        if (!s) continue;
        const xm = XM ? XM[s] : 0;
        const f = SF[s], biome = biomes[(pz + 1) * 20 + px + 1];
        const yi = y - MINY, pos = (px - 1) | (pz - 1) << 4 | (yi & 255) << 8, wx = bx + px - 1, wz = bz + pz - 1, sec = yi >> 4;
        let w1 = biome << 16 | (yi >> 8) << 15;
        const ft = SFL[s];
        if (xm === 1) {   // x-ray: meshed as air; its faces (and its water) into the ghost mesh
            if (ft === 1) ghostFluid(i, s, ft, pos, w1, y, sec);
            if (SSN[s]) emitGhost(i, s, pos, w1, y);
            continue;
        }
        if (ft === 1 && xr?.noWater) ghostFluid(i, s, ft, pos, w1, y, sec);   // (a waterlogged block shown: its water faint)
        else if (ft) {   // the fluid in this cell (water, lava, or a waterlogged block's water)
            let faces = 0;
            for (let d = 0; d < 6; d++) { const nv = vol[i + DIR_OFF[d]]; if (SFL[nv] !== ft && (d === 2 || !(SF[nv] & 1)) && !(d === 3 && y === MINY)) faces |= 1 << d; }
            if (faces) emitFluid(vol, sky, blk, i, s, ft, faces, pos, w1, ft === 1 ? trans : opaque, sec, keyCaves && !skyC[i] ? CAVE_KEY : 0);
            for (let f2 = faces; f2; f2 &= f2 - 1) quads++;
        }
        const ns = SSN[s]; if (!ns) continue;
        if (!(f & 6)) solids++;
        // a buried cube shows nothing, except on the chunk's border up to its column's top: there its side is an edge face (the
        // chunk's side while that neighbour isn't drawn; without them the far terrain beside the chunk's rim shows a crack)
        if ((f & 1) && SF[vol[i + 1]] & SF[vol[i - 1]] & SF[vol[i + P]] & SF[vol[i - P]] & SF[vol[i + LAYER]] & SF[vol[i - LAYER]] & 1
            && (px > 1 && px < 16 && pz > 1 && pz < 16 || y > colTop[px + P * pz])) continue;
        let seeded = false;
        if (SOFF[s]) {   // plant offset: bits of getSeed(x, 0, z) >> 16
            const i = mcSeed(wx, 0, wz)[1];
            w1 |= (i & 15) << 20 | (SOFF[s] === 2 ? (i >> 4) & 15 : 15) << 24 | ((i >> 8) & 15) << 28;
        }
        for (let sl = SS0[s], se = sl + ns; sl < se; sl++) {
          let o = SO0[sl];
          if (SON[sl] > 1) {   // weighted variant, exactly as the game picks it
              if (!seeded) { mcRandom(wx, f & 32 ? y - 1 : y, wz); seeded = true; }
              let r = nextInt(ST[sl]); while (r >= OW[o]) { r -= OW[o]; o++; }
          }
          for (let q = OQ0[o], qe = q + OQN[o]; q < qe; q++) {
            const cull = QC[q], info = QI[q], dir = QD[q];
            if (xm === 2 && cull < 0) { ghost.push3((pos | 0xff << 16) >>> 0, (QE[q] | w1) >>> 0, GHOST_L); continue; }
            if (cull >= 0) {
                const ns = vol[i + DIR_OFF[cull]], nf = SF[ns];
                if (cull === 3 && y === MINY) continue;
                // x-ray caves: a natural block only on its faces to cave air (none at the chunk's edge); those to the open air faint
                if (xm === 2 && (nf & 1 || !caveAir(i + DIR_OFF[cull]))) {
                    if (!(nf & 1) && !((f & 16) && ns === s)) ghost.push3((pos | 0xff << 16) >>> 0, (QE[q] | w1) >>> 0, GHOST_L);
                    continue;
                }
                if (nf & 1) {                                            // neighbour is a full opaque cube: hidden
                    // ...unless it is the padding (a neighbour chunk) and that chunk isn't drawn yet: an edge face
                    const side = EDGE_SIDE[cull];
                    if (side < 0 || !(f & 1) || !(side === 0 ? px === 16 : side === 1 ? px === 1 : side === 2 ? pz === 16 : pz === 1)) continue;
                    const c = px + P * pz, nc = c + DIR_OFF[cull];
                    if (y > colTop[c] || y < Math.min(colTop[c], colTop[nc]) - 16) continue;
                    lw0 = 0; lw2 = 30 * 0x8421;   // lit as open sky
                    opaque.key = (EDGE_GROUP + side) * SECTIONS + sec;
                    opaque.push3((pos | 0xff << 16 | lw0) >>> 0, (QE[q] | w1) >>> 0, lw2 >>> 0);
                    continue;
                }
                if ((f & 16) && ns === s) continue;                      // leaves/glass against themselves
            }
            let ao = 0xff;
            if (info & 8) { lw0 = 0xff000000; lw2 = 0xffffffff; }        // emissive: full bright
            else if (dir >= 0) {
                // the cell whose light the face shows: in front of it if it lies on the block's side, else the block's own
                const j = info & 16 ? i + DIR_OFF[dir] : i, [ua, va] = AXIS_OFF[dir >> 1], bits = QA[q];
                smooth(j, ua, va, bits);
                if (info & 4) {
                    ao = 0;
                    for (let c = 0; c < 4; c++) {
                        // each corner samples its two edge neighbours and the diagonal, in the plane in front of the face
                        const du = bits >> (c * 2) & 1 ? ua : -ua, dv = bits >> (c * 2) & 2 ? va : -va;
                        const s1 = SF[vol[j + du]] & 1, s2 = SF[vol[j + dv]] & 1, cn = SF[vol[j + du + dv]] & 1;
                        ao |= (s1 && s2 ? 0 : 3 - s1 - s2 - cn) << (c * 2);
                    }
                }
            } else { const li = cull >= 0 ? i + DIR_OFF[cull] : i; flat(sky[li], blk[li]); }
            opaque.key = (dir >= 0 ? dir : 6) * SECTIONS + sec;
            if (keyCaves && !(info & 2) && caveFace(cull >= 0 ? i + DIR_OFF[cull] : dir >= 0 && info & 16 ? i + DIR_OFF[dir] : i, i)) opaque.key += CAVE_KEY;
            (info & 2 ? trans : opaque).push3((pos | ao << 16 | lw0) >>> 0, (QE[q] | w1) >>> 0, lw2 >>> 0);
            quads++;
          }
        }
    }
    if (band) { const {faces, off} = opaque.sorted(GROUPS * SECTIONS);   // (no light: nothing for the neighbours' relight)
        return {opaque: faces, groups: off, conn: new Uint16Array(SECTIONS).fill(ALL_PAIRS), water: trans.done(), ghost: ghost?.done() ?? null, solids, quads, ring: null}; }
    const ring = {L: top, inner: ringLight(sky, blk, INNER_RING, top), pad: ringLight(sky, blk, PAD_RING, top)};
    // what this chunk was told about its padding counts as seen, even where its own view of a cell differs (so the second pass always settles)
    if (seeds) for (let k = 0, n = Math.min(seeds.length, ring.pad.length); k < n; k++) { const a = ring.pad[k], b = seeds[k];
        ring.pad[k] = Math.max(a & 15, b & 15) | Math.max(a >> 4, b >> 4) << 4; }
    // with caves apart: which ring cells the sky reaches through this chunk (a neighbour's cave can be open to the sky only
    // here: it is meshed again, those cells seeded, as for light)
    if (skyC && caves) {
        ring.innerConn = ringBits(skyC, INNER_RING, top); ring.padConn = ringBits(skyC, PAD_RING, top);
        if (connSeeds) for (let k = 0, n = Math.min(connSeeds.length, ring.padConn.length); k < n; k++) ring.padConn[k] |= connSeeds[k];   // (settles, as the light)
    }
    const {faces, off} = opaque.sorted(keyCaves ? ALL_KEYS : GROUPS * SECTIONS);
    // x-ray: every section open in every direction (the camera sees through the ground; nothing is hidden behind it)
    return {opaque: faces, groups: off, conn: xr ? new Uint16Array(SECTIONS).fill(ALL_PAIRS) : sectionConnectivity(vol), water: trans.done(), ghost: ghost?.done() ?? null, solids, quads, ring};
}

// ---- the visitor's own save (save-blocks.js, "Show my world's blocks") -----------------------------------------------------
// A finished chunk of the save becomes a final chunk like a generated one (renderer ids, surface biomes, edge strips), so it is
// meshed and lit the same way. It's kept apart from the generated ones (world.savedChunks, never the IndexedDB chunk cache):
// world.chunk() looks there first, so meshes and relights use it, and turning the save off (worker.js 'saved-clear') brings the
// generated chunk back.
const SAVED_MAX = 1500;
function savedChunks(world) {
    if (!world.savedChunks) {
        world.savedChunks = new Map();
        const own = world.chunk;
        world.chunk = function (cx, cz) { return this.savedChunks.get(cx + ',' + cz) ?? own.call(this, cx, cz); };
    }
    return world.savedChunks;
}
function keepSaved(world, f) {
    const S = savedChunks(world), k = f.cx + ',' + f.cz;
    S.delete(k); S.set(k, f);
    while (S.size > SAVED_MAX) S.delete(S.keys().next().value);
}
const vbIndex = new Map(VBIOMES.map((n, i) => [n, i]));
/** A saved chunk's bytes ({comp, body}) → {f: a final chunk entry, rgba: its map colours}, or null if the game hadn't finished
 *  it (or it can't be read): then the generated chunk stands. */
async function savedChunk(world, cx, cz, p) {
    let nbt;
    try { nbt = await chunkNBT(p.comp, p.body); } catch (e) { console.warn('save: chunk', cx, cz, e?.message ?? e); return null; }
    if (!nbt || nbt.unsupported || chunkStatus(nbt) !== 'full') return null;
    const secs = chunkSections(nbt), N = HEIGHT * 256, ids = new Uint16Array(N), names = new Map(), byY = new Map();
    const rid = k => { let v = names.get(k); if (v === undefined) names.set(k, v = world.resolveName(k)); return v; };
    for (const s of secs) {
        byY.set(s.y0, s);
        const base = (s.y0 - MINY) * 256;
        if (base < 0 || base >= N) continue;
        const pal = s.keys.map(rid);
        if (!s.idx) { if (pal[0]) ids.fill(pal[0], base, base + 4096); }
        else for (let i = 0; i < 4096; i++) ids[base + i] = pal[s.idx[i]] ?? 0;
    }
    let top = N - 1; while (top > 0 && !ids[top]) top--;
    const L = (top >> 8) + 1, colBiome = new Uint8Array(256), hgt = new Int16Array(256), rgba = new Uint8ClampedArray(1024);
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        let y = L - 1; while (y > 0 && !ids[(y * 16 + z) * 16 + x]) y--;
        const wy = y + MINY, b = byY.get(wy & ~15)?.bio, i = z * 16 + x;
        hgt[i] = y;
        let bi = b ? vbIndex.get(b.keys[b.idx ? b.idx[b.full ? ((wy & 15) * 16 + z) * 16 + x : ((wy & 15) >> 2) * 16 + (z >> 2) * 4 + (x >> 2)] : 0]) : undefined;
        if (bi === undefined) bi = world.gid?.[world.bs.biomeIdAt(cx * 16 + x, Math.max(world.gen.minY, wy), cz * 16 + z)] ?? 0;   // (one the page doesn't list: the seed's)
        colBiome[i] = bi;
    }
    // the map: each column's top block in its colour (tinted for its biome), lighter or darker where it steps up or down
    for (let i = 0; i < 256; i++) {
        const x = i & 15, y = hgt[i], c = colorOf(ids[y * 256 + i], colBiome[i]), n = i >= 16 ? hgt[i - 16] : x ? hgt[i - 1] : y;
        const sh = y > n ? 1.12 : y < n ? 0.84 : 1;
        rgba[i * 4] = c[0] * sh; rgba[i * 4 + 1] = c[1] * sh; rgba[i * 4 + 2] = c[2] * sh; rgba[i * 4 + 3] = 255;
    }
    const f = world.makeEntry(cx, cz, ids.slice(0, L * 256), L, colBiome);
    f.saved = true;
    return {f, rgba};
}
/** 'saved' job: decode one of the save's chunks. adopt: keep it as this worker's final chunk and report its edge strips (3D);
 *  else only its map colours. */
async function savedJob(world, m) {
    const t0 = performance.now();
    if (!world.exact || !world.A || !A?.stateTopColor) return {msg: {id: m.id, failed: true, error: 'save: no block assets yet'}, transfer: []};
    const r = await savedChunk(world, m.cx, m.cz, m.chunk);
    if (!r) return {msg: {id: m.id, full: false}, transfer: []};
    let edges = null;
    if (m.adopt) { keepSaved(world, r.f); edges = [{cx: m.cx, cz: m.cz, L: r.f.L, sides: r.f.sides.map(a => a.slice()), saved: true}]; }
    return {msg: {id: m.id, full: true, edges, rgba: r.rgba, genMs: performance.now() - t0},
        transfer: [r.rgba.buffer, ...(edges ? edges[0].sides.map(a => a.buffer) : [])]};
}
/** Before a mesh or relight of a saved chunk (m.saved: its bytes): whether the chunk is the save's (adopted again if needed). */
async function ensureSaved(world, m) {
    const k = m.cx + ',' + m.cz;
    if (world.savedChunks?.has(k)) return true;
    if (!m.saved || !world.A) return false;
    const r = await savedChunk(world, m.cx, m.cz, m.saved);
    if (r) keepSaved(world, r.f);
    return !!r;
}

// ---- far LOD: a sampled heightfield tile ------------------------------------------------------------
function colorOf(state, biome) {
    const c = [A.stateTopColor[state * 3], A.stateTopColor[state * 3 + 1], A.stateTopColor[state * 3 + 2]], t = A.stateTopTint[state];
    if (t) { const o = (t * (A.tintW ?? 16) + biome) * 4; c[0] *= A.tintTable[o] / 255; c[1] *= A.tintTable[o + 1] / 255; c[2] *= A.tintTable[o + 2] / 255; }
    return c;
}
export function surfaceTile(world, tx, tz, size, stride) {
    const n = size / stride + 1, g = n + 2, x0 = tx * size, z0 = tz * size;
    const H = new Float32Array(g * g), B = new Uint8Array(g * g);
    for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) { H[j * g + i] = world.sample(x0 + (i - 1) * stride, z0 + (j - 1) * stride); B[j * g + i] = world.b; }
    const grid = n * n, vcount = grid + 4 * n;
    const pos = new Float32Array(vcount * 3), col = new Uint8Array(vcount * 4), nrm = new Int8Array(vcount * 4);
    const water = colorOf(S.water, OCEAN);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const k = (j + 1) * g + i + 1, v = j * n + i, h = H[k], b = B[k], wet = h < SEA - 1;
        pos[v * 3] = i * stride; pos[v * 3 + 1] = wet ? SEA - 0.12 : Math.ceil(h); pos[v * 3 + 2] = j * stride;
        let c;
        if (wet) { const t = Math.min(1, (SEA - h) / 28); c = water.map(x => x * (1 - 0.55 * t)); nrm.set([0, 127, 0, 0], v * 4); }
        else {
            const dx = H[k - 1] - H[k + 1], dz = H[k - g] - H[k + g], ny = 2 * stride, L = Math.hypot(dx, ny, dz);
            nrm.set([dx / L * 127, ny / L * 127, dz / L * 127, 0], v * 4);
            const top = surfaceFor(b, Math.ceil(h) - 1, false, Math.max(Math.abs(dx), Math.abs(dz)) / (2 * stride) > 1.6)[0];
            c = colorOf(top === S.grassSnowy ? S.snowBlock : top, b);   // snowy grass is seen under its snow layer
            if (BIOMES[b].trees > 0.02) c = c.map(x => x * 0.7);
        }
        col.set([c[0], c[1], c[2], 255], v * 4);
    }
    return {pos, col, nrm, idx: tileSkirts(pos, col, nrm, n, stride)};
}
/** Skirts round a LOD tile (vertices n*n .. n*n + 4n of pos/col/nrm, hanging below its edges) and the triangle indices. */
function tileSkirts(pos, col, nrm, n, stride) {
    const grid = n * n, edges = [];
    for (let i = 0; i < n; i++) edges.push(i, (n - 1) * n + i, i * n, i * n + n - 1);
    edges.forEach((src, e) => { const v = grid + e;
        pos[v * 3] = pos[src * 3]; pos[v * 3 + 1] = pos[src * 3 + 1] - (8 + stride * 3); pos[v * 3 + 2] = pos[src * 3 + 2];
        col.set(col.subarray(src * 4, src * 4 + 4), v * 4); nrm.set(nrm.subarray(src * 4, src * 4 + 4), v * 4); });
    const idx = new Uint16Array((n - 1) * (n - 1) * 6 + 4 * (n - 1) * 6);
    let q = 0;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
    for (let side = 0; side < 4; side++) for (let i = 0; i < n - 1; i++) {
        const t0 = edges[i * 4 + side], t1 = edges[(i + 1) * 4 + side], s0 = grid + i * 4 + side, s1 = grid + (i + 1) * 4 + side;
        idx[q++] = t0; idx[q++] = s0; idx[q++] = t1; idx[q++] = t1; idx[q++] = s0; idx[q++] = s1; }
    return idx;
}

// ---- 2D map tile ----------------------------------------------------------------------------------
export const MAP_TILE = 64;
export function biomeTile(world, tx, tz, bpp) {
    const Sz = MAP_TILE, x0 = tx * Sz * bpp, z0 = tz * Sz * bpp, H = new Float32Array((Sz + 1) * (Sz + 1)), Bm = new Uint8Array((Sz + 1) * (Sz + 1));
    for (let j = 0; j <= Sz; j++) for (let i = 0; i <= Sz; i++) { const k = j * (Sz + 1) + i; H[k] = world.sample(x0 + (i - 1) * bpp, z0 + (j - 1) * bpp); Bm[k] = world.b; }
    const px = new Uint8ClampedArray(Sz * Sz * 4);
    for (let j = 0; j < Sz; j++) for (let i = 0; i < Sz; i++) {
        const k = (j + 1) * (Sz + 1) + i + 1, b = Bm[k], h = H[k], c = BIOMES[b].color, o = (j * Sz + i) * 4;
        const s = h >= SEA - 1 ? 1 : h >= 48 ? 0.94 : h >= 36 ? 0.86 : 0.78;   // flat colours; water in three depth steps (exact.js mapShade)
        px[o] = c[0] * s; px[o + 1] = c[1] * s; px[o + 2] = c[2] * s; px[o + 3] = 255;
    }
    return px;
}

// ---- one job, in a worker or (fallback) on the main thread -----------------------------------------
// the last few generated volumes, trimmed to the layers in use (about 100 KB each)
const volCache = new Map(), VOL_CACHE = 32;
export function flushCaches() { volCache.clear(); }
function volCachePut(key, g) {
    const used = LAYER * Math.min(PH, g.maxY - MINY + 4);
    volCache.delete(key); volCache.set(key, {vol: g.vol.slice(0, used), maxY: g.maxY, biomes: g.biomes, pal: g.pal, structures: g.structures});
    while (volCache.size > VOL_CACHE) volCache.delete(volCache.keys().next().value);
}
function volCacheGet(key) {
    const c = volCache.get(key); if (!c) return null;
    const vol = new Uint16Array(LAYER * PH); vol.set(c.vol);
    return {vol, maxY: c.maxY, biomes: c.biomes, pal: c.pal, structures: c.structures};
}
export async function runJob(world, m) {
    const tj = performance.now();
    // the exact generator couldn't be built (or its feature stage couldn't be set up) in this worker: fail loudly, never
    // answer with something else (the page switches the whole world instead of mixing generators)
    if (world.unavailable) return {msg: {id: m.id, failed: true, exactUnavailable: world.unavailable, gen: world.genId}, transfer: []};
    try {
        const out = await runJob0(world, m);
        out.msg.gen = world.genId;   // which generator made this (the page drops answers from any other one)
        const finds = world.takeFinds?.(); if (finds?.length) out.msg.finds = finds;   // decoration's finds (finder.js)
        return out;
    }
    catch (e) {
        if (world.setupError) return {msg: {id: m.id, failed: true, exactUnavailable: world.setupError, gen: world.genId}, transfer: []};
        throw e;
    }
    finally { if (world.counters) { const c = world.counters.jobMs ??= {}; c[m.type] = Math.round((c[m.type] ?? 0) + performance.now() - tj); } }
}
/** A cancelled job (worker.js: world.stale() says it went stale) stops here, between two stages. */
export const CANCELLED = Object.freeze({cancelled: true});
function checkStale(world) { if (world.stale?.()) throw CANCELLED; }
/** A stage boundary in the job's asynchronous part: also lets 'cancel' messages in (pages without shared memory). */
async function checkpoint(world) { if (!world.stale) return; if (!globalThis.crossOriginIsolated) await new Promise(r => setTimeout(r, 0)); checkStale(world); }
// exact, the page's shared proto-chunk store (main.js Conductor, exact.js protoRec / decoRecs / finalRecs): 'proto' makes a
// chunk's no-features record, 'deco' runs one chunk's decoration on the 3x3 records lent to it, 'final' finishes a chunk (its 3x3
// lent) like a 'gen' job (cached here for its mesh job, saved, edge strips reported). Lent records always go back, even when
// the job fails (the page then forgets what they held).
const LENT = new Set(['proto', 'deco', 'final']);
function lentJob(world, m) {
    const t0 = performance.now();
    let recs = m.recs ?? [], edges = null, error = null;
    // stored biomes other workers made around this chunk (the page hands them round), and the ones made here go back
    const bs = world.bs; bs.takeFreshBiomes?.();
    if (m.bio && bs.putChunkBiomes) for (const [x, z, b] of m.bio) bs.putChunkBiomes(x, z, b);
    try {
        if (!world.deco) throw new Error('exact: feature stage not set up');
        if (!globalThis.__sharedStates) throw new Error('exact: no shared block-state registry in this worker');
        STATES.sync();   // ids other workers gave the records' blocks
        if (m.type === 'proto') recs = [world.protoRec(m.cx, m.cz)];
        else if (m.type === 'deco') recs = world.decoRecs(recs, m.cx, m.cz);
        else {
            recs = world.finalRecs(recs, m.cx, m.cz);
            edges = world.takeEdges().map(e => ({...e, sides: e.sides.map(a => a.slice())}));
        }
    } catch (e) { error = String(e?.stack ?? e); }
    const transfer = recBuffers(recs.filter(r => r.blocks.buffer.byteLength));
    if (edges) for (const e of edges) for (const a of e.sides) transfer.push(a.buffer);
    const bio = bs.takeFreshBiomes?.() ?? [];
    return {msg: {id: m.id, recs, edges, bio, lentError: error, counters: {...world.counters}, genMs: performance.now() - t0}, transfer};
}
async function runJob0(world, m) {
    await checkpoint(world);   // went stale while it waited in the worker's queue
    // exact: finished chunks this job needs may be in the IndexedDB chunk cache (async; generation itself is sync). The feature
    // stage's set-up (world.ready: decorator, structures) is only awaited when something has to be generated.
    let need = true;
    if (m.type === 'saved') return savedJob(world, m);
    // a chunk of the visitor's save (save-blocks.js): adopted again here if this worker no longer has it
    const ownSaved = m.type === 'chunk' && world.exact && !!m.savedKey && await ensureSaved(world, m);
    // (neither kept here nor sent: never the generated chunk in its place; the page sends it again with its bytes)
    if (m.savedKey && !ownSaved) return {msg: {id: m.id, failed: true, cancelled: true}, transfer: []};
    if (m.type === 'slice' && (xrayLocked || !world.exact)) return {msg: {id: m.id, failed: true, error: xrayLocked ? 'x-ray is off on this page' : 'x-ray map: exact world only'}, transfer: []};
    if (world.prefetch && (m.type === 'gen' || m.type === 'chunk' || m.type === 'column' || m.type === 'slice')) {
        const keys = [[m.cx, m.cz]];
        if (m.type === 'chunk') NB_OFFSETS_W.forEach(([dx, dz], k) => { if (!m.nb?.[k]) keys.push([m.cx + dx, m.cz + dz]); });
        if (!ownSaved) await world.prefetch(keys.slice(0, 1), m.type === 'chunk');   // a mesh / relight job's own chunk exists (its edges reached the main thread)
        if (keys.length > 1) await world.prefetch(keys.slice(1));
        need = !world.have(ownSaved ? keys.slice(1) : keys);
    }
    if (m.type === 'lodvox') return world.exact ? lodPrefetch(world, m) : {msg: {id: m.id, failed: true, error: 'lod: exact world only'}, transfer: []};   // its voxels ahead of the game data
    if (m.type === 'lod') {   // far terrain: one voxel LOD node (lod-voxel.js), exact world only
        if (!world.exact) return {msg: {id: m.id, failed: true, error: 'lod: exact world only'}, transfer: []};
        return lodJob(world, m, s => A.stateTopTint[s]);   // biome-tinted states: their faces merge per biome
    }
    if (m.type === 'jstarts') {   // exact: a block of jigsaw structure starts, made here for every worker (main.js hands them round)
        const list = world.exact && world.jigsawStarts && !world.unavailable ? await world.jigsawStarts(m.x0, m.z0, m.n) : null;
        return {msg: {id: m.id, list}, transfer: []};
    }
    if (m.type === 'find') return (await import('./finder-job.js')).findJob(world, m);   // the finder (finder.js): structures, /locate, biomes
    // (map jobs never wait for it: the 2D map comes first and needs none of it)
    if (m.type === 'terrain' && await world.hasFinal?.(m.cx, m.cz)) return {msg: {id: m.id, skip: true}, transfer: []};   // the final chunk is made: no preview needed
    if (world.ready && (m.type === 'gen' || m.type === 'chunk' || m.type === 'column' || m.type === 'slice' || LENT.has(m.type))) { const r = world.ready(); if (need) await r; }
    if (LENT.has(m.type)) return lentJob(world, m);   // never stale: lent records always go back
    await checkpoint(world);
    const t0 = performance.now();
    if (m.type === 'chunk') {
        // a relight (second light pass) usually lands on the worker that built the chunk: reuse its volume
        const key = (world.exact ? 'x' : '') + world.seedKey + ':' + m.cx + ',' + m.cz;
        if (m.band && (xrayLocked || !m.xray)) return {msg: {id: m.id, failed: true, error: 'x-ray is off on this page'}, transfer: []};
        let g = (m.seeds && !m.first) || m.band ? volCacheGet(key) : null;   // (a first build with its neighbours' light makes its volume)
        const cached = !!g;
        if (!g) { g = world.exact ? world.padded(m.cx, m.cz, m.nb, !!m.ownEdges) : generateChunk(world, m.cx, m.cz); volCachePut(key, g); }
        if (m.showcase) for (const [x, y, z, id] of m.showcase) {   // #showcase test bench (debugging aid)
            const px = x - m.cx * 16 + 1, pz = z - m.cz * 16 + 1;
            if (px >= 0 && px < P && pz >= 0 && pz < P) { g.vol[px + P * (pz + P * (y - MINY + 1))] = id; if (y > g.maxY) g.maxY = y; }
        }
        checkStale(world);
        if (m.band) {   // x-ray's slice in 3D (#134): only the band y0..y1, its cut faces capped (main.js keeps it beside the chunk's mesh)
            const t1 = performance.now(), r = meshChunk(g.vol, g.maxY, g.biomes, m.cx, m.cz, null, 0, false, null, {...m.xray, band: m.band}), t2 = performance.now();
            const edges = world.exact ? world.takeEdges().map(e => ({...e, sides: e.sides.map(a => a.slice())})) : null;
            const transfer = [r.opaque.buffer, r.groups.buffer, r.water.buffer, ...(r.ghost ? [r.ghost.buffer] : [])];
            if (edges) for (const e of edges) for (const a of e.sides) transfer.push(a.buffer);
            return {msg: {id: m.id, band: m.band, opaque: r.opaque, groups: r.groups, water: r.water, ghost: r.ghost, edges, xk: m.xray.key, genMs: t1 - t0, meshMs: t2 - t1, cached}, transfer};
        }
        const t1 = performance.now(), r = meshChunk(g.vol, g.maxY, g.biomes, m.cx, m.cz, m.seeds, m.seedL, !!m.caves, m.connSeeds ?? null, m.xray ?? null), t2 = performance.now();
        // exact: the edge strips of every chunk this job finalised (the main thread hands them to the neighbours' jobs)
        const edges = world.exact ? world.takeEdges().map(e => ({...e, sides: e.sides.map(a => a.slice())})) : null;
        const transfer = [r.opaque.buffer, r.groups.buffer, r.conn.buffer, r.water.buffer, ...(r.ghost ? [r.ghost.buffer] : []), r.ring.inner.buffer, r.ring.pad.buffer, ...(r.ring.innerConn ? [r.ring.innerConn.buffer, r.ring.padConn.buffer] : [])];
        if (edges) for (const e of edges) for (const a of e.sides) transfer.push(a.buffer);
        return {msg: {id: m.id, opaque: r.opaque, groups: r.groups, conn: r.conn, water: r.water, ghost: r.ghost, solids: r.solids, ring: r.ring, maxY: g.maxY, structures: g.structures, pal: g.pal ?? null, edges, xk: m.xray?.key ?? '',
            counters: world.exact ? {...world.counters} : null, genMs: t1 - t0, meshMs: t2 - t1, cached}, transfer};
    }
    if (m.type === 'terrain') {   // exact, progressive 3D: the terrain stage of a chunk, meshed (shown until its final chunk arrives)
        const g = world.terrainPadded(m.cx, m.cz); checkStale(world);
        const t1 = performance.now(), r = meshChunk(g.vol, g.maxY, g.biomes, m.cx, m.cz, null, 0, !!m.caves, null, m.xray ?? null), t2 = performance.now();
        return {msg: {id: m.id, opaque: r.opaque, groups: r.groups, conn: r.conn, water: r.water, ghost: r.ghost, solids: r.solids, ring: null, maxY: g.maxY, pal: g.pal ?? null, xk: m.xray?.key ?? '', genMs: t1 - t0, meshMs: t2 - t1},
            transfer: [r.opaque.buffer, r.groups.buffer, r.conn.buffer, r.water.buffer, ...(r.ghost ? [r.ghost.buffer] : [])]};
    }
    if (m.type === 'slice') {   // x-ray on the 2D map (#134): a final chunk (made here, or read back from IndexedDB) cut at y0..y1
        const f = world.chunk(m.cx, m.cz); world.takeEdges();   // (its edges aren't wanted: the map keeps no chunks)
        const cols = sliceColumns(f.ids, f.L, f.colBiome, m.xray);
        if (!cols) return {msg: {id: m.id, failed: true, error: 'x-ray is off on this page'}, transfer: []};
        return {msg: {id: m.id, cols, made: true, genMs: performance.now() - t0}, transfer: [cols.pal.buffer, cols.top.buffer, cols.off.buffer, cols.runs.buffer]};
    }
    if (m.type === 'gen') {   // exact, phase 1: make a chunk (cached in this worker) and report its edge strips
        const f = world.chunk(m.cx, m.cz), edges = world.takeEdges();
        if (!edges.some(e => e.cx === m.cx && e.cz === m.cz)) edges.push({cx: m.cx, cz: m.cz, L: f.L, sides: f.sides});
        const out = edges.map(e => ({...e, sides: e.sides.map(a => a.slice())}));
        return {msg: {id: m.id, edges: out, counters: {...world.counters}, genMs: performance.now() - t0}, transfer: out.flatMap(e => e.sides.map(a => a.buffer))};
    }
    if (m.type === 'starts') {   // exact: structure starts for the map (one set, n x n grid cells)
        const starts = world.exact ? await world.startsIn(m.set, m.gx, m.gz, m.n) : [];
        return {msg: {id: m.id, starts}, transfer: []};
    }
    if (m.type === 'column') {   // test hook: one column's block states, as this worker generates them
        const lx = m.x - m.cx * 16, lz = m.z - m.cz * 16, keys = [];
        if (world.exact) { const c = world.chunk(m.cx, m.cz); world.takeEdges(); for (let y = m.y0; y <= m.y1; y++) keys.push(A.keys[y - MINY < c.L ? c.ids[((y - MINY) * 16 + lz) * 16 + lx] : 0]); }
        else { const g = generateChunk(world, m.cx, m.cz); for (let y = m.y0; y <= m.y1; y++) keys.push(A.keys[g.vol[lx + 1 + P * (lz + 1 + P * (y - MINY + 1))]]); }
        return {msg: {id: m.id, keys}, transfer: []};
    }
    if (m.type === 'surface') {   // the approximate world's far terrain (the exact world's: 'lod')
        if (world.exact) return {msg: {id: m.id, failed: true, error: 'surface: approximate world only'}, transfer: []};
        const r = surfaceTile(world, m.tx, m.tz, m.size, m.stride);
        return {msg: {id: m.id, ...r, ms: performance.now() - t0}, transfer: [r.pos.buffer, r.col.buffer, r.nrm.buffer, r.idx.buffer]};
    }
    if (world.exact) {
        const r = await world.mapTile(m.tx, m.tz, m.bpp, MAP_TILE, !!m.tried), bitmap = await createImageBitmap(new ImageData(r.px, MAP_TILE, MAP_TILE));
        return {msg: {id: m.id, bitmap, ids: r.ids, heights: r.heights, hg: r.hg, ms: performance.now() - t0}, transfer: [bitmap, r.ids.buffer, r.heights.buffer]};
    }
    const bitmap = await createImageBitmap(new ImageData(biomeTile(world, m.tx, m.tz, m.bpp), MAP_TILE, MAP_TILE));
    return {msg: {id: m.id, bitmap, ms: performance.now() - t0}, transfer: [bitmap]};
}
