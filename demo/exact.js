// exact.js — the real game's world for a seed: Minecraft 26.3 / 26.4 world generation (demo/vanilla, block-exact against
// the server) wired into the demo's workers, meshing, surface LOD and 2D map.
//
// Main thread (no generation here):  packWorldgen(files) → one buffer of data/** for the workers;
//                                     worldgenStateKeys(json, blockNames) → every state the asset compiler must know;
//                                     VBIOMES / biomeColor / biomeLabel for the map legend and hover readout.
// Worker:                             new ExactWorld(seed, pack, payload) → padded(cx, cz, nb) (18x18 volume for the
//                                     mesher), biomeTile(…); far terrain: lod-voxel.js (heights(), biomeAt(), topState()).
//
// Chunk pipeline per worker (ExactWorld.chunk): proto chunk (biomes → noise → material rules → carvers, chunkgen.js)
// → [structures: hook] → [features: hook, needs the 3x3 neighbourhood of proto chunks] → final chunk, converted to
// the renderer's state ids and cached (LRU). The mesher's 1-block border comes from the 8 neighbours' final chunks:
// edges the main thread already has (each job reports the edge strips of every chunk it finalised), else this
// worker's cache, else generated here. Chunk jobs are routed to workers by 4x4-chunk region, so a worker's cache
// usually holds the neighbours already.
import {createChunkGenerator} from './vanilla/chunkgen.js';
import {flatSettings} from './vanilla/flat.js';
import {STATES} from './vanilla/surface.js';
import {SamplerContext, makeVolume, SUPPORTED_DF_TYPES} from './vanilla/density.js';
import {ALL_BIOMES as OW_BIOMES} from './vanilla/biome-parameters.js';   // every version's overworld biomes (26.4 adds ice_caves)
import {detectWorldgenVersion, isLegacyWorldgen, EXACT_LEGACY_VERSIONS, SUPPORTED_FEATURE_TYPES, NON_WORLDGEN_FEATURE_TYPES} from './vanilla/version.js';
import {legacyLoader} from './vanilla/legacy/data.js';
import {NETHER_TABLE, END_BIOMES} from './vanilla/biomes.js';
import {resPath, registryOrder} from './vanilla/ids.js';
// the page's biome ids: the overworld's (ids as in its chunks), then the nether's and the End's (#dim; ExactWorld maps them)
const VB = [...OW_BIOMES, ...NETHER_TABLE.BIOMES, ...END_BIOMES];
import {defaultState} from './vanilla/block-defaults.js';
import {renderKey, parseKey} from './assets.js';
import {gunzipSync} from './inflate.js';
import {parseNBT} from './nbt.js';
import {generatorFingerprint} from './code-fp.js';
import {cacheGet, cacheGetRaw, inflateEntry, cachePut, cacheKeys, fingerprint, encodeChunk, decodeChunk} from './chunk-cache.js';
import {mapShade, mapPixelsWith, decodeMapTileWith, encodeMapTile} from './map-pixels.js';

/** Bump when generator output changes (part of the IndexedDB chunk-cache keys, with a fingerprint of the game data). */
export const GENERATOR_VERSION = 'vanilla-1.20+26.1+26.2+26.3+26.4-2026-12-14c';

const MINY = -64, HEIGHT = 384, SEA = 63, P = 18, PH = HEIGHT + 2, LAYER = P * P;
/** The exact generator's biome list (overworld ids as in its chunks, then nether and End biomes); tint-table column = 16 + id. */
export const VBIOMES = VB;
// "minecraft:snowy_plains" → "Snowy Plains"; a data pack's "terralith:cave/mantle_caves" → "Terralith: Mantle Caves"
const words = s => s.split('_').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
export const biomeLabel = n => { const i = n.indexOf(':'), ns = i < 0 ? 'minecraft' : n.slice(0, i), p = n.slice(i + 1).split('/').at(-1); return ns === 'minecraft' ? words(p) : `${words(ns)}: ${words(p)}`; };

// Map colours: the demo's own where the names match, the rest after common seed-map conventions.
const COLORS = {
    ocean: [0, 0, 112], deep_ocean: [0, 0, 80], beach: [250, 222, 85], plains: [141, 179, 96], forest: [5, 102, 33], desert: [250, 148, 24],
    snowy_plains: [255, 255, 255], taiga: [11, 102, 89], stony_peaks: [123, 143, 116], river: [0, 0, 255],
    frozen_ocean: [112, 112, 214], deep_frozen_ocean: [64, 64, 144], cold_ocean: [32, 32, 112], deep_cold_ocean: [32, 32, 56],
    lukewarm_ocean: [0, 0, 144], deep_lukewarm_ocean: [0, 0, 64], warm_ocean: [0, 0, 172], frozen_river: [160, 160, 255],
    mushroom_fields: [255, 0, 255], stony_shore: [162, 162, 132], snowy_beach: [250, 240, 192], swamp: [7, 249, 178], mangrove_swamp: [44, 204, 142],
    windswept_hills: [96, 96, 96], windswept_gravelly_hills: [136, 136, 136], windswept_forest: [80, 112, 80], windswept_savanna: [229, 218, 135],
    snowy_taiga: [49, 85, 74], old_growth_pine_taiga: [89, 102, 81], old_growth_spruce_taiga: [129, 142, 121], birch_forest: [48, 116, 68],
    old_growth_birch_forest: [88, 156, 108], dark_forest: [64, 81, 26], pale_garden: [105, 109, 99], flower_forest: [45, 142, 73],
    sunflower_plains: [181, 219, 136], meadow: [96, 164, 69], grove: [71, 114, 108], snowy_slopes: [196, 196, 196], jagged_peaks: [220, 220, 200],
    frozen_peaks: [176, 179, 206], ice_spikes: [180, 220, 220], savanna: [189, 178, 95], savanna_plateau: [167, 157, 100], jungle: [83, 123, 9],
    sparse_jungle: [98, 139, 23], bamboo_jungle: [118, 142, 20], badlands: [217, 69, 21], wooded_badlands: [176, 151, 101], eroded_badlands: [255, 109, 61],
    cherry_grove: [255, 145, 200], dripstone_caves: [78, 48, 18], lush_caves: [40, 60, 0], deep_dark: [3, 31, 41], sulfur_caves: [190, 180, 60],
    dappled_forest: [200, 110, 40], ice_caves: [150, 200, 230],
    nether_wastes: [191, 59, 59], soul_sand_valley: [94, 56, 48], crimson_forest: [221, 8, 8], warped_forest: [73, 144, 123], basalt_deltas: [64, 54, 54],
    the_end: [128, 128, 255], end_highlands: [181, 181, 255], end_midlands: [150, 150, 230], small_end_islands: [100, 100, 200], end_barrens: [110, 110, 170],
};
export const BIOME_COLORS = VB.map(n => COLORS[n.slice(10)] ?? [128, 128, 128]);
// a data pack's own biome: the colour of the vanilla biome its name suggests, else of one with a like climate, a little
// shifted per name so that neighbouring pack biomes of the same kind stay apart on the map
const LIKE = [[/ocean|sea\b|lagoon|reef/, 'ocean'], [/beach|shore|coast/, 'beach'], [/river|stream|creek/, 'river'], [/desert|dune|sand/, 'desert'],
    [/badlands|mesa|canyon/, 'badlands'], [/jungle|tropic|rainforest/, 'jungle'], [/savanna|steppe|shrub|scrub/, 'savanna'],
    [/swamp|marsh|bog|wetland|mire/, 'swamp'], [/cherry|sakura|blossom/, 'cherry_grove'], [/birch/, 'birch_forest'], [/taiga|spruce|pine|boreal|conifer/, 'taiga'],
    [/ice|frozen|glacier|glacial/, 'ice_spikes'], [/snow|tundra|alpine|arctic/, 'snowy_plains'], [/peak|mountain|cliff|crag|highland|rock|stony|summit/, 'stony_peaks'],
    [/cave|cavern|underground|mantle|deep/, 'dripstone_caves'], [/mushroom|fungal/, 'mushroom_fields'], [/dark|shadow|gloom/, 'dark_forest'],
    [/forest|wood|grove|orchard/, 'forest'], [/meadow|plain|field|prairie|grassland|valley|hill/, 'plains'],
    [/nether|ash|basalt|crimson|warped|infern/, 'nether_wastes'], [/\bend\b|void/, 'the_end']];
function packBiomeColour(name, j) {
    const n = name.slice(name.indexOf(':') + 1).split('/').at(-1), t = j?.temperature ?? 0.5, d = j?.downfall ?? 0.5;
    const like = LIKE.find(([re]) => re.test(n))?.[1] ?? (t >= 1.5 ? 'desert' : t < 0.15 ? 'snowy_plains' : d >= 0.85 ? 'jungle' : 'plains');
    let h = 0; for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return COLORS[like].map((v, i) => Math.max(0, Math.min(255, v + ((h >>> (i * 8)) & 31) - 16)));
}
const VB_VANILLA = VB.length;
/** The page's biome list for a data pack: vanilla's, then the pack's own biomes (data/<ns>/worldgen/biome/*.json in its own
 *  namespaces) in registry order, with their map colours. Made afresh from the pack, so the page and every worker number
 *  them alike. names: the pack's file names (packWorldgen); json(path under the jar) → object|null. */
export function setPackBiomes(names, json) {
    const own = registryOrder(names.map(n => /^data\/([^/]+)\/worldgen\/biome\/(.+)\.json$/.exec(n)).filter(Boolean).map(m => `${m[1]}:${m[2]}`))
        .filter(n => !n.startsWith('minecraft:'));   // the game's own (e.g. the_void) leave the vanilla list as it is
    VB.length = VB_VANILLA; BIOME_COLORS.length = VB_VANILLA;
    for (const n of own.slice(0, 255 - VB_VANILLA)) { VB.push(n); BIOME_COLORS.push(packBiomeColour(n, json('data/' + resPath(n, 'worldgen/biome')))); }
    MAP_PALETTE.icy = Uint8Array.from(VB, (n, i) => i < VB_VANILLA ? (ICY.test(n) ? 1 : 0) : (json('data/' + resPath(n, 'worldgen/biome'))?.temperature ?? 0.5) < 0.15 ? 1 : 0);
    return own.length;
}
export {mapShade};
const END_VOID = [16, 12, 22];

// ---- main thread ---------------------------------------------------------------------------------------
/** The game version whose generator the data needs ('26.3' | '26.4', vanilla/version.js). json(path under the jar) → object|null. */
export function worldgenVersionOf(json, files = null) {
    const v = detectWorldgenVersion({json: p => json('data/' + p)});
    return isLegacyWorldgen(v) && files ? legacyVersionOf(files) ?? v : v;
}
/** A fingerprint of every worldgen file (sorted names and bytes): what tells the older game versions apart, as their data
 *  alone reads the same to detectWorldgenVersion. */
export function worldgenFingerprint(files) {
    const enc = new TextEncoder();
    let h = 0x811c9dc5;
    for (const n of [...files.keys()].filter(n => n.startsWith('data/minecraft/worldgen/')).sort()) { h = fingerprint(enc.encode(n), 1, h); h = fingerprint(files.get(n), 1, h); }
    return h;
}
/** The pre-26.3 game version whose worldgen data these files hold, if it is one the port generates exactly (else null). */
export function legacyVersionOf(files) {
    const v = EXACT_LEGACY_VERSIONS[worldgenFingerprint(files)];
    return v ?? null;
}
/** Whether this port generates the game data's world exactly (26.3 and 26.4): every overworld density function type and
 *  every configured feature type must be one it implements. Returns null if fine, else the first unknown type. */
export function unsupportedWorldgen(files, json, {legacy = false} = {}) {   // legacy: the caller generates older versions (every tool does)
    // before 26.3 (legacy/): only the versions checked against their own server (their worldgen data, by fingerprint)
    if (isLegacyWorldgen(worldgenVersionOf(json))) return legacy && legacyVersionOf(files) ? null : 'older game version';
    for (const n of files.keys()) {
        if (!/^data\/minecraft\/worldgen\/feature\/.+\.json$/.test(n)) continue;
        const t = String(json(n)?.type ?? '').replace(/^minecraft:/, '');
        if (t && !SUPPORTED_FEATURE_TYPES.has(t) && !NON_WORLDGEN_FEATURE_TYPES.has(t)) return 'feature ' + t;
    }
    const walk = v => {   // every object with a string `type` in a density function tree is a density function
        if (!v || typeof v !== 'object') return null;
        if (Array.isArray(v)) { for (const x of v) { const r = walk(x); if (r) return r; } return null; }
        if (typeof v.type === 'string' && !SUPPORTED_DF_TYPES.has(v.type.replace(/^minecraft:/, ''))) return v.type;
        for (const x of Object.values(v)) { const r = walk(x); if (r) return r; }
        return null;
    };
    for (const n of files.keys()) {
        if (/^data\/minecraft\/worldgen\/density_function\/.+\.json$/.test(n) && !/\/(nether|end)\//.test(n)) { const r = walk(json(n)); if (r) return r; }
    }
    return walk(json('data/minecraft/worldgen/noise_settings/overworld.json')?.noise_router);
}
/** Everything under data/ the workers' generator may read (worldgen JSON, tags, structure templates), as one buffer. */
export function packWorldgen(files) {
    const names = [...files.keys()].filter(n => n.startsWith('data/')).sort(),   // sorted: the same bytes (and chunk-cache fingerprint) whichever way the files were loaded
          offs = new Uint32Array(names.length + 1);
    let total = 0; names.forEach((n, i) => { offs[i] = total; total += files.get(n).length; }); offs[names.length] = total;
    // one SharedArrayBuffer when the page is cross-origin isolated: every worker reads the same ~15 MB instead of a copy each
    const shared = typeof SharedArrayBuffer === 'function' && globalThis.crossOriginIsolated;
    const bytes = new Uint8Array(shared ? new SharedArrayBuffer(total) : new ArrayBuffer(total)); names.forEach((n, i) => bytes.set(files.get(n), offs[i]));
    // data packs' own biomes get page ids after vanilla's (the workers do the same in packLoader)
    const dec = new TextDecoder();
    setPackBiomes(names, p => { const b = files.get(p); try { return b ? JSON.parse(dec.decode(b)) : null; } catch { return null; } });
    return {names, offs, bytes};
}
/** The block states the exact generator can place, for the asset compiler: every block's default state, plus every
 *  state written out in the worldgen data (material rules, features, processors…). json(path) → object|null. */
export function worldgenStateKeys(files, json) {
    const out = new Set(), blocks = new Set();
    for (const n of files.keys()) { const m = /^assets\/minecraft\/blockstates\/(.+)\.json$/.exec(n); if (m) { blocks.add('minecraft:' + m[1]); out.add(defaultState('minecraft:' + m[1])); } }
    const add = (name, props) => {
        if (!blocks.has(name)) return;
        const d = parseKey(defaultState(name)).props, p = {...d, ...props};
        out.add(name + (Object.keys(p).length ? '[' + Object.keys(p).sort().map(k => k + '=' + p[k]).join(',') + ']' : ''));
    };
    const walk = v => {
        if (typeof v === 'string') { const m = /^(minecraft:[a-z0-9_]+)(?:\[(.*)\])?$/.exec(v); if (m && m[2]) add(m[1], parseKey(v).props); return; }
        if (!v || typeof v !== 'object') return;
        if (Array.isArray(v)) { v.forEach(walk); return; }
        const nm = v.Name ?? v.id, pr = v.Properties ?? v.properties;
        if (typeof nm === 'string' && pr && typeof pr === 'object') add(nm.includes(':') ? nm : 'minecraft:' + nm, Object.fromEntries(Object.entries(pr).map(([k, x]) => [k, String(x)])));
        for (const x of Object.values(v)) walk(x);
    };
    for (const n of files.keys()) if (/^data\/minecraft\/worldgen\/.+\.json$/.test(n)) walk(json(n));
    return [...out];
}

// generatorFingerprint (the generator's source code, part of every cache key) lives in code-fp.js: index.html starts it
// before this module graph has loaded
let lodFp = null;
export {generatorFingerprint};
/** The far terrain's cache-key fingerprint (lod-voxel.js): the generator's, plus lod-voxel.js's own text (everything else it
 *  imports is the generator's). */
export function lodFingerprint() {
    return lodFp ??= generatorFingerprint().then(async g => {
        try { const r = await fetch(new URL('./lod-voxel.js', import.meta.url)); return `${g}.${fingerprint(new TextEncoder().encode(await r.text())).toString(36)}`; }
        catch { return g ?? 'nofp'; }
    });
}

/** The id of the exact generator for a data pack + seed + pipeline flags: the IndexedDB chunk-cache key prefix, and what every
 *  worker answer carries (main.js accepts only answers whose id equals the one it computes with this same function). */
/** The cache's dimension part: the nether's chunks depend on the cut height too. */
// (the nether's cut is the renderer's now, a clip in its shaders: the chunks are the whole nether whatever the cut)
export const dimKey = (dim, cut) => dim;
export function generatorId(pack, seed, features, structures, dim = 'overworld') {
    pack.fp ??= fingerprint(pack.bytes, 1, fingerprint(new TextEncoder().encode(pack.names.join('\n'))));   // every byte; once per pack
    return `${GENERATOR_VERSION}|${pack.code ?? 'nocode'}|${pack.fp}|${seed}|${features ? (structures ? 'fs' : 'f') : 'p'}|${dim === 'overworld' ? '' : dim + '|'}` + typeKey(pack);
}
/** The world types (world presets) the Explorer offers: 'normal', and those whose overworld uses other noise settings
 *  ('large_biomes', 'amplified'), as the game's world_preset files say. The Nether and the End are the same in each. */
export const WORLD_TYPES = ['normal', 'large_biomes', 'amplified', 'single_biome', 'flat'];
const typeKey = pack => !pack.worldType || pack.worldType === 'normal' ? '' : `wt=${pack.worldType}${pack.worldType === 'single_biome' ? ':' + pack.biome : pack.worldType === 'flat' ? ':' + flatKey(pack.flat) : ''}|`;

// ---- Superflat (#type=flat, vanilla/flat.js): the world preset's own settings, a flat_level_generator_preset (&preset=desert),
// or settings of its own (a save's): &layers=bedrock,2*dirt,grass_block (bottom up, the game's count*block) &biome=plains
// &structures=villages,strongholds (or none; left out: every set) &features=1 &lakes=1
const FLAT_PRESET_RE = /^[a-z0-9_]{1,40}$/, FLAT_ID_RE = /^(?:minecraft:)?[a-z0-9_]{1,60}$/;
/** The superflat spec a page's URL asks for: null (the world preset's own), {preset}, or {settings} (flat.js flatSettings's spec). */
export function flatSpecOf(params) {
    const p = params.get('preset');
    if (p && FLAT_PRESET_RE.test(p)) return {preset: p};
    const layers = params.get('layers');
    if (!layers) return null;
    const list = [];
    for (const part of layers.split(',')) {
        const m = /^(?:(\d{1,3})\*)?((?:minecraft:)?[a-z0-9_]{1,60})$/.exec(part.trim());
        if (!m) return null;
        list.push({block: 'minecraft:' + m[2].replace(/^minecraft:/, ''), height: Math.max(1, Math.min(384, Number(m[1] ?? 1)))});
    }
    const b = params.get('biome'), st = params.get('structures');
    const settings = {layers: list, biome: 'minecraft:' + (b && FLAT_ID_RE.test(b) ? b.replace(/^minecraft:/, '') : 'plains'), features: params.get('features') === '1', lakes: params.get('lakes') === '1'};
    if (st != null) settings.structure_overrides = st === 'none' || !st ? [] : st.split(',').filter(s => FLAT_ID_RE.test(s)).map(s => 'minecraft:' + s.replace(/^minecraft:/, ''));
    return {settings};
}
/** URL parameters for a superflat spec (the other way from flatSpecOf): '' for the world preset's own settings. */
export function flatParams(spec) {
    if (spec?.preset) return '&preset=' + String(spec.preset).replace(/^minecraft:/, '');
    const s = spec?.settings;
    if (!s) return '';
    const short = id => String(id).replace(/^minecraft:/, '');
    let q = '&layers=' + (s.layers ?? []).map(l => (l.height > 1 ? l.height + '*' : '') + short(l.block)).join(',') + '&biome=' + short(s.biome ?? 'plains');
    if (s.structure_overrides !== undefined) { const o = [].concat(s.structure_overrides); q += '&structures=' + (o.length ? o.map(short).join(',') : 'none'); }
    return q + (s.features ? '&features=1' : '') + (s.lakes ? '&lakes=1' : '');
}
const flatKey = spec => spec?.preset ? 'p=' + spec.preset : spec?.settings ? flatParams(spec).slice(1) : '';

/** The IndexedDB key prefix of a seed's 2D map tiles: generator version and code, a fingerprint of the world generator's data
 *  only (data/minecraft/worldgen and tags: the same before and after the rest of the game data has arrived), seed. */
export function mapKeyOf(pack, seed, dim = 'overworld') {
    if (pack.mapFp === undefined) {
        const enc = new TextEncoder(); let h = 0x811c9dc5;
        // any namespace, and dimension files: a data pack's own biomes and dimensions change the map (the game's jar gives only
        // minecraft's worldgen and tags here, so a vanilla world hashes the same files as before)
        pack.names.forEach((n, i) => { if (/^data\/[^/]+\/(worldgen|tags|dimension|dimension_type)\//.test(n)) { h = fingerprint(enc.encode(n), 1, h); h = fingerprint(pack.bytes.subarray(pack.offs[i], pack.offs[i + 1]), 1, h); } });
        pack.mapFp = h;
    }
    return mapKeyFrom(pack.code, pack.mapFp, seed, dim) + typeKey(pack);
}
/** mapKeyOf from its parts: the generator's code fingerprint and the world generator data's (pack.mapFp). The page draws a
 *  revisited map from IndexedDB with it before the game data has been read (main.js, bootMap). */
export const mapKeyFrom = (code, mapFp, seed, dim = 'overworld') => `m|${GENERATOR_VERSION}|${code ?? 'nocode'}|${mapFp}|${seed}|${dim === 'overworld' ? '' : dim + '|'}`;
/** A saved map tile (ExactWorld.mapTile: biome ids, then the coarse height grid as f32) back to what mapTile returns; null if
 *  it isn't one. The page reads saved tiles itself too (main.js, map-tile-worker.js), with the same code (map-pixels.js). */
export function decodeMapTile(b, S, dim = 'overworld', bpp = 0, water = false) { return decodeMapTileWith(MAP_PALETTE, b, S, dim, water); }
// water (single-biome worlds): ground below sea level in the ocean colours (map-pixels.js)
const WATER_COL = ['ocean', 'deep_ocean', 'frozen_ocean', 'deep_frozen_ocean'].map(n => BIOME_COLORS[VB.indexOf('minecraft:' + n)]);
/** The 2D map's palette (map-pixels.js), also handed to the saved-tile worker. */
const ICY = /snowy|frozen|ice|grove|jagged_peaks/;
export const MAP_PALETTE = {colors: BIOME_COLORS, icy: Uint8Array.from(VB, n => ICY.test(n) ? 1 : 0), waterCol: WATER_COL, endVoid: END_VOID};
/** A 2D map tile's pixels from its biome ids and coarse height grid (map-pixels.js mapPixelsWith). */
export function mapPixels(ids, Hc, HG, S, dim = 'overworld', sea = SEA, bpp = 0, water = false) {   // bpp: kept for callers; every level draws alike
    return mapPixelsWith(MAP_PALETTE, ids, Hc, HG, S, dim, sea, water);
}

// ---- worker ----------------------------------------------------------------------------------------------
/** A synchronous loader over packWorldgen's buffer: json("minecraft/worldgen/noise/x.json") (paths under data/). */
export function packLoader(pack) {
    const at = new Map(pack.names.map((n, i) => [n, i])), dec = new TextDecoder(), cache = new Map();
    // a world type's overworld reads its own noise settings where the generator asks for the overworld's (the world presets
    // large_biomes and amplified change only the overworld generator's `settings`), so every generator made from this pack
    // (chunks, map, far view, finders) builds that world
    const swap = pack.worldType && pack.worldType !== 'normal' && at.has(`data/minecraft/worldgen/noise_settings/${pack.worldType}.json`)
        ? `minecraft/worldgen/noise_settings/${pack.worldType}.json` : null;
    const raw = path => { if (swap && path === 'minecraft/worldgen/noise_settings/overworld.json') path = swap; const i = at.get('data/' + path); if (i === undefined) throw new Error(`not found: data/${path}`); return pack.bytes.subarray(pack.offs[i], pack.offs[i + 1]); };
    const loader = {
        json(path) { let v = cache.get(path); if (v === undefined) { v = JSON.parse(dec.decode(raw(path).slice())); cache.set(path, v); } return v; },   // slice: TextDecoder refuses shared memory
        bytes: raw, has: path => at.has('data/' + path),
        // ids('worldgen/structure_set') → every id of that registry in the data (any order; vanilla/ids.js registryOrder sorts)
        ids(kind) {
            const out = [], re = new RegExp(`^data/([^/]+)/${kind.replace(/[/]/g, '\\/')}/(.+)\\.json$`);
            for (const n of pack.names) { const m = re.exec(n); if (m) out.push(`${m[1]}:${m[2]}`); }
            return out;
        },
        // single_biome: the overworld's FixedBiomeSource biome (vanilla/chunkgen.js)
        fixedBiome: pack.worldType === 'single_biome' ? pack.biome : undefined,
    };
    // flat: the superflat settings (vanilla/flat.js; chunkgen.js makes the overworld a FlatLevelSource with them)
    if (pack.worldType === 'flat') loader.flat = flatSettings(loader, pack.flat ?? null);
    // data packs' own biomes get page ids after vanilla's, here in each worker as on the page (packWorldgen)
    setPackBiomes(pack.names, p => { try { return loader.json(p.slice(5)); } catch { return null; } });
    // data from before 26.3: read through legacy/data.js, its version named (pack.version: worldgenVersionOf)
    if (isLegacyWorldgen(detectWorldgenVersion(loader))) { const L = legacyLoader(loader); L.version = pack.version; return L; }
    return loader;
}

const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
const STALE = Object.freeze({cancelled: true});
// placed features the finder lists as they are found (finder.js 'Found so far near you')
const SPAWNER_MOBS = ['Skeleton', 'Zombie', 'Zombie', 'Spider'];
const copyRandom = r => Object.assign(Object.create(Object.getPrototypeOf(r)), r, {x: Object.assign(Object.create(Object.getPrototypeOf(r.x)), r.x)});
const FIND_FEATURES = new Set(['desert_well', 'fossil_upper', 'fossil_lower', 'amethyst_geode', 'monster_room', 'monster_room_deep'].map(n => 'minecraft:' + n));
/** A find as decoration's K.onPlaced reports it: [id, x, y, z], or for a dungeon [id, x, y, z, its spawner's mob] (MonsterRoomFeature
 *  picks the mob with the feature's random right after placing it: skeleton, zombie, zombie, spider; read from a copy, so
 *  decoration's own random isn't touched). undefined: not a find. */
const findOf = (id, x, y, z, r) => {
    if (!FIND_FEATURES.has(id)) return undefined;
    const mob = id.startsWith('minecraft:monster_room') && r?.x ? SPAWNER_MOBS[copyRandom(r).nextIntBound(4)] : undefined;
    return mob ? [id, x, y, z, mob] : [id, x, y, z];
};
// (NB: neighbour order of a chunk job's `nb`)
// the strip of a neighbour the padding needs: 0 its x=0 side, 1 x=15, 2 z=0, 3 z=15
export const NB_SIDE = NB.map(([dx, dz]) => dx === 1 ? 0 : dx === -1 ? 1 : dz === 1 ? 2 : 3);
export const NB_OFFSETS = NB;
const wireRec = r => ({cx: r.cx, cz: r.cz, blocks: r.blocks, hm: r.hm, post: r.post, decorated: r.decorated});
const unwireRec = w => ({cx: w.cx, cz: w.cz, blocks: w.blocks, packed: null, t: 0, hm: w.hm, post: w.post, decorated: w.decorated, final: null});
/** The buffers of wire records, for a transfer list. */
export const recBuffers = recs => recs.flatMap(r => [r.blocks.buffer, r.hm.buffer]);
const CACHE_CHUNKS = 96;   // a worker's chunks wait here for their mesh job (~35 per worker for a radius-10 view)
// decorated mode, per worker: proto records kept by decorate.js (packed ~27 KB, `hot` of them unpacked at 196 KB) ≈ 8 MB
const DECO_RECORDS = 200, DECO_HOT = 12;

// jigsaw structure starts other workers made (main.js hands each block of them to every worker once): kept here, outside any
// one world, so a world built later (the block assets arriving, a dimension switch) starts with them too
const sharedStarts = {key: null, lists: [], worlds: new Set()};
/** A list from structures/index.js jigsawStartsIn (another worker's), for the worlds of `key` (seed and dimension); a new key
 *  forgets the lists of the old one, and so does a null list (main.js: the game data changed). */
export function addSharedStarts(key, list) {
    if (sharedStarts.key !== key || !list) { sharedStarts.key = key; sharedStarts.lists = []; }   // (list null: a new world's)
    if (!list) return;
    sharedStarts.lists.push(list);
    for (const w of sharedStarts.worlds) if (w.startsKey === key) w.sgFull?.addSharedStarts(list);
}
export const startsKeyOf = (seed, dim) => String(seed) + '|' + (dim ?? 'overworld');

export class ExactWorld {
    constructor(seed, pack, A, {features = false, structures = true, persist = true, dim = 'overworld', cut = 100} = {}) {
        this.cut = cut;   // the nether: everything above this Y is left out (the roof), so the map and 3D view look inside
        this.seed = seed = String(seed); this.seedKey = seed; this.exact = true;   // signed 64-bit seed as a decimal string
        this.A = A; this.features = features; this.structures = structures;
        this.loader = packLoader(pack);
        // IndexedDB chunk cache key prefix: generator version, game-data fingerprint, seed, pipeline flags
        this.persist = persist;
        // IndexedDB chunk cache key prefix — every chunk stored under it was made by exactly this generator: version tag +
        // fingerprint of the generator's own source code (pack.code, computed by the page: no stale chunks from an edited
        // generator even when nobody bumped GENERATOR_VERSION) + game-data fingerprint (every byte, not sampled) + seed +
        // pipeline flags. Entries under any other prefix are never read; each entry also carries its full key (checked on read).
        this.dim = dim;   // #dim (demo/dimension.js): which dimension's generator (demo/vanilla/dimensions.js)
        this.mapWater = pack?.worldType === 'single_biome' && dim === 'overworld';   // a single-biome map draws its seas (mapPixels)
        this.ckey = generatorId(pack, seed, features, structures, dimKey(dim, cut));
        this.genId = this.ckey;
        const t0 = performance.now();
        this.cg = createChunkGenerator(seed, this.loader, {dimension: dim});
        this.gen = this.cg.gen; this.bs = this.cg.biomes;
        // ---- dimension adapter: the renderer's frame is the overworld's (y -64..319, page biome ids VB, water at 63)
        this.gid = Uint8Array.from(this.bs.names, n => VB.indexOf(n));   // generator biome id → page biome id
        this.yPad = (this.gen.minY - MINY) * 256;                          // nether / End chunks start at y 0
        this.flat = dim === 'overworld' && this.gen.flat ? this.gen.layers : null;   // a superflat world's layers (vanilla/flat.js)
        this.sea = this.flat ? this.gen.seaLevel : dim === 'overworld' ? SEA : -1000;   // no water level to draw (nether lava sea, End void; superflat: its own, -63)
        this.initMs = performance.now() - t0;
        this.mapKey = mapKeyOf(pack, seed, dim);
        this.counters = {generated: 0, fromMain: 0, fromCache: 0, neighbourGen: 0};
        this.finished = [];    // chunks finalised during the current job (their edges go back to the main thread)
        this.adoptAssets(A);
        this.deco = null;         // demo/vanilla/decorate.js createDecorator(...) when features are on (#features)
    }
    /** The renderer's block states (A, from assets.js; null in a map-only world: the 2D map starts before the models and
     *  textures have arrived). Arriving later, they only change the renderer ids: the generator, its feature stage and its
     *  compiled samplers stay (worker.js), so a worker doesn't build and warm up its world a second time. */
    adoptAssets(A) {
        this.A = A;
        this.index = new Map((A?.keys ?? []).map((k, i) => [k, i]));
        this.byBlock = new Map();
        A?.keys.forEach((k, i) => { const {name, props} = parseKey(k); let l = this.byBlock.get(name); if (!l) this.byBlock.set(name, l = []); l.push({id: i, props}); });
        this.map = new Int32Array(0);
        this.cache = new Map();    // finished chunks in renderer ids
        this.tcache = new Map();   // terrain-stage chunks (no features, no structure pieces): the first 3D picture, never saved
        if (A) { this.bedrock = this.idOf('minecraft:bedrock'); this.water = this.idOf('minecraft:water'); }
    }
    /** Async set-up before the first job: the feature stage (demo/vanilla/decorate.js), opt-in with #features while it's
     *  being ported. Its decorateChunk(cx, cz) keeps its own 5x5 proto-chunk world, so final() only swaps the call. */
    /** Whether every chunk [cx, cz] in keys is in this worker's memory (a job over them generates nothing). */
    have(keys) { return keys.every(([cx, cz]) => this.cache.has(cx + ',' + cz)); }
    ready() { return this.readyP ??= this.setup(); }
    /** The structure generator (with the templates), on its own: the terrain stage needs it (beardifier) before the features. */
    structureGen() {
        return this.sgP ??= (async () => {
            const {createStructureGenerator} = await import('./vanilla/structures/index.js'), L = this.loader;
            // structure templates (.nbt, gzip) read synchronously: the generator asks for them mid-chunk
            // parsed once per worker (jigsaw elements are made per structure start; the template compilers key their caches by the parsed object)
            const parsed = new Map();
            const templates = id => {
                let t = parsed.get(id);
                if (t === undefined) { const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`; t = L.has(f) ? parseNBT(gunzipSync(L.bytes(f))) : null; parsed.set(id, t); }
                return t;
            };
            this.newStructureGen = () => createStructureGenerator({seed: BigInt(this.seed), loader: L, generator: this.gen, biomeSource: this.bs, templates, dimension: this.dim});
            const sg = this.sg = this.sgFull = this.newStructureGen();
            this.startsKey = startsKeyOf(this.seed, this.dim);
            if (sharedStarts.key === this.startsKey) for (const l of sharedStarts.lists) sg.addSharedStarts(l);
            sharedStarts.worlds.clear(); sharedStarts.worlds.add(this);   // (one world per worker: the latest)
            return sg;
        })().catch(e => { this.sgP = null; throw e; });
    }
    async setup() {
        if (!this.features || this.deco) return;
        try {
            const [{createDecorator}, {createPlacer}, {createAlone}, sg] = await Promise.all([
                import('./vanilla/decorate.js'), import('./vanilla/structures/place.js'), import('./vanilla/alone.js'), this.structureGen()]);
            const L = this.loader;
            this.deco = createDecorator(this.cg, L, {mode: 'shared', cacheChunks: DECO_RECORDS, hot: DECO_HOT, finalsCache: 2});
            // the explorer's finds (finder.js): wells, fossils, geodes and dungeons where decoration places them (reporting only)
            this.finds = []; this.unchecked = [];
            this.deco.K.onPlaced = (id, x, y, z, r) => {
                const f = findOf(id, x, y, z, r);
                if (!f) return;
                this.finds.push(f);
                if (f[4]) this.unchecked.push(f);   // a dungeon: checked against its chunk decorated alone (takeFinds)
            };
            const placer = createPlacer(sg, this.deco.B);
            if (this.structures) this.deco.setStructures({sg, placer}); else this.deco.setTemplatePlacer(placer);
            // the dungeons' check (vanilla/alone.js), set up as above when the first dungeon turns up; with structures, a
            // structure generator of its own (pieces remember where they were placed)
            this.alone = createAlone({cg: this.cg, loader: L, setup: d => {
                const own = this.structures ? this.newStructureGen() : sg, p = createPlacer(own, d.B);
                if (this.structures) d.setStructures({sg: own, placer: p}); else d.setTemplatePlacer(p);
            }});
        }
        catch (e) {
            // never fall back to undecorated chunks (they would be cached and shown as final): retry with the next jobs (a
            // dynamic import can fail transiently while 8 workers start), then report the exact pipeline unavailable
            this.deco = null; this.setupFails = (this.setupFails ?? 0) + 1; this.setupLast = String(e?.message ?? e);
            console.warn('exact: feature stage set-up failed', this.setupFails, e);
            if (this.setupFails >= 3) this.setupError = 'feature stage unavailable: ' + String(e?.message ?? e);
            else this.readyP = null;
        }
    }
    /** Before a job: load finished chunks this job will need from the IndexedDB cache into memory (generation is sync). */
    /** keys: chunks the job needs; made: whether they were certainly generated already (by any worker: mesh/relight jobs),
     *  then they are looked up even if this worker's key list (read at start) doesn't know them. */
    async prefetch(keys, made = false) {
        if (!this.persist) return;
        this.known ??= cacheKeys(this.ckey);   // which chunks are stored at all (read once per worker world)
        const known = await this.known;
        const want = keys.filter(([cx, cz]) => !this.cache.has(cx + ',' + cz) && (made || known.has(this.ckey + cx + ',' + cz)));
        if (!want.length) return;
        // read whole 8x8-chunk regions per transaction (compressed, kept until used: jobs come region by region)
        this.raw ??= new Map(); this.rawRegions ??= new Set();
        const regions = new Set(want.map(([cx, cz]) => (cx >> 3) + ',' + (cz >> 3)));
        const fetch = [];
        for (const r of regions) {
            if (this.rawRegions.has(r)) continue;
            this.rawRegions.add(r);
            const [rx, rz] = r.split(',').map(Number);
            for (let z = 0; z < 8; z++) for (let x = 0; x < 8; x++) { const k = this.ckey + (rx * 8 + x) + ',' + (rz * 8 + z); if (known.has(k) && !this.cache.has((rx * 8 + x) + ',' + (rz * 8 + z))) fetch.push(k); }
        }
        if (fetch.length) for (const [k, v] of await cacheGetRaw(fetch)) this.raw.set(k, v);
        if (this.raw.size > 2000) { this.raw.clear(); this.rawRegions.clear(); }   // ~5-10 KB each
        await Promise.all(want.map(async ([cx, cz]) => {
            const key = this.ckey + cx + ',' + cz, v = this.raw.get(key);
            this.raw.delete(key);
            const b = v ? await inflateEntry(v) : await cacheGet(key);   // saved after its region was read: one more lookup
            if (!b || this.cache.has(cx + ',' + cz)) return;
            try {
                const d = decodeChunk(b);
                if (d.key !== key) throw new Error(`entry made for ${d.key}`);   // older format or a foreign entry: regenerate
                const ids = new Uint16Array(d.L * 256), rmap = d.names.map(n => this.resolveName(n));
                for (let i = 0; i < ids.length; i++) ids[i] = rmap[d.idx[i]];
                this.counters.fromDisk = (this.counters.fromDisk ?? 0) + 1;
                this.store(cx, cz, ids, d.L, d.colBiome);
            } catch (e) { console.warn('exact: ignoring cached chunk', cx, cz, e?.message ?? e); }
        }));
    }
    /** A vanilla state name → the renderer's state id (its render-relevant properties; else the closest registered state). */
    resolveName(name) {
        const A = this.A, k = renderKey(name, A.renderProps);
        let id = this.index.get(k);
        if (id !== undefined) return id;
        // short grass is called minecraft:grass in a jar before 1.20.3 (the generator always uses the new name)
        const {name: block, props} = parseKey(name), cands = this.byBlock.get(block) ?? (block === 'minecraft:short_grass' ? this.byBlock.get('minecraft:grass') : undefined);
        if (block === 'minecraft:cave_air' || block === 'minecraft:void_air') return 0;   // air (no model)
        if (!cands) { if (!this.warned?.has(block)) { (this.warned ??= new Set()).add(block); console.warn('exact: no model for', name); } return 0; }
        let best = cands[0].id, bs = -1e9;
        for (const c of cands) { let sc = 0; for (const [p, v] of Object.entries(c.props)) sc += props[p] === v ? 1 : p === 'waterlogged' || p === 'level' ? -20 : -1; if (sc > bs) { bs = sc; best = c.id; } }
        return best;
    }
    idOf(name) { return this.resolveName(defaultState(name)); }
    rid(sid) {
        if (sid >= this.map.length) { const m = new Int32Array(Math.max(STATES.names.length, sid + 1) + 64).fill(-1); m.set(this.map); this.map = m; }
        let r = this.map[sid];
        if (r < 0) r = this.map[sid] = this.resolveName(STATES.names[sid]);
        return r;
    }

    // ---- chunks: proto (generator) → final (renderer ids), cached --------------------------------------
    proto(cx, cz) { return this.cg.generateChunkNoFeatures(cx, cz, {keepChunk: false}); }
    final(cx, cz) {
        // Without features a final chunk is the proto chunk. With them (#features), decorate.js decorates the 3x3 chunks
        // around this one on its own 5x5 proto world (cached per worker; 'gen' jobs are routed by 4x4 region so a worker's
        // chunks share it). Structures then come in through createDecorator's placeStructuresForStep hook and the
        // beardifier (generateChunkNoFeatures(cx, cz, {beardifier})) — both inside demo/vanilla, no change needed here.
        this.counters.generated++;
        if (this.features && !this.deco) throw new Error('exact: feature stage not set up' + (this.setupLast ? ` (set-up failed ${this.setupFails}x: ${this.setupLast})` : ''));   // never cache an undecorated chunk as final
        if (this.deco) { const d = this.deco.decorateChunk(cx, cz), st = this.deco.stats; Object.assign(this.counters, {decorations: st.decorations, decoMs: Math.round(st.decoMs), rebuilt: st.rebuilt, records: this.deco.world.chunks.size}); return this.toFinal({blocks: d.blocks, heightmap: d.heightmaps.WORLD_SURFACE}, cx, cz); }
        return this.toFinal(this.proto(cx, cz), cx, cz);
    }
    /** The jigsaw starts of n x n chunks from (x0, z0), for the other workers (main.js: made once, handed round). */
    async jigsawStarts(x0, z0, n) { return (await this.structureGen()).jigsawStartsIn(x0, z0, n); }
    // ---- the page's shared proto-chunk store (main.js Conductor): every chunk's no-features record is made once, by any
    // worker; each decoration runs once on the 3x3 records around its chunk, lent to the worker for the job; a chunk is finished
    // (post-processing, renderer ids, saved, edges reported) once the 9 decorations around it ran. Records travel as
    // {cx, cz, blocks: Uint16Array, hm: Int32Array, post: number[], decorated} (buffers transferred, not copied).
    protoRec(cx, cz) {
        this.counters.protos = (this.counters.protos ?? 0) + 1;
        return wireRec(this.deco.protoRecord(cx, cz));
    }
    decoRecs(recs, cx, cz) {
        const rs = recs.map(unwireRec);
        this.deco.decorateLent(rs, cx, cz);
        this.counters.decorations = this.deco.stats.decorations; this.counters.decoMs = Math.round(this.deco.stats.decoMs);
        return rs.map(wireRec);
    }
    finalRecs(recs, cx, cz) {
        const rs = recs.map(unwireRec);
        const d = this.deco.finishLent(rs, cx, cz);
        this.counters.generated++;
        this.toFinal({blocks: d.blocks, heightmap: d.heightmaps.WORLD_SURFACE}, cx, cz);
        return rs.map(wireRec);
    }
    /** Nether / End chunks (y 0..255) into the renderer's y -64..319 frame (air below). The nether is cut at a chosen
     *  height (#cut, default Y 100) so the bedrock roof and the ceiling above it don't hide the caverns. */
    dimAdapt(blocks) {
        if (!this.yPad) return blocks;
        const out = new Uint16Array(this.yPad + blocks.length);
        out.set(blocks, this.yPad);
        return out;
    }
    /** Persist a finished chunk (vanilla state names + indices up to its top layer, surface heights and biomes). */
    save(cx, cz, src, L, hm, colBiome) {
        if (!this.persist) return;
        const n = L * 256, pal = new Map(), names = [], idx = new Uint16Array(n);
        for (let i = 0; i < n; i++) { const v = src[i]; let k = pal.get(v); if (k === undefined) { k = names.length; pal.set(v, k); names.push(STATES.names[v]); } idx[i] = k; }
        const key = this.ckey + cx + ',' + cz;
        this.known?.then(k => k.add(key));   // later jobs of this worker (relights, neighbours) read it back instead of regenerating
        cachePut(key, encodeChunk(L, names, names.length <= 256 ? Uint8Array.from(idx) : idx, hm, colBiome, key));
    }
    toFinal(c, cx, cz) {
        const src = this.dimAdapt(c.blocks), n = src.length;
        if (this.map.length < STATES.names.length) this.rid(STATES.names.length - 1);
        const map = this.map, ids = new Uint16Array(n);
        let top = 0;
        for (let i = 0; i < n; i++) { let r = map[src[i]]; if (r < 0) r = this.rid(src[i]); ids[i] = r; if (r) top = i; }
        const L = (top >> 8) + 1, bx = cx * 16, bz = cz * 16;
        const colBiome = new Uint8Array(256), hm = c.heightmap;
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) colBiome[z * 16 + x] = this.gid[this.bs.biomeIdAt(bx + x, Math.max(this.gen.minY, hm[z * 16 + x] - 1), bz + z)];
        this.save(cx, cz, src, L, hm, colBiome);
        return this.store(cx, cz, ids.slice(0, L * 256), L, colBiome);
    }
    store(cx, cz, ids, L, colBiome) {
        const f = this.makeEntry(cx, cz, ids, L, colBiome);
        this.cache.set(cx + ',' + cz, f);
        while (this.cache.size > CACHE_CHUNKS) this.cache.delete(this.cache.keys().next().value);
        this.finished.push(f);
        return f;
    }
    makeEntry(cx, cz, ids, L, colBiome) {
        const sides = [new Uint16Array(16 * L), new Uint16Array(16 * L), new Uint16Array(16 * L), new Uint16Array(16 * L)];
        for (let y = 0; y < L; y++) for (let i = 0; i < 16; i++) {
            const o = y * 256;
            sides[0][y * 16 + i] = ids[o + i * 16]; sides[1][y * 16 + i] = ids[o + i * 16 + 15];
            sides[2][y * 16 + i] = ids[o + i]; sides[3][y * 16 + i] = ids[o + 240 + i];
        }
        return {cx, cz, ids, L, maxY: MINY + L - 1, colBiome, sides};
    }
    chunk(cx, cz) {
        const k = cx + ',' + cz, c = this.cache.get(k);
        if (c) { this.cache.delete(k); this.cache.set(k, c); return c; }
        return this.final(cx, cz);
    }
    /** Terrain stage (progressive 3D): the chunk as noise, surface rules and carvers leave it, in the renderer's ids — before
     *  features and structures (and the structures' terrain adaptation: that comes with the buildings). Shown until the final
     *  chunk replaces it; generated on its own (the feature stage's shared world is not touched, so final chunks are exactly
     *  as without this stage). */
    terrain(cx, cz) {
        const k = cx + ',' + cz, t = this.tcache.get(k);
        if (t) return t;
        const c = this.dim === 'overworld' && !this.flat && !this.cg.legacy ? this.surfacePreview(cx, cz) : this.cg.generateChunkNoFeatures(cx, cz, {keepChunk: false});   // (older versions: the whole chunk)
        const src = this.dimAdapt(c.blocks), n = src.length;   // nether / End: into the renderer's frame, cut, as final chunks are
        if (this.map.length < STATES.names.length) this.rid(STATES.names.length - 1);
        const map = this.map, ids = new Uint16Array(n);
        let top = 0;
        for (let i = 0; i < n; i++) { let r = map[src[i]]; if (r < 0) r = this.rid(src[i]); ids[i] = r; if (r) top = i; }
        const L = (top >> 8) + 1, bx = cx * 16, bz = cz * 16, colBiome = new Uint8Array(256), hm = c.heightmap;
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) colBiome[z * 16 + x] = this.gid[this.bs.biomeIdAt(bx + x, Math.max(this.gen.minY, hm[z * 16 + x] - 1), bz + z)];
        const f = this.makeEntry(cx, cz, ids.slice(0, L * 256), L, colBiome);
        this.tcache.set(k, f);
        while (this.tcache.size > CACHE_CHUNKS) this.tcache.delete(this.tcache.keys().next().value);
        return f;
    }
    /** The terrain stage's surface, first and fast (the overworld): the noise only from a little under the lowest ground of the
     *  chunk (its surface heights at a 3 x 3 grid of noise-cell corners) up to well over the highest, solid below; surface
     *  rules down to there; no carvers (caves come with the final chunk, which replaces this one). ~1/3 of a full column. */
    surfacePreview(cx, cz) {
        const H = this.heights(cx * 16, cz * 16, 3, 3, 8);
        let lo = Infinity, hi = -Infinity; for (const h of H) { lo = Math.min(lo, h); hi = Math.max(hi, h); }
        const yMin = Math.max(this.gen.minY, lo - 12), yMax = hi + 24;
        this.bs.chunkBiomes(cx, cz);   // stored biomes first, as generateChunkNoFeatures
        const s = this.cg.surface, ch = s.newChunk(cx, cz, {}, {yMin, yMax});
        s.buildSurface(ch, {floor: yMin});
        ch.ctx.close();
        return {blocks: ch.blocks, heightmap: ch.hm};
    }
    /** The mesher's input for a terrain-stage chunk: neighbours' terrain chunks this worker has, else its own edge repeated. */
    terrainPadded(cx, cz) {
        const c = this.terrain(cx, cz);
        // a neighbour this worker hasn't made: its own edge stands in, lowered by 16 blocks (else, where the real neighbour is lower,
        // neither chunk drew the step between them: thin cracks of sky along chunk borders until the final chunks came)
        const low = k => {
            if (NB[k][0] && NB[k][1]) return null;   // a corner column: its own, as before
            const side = c.sides[NB[k][0] === 1 ? 1 : NB[k][0] === -1 ? 0 : NB[k][1] === 1 ? 3 : 2], s = side.slice(), L = c.L;
            for (let i = 0; i < 16; i++) {
                let top = L - 1; while (top >= 0 && !s[top * 16 + i]) top--;
                for (let y = Math.max(0, top - 15); y <= top; y++) if (s[y * 16 + i] !== this.water) s[y * 16 + i] = 0;
            }
            return {s, L};
        };
        return this.padVolume(c, k => { const [dx, dz] = NB[k], f = this.tcache.get((cx + dx) + ',' + (cz + dz)); return f ? {s: f.sides[NB_SIDE[k]], L: f.L} : low(k); });
    }
    /** Whether the final chunk is already made (this worker's memory or the IndexedDB cache): no terrain stage needed. */
    async hasFinal(cx, cz) {
        if (this.cache.has(cx + ',' + cz)) return true;
        if (!this.persist) return false;
        const known = await (this.known ??= cacheKeys(this.ckey));
        return known.has(this.ckey + cx + ',' + cz);
    }
    /** The edge strips of the chunks finalised since the last call (for the main thread's edge store). */
    /** The finds placed since the last call: [[placed feature id, x, y, z, mob?, alone?]…] (decoration's K.onPlaced; mob: a
     *  dungeon's spawner). alone is set when a dungeon depends on the order the game decorates the chunks around it
     *  (vanilla/alone.js): '' if its chunk, decorated before its neighbours, has no dungeon there, else the mob it has then. */
    takeFinds() {
        for (const f of this.unchecked ?? []) {
            const [id, x, y, z, mob] = f;
            const a = this.alone.placed(x >> 4, z >> 4, findOf).find(g => g[0] === id && g[1] === x && g[2] === y && g[3] === z);
            if (!a) f[5] = ''; else if (a[4] !== mob) f[5] = a[4];
        }
        if (this.unchecked?.length) this.unchecked = [];
        const f = this.finds ?? []; this.finds = []; return f;
    }
    takeEdges() { const out = this.finished.map(f => ({cx: f.cx, cz: f.cz, L: f.L, sides: f.sides})); this.finished = []; return out; }

    /** The mesher's input: the chunk plus a 1-block border (18x18 columns), layer = y - MINY + 1 (layer 0 = below the world).
     *  nb[k] (optional, from the main thread): {L, s} = the strip NB_SIDE[k] of neighbour NB[k]. */
    /** own: a neighbour without an edge strip from the main thread (outside the view: not made) repeats the chunk's own edge
     *  instead of being generated here; the page meshes the chunk again once that neighbour is made. */
    padded(cx, cz, nb = null, own = false) {
        const c = this.chunk(cx, cz);
        return this.padVolume(c, k => {
            if (nb?.[k]) { this.counters.fromMain++; return nb[k]; }
            const [dx, dz] = NB[k], key = (cx + dx) + ',' + (cz + dz), had = this.cache.has(key);
            if (own && !had) return null;
            if (!had && this.stale?.()) throw STALE;   // a cancelled job (worker.js) stops before the next chunk it would make
            const f = this.chunk(cx + dx, cz + dz);
            this.counters[had ? 'fromCache' : 'neighbourGen']++;
            return {s: f.sides[NB_SIDE[k]], L: f.L};
        });
    }
    /** strip(k) → {s, L}: the strip NB_SIDE[k] of neighbour NB[k], or null to repeat the chunk's own edge there. */
    padVolume(c, strip) {
        const vol = new Uint16Array(LAYER * PH);
        vol.fill(this.bedrock, 0, LAYER);
        const ids = c.ids;
        for (let y = 0; y < c.L; y++) for (let z = 0; z < 16; z++) {
            const o = (y * 16 + z) * 16, d = 1 + P * (z + 1 + P * (y + 1));
            for (let x = 0; x < 16; x++) vol[d + x] = ids[o + x];
        }
        let maxY = c.maxY;
        for (let k = 0; k < 8; k++) {
            const [dx, dz] = NB[k], got = strip(k), own = !got;
            // own: the chunk's own outer strip on that side stands in (x strips for the corners, as the neighbours' are)
            const s = own ? c.sides[dx === 1 ? 1 : dx === -1 ? 0 : dz === 1 ? 3 : 2] : got.s, L = own ? c.L : got.L;
            if (MINY + L - 1 > maxY) maxY = Math.min(MINY + HEIGHT - 1, MINY + L - 1);
            if (dx && dz) {   // a corner column
                const i = own ? (dz === 1 ? 15 : 0) : (dz === 1 ? 0 : 15), px = dx === 1 ? 17 : 0, pz = dz === 1 ? 17 : 0;
                for (let y = 0; y < L; y++) vol[px + P * (pz + P * (y + 1))] = s[y * 16 + i];
            } else if (dx) { const px = dx === 1 ? 17 : 0; for (let y = 0; y < L; y++) for (let i = 0; i < 16; i++) vol[px + P * (i + 1 + P * (y + 1))] = s[y * 16 + i]; }
            else { const pz = dz === 1 ? 17 : 0; for (let y = 0; y < L; y++) for (let i = 0; i < 16; i++) vol[i + 1 + P * (pz + P * (y + 1))] = s[y * 16 + i]; }
        }
        // biome per column (zoomed, at the surface) → a per-chunk palette of ≤ 16 tint-table columns
        const biomes = new Uint8Array(400), pal = [];
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            const col = 16 + c.colBiome[z * 16 + x];
            let li = pal.indexOf(col); if (li < 0) { if (pal.length < 16) { li = pal.length; pal.push(col); } else li = 0; }
            biomes[(z + 2) * 20 + x + 2] = li;
        }
        if (this.sea - 1 > maxY) maxY = this.sea - 1;
        return {vol, maxY, biomes, pal, structures: 0};
    }

    // ---- surface heights without generating chunks: final density at the noise cell corners ---------------
    // A column's density is sampled every 8 blocks (cell corners: no interpolation work) from Y -40 to 288 and the
    // surface placed at the zero crossing. Within ~1 block of the real terrain away from overhangs, ~0.4 ms a column.
    // (preliminary_surface_level is ~3x cheaper per sample but sits up to ~15 blocks below the real ground.)
    heights(x0, z0, nx, nz, step) {
        if (this.flat) return new Float32Array(nx * nz).fill(this.flat.surface);   // superflat: its top layer's, everywhere
        const Y0 = -40, NY = 42, out = new Float32Array(nx * nz), fd = this.gen.finalDensity;
        // the nether: its floor under the cut (#cut), else the cut itself where the column is solid there: min(floor, cut)
        const jc = this.dim === 'nether' ? Math.max(1, Math.min(NY - 1, Math.floor((this.cut + 1 - Y0) / 8))) : NY - 1;
        const surf = (d, o, stride) => {
            if (jc < NY - 1 && d[o + jc * stride] > 0) return this.cut + 1;
            for (let j = jc; j > 0; j--) { const a = d[o + (j - 1) * stride], b = d[o + j * stride]; if (a > 0 && b <= 0) return Y0 + (j - 1) * 8 + 8 * a / (a - b); }
            return d[o] > 0 ? Y0 + NY * 8 : MINY;
        };
        if (step % 4 === 0 && x0 % 4 === 0 && z0 % 4 === 0) {
            // one bulk volume over the cell corners (step 4: the game's own corner path; coarser grids: cornerGrid makes
            // interpolated functions pass corners straight through, the values the per-column volumes below get)
            const vol = makeVolume(nx, NY, nz, x0, Y0, z0, step, 8, step), d = new Float32Array(vol.size), ctx = new SamplerContext({caches: true, cornerGrid: true});
            fd.sampleVolume(ctx, d, vol); ctx.close();
            for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) out[j * nx + i] = surf(d, (i + j * nx) * NY, 1);
        } else {
            const d = new Float32Array(NY);
            for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
                const vol = makeVolume(1, NY, 1, x0 + i * step, Y0, z0 + j * step, 1, 8, 1), ctx = new SamplerContext({caches: true});
                fd.sampleVolume(ctx, d, vol); ctx.close();
                out[j * nx + i] = surf(d, 0, 1);
            }
        }
        return out;
    }
    /** heights() on an n x n grid, through a cache of columns: a column's height doesn't depend on the grid it is part of
     *  (map-heights-test.mjs: any grid, step or single column gives the same value), so neighbouring map tiles share their
     *  edges and a level's grid points are reused by the finer levels' (each 4th point). Columns not cached are worked out
     *  as one grid (the rectangle round them), or one by one when only a few are missing. */
    gridHeights(x0, z0, n, step) {
        const C = this.hcols ??= new Map(), out = new Float32Array(n * n), miss = [];
        const key = (x, z) => (x + 33554432) * 67108864 + (z + 33554432);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const h = C.get(key(x0 + i * step, z0 + j * step));
            if (h === undefined) miss.push(j * n + i); else out[j * n + i] = h;
        }
        if (miss.length === n * n) out.set(this.heights(x0, z0, n, n, step));
        else if (miss.length > 4) {
            // a column alone costs ~3x its share of a grid (each makes its own volume): the rectangle round the missing columns
            // (a neighbouring tile's: all but a shared edge) as one grid, the missing ones taken from it (any grid gives the
            // same values: map-heights-test.mjs)
            let i0 = n, i1 = -1, j0 = n, j1 = -1;
            for (const p of miss) { const i = p % n, j = (p - i) / n; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
            const w = i1 - i0 + 1, g = this.heights(x0 + i0 * step, z0 + j0 * step, w, j1 - j0 + 1, step);
            for (const p of miss) { const i = p % n, j = (p - i) / n; out[p] = g[(j - j0) * w + i - i0]; }
        } else for (const p of miss) out[p] = this.heights(x0 + (p % n) * step, z0 + Math.floor(p / n) * step, 1, 1, step)[0];
        for (const p of miss) C.set(key(x0 + (p % n) * step, z0 + Math.floor(p / n) * step), out[p]);
        if (C.size > 200000) { let k = C.size - 150000; for (const x of C.keys()) { if (k-- <= 0) break; C.delete(x); } }
        return out;
    }
    /** Surface biome (point path, as /locate) at block x, z for a surface height h. */
    biomeAt(x, z, h) { return this.gid[this.bs.getNoiseBiomeId(x >> 2, Math.floor(Math.max(h, this.sea)) >> 2, z >> 2)]; }

    /** The top block a far-terrain voxel shows (lod-voxel.js; material rules aren't run there: a per-biome stand-in). */
    topState(b, h, slope) {
        if (this.flat) {   // superflat: its top solid layer
            const t = this.flat.column.lastIndexOf(1);
            return t < 0 ? this.idOf('minecraft:bedrock') : this.rid(this.flat.all[t]);
        }
        const n = VB[b].slice(10), I = this.top ??= {
            grass: this.idOf('minecraft:grass_block'), snowyGrass: this.resolveName('minecraft:grass_block[snowy=true]'), sand: this.idOf('minecraft:sand'),
            redSand: this.idOf('minecraft:red_sand'), terracotta: this.idOf('minecraft:terracotta'), orange: this.idOf('minecraft:orange_terracotta'),
            snow: this.idOf('minecraft:snow_block'), stone: this.idOf('minecraft:stone'), gravel: this.idOf('minecraft:gravel'), mycelium: this.idOf('minecraft:mycelium'),
            podzol: this.idOf('minecraft:podzol'), mud: this.idOf('minecraft:mud'), calcite: this.idOf('minecraft:calcite'), packedIce: this.idOf('minecraft:packed_ice'),
            pale: this.idOf('minecraft:pale_moss_block'),
        };
        if (this.dim !== 'overworld') {   // nether floors / End stone (the nether LOD shows the floor under the roof)
            const D = this.topDim ??= {netherrack: this.idOf('minecraft:netherrack'), crimson_forest: this.idOf('minecraft:crimson_nylium'), warped_forest: this.idOf('minecraft:warped_nylium'),
                soul_sand_valley: this.idOf('minecraft:soul_sand'), basalt_deltas: this.idOf('minecraft:basalt'), end: this.idOf('minecraft:end_stone')};
            return D[n] ?? (this.dim === 'end' ? D.end : D.netherrack);
        }
        if (h < this.sea - 1) return /warm|lukewarm|beach/.test(n) ? I.sand : /deep/.test(n) ? I.gravel : I.sand;
        if (/badlands/.test(n)) return slope > 1.2 ? I.orange : h > 96 && n !== 'eroded_badlands' ? I.terracotta : I.redSand;
        if (/desert|beach$/.test(n) && n !== 'snowy_beach') return I.sand;
        if (/snowy|frozen|ice_spikes|^grove$|jagged/.test(n)) return n === 'snowy_taiga' || n === 'snowy_plains' ? I.snowyGrass : I.snow;
        if (/stony|windswept_gravelly/.test(n)) return n === 'windswept_gravelly_hills' && slope < 1 ? I.gravel : I.stone;
        if (n === 'mushroom_fields') return I.mycelium;
        if (/old_growth_(pine|spruce)/.test(n)) return I.podzol;
        if (n === 'mangrove_swamp') return I.mud;
        if (slope > 1.6) return I.stone;
        return I.grass;
    }

    /** Structure starts on the map, from demo/vanilla/structures (loaded on first use; null if it can't load): for each
     *  grid cell (gx, gz) of a random_spread set, the game's candidate chunk, its frequency / exclusion checks, then the
     *  weighted structure choice with each structure's biome check at the chunk centre's surface. Pieces aren't
     *  generated (jigsaw needs the templates), so a start whose layout would fail can still show. */
    async startsIn(setId, gx0, gz0, n) {
        if (!this.lfr) {
            try { this.lfr = (await import('./vanilla/structures/util.js')).largeFeatureRandom; } catch (e) { console.warn('exact: structure placement unavailable', e); this.sg = null; }
        }
        if (this.sg === undefined) {
            try {
                const {createStructureGenerator} = await import('./vanilla/structures/index.js');
                const {largeFeatureRandom} = await import('./vanilla/structures/util.js');
                this.sg = createStructureGenerator({seed: BigInt(this.seed), loader: this.loader, generator: this.gen, biomeSource: this.bs, templates: () => null, dimension: this.dim});
                this.lfr = largeFeatureRandom;
            } catch (e) { console.warn('exact: structure placement unavailable', e); this.sg = null; }
        }
        if (this.sg && !this.stubOf) {   // a structure's generation point without its pieces (end cities need the island)
            const {STRUCTURE_TYPES} = await import('./vanilla/structures/types.js');
            this.stubOf = (id, cx, cz) => { const s = this.sg.getStructure(id); return STRUCTURE_TYPES[s.type]?.(this.sg.makeContext(s, cx, cz), s.def) ?? null; };
        }
        const sg = this.sg, set = sg?.sets.get(setId);
        if (!set || set.placement.type !== 'random_spread') return [];
        const p = set.placement, out = [];
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const [cx, cz] = p.potentialChunk(sg.seed, (gx0 + i) * p.spacing, (gz0 + j) * p.spacing);
            if (!p.isStructureChunk(sg.state, cx, cz)) continue;
            const x = cx * 16 + 8, z = cz * 16 + 8, h = this.heights(x, z, 1, 1, 8)[0], b = sg.biomeAt(x >> 2, Math.floor(Math.max(h, this.sea)) >> 2, z >> 2);
            const opts = set.structures.slice(), r = this.lfr(sg.seed, cx, cz);
            let total = opts.reduce((a, o) => a + o.weight, 0), pick = null;
            while (opts.length && !pick) {   // ChunkGenerator.tryGenerateStructure's weighted choice, failing ones dropped
                let idx = 0;
                if (set.structures.length > 1) { let c = r.nextIntBound(total); for (const o of opts) { c -= o.weight; if (c < 0) break; idx++; } }
                const o = opts[idx];
                // end cities also need the island under them (EndCityStructure: lowest corner ≥ 60): the stub, without pieces
                const ok = sg.getStructure(o.id).biomes.has(b) && (o.id !== 'minecraft:end_city' || !!this.stubOf?.(o.id, cx, cz));
                if (ok) pick = o.id; else { opts.splice(idx, 1); total -= o.weight; }
            }
            if (pick) out.push({id: pick, x, z, y: Math.ceil(h)});
        }
        return out;
    }

    /** 2D map tile: 64x64 px of surface biomes (point path) at bpp blocks/px, in flat colours (no hill shading); water is
     *  darkened in three depth steps. Heights come from a coarse grid (every 8 px), for the hover readout and the depth steps. */
    biomeTile(tx, tz, bpp, S) {
        const x0 = tx * S * bpp, z0 = tz * S * bpp, HG = S / 8 + 1, hs = 8 * bpp;
        const Hc = this.gridHeights(x0, z0, HG, hs);   // every 8 px (hs blocks: a multiple of 16, on the noise-cell grid)
        const ids = new Uint8Array(S * S);
        if (this.bs.biomeIdsMany && !this.slowMap) {   // the same samples as below, the climate noises in one batch per noise
            if (this.stale?.()) throw STALE;
            const N = S * S, QX = new Int32Array(N), QY = new Int32Array(N), QZ = new Int32Array(N);
            for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
                const fx = Math.min(HG - 1.001, i / 8), fz = Math.min(HG - 1.001, j / 8), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, w = fz - b;
                const h = (Hc[b * HG + a] * (1 - u) + Hc[b * HG + a + 1] * u) * (1 - w) + (Hc[(b + 1) * HG + a] * (1 - u) + Hc[(b + 1) * HG + a + 1] * u) * w;
                const p = j * S + i;
                QX[p] = (x0 + i * bpp) >> 2; QY[p] = Math.floor(Math.max(h, this.sea)) >> 2; QZ[p] = (z0 + j * bpp) >> 2;
            }
            this.bs.biomeIdsMany(QX, QY, QZ, N, ids, S);
            for (let p = 0; p < N; p++) ids[p] = this.gid[ids[p]];
            return {px: mapPixels(ids, Hc, HG, S, this.dim, this.sea, bpp, this.mapWater), ids, heights: Hc, hg: HG};
        }
        // one point sample per pixel at every level: crisp, each pixel the biome at its corner
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
            if (i === 0 && (j & 7) === 0 && this.stale?.()) throw STALE;   // called off (worker.js): the map moved on, or the 3D view needs the workers
            const fx = Math.min(HG - 1.001, i / 8), fz = Math.min(HG - 1.001, j / 8), a = Math.floor(fx), b = Math.floor(fz), u = fx - a, w = fz - b;
            const h = (Hc[b * HG + a] * (1 - u) + Hc[b * HG + a + 1] * u) * (1 - w) + (Hc[(b + 1) * HG + a] * (1 - u) + Hc[(b + 1) * HG + a + 1] * u) * w;
            ids[j * S + i] = this.biomeAt(x0 + i * bpp, z0 + j * bpp, h);
        }
        const px = mapPixels(ids, Hc, HG, S, this.dim, this.sea, bpp, this.mapWater);
        return {px, ids, heights: Hc, hg: HG};
    }
    /** biomeTile, kept in IndexedDB (biome ids + height grid, ~1 KB compressed): a revisited map draws without generating. */
    async mapTile(tx, tz, bpp, S, tried = false) {   // tried: the page already looked it up in IndexedDB (and missed)
        const key = this.persist ? this.mapKey + bpp + ',' + tx + ',' + tz : null, HG = S / 8 + 1;
        // (that lookup here, a miss, was ~70% of a tile's time in the browser: IndexedDB reads from eight workers queue up)
        if (key && !tried) { const t = decodeMapTile(await cacheGet(key), S, this.flat ? 'flat' : this.dim, bpp, this.mapWater); if (t) return t; }
        const r = this.biomeTile(tx, tz, bpp, S);
        if (key) cachePut(key, encodeMapTile(r.ids, r.heights));
        return r;
    }
}
