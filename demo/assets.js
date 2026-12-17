// assets.js — compile Minecraft's own data into what the renderer and workers need.
//
//   blockstates/*.json + models/block/*.json  ->  a flat table of quads (one per model face)
//   textures/block/*.png (+ .mcmeta)          ->  one texture array, with animation tables
//   colormap/grass.png, foliage.png           ->  per-biome tint colours
//   structure/*.nbt + template_pool/*.json    ->  compact templates for the jigsaw assembler
//
// Without a jar, buildFallbackAssets() feeds the same compiler procedural textures and hand-written models.
import {gunzip, parseNBT, compactTemplate, stateKeyOf} from './nbt.js';
import {blockEntityModel, DYE_RGB} from './entities.js';
import {defaultState} from './vanilla/block-defaults.js';
import {resPath} from './vanilla/ids.js';

export const T = {   // the terrain generator's blocks, by Minecraft state key
    air: 'minecraft:air', stone: 'minecraft:stone', deepslate: 'minecraft:deepslate[axis=y]', bedrock: 'minecraft:bedrock', dirt: 'minecraft:dirt',
    grass: 'minecraft:grass_block[snowy=false]', grassSnowy: 'minecraft:grass_block[snowy=true]', sand: 'minecraft:sand', sandstone: 'minecraft:sandstone',
    gravel: 'minecraft:gravel', clay: 'minecraft:clay', snowBlock: 'minecraft:snow_block', snowLayer: 'minecraft:snow[layers=1]', water: 'minecraft:water', lava: 'minecraft:lava',
    oakLog: 'minecraft:oak_log[axis=y]', oakLeaves: 'minecraft:oak_leaves', birchLog: 'minecraft:birch_log[axis=y]', birchLeaves: 'minecraft:birch_leaves',
    spruceLog: 'minecraft:spruce_log[axis=y]', spruceLeaves: 'minecraft:spruce_leaves', shortGrass: 'minecraft:short_grass', fern: 'minecraft:fern',
    tallGrassLo: 'minecraft:tall_grass[half=lower]', tallGrassHi: 'minecraft:tall_grass[half=upper]', dandelion: 'minecraft:dandelion', poppy: 'minecraft:poppy',
    cornflower: 'minecraft:cornflower', oxeye: 'minecraft:oxeye_daisy', bluet: 'minecraft:azure_bluet', deadBush: 'minecraft:dead_bush',
    seagrass: 'minecraft:seagrass', kelp: 'minecraft:kelp', kelpPlant: 'minecraft:kelp_plant', cactus: 'minecraft:cactus', sugarCane: 'minecraft:sugar_cane',
    coalOre: 'minecraft:coal_ore', ironOre: 'minecraft:iron_ore', copperOre: 'minecraft:copper_ore', goldOre: 'minecraft:deepslate_gold_ore',
    diamondOre: 'minecraft:deepslate_diamond_ore', redstoneOre: 'minecraft:deepslate_redstone_ore[lit=false]', deepIronOre: 'minecraft:deepslate_iron_ore',
    structureVoid: 'minecraft:structure_void', obsidian: 'minecraft:obsidian', cobblestone: 'minecraft:cobblestone',
};
export const BIOME_CLIMATE = [[0.5, 0.5], [0.5, 0.5], [0.8, 0.4], [0.8, 0.4], [0.7, 0.8], [2, 0], [0, 0.5], [0.25, 0.8], [1, 0.3], [-0.7, 0.9], [0.5, 0.5]];
export const TINT = {none: 0, grass: 1, foliage: 2, water: 3, spruce: 4, birch: 5, lily: 6, fixed: 7, dryFoliage: 8, dye: 9};   // dye: 9..24, one per dye colour
export const TINT_ROWS = 32;
const EMIT = {torch: 14, wall_torch: 14, lantern: 15, soul_lantern: 10, soul_torch: 10, soul_wall_torch: 10, glowstone: 15, sea_lantern: 15, jack_o_lantern: 15,
    lava: 15, magma_block: 3, fire: 15, campfire: 15, soul_campfire: 10, shroomlight: 15, redstone_torch: 7, redstone_wall_torch: 7, end_rod: 14, beacon: 15,
    glow_lichen: 7, ochre_froglight: 15, verdant_froglight: 15, pearlescent_froglight: 15, crying_obsidian: 10, respawn_anchor: 0, lit_furnace: 13};
const DIRS = ['east', 'west', 'up', 'down', 'south', 'north'];               // same order as the mesher: +X -X +Y -Y +Z -Z
const DIRV = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const HORIZ = ['north', 'east', 'south', 'west'];

// ---- state keys ------------------------------------------------------------------------------
export function parseKey(key) {
    const i = key.indexOf('['), name = (i < 0 ? key : key.slice(0, i)).replace(/^(?!minecraft:)/, 'minecraft:'), props = {};
    if (i >= 0) key.slice(i + 1, -1).split(',').filter(Boolean).forEach(kv => { const [a, b] = kv.split('='); props[a] = b; });
    return {name, props};
}
export const canonical = key => { const {name, props} = parseKey(key); return stateKeyOf({Name: name, Properties: Object.keys(props).length ? props : undefined}); };
// properties that matter to the renderer even when the blockstates file doesn't select on them: fluids, light,
// block-entity models (chests, banners, skulls, beds) and the seeded upper halves
const ALWAYS_RENDER_PROPS = ['waterlogged', 'level', 'lit', 'facing', 'rotation', 'type', 'part', 'half', 'attachment'];
/** A state key reduced to the properties that change how it looks. renderProps: {block name: [props]} (payload.renderProps);
 *  blocks it doesn't list keep all their properties. */
export function renderKey(key, renderProps) {
    const {name, props} = parseKey(key), keep = renderProps[name];
    if (!keep) return canonical(key);
    const out = {}; for (const k of keep) if (props[k] !== undefined) out[k] = props[k];
    return stateKeyOf({Name: name, Properties: Object.keys(out).length ? out : undefined});
}
const rotH = (d, r) => HORIZ.includes(d) ? HORIZ[(HORIZ.indexOf(d) + r) % 4] : d;
/** The same block turned r quarter-turns clockwise (seen from above), as a structure piece is. */
export function rotateKey(key, r) {
    if (!r) return key;
    const {name, props} = parseKey(key), out = {...props};
    if (props.facing) out.facing = rotH(props.facing, r);
    if (props.axis && r % 2) out.axis = props.axis === 'x' ? 'z' : props.axis === 'z' ? 'x' : props.axis;
    if (props.rotation !== undefined) out.rotation = String((+props.rotation + 4 * r) % 16);
    if (props.orientation) { const [a, b] = props.orientation.split('_'); out.orientation = rotH(a, r) + '_' + rotH(b, r); }
    for (const d of HORIZ) if (props[d] !== undefined) out[rotH(d, r)] = props[d];
    if (props.shape && /^(north|south|east|west|ascending)/.test(props.shape)) {
        const s = props.shape;
        if (s.startsWith('ascending_')) out.shape = 'ascending_' + rotH(s.slice(10), r);
        else { const ds = s.split('_').map(d => rotH(d, r)); const ns = ds.find(d => d === 'north' || d === 'south'), ew = ds.find(d => d === 'east' || d === 'west');
            out.shape = ns && ew ? ns + '_' + ew : ds.includes('north') || ds.includes('south') ? 'north_south' : 'east_west'; }
    }
    return stateKeyOf({Name: name, Properties: Object.keys(out).length ? out : undefined});
}
function tintOf(name) {
    const n = name.slice(10);
    if (n === 'spruce_leaves') return TINT.spruce;
    if (n === 'birch_leaves') return TINT.birch;
    if (n === 'lily_pad') return TINT.lily;
    if (n === 'water' || n === 'bubble_column') return TINT.water;
    if (n === 'leaf_litter') return TINT.dryFoliage;
    if (/^(cherry|azalea|flowering_azalea|pale_oak)_leaves$/.test(n)) return TINT.none;   // the game doesn't tint these: their textures carry the colour
    if (/_leaves$|vine$/.test(n)) return TINT.foliage;
    if (/stem|redstone_wire/.test(n)) return TINT.fixed;
    return TINT.grass;
}

// ---- models -> quads --------------------------------------------------------------------------
function corner(dir, su, sv, f, t) {   // a face corner from its texture parameters (u right, v down, seen from outside)
    const L = (a, b, s) => a + (b - a) * s;
    switch (dir) {
        case 'north': return [L(t[0], f[0], su), L(t[1], f[1], sv), f[2]];
        case 'south': return [L(f[0], t[0], su), L(t[1], f[1], sv), t[2]];
        case 'west': return [f[0], L(t[1], f[1], sv), L(f[2], t[2], su)];
        case 'east': return [t[0], L(t[1], f[1], sv), L(t[2], f[2], su)];
        case 'up': return [L(f[0], t[0], su), t[1], L(f[2], t[2], sv)];
        default: return [L(f[0], t[0], su), f[1], L(t[2], f[2], sv)];
    }
}
function defaultUV(dir, f, t) {
    switch (dir) {
        case 'north': return [16 - t[0], 16 - t[1], 16 - f[0], 16 - f[1]];
        case 'south': return [f[0], 16 - t[1], t[0], 16 - f[1]];
        case 'west': return [f[2], 16 - t[1], t[2], 16 - f[1]];
        case 'east': return [16 - t[2], 16 - t[1], 16 - f[2], 16 - f[1]];
        case 'up': return [f[0], f[2], t[0], t[2]];
        default: return [f[0], 16 - t[2], t[0], 16 - f[2]];
    }
}
const rotX = p => [p[0], p[2], 16 - p[1]], rotY = p => [16 - p[2], p[1], p[0]];      // blockstate x / y quarter turns
const rotXv = v => [v[0], v[2], -v[1]], rotYv = v => [-v[2], v[1], v[0]];
function elementRotate(p, rot) {
    if (!rot || !rot.angle) return p;
    const a = rot.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), o = rot.origin ?? [8, 8, 8], v = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const k = rot.rescale ? 1 / Math.cos(a) : 1;
    let r;
    if (rot.axis === 'y') r = [(v[0] * c + v[2] * s) * k, v[1], (-v[0] * s + v[2] * c) * k];
    else if (rot.axis === 'x') r = [v[0], (v[1] * c - v[2] * s) * k, (v[1] * s + v[2] * c) * k];
    else r = [(v[0] * c - v[1] * s) * k, (v[0] * s + v[1] * c) * k, v[2]];
    return [r[0] + o[0], r[1] + o[1], r[2] + o[2]];
}
const dirIndex = v => DIRV.findIndex(d => d[0] === Math.round(v[0]) && d[1] === Math.round(v[1]) && d[2] === Math.round(v[2]));

// ---- the compiler -------------------------------------------------------------------------------
// It runs on the main thread while the map is already drawing: every ~40 ms of work it gives the page a task boundary (and so
// a frame), instead of one long task of a second or more.
let lastYield = 0;
const yieldTask = () => new Promise(r => setTimeout(() => { lastYield = performance.now(); r(); }, 0));
/** src: {json(path) -> object|null, image(name) -> Promise<{w,h,data}|null>, mcmeta(name) -> object|null,
 *        structures: Map(name -> nbt bytes) | null}. Returns {worker payload, gpu data, stats}. */
/** A face (world.js meshChunk) names its quad in 15 bits of its second word, plus, for quads at or above QUAD_LOW, 12 more
 *  bits at 20..31 (free on those faces: only fluid and offset-plant faces use them, and their quads all lie below QUAD_LOW).
 *  quadCode(q) is what a face stores; the shaders (main.js, scene.js) undo it. */
export const QUAD_LOW = 8192;
export const quadCode = q => q < QUAD_LOW ? q : (QUAD_LOW + (q - QUAD_LOW) % (32768 - QUAD_LOW) | Math.floor((q - QUAD_LOW) / (32768 - QUAD_LOW)) << 20) >>> 0;
/** GLSL for the same: the quad index of a face's second word b. */
export const QUAD_GLSL = `int quadOf(uint b) { int ql = int(b & 0x7FFFu); return ql < ${QUAD_LOW} ? ql : ql + int((b >> 20u) & 4095u) * ${32768 - QUAD_LOW}; }`;
const SIX = [...HORIZ, 'up', 'down'];
const TURNS = /[[,](facing|axis|rotation|orientation|north|shape)=/;   // properties rotateKey turns
/** Every state of a block that looks different: the product of the values its blockstates file selects on (variants and
 *  multipart conditions, `a|b` included), plus the values of the always-kept properties (booleans both ways, rotation 0..15,
 *  fluid levels, block-entity facings, halves, bed parts, chest types). Keys come out as renderKey makes them. */
export function renderStates(name, bs, keep) {
    const D = parseKey(defaultState(name)).props, dom = {}, inJson = new Set();
    const add = (k, v) => { if (D[k] !== undefined && keep.includes(k)) (dom[k] ??= new Set()).add(String(v)); };
    if (bs?.variants) for (const k of Object.keys(bs.variants)) for (const kv of k.split(',')) if (kv) { const [a, b] = kv.split('='); add(a, b); inJson.add(a); }
    const walk = w => { if (!w || typeof w !== 'object') return; if (w.OR) w.OR.forEach(walk); else if (w.AND) w.AND.forEach(walk); else for (const [k, v] of Object.entries(w)) { inJson.add(k); String(v).split('|').forEach(x => add(k, x)); } };
    for (const part of bs?.multipart ?? []) walk(part.when);
    for (const k of keep) {
        const d = D[k];
        if (d === undefined) continue;
        add(k, d);
        if (d === 'true' || d === 'false') { add(k, 'true'); add(k, 'false'); }
        else if (inJson.has(k)) continue;
        else if (k === 'rotation' || (k === 'level' && /^minecraft:(water|lava)$/.test(name))) for (let i = 0; i < 16; i++) add(k, i);
        else if (k === 'facing') (/shulker_box$/.test(name) ? SIX : HORIZ.includes(d) ? HORIZ : []).forEach(v => add(k, v));
        else if (k === 'half') (d === 'lower' || d === 'upper' ? ['lower', 'upper'] : d === 'bottom' || d === 'top' ? ['bottom', 'top'] : []).forEach(v => add(k, v));
        else if (k === 'part' && (d === 'head' || d === 'foot')) { add(k, 'head'); add(k, 'foot'); }
        else if (k === 'type' && /chest$/.test(name)) ['single', 'left', 'right'].forEach(v => add(k, v));
    }
    let out = [{}];
    for (const [k, vs] of Object.entries(dom)) out = out.flatMap(o => [...vs].map(v => ({...o, [k]: v})));
    return out.map(p => stateKeyOf({Name: name, Properties: Object.keys(p).length ? p : undefined}));
}
export async function compileAssets(src, {maxLayers = 2048, extraKeys = [], worldgenKeys = [], biomes = [], onProgress = null} = {}) {
    const t0 = performance.now();
    // progress for the loading banner: (step, fraction 0..1 of the whole compile), at most every ~100 ms
    let lastP = 0;
    const progress = (step, f) => { const now = performance.now(); if (onProgress && now - lastP > 100) { lastP = now; onProgress(step, Math.min(1, f)); } };
    const keys = ['minecraft:air'], index = new Map([['minecraft:air', 0], ['minecraft:cave_air', 0], ['minecraft:void_air', 0]]);
    const idOfCanonical = k => { let i = index.get(k); if (i === undefined) { i = keys.length; keys.push(k); index.set(k, i); } return i; };
    const id = key => idOfCanonical(canonical(key));
    Object.values(T).forEach(id);

    // structures first: their palettes add to the universe of block states
    const templates = {}, pools = {}, processors = {};
    if (src.structures) {
        let ti = 0; const tn = src.structures.size ?? src.structures.length ?? 1;
        for (const [name, bytes] of src.structures) {
            progress('structure templates', 0.3 * ti++ / tn);
            if (performance.now() - lastYield > 40) await yieldTask();
            try { templates[name] = compactTemplate(parseNBT(await gunzip(bytes))); } catch (e) { console.warn('template', name, e.message); }
        }
        for (const [name, p] of Object.entries(src.pools ?? {})) {
            if (performance.now() - lastYield > 40) await yieldTask();
            pools[name] = {fallback: (p.fallback ?? '').replace('minecraft:', ''), elements: (p.elements ?? []).map(e => {
                const el = e.element, type = el.element_type.replace('minecraft:', '');
                const list = type === 'list_pool_element' ? el.elements : [el];
                return {w: e.weight ?? 1, type, locs: list.map(x => (x.location ?? '').replace('minecraft:', '')).filter(Boolean),
                    proj: el.projection ?? list[0]?.projection ?? 'rigid', proc: typeof el.processors === 'string' ? el.processors.replace('minecraft:', '') : null,
                    inlineProc: typeof el.processors === 'object' ? el.processors : null};
            })};
        }
        const rulesOf = list => (list?.processors ?? []).map(p => {
            const type = (p.processor_type ?? '').replace('minecraft:', '');
            if (type === 'rule') return {kind: 'rule', rules: p.rules.map(r => ({in: pred(r.input_predicate), loc: pred(r.location_predicate), out: id(typeof r.output_state === 'string' ? r.output_state : stateKeyOf(r.output_state))}))};
            if (type === 'block_rot') return {kind: 'rot', integrity: p.integrity ?? 1};
            if (type === 'block_ignore') return {kind: 'ignore', blocks: p.blocks.map(b => b.Name ?? b.id)};
            return null;
        }).filter(Boolean);
        const pred = p => !p ? {t: 'always'} : {t: (p.predicate_type ?? '').replace('minecraft:', ''), block: p.block, p: p.probability ?? 1};
        for (const [name, list] of Object.entries(src.processors ?? {})) processors[name] = rulesOf(list);
        for (const pool of Object.values(pools)) for (const e of pool.elements) if (e.inlineProc) { const n = '#inline' + Object.keys(processors).length; processors[n] = rulesOf(e.inlineProc); e.proc = n; }
        for (const t of Object.values(templates)) { if (performance.now() - lastYield > 40) await yieldTask(); t.ids = Uint16Array.from(t.palette, k => id(k)); t.jigsaws.forEach(j => { j.final = id(j.finalState); }); }
    }
    extraKeys.forEach(id);
    // every state in every rotation, so a rotated piece's blocks exist too
    for (let i = 1; i < keys.length; i++) { if ((i & 63) === 0 && performance.now() - lastYield > 40) await yieldTask(); for (let r = 1; r < 4; r++) id(rotateKey(keys[i], r)); }
    // the exact generator's states (no rotations needed), each reduced to the properties that change how it looks
    // (the blockstates file's selectors + fluid/light ones): leaves of every distance share one state here.
    // Workers map any vanilla state onto this registry the same way (renderKey with payload.renderProps).
    // stateRot (the approximate generator's template pieces, structures.js) only ever turns these states
    const nTemplateKeys = keys.length;
    const renderProps = {};
    const propsOf = name => {
        if (renderProps[name]) return renderProps[name];
        const bs = src.json(`assets/minecraft/blockstates/${name.slice(10)}.json`), used = new Set(ALWAYS_RENDER_PROPS);
        if (bs?.variants) for (const k of Object.keys(bs.variants)) for (const kv of k.split(',')) if (kv) used.add(kv.split('=')[0]);
        const walk = w => { if (!w || typeof w !== 'object') return; if (w.OR) w.OR.forEach(walk); else if (w.AND) w.AND.forEach(walk); else Object.keys(w).forEach(k => used.add(k)); };
        for (const part of bs?.multipart ?? []) walk(part.when);
        return (renderProps[name] = [...used].sort());
    };
    for (const [n, k] of worldgenKeys.entries()) { if ((n & 63) === 0) progress('block states', 0.3 + 0.1 * n / worldgenKeys.length); if ((n & 63) === 0 && performance.now() - lastYield > 40) await yieldTask(); const name = parseKey(k).name; propsOf(name); id(renderKey(k, renderProps)); }
    // ...and every other look each of those blocks can take. The generator also sets states by code (mineshaft rails, logs laid
    // along x or z, stairs and fences shaped by their neighbours, rotated and mirrored template pieces) that no JSON spells
    // out: without them here a worker would map such a state onto the closest registered one (a rail always north_south, a
    // log always upright).
    if (worldgenKeys.length) {
        let n = 0;
        for (const name of Object.keys(renderProps)) { for (const k of renderStates(name, src.json(`assets/minecraft/blockstates/${name.slice(10)}.json`), renderProps[name])) {
            if ((++n & 255) === 0 && performance.now() - lastYield > 40) await yieldTask();
            idOfCanonical(k);   // renderStates' keys are canonical already
        } }
    }

    // ---- models ----
    const modelCache = new Map();
    const loadModel = ref => {
        const path = ref.replace('minecraft:', '').replace(/^(?!block\/)/, 'block/');
        if (modelCache.has(path)) return modelCache.get(path);
        const m = src.json(`assets/minecraft/models/${path}.json`);
        let out = {textures: {}, elements: null, ao: true};
        if (m) {
            if (m.parent && !m.parent.includes('builtin/')) { const p = loadModel(m.parent); out = {textures: {...p.textures}, elements: p.elements, ao: p.ao}; }
            Object.assign(out.textures, m.textures ?? {});
            if (m.elements) out.elements = m.elements;
            if (m.ambientocclusion === false) out.ao = false;
        }
        modelCache.set(path, out);
        return out;
    };
    const str = r => typeof r === 'object' && r ? (r.sprite ?? r.texture ?? null) : r;
    const resolveTex = (textures, ref) => { ref = str(ref); for (let i = 0; i < 8 && ref?.startsWith?.('#'); i++) ref = str(textures[ref.slice(1)]); if (typeof ref !== 'string') return null; return ref ? ref.replace('minecraft:', '').replace(/^block\//, '') : null; };
    const variantConds = new Map();
    const applies = (name, props) => {
        const bs = src.json(`assets/minecraft/blockstates/${name.slice(10)}.json`);
        if (!bs) return [];
        const all = v => (Array.isArray(v) ? v : [v]).filter(o => o?.model);
        if (bs.variants) {
            let vs = variantConds.get(bs);   // [key, [[property, value]…]] per variant, parsed once per file
            if (!vs) variantConds.set(bs, vs = Object.keys(bs.variants).map(k => [k, k.split(',').filter(Boolean).map(kv => kv.split('='))]));
            const k = vs.find(([, c]) => c.every(([a, b]) => props[a] === b))?.[0] ?? vs[0][0];
            return [all(bs.variants[k])];
        }
        const match = w => w.OR ? w.OR.some(match) : w.AND ? w.AND.every(match) : Object.entries(w).every(([k, v]) => String(v).split('|').includes(props[k]));
        return (bs.multipart ?? []).filter(p => !p.when || match(p.when)).map(p => all(p.apply));
    };

    const quads = [];                 // {c:[[x,y,z]x4], uv:[[u,v]x4], tex, tint, shade, cull, full, ao, emissive, nd, flush, axis, fl}
    const texIndex = new Map(), texNames = [], texHi = [];
    // hi: the texture lives in the 64x64 array (entity textures, fluid flow); its quads' UVs are in source pixels
    const texId = (name, hi = false) => { const k = (hi ? 'hi:' : '') + name; let i = texIndex.get(k); if (i === undefined) { i = texNames.length; texNames.push(name); texHi.push(hi); texIndex.set(k, i); } return i; };
    const N = keys.length;
    const stateFlags = new Uint8Array(N), stateEmit = new Uint8Array(N), stateQuadStart = new Uint32Array(N), stateQuadCount = new Uint16Array(N);
    const stateBlock = new Uint16Array(N), blockNames = [], blockIndex = new Map(), stateTopTex = new Int32Array(N).fill(-1), stateTopTint = new Uint8Array(N);
    // per state and face (+X -X +Y -Y +Z -Z): texture + 1 (0: none), its tint, an overlay texture + 1 and its tint (far terrain)
    const stateFace = new Uint16Array(N * 6 * 4), faceSet = new Uint8Array(N);
    const stateFluid = new Uint8Array(N), stateAmount = new Uint8Array(N);   // fluid inside the cell: 1 water, 2 lava; its amount 1..8 (+16 falling)
    const fullDirs = new Array(N), modelQuads = new Map();
    let topSeen = null, facesSeen = null;   // the primary model's top face; its full faces per direction (far terrain)
    // slots -> weighted options -> quad ranges (flattened for the workers)
    const stateSlot0 = new Uint32Array(N), stateSlotN = new Uint8Array(N), slotOpt0 = [], slotOptN = [], slotTotal = [], optQ0 = [], optQN = [], optW = [];
    const stateOffset = new Uint8Array(N);   // Minecraft's OffsetType: 0 none, 1 XZ, 2 XYZ
    const OFF_XYZ = /^minecraft:(short_grass|grass|fern|bush|short_dry_grass|tall_dry_grass)$/;
    const OFF_XZ = /^minecraft:(dandelion|poppy|blue_orchid|allium|azure_bluet|\w+_tulip|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|torchflower|open_eyeblossom|closed_eyeblossom|tall_grass|large_fern|sunflower|lilac|rose_bush|peony|pitcher_plant|bamboo|mangrove_propagule|pointed_dripstone|hanging_roots|firefly_bush|cactus_flower|wildflowers|leaf_litter)$/;
    const FLUID = {'minecraft:water': {type: 1, flag: 2}, 'minecraft:lava': {type: 2, flag: 4}};
    const SHADE = [0.6, 0.6, 1, 0.5, 0.8, 0.8];

    // a corner's UV under uvlock: the texture stays fixed to the world, as if the face were projected onto its final side
    const lockedUV = (nd, p) => { const [x, y, z] = p;
        switch (nd) { case 0: return [16 - z, 16 - y]; case 1: return [z, 16 - y]; case 2: return [x, z]; case 3: return [x, 16 - z]; case 4: return [x, 16 - y]; default: return [16 - x, 16 - y]; } };
    // ---- fluids: one shared set of quads per fluid, shaped per block by the mesher (corner heights, flow) ----
    // [east, west, up (still), down, south, north, up (flowing)], like LiquidBlockRenderer: sides and sloped tops use
    // the flow sprite (half of it, 16 of its 32 pixels per block), flat tops and the bottom the still sprite.
    // Then [east, west, south, north] again for a cell whose bottom face is drawn too. As the game, the faces sit a
    // thousandth of a block inside the cell (sides in from the edge, the bottom up from the floor, and then the sides'
    // lower edge with it), so a face of a block the fluid doesn't hide (ice, glass, leaves, a stair's back...) never
    // shares their plane: without it the two z-fight.
    const fluidQ0 = new Uint32Array(3), IN = 0.001;
    for (const [ft, still, flow, tint] of [[1, 'water_still', 'water_flow', TINT.water], [2, 'lava_still', 'lava_flow', 0]]) {
        fluidQ0[ft] = quads.length;
        for (let k = 0; k < 11; k++) {
            const dir = DIRS[k === 6 ? 2 : k < 7 ? k : [0, 1, 4, 5][k - 7]], nd = DIRS.indexOf(dir), side = nd !== 2 && nd !== 3, flowTop = k === 6, hi = side || flowTop;
            const lift = k === 3 || k > 6 ? IN : 0;   // the bottom face, and the sides' lower edge over it
            const c = [], uv = [];
            for (const [su, sv] of [[0, 1], [1, 1], [1, 0], [0, 0]]) {
                const p = corner(dir, su, sv, [0, 0, 0], [16, 16, 16]).map(v => v / 16);
                if (side) { const a = nd < 2 ? 0 : 2; p[a] = p[a] > 0.5 ? 1 - IN : IN; }
                if (p[1] < 0.5) p[1] = lift;
                c.push(p);
                uv.push([su * 16, sv * 16]);   // still: 0..16 of a 16 px sprite; flow sides: the top-left 16x16 of the 32 px sprite
            }
            quads.push({c, uv, s: 0, tex: texId(hi ? flow : still, hi), tint, shade: SHADE[nd], cull: nd, full: false, ao: false, emissive: ft === 2,
                nd, flush: true, axis: false, fl: 16 | (side ? 32 : 0) | (flowTop ? 64 : 0)});
        }
    }

    for (let s = 1; s < N; s++) {
        if ((s & 31) === 0) progress('block models', 0.4 + 0.3 * s / N);
        if ((s & 31) === 0 && performance.now() - lastYield > 40) await yieldTask();
        const {name, props} = parseKey(keys[s]);
        let b = blockIndex.get(name); if (b === undefined) { b = blockNames.length; blockNames.push(name); blockIndex.set(name, b); } stateBlock[s] = b;
        stateEmit[s] = EMIT[name.slice(10)] ?? (props.lit === 'true' && /furnace|smoker|campfire|redstone_ore|candle/.test(name) ? 9 : 0);
        if (props.waterlogged === 'true' || /seagrass|kelp|bubble_column/.test(name)) { stateFlags[s] |= 8; stateFluid[s] = 1; stateAmount[s] = 8; }
        if (/_leaves$|^minecraft:(glass|ice|.*_stained_glass)$/.test(name)) stateFlags[s] |= 16;
        stateQuadStart[s] = quads.length;
        const tint = tintOf(name), fd = new Set();
        if (FLUID[name]) {
            const F = FLUID[name], lv = +(props.level ?? 0);
            stateFlags[s] |= F.flag; stateFluid[s] = F.type; stateAmount[s] = lv === 0 ? 8 : lv >= 8 ? 8 | 16 : 8 - lv;
            stateSlot0[s] = slotOpt0.length; stateSlotN[s] = 0;
            stateTopTex[s] = texId(F.type === 1 ? 'water_still' : 'lava_still'); stateTopTint[s] = F.type === 1 ? TINT.water : 0;
            for (let d = 0; d < 6; d++) stateFace.set([stateTopTex[s] + 1, stateTopTint[s], 0, 0], (s * 6 + d) * 4);
        } else if (name !== 'minecraft:structure_void' && name !== 'minecraft:jigsaw' && name !== 'minecraft:barrier' && name !== 'minecraft:light') {
            stateOffset[s] = OFF_XYZ.test(name) ? 2 : OFF_XZ.test(name) ? 1 : 0;
            if (props.half === 'upper' && /tall_grass|large_fern|sunflower|lilac|rose_bush|peony|pitcher_plant|tall_seagrass|_door$/.test(name)) stateFlags[s] |= 32;   // seeded from the lower half
            const slots = applies(name, props).filter(o => o.length);
            stateSlot0[s] = slotOpt0.length; stateSlotN[s] = slots.length;
            for (const options of slots) {
                slotOpt0.push(optQ0.length); slotOptN.push(options.length); slotTotal.push(options.reduce((t, o) => t + (o.weight ?? 1), 0));
                options.forEach((ap, i) => {
                    optW.push(ap.weight ?? 1);
                    // states that resolve to the same model (+ turn, tint, light, offset) share its quads
                    const mk = [ap.model, ap.x ?? 0, ap.y ?? 0, !!ap.uvlock, tint, stateEmit[s] >= 10, i === 0, stateOffset[s]].join('|');
                    let m = modelQuads.get(mk);
                    if (!m) {
                        const q0 = quads.length, mfd = new Set();
                        topSeen = null; facesSeen = [];
                        emitModel(loadModel(ap.model), ap, tint, s, mfd, stateEmit[s] >= 10, i === 0);
                        modelQuads.set(mk, m = {q0, qn: quads.length - q0, fd: [...mfd], top: topSeen, faces: facesSeen});
                    }
                    optQ0.push(m.q0); optQN.push(m.qn);
                    m.fd.forEach(e => fd.add(e));
                    if (m.top && stateTopTex[s] < 0) { stateTopTex[s] = m.top[0]; stateTopTint[s] = m.top[1]; }
                    if (i === 0 && !faceSet[s]) { faceSet[s] = 1; m.faces.forEach((f, d) => { if (f) stateFace.set(f.slice(0, 4), (s * 6 + d) * 4); }); }
                });
            }
            // block entities drawn by Java code in the game (chests, banners, skulls…): their vanilla models, as one more slot
            const ent = blockEntityModel(name, props, i => TINT.dye + i);
            if (ent?.length) {
                stateSlotN[s]++; slotOpt0.push(optQ0.length); slotOptN.push(1); slotTotal.push(1); optQ0.push(quads.length); optW.push(1);
                for (const e of ent) {
                    const n = e.n, nd = dirIndex(n), axis = Math.max(Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])) > 0.999;
                    quads.push({c: e.c, uv: e.uv, s, tex: texId(e.tex, true), tint: e.tint, shade: n[0] * n[0] * 0.6 + n[2] * n[2] * 0.8 + n[1] * n[1] * (n[1] > 0 ? 1 : 0.5),
                        cull: -1, full: false, ao: false, emissive: false, nd: axis ? nd : -1, flush: false, axis: false, fl: 0});
                }
                optQN.push(quads.length - optQ0[optQ0.length - 1]);
            }
        }
        stateQuadCount[s] = quads.length - stateQuadStart[s];
        fullDirs[s] = fd;
    }
    function emitModel(model, ap, tint, s, fd, emissive, primary) {
        const rx = (ap.x ?? 0) / 90 & 3, ry = (ap.y ?? 0) / 90 & 3, lock = ap.uvlock && (rx || ry);
        const turnP = p => { for (let i = 0; i < rx; i++) p = rotX(p); for (let i = 0; i < ry; i++) p = rotY(p); return p; };
        const turn = v => { for (let i = 0; i < rx; i++) v = rotXv(v); for (let i = 0; i < ry; i++) v = rotYv(v); return v; };
        for (const el of model.elements ?? []) {
            // sheet: a flat element (no thickness; crosses, fire, vines): its faces have no solid behind them (no cap, main.js)
            const f = el.from, t = el.to, tilted = !!el.rotation?.angle, sheet = f.some((v, a) => v === t[a]);
            for (const [dir, face] of Object.entries(el.faces ?? {})) {
                const tex = resolveTex(model.textures, face.texture);
                if (!tex) continue;
                const n = turn(DIRV[DIRS.indexOf(dir)]), nd = dirIndex(n);
                const uv = face.uv ?? defaultUV(dir, f, t), rot = ((face.rotation ?? 0) / 90) & 3;
                const c = [], uvs = [];
                for (const [su, sv] of [[0, 1], [1, 1], [1, 0], [0, 0]]) {   // BL BR TR TL: counter-clockwise from outside
                    const p0 = corner(dir, su, sv, f, t);
                    c.push(turnP(elementRotate(p0, el.rotation)).map(v => v / 16));
                    if (lock) { uvs.push(lockedUV(nd, turnP(p0))); continue; }
                    let [ru, rv] = [su, sv]; for (let i = 0; i < rot; i++) [ru, rv] = [rv, 1 - ru];
                    uvs.push([uv[0] + (uv[2] - uv[0]) * ru, uv[1] + (uv[3] - uv[1]) * rv]);
                }
                const cull = face.cullface ? dirIndex(turn(DIRV[DIRS.indexOf(face.cullface === 'bottom' ? 'down' : face.cullface)])) : -1;
                const ax = nd >> 1, on = c.every(p => Math.abs(p[ax] - (nd & 1 ? 0 : 1)) < 1e-4);
                const o = [0, 1, 2].filter(a => a !== ax), full = on && o.every(a => Math.min(...c.map(p => p[a])) < 1e-4 && Math.max(...c.map(p => p[a])) > 1 - 1e-4);
                const shadeDir = el.shade_direction_override ? DIRS.indexOf(el.shade_direction_override) : nd;
                const shade = el.shade === false ? 1 : SHADE[shadeDir < 0 ? 2 : shadeDir];
                if (full && primary) fd.add(nd + ':' + tex);
                const flat = !tilted && c.every(p => Math.abs(p[ax] - c[0][ax]) < 1e-4);   // axis-aligned: smooth light + AO apply
                quads.push({c, uv: uvs, s, tex: texId(tex), tint: face.tintindex !== undefined && face.tintindex >= 0 ? tint : 0, shade, cull, full, ao: model.ao && !emissive, emissive,
                    nd: flat ? nd : -1, flush: on, axis: flat, fl: 0, sheet});
                if (primary && nd === 2 && !topSeen) topSeen = [texId(tex), face.tintindex >= 0 ? tint : 0];
                // far terrain (lod-voxel.js): each direction's first face (the whole side of the block best), and a second texture
                // on top of it (grass_block's tinted side overlay)
                if (primary && flat && nd >= 0 && facesSeen) {
                    const f = facesSeen[nd], t = texId(tex) + 1, ti = face.tintindex !== undefined && face.tintindex >= 0 ? tint : 0;
                    if (!f || (!f[4] && full)) facesSeen[nd] = [t, ti, 0, 0, full];
                    else if (full && f[4] && !f[2] && f[0] !== t) { f[2] = t; f[3] = ti; }
                }
            }
        }
    }

    // ---- textures ----
    // block textures: one 16x16 layer per frame; "hi" textures (entities, flowing fluids): one 64x64 layer per frame
    const decodeTex = async (n, i) => (await src.image(texHi[i] && !n.startsWith('entity/') ? n : (texHi[i] ? '../' : '') + n))
        ?? (texHi[i] && /_flow$/.test(n) ? await src.image(n.replace(/_flow$/, '_still')) : null);
    const images = [];   // decoded 64 at a time: starting all ~1500 decodes at once was one long task
    for (let i = 0; i < texNames.length; i += 64) {
        progress('textures', 0.7 + 0.25 * i / texNames.length);
        images.push(...await Promise.all(texNames.slice(i, i + 64).map((n, k) => decodeTex(n, i + k))));
        if (performance.now() - lastYield > 40) await yieldTask();
    }
    const layerOf = [], anims = [], layers = [], hiLayers = [], texScale = new Float32Array(texNames.length).fill(1);
    const leafLayer = [];   // per 16 x 16 layer: 1 for leaves (main.js: their distant mip levels are drawn solid)
    const opaqueTex = new Uint8Array(texNames.length), semiTex = new Uint8Array(texNames.length), avgColor = new Uint8Array(texNames.length * 3);
    for (let i = 0; i < texNames.length; i++) {
        const name = texNames[i];
        if (performance.now() - lastYield > 40) await yieldTask();
        let img = images[i] ?? missing();
        const hi = texHi[i], S = hi ? 64 : 16, list = hi ? hiLayers : layers, square = !hi || /_flow$|_still$/.test(name);
        const frameCount = square ? Math.max(1, Math.floor(img.h / img.w)) : 1, meta = square ? src.mcmeta(name)?.animation : null;
        const fw = img.w, fh = square ? img.w : img.h;
        // hi: copied 1:1 into the top-left of a 64x64 layer (shrunk only if larger); UVs (pixels) scale by texScale
        const sc = hi ? Math.min(1, 64 / Math.max(fw, fh)) : 1; texScale[i] = hi ? sc / 4 : 1;
        const frame = k => hi ? place(img, k * fh, fw, fh, sc) : resample(img, k * img.w, img.w, S);
        const base = list.length;
        const nFrames = meta ? frameCount : 1;
        for (let k = 0; k < nFrames && list.length < maxLayers - 1; k++) { list.push(frame(k)); if (!hi) leafLayer.push(/leaves$/.test(name) ? 1 : 0); }
        let a = 0, o = 0, rr = 0, gg = 0, bb = 0; const f0 = list[base], px = hi ? Math.round(fw * sc) * Math.round(fh * sc) : S * S;
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const p = y * S + x, al = f0[p * 4 + 3]; if (hi && (x >= fw * sc || y >= fh * sc)) continue;
            if (al === 255) o++; else if (al > 0) a++; if (al > 0) { rr += f0[p * 4]; gg += f0[p * 4 + 1]; bb += f0[p * 4 + 2]; } }
        const vis = Math.max(1, o + a);
        opaqueTex[i] = o === px ? 1 : 0; semiTex[i] = a > px * 0.1 ? 1 : 0;
        avgColor.set([rr / vis, gg / vis, bb / vis], i * 3);
        if (meta && nFrames > 1) {
            const ft = meta.frametime ?? 1, seq = [];
            for (const fr of meta.frames ?? [...Array(nFrames).keys()]) { const idx = typeof fr === 'number' ? fr : fr.index, time = typeof fr === 'number' ? ft : (fr.time ?? ft);
                for (let q = 0; q < time; q++) seq.push(base + Math.min(idx, nFrames - 1)); }
            anims.push(seq); layerOf.push([base, anims.length, seq.length]);
        } else layerOf.push([base, 0, 0]);
    }
    function missing() { const d = new Uint8Array(16 * 16 * 4); for (let p = 0; p < 256; p++) { const m = ((p & 15) < 8) !== ((p >> 4) < 8); d.set(m ? [248, 0, 248, 255] : [0, 0, 0, 255], p * 4); } return {w: 16, h: 16, data: d}; }
    function resample(img, y0, size, S) {
        const out = new Uint8Array(S * S * 4);
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const sx = Math.floor(x * size / S), sy = y0 + Math.floor(y * size / S), si = (sy * img.w + sx) * 4; out.set(img.data.subarray(si, si + 4), (y * S + x) * 4); }
        return out;
    }
    function place(img, y0, w, h, sc) {
        const out = new Uint8Array(64 * 64 * 4), W = Math.round(w * sc), H = Math.round(h * sc);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const si = ((y0 + Math.floor(y / sc)) * img.w + Math.floor(x / sc)) * 4; out.set(img.data.subarray(si, si + 4), (y * 64 + x) * 4); }
        return out;
    }

    // per-state flags that depend on textures: a full opaque cube hides its neighbours' faces
    for (let s = 1; s < N; s++) {
        if ((s & 255) === 0 && performance.now() - lastYield > 40) await yieldTask();
        let dirs = 0; for (const e of fullDirs[s]) { const c = e.indexOf(':'); if (opaqueTex[texIndex.get(e.slice(c + 1))]) dirs |= 1 << +e.slice(0, c); } const full = dirs === 63 ? 6 : 0;
        if (full === 6 && !(stateFlags[s] & (2 | 16))) stateFlags[s] |= 1;
    }

    // ---- quad order: the faces' quad index (see QUAD_LOW) ----
    // Quads whose faces use the high bits of a face's second word for something else (fluids: corner heights and flow angle;
    // offset plants: their random offset) go first, below QUAD_LOW; every other quad can sit anywhere. Each model's quads
    // stay together (a model's quads are all of one kind), so the ranges below only move.
    {
        const special = q => (q.fl & 16) !== 0 || stateOffset[q.s] > 0, to = new Int32Array(quads.length);
        const order = [...quads.keys()].filter(i => special(quads[i])), nLow = order.length;
        for (let i = 0; i < quads.length; i++) if (!special(quads[i])) order.push(i);
        order.forEach((o, n) => { to[o] = n; });
        if (nLow > QUAD_LOW) console.warn(`${nLow} fluid and offset quads: more than the ${QUAD_LOW} the face format keeps below QUAD_LOW`);
        const old = quads.slice(); order.forEach((o, n) => { quads[n] = old[o]; });
        for (let i = 0; i < optQ0.length; i++) if (optQN[i]) optQ0[i] = to[optQ0[i]];
        for (let i = 0; i < fluidQ0.length; i++) fluidQ0[i] = to[fluidQ0[i]];
        for (let i = 0; i < N; i++) if (stateQuadCount[i]) stateQuadStart[i] = to[stateQuadStart[i]];
    }
    // ---- GPU tables ----
    // per quad, 5 RGBA32F texels: 4 corners (x, y, z, packed uv) + (texture, tint, shade, flags)
    //   flags: 1 emissive | 2,4 offset type | 8 hi texture array | 16 fluid | 32 fluid side | 64 fluid top, flowing | 128 sheet (a face of a flat element)
    if (quads.length > QUAD_LOW + (32768 - QUAD_LOW) * 4096) console.warn('Too many quads for the face format');
    const Q = quads.length, quadTex = new Float32Array(Math.ceil(Q / 256) * 256 * 5 * 4), quadCull = new Int8Array(Q), quadInfo = new Uint8Array(Q), quadAO = new Uint8Array(Q), quadDir = new Int8Array(Q);
    progress('finishing', 0.95);
    for (let i = 0; i < quads.length; i++) {
        const q = quads[i], o = i * 20, k = texScale[q.tex];
        if ((i & 1023) === 0) progress('finishing', 0.95 + 0.03 * i / quads.length);
        if ((i & 1023) === 0 && performance.now() - lastYield > 40) await yieldTask();
        for (let c = 0; c < 4; c++) quadTex.set([q.c[c][0], q.c[c][1], q.c[c][2], Math.round(q.uv[c][0] * k * 32) * 1024 + Math.round(q.uv[c][1] * k * 32)], o + c * 4);
        const semi = semiTex[q.tex] || (q.tint === TINT.water);
        quadTex.set([q.tex, q.tint, q.shade, (q.emissive ? 1 : 0) + 2 * stateOffset[q.s] + (texHi[q.tex] ? 8 : 0) + q.fl + (q.sheet ? 128 : 0)], o + 16);
        // AO / smooth light: for each corner, which side of the face centre it sits on along the face's two in-plane axes
        if (q.nd >= 0) { const ax = q.nd >> 1, A_ = ax === 0 ? 2 : 0, B_ = ax === 1 ? 2 : 1; let bits = 0;
            q.c.forEach((p, c) => { if (p[A_] > 0.5) bits |= 1 << (c * 2); if (p[B_] > 0.5) bits |= 2 << (c * 2); }); quadAO[i] = bits; }
        quadCull[i] = q.cull; quadDir[i] = q.axis || q.fl ? q.nd : -1;
        quadInfo[i] = (q.full ? 1 : 0) | (semi ? 2 : 0) | (q.ao ? 4 : 0) | (q.emissive ? 8 : 0) | (q.flush ? 16 : 0) | (q.axis ? 32 : 0);
    }
    const animW = Math.max(texNames.length, 1, ...anims.map(a => Math.min(a.length, 2048)));
    const texInfo = new Float32Array(animW * (1 + anims.length) * 4);
    layerOf.forEach(([base, row, len], i) => {
        const div = len > 2048 ? Math.ceil(len / 2048) : 1;
        texInfo.set([base, row, Math.ceil(len / div), div], i * 4);
    });
    anims.forEach((seq, a) => { const div = seq.length > 2048 ? Math.ceil(seq.length / 2048) : 1; for (let t = 0; t * div < seq.length; t++) texInfo[((a + 1) * animW + t) * 4] = seq[t * div]; });
    const texData = new Uint8Array(layers.length * 16 * 16 * 4); layers.forEach((l, i) => texData.set(l, i * 1024));
    const hiData = new Uint8Array(Math.max(1, hiLayers.length) * 64 * 64 * 4); hiLayers.forEach((l, i) => hiData.set(l, i * 64 * 64 * 4));

    // biome tints: from the game's own colormaps when present; dye colours (banners) in rows TINT.dye..
    // Columns 0..15: the approximate generator's biomes; 16 + i: the exact generator's biome i (biomes[i]), from its JSON.
    const tintW = 16 + biomes.length, tintTable = new Uint8Array(tintW * TINT_ROWS * 4).fill(255);
    const grassMap = await src.image('../colormap/grass'), foliageMap = await src.image('../colormap/foliage'), dryMap = await src.image('../colormap/dry_foliage');
    const sampleMap = (map, b, fb) => { if (!map) return fb; const [t, d] = BIOME_CLIMATE[b] ?? [0.5, 0.5], tc = Math.min(1, Math.max(0, t)), dc = Math.min(1, Math.max(0, d)) * tc;
        const x = Math.floor((1 - tc) * (map.w - 1)), y = Math.floor((1 - dc) * (map.h - 1)), i = (y * map.w + x) * 4; return [map.data[i], map.data[i + 1], map.data[i + 2]]; };
    const FB_GRASS = [[142, 185, 113], [142, 185, 113], [145, 189, 89], [145, 189, 89], [121, 192, 90], [191, 183, 85], [128, 180, 151], [134, 183, 131], [138, 182, 137], [128, 180, 151], [142, 185, 113]];
    const FB_FOL = [[113, 167, 77], [113, 167, 77], [119, 171, 47], [119, 171, 47], [89, 174, 48], [174, 164, 42], [96, 161, 123], [104, 164, 100], [109, 163, 107], [96, 161, 123], [113, 167, 77]];
    for (let b = 0; b < 16; b++) {
        const set = (t, c) => tintTable.set([c[0], c[1], c[2], 255], (t * tintW + b) * 4);
        set(TINT.grass, sampleMap(grassMap, b, FB_GRASS[b] ?? FB_GRASS[3])); set(TINT.foliage, sampleMap(foliageMap, b, FB_FOL[b] ?? FB_FOL[3]));
        set(TINT.water, src.fallback || src.waterColoured ? [255, 255, 255] : [63, 118, 228]); set(TINT.spruce, [97, 153, 97]); set(TINT.birch, [128, 167, 85]); set(TINT.lily, [32, 128, 48]); set(TINT.fixed, [190, 160, 60]);
        set(TINT.dryFoliage, sampleMap(dryMap, b, [160, 110, 60]));
        DYE_RGB.forEach((c, d) => set(TINT.dye + d, [c >> 16, (c >> 8) & 255, c & 255]));
    }
    const hex = h => typeof h === 'string' ? [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
        : typeof h === 'number' ? [(h >> 16) & 255, (h >> 8) & 255, h & 255] : null;
    const atClimate = (map, t, d, fb) => { if (!map) return fb; const tc = Math.min(1, Math.max(0, t)), dc = Math.min(1, Math.max(0, d)) * tc;
        const i = (Math.floor((1 - dc) * (map.h - 1)) * map.w + Math.floor((1 - tc) * (map.w - 1))) * 4; return [map.data[i], map.data[i + 1], map.data[i + 2]]; };
    biomes.forEach((bn, i) => {   // BiomeSpecialEffects: fixed colours, colormap by temperature/downfall, grass modifiers
        const j = src.json('data/' + resPath(bn, 'worldgen/biome')) ?? {}, fx = j.effects ?? {}, T0 = j.temperature ?? 0.5, D0 = j.downfall ?? 0.5;
        const set = (t, c) => tintTable.set([c[0], c[1], c[2], 255], (t * tintW + 16 + i) * 4);
        let grass = hex(fx.grass_color) ?? atClimate(grassMap, T0, D0, FB_GRASS[3]);
        if (fx.grass_color_modifier === 'swamp') grass = [0x6a, 0x70, 0x39];
        else if (fx.grass_color_modifier === 'dark_forest') { const g = (grass[0] << 16 | grass[1] << 8 | grass[2]) & 0xfefefe; grass = hex(((g + 0x28340a) >> 1) & 0xffffff); }
        set(TINT.grass, grass); set(TINT.foliage, hex(fx.foliage_color) ?? atClimate(foliageMap, T0, D0, FB_FOL[3]));
        set(TINT.dryFoliage, hex(fx.dry_foliage_color) ?? atClimate(dryMap, T0, D0, [160, 110, 60]));
        set(TINT.water, src.fallback ? [255, 255, 255] : hex(fx.water_color) ?? [63, 118, 228]);
        set(TINT.spruce, [97, 153, 97]); set(TINT.birch, [128, 167, 85]); set(TINT.lily, [32, 128, 48]); set(TINT.fixed, [190, 160, 60]);
        DYE_RGB.forEach((c, d) => set(TINT.dye + d, [c >> 16, (c >> 8) & 255, c & 255]));
    });
    const stateTopColor = new Uint8Array(N * 3);
    for (let s = 1; s < N; s++) if (stateTopTex[s] >= 0) stateTopColor.set(avgColor.subarray(stateTopTex[s] * 3, stateTopTex[s] * 3 + 3), s * 3);
    const stateRot = new Uint16Array(N * 4);
    for (let s = 0; s < N; s++) { if ((s & 255) === 0) progress('finishing', 0.98 + 0.02 * s / N); if ((s & 255) === 0 && performance.now() - lastYield > 40) await yieldTask(); const k = keys[s], turns = s < nTemplateKeys && TURNS.test(k); for (let r = 0; r < 4; r++) stateRot[s * 4 + r] = turns && r ? index.get(rotateKey(k, r)) ?? s : s; }
    const terrain = Object.fromEntries(Object.entries(T).map(([k, v]) => [k, index.get(canonical(v))]));

    return {
        payload: {N, keys, stateFlags, stateEmit, stateQuadStart, stateQuadCount, stateSlot0, stateSlotN, stateOffset, stateFluid, stateAmount, fluidQ0,
            slotOpt0: Uint32Array.from(slotOpt0), slotOptN: Uint8Array.from(slotOptN), slotTotal: Uint16Array.from(slotTotal),
            optQ0: Uint32Array.from(optQ0), optQN: Uint16Array.from(optQN), optW: Uint16Array.from(optW), stateBlock, blockNames, stateRot, quadCull, quadInfo, quadAO, quadDir, quadCodes: Uint32Array.from({length: Q}, (_, q) => quadCode(q)), terrain,
            stateTopColor, stateTopTint, tintTable, tintW, renderProps, templates, pools, processors},
        gpu: {leafLayers: Uint8Array.from(leafLayer), quadTex, quadCount: Q, stateFace, texData, layers: layers.length, hiData, hiLayers: Math.max(1, hiLayers.length), texInfo, animW, animRows: 1 + anims.length, tintTable, tintW, tintRows: TINT_ROWS},
        stats: {states: N, quads: Q, textures: texNames.length, layers: layers.length, hiLayers: hiLayers.length, animated: anims.length, templates: Object.keys(templates).length,
            variants: optQ0.length, pools: Object.keys(pools).length, ms: Math.round(performance.now() - t0)},
    };
}
// ---- sources ---------------------------------------------------------------------------------
/** A compiler source over files read from a real jar. decodePng: (bytes) -> Promise<{w,h,data}>. */
export function jarSource(files, decodePng) {
    const dec = new TextDecoder(), jcache = new Map();
    const json = path => { if (jcache.has(path)) return jcache.get(path); const b = files.get(path); let v = null; try { v = b ? JSON.parse(dec.decode(b)) : null; } catch { v = null; } jcache.set(path, v); return v; };
    const structures = new Map(), pools = {}, processors = {};
    for (const [name, bytes] of files) {
        // the approximate generator's jigsaw templates only (the exact generator reads every template in its workers, from the data pack)
        let m = /^data\/minecraft\/structure\/((?:village|pillager_outpost|ruined_portal|igloo|shipwreck|underwater_ruin|fossil|desert_well|trail_ruins)\/.+)\.nbt$/.exec(name); if (m) { structures.set(m[1], bytes); continue; }
        m = /^data\/minecraft\/worldgen\/template_pool\/(.+)\.json$/.exec(name); if (m) { pools[m[1]] = json(name); continue; }
        m = /^data\/minecraft\/worldgen\/processor_list\/(.+)\.json$/.exec(name); if (m) processors[m[1]] = json(name);
    }
    return {json, structures, pools, processors, files,
        mcmeta: n => json(`assets/minecraft/textures/block/${n}.png.mcmeta`),
        image: async n => { const b = files.get(`assets/minecraft/textures/block/${n}.png`) ?? files.get(`assets/minecraft/textures/${n.replace('../', '')}.png`); return b ? decodePng(b) : null; }};
}
