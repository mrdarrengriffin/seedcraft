// finder.js — finding things in the exact world: every overworld structure on the map (exact starts, bounding boxes when
// zoomed in), a structure finder (nearest N with distance and direction, the game's own /locate answer, variants), and a
// biome finder (/locate biome, and the biome highlighted on the map).
//
// Placement and search logic live in demo/vanilla/structures/locate.js and demo/vanilla/biome-locate.js; they run in the
// workers (finder-job.js, 'find' jobs). This module is the page side, attached through three small hooks:
//   main.js  schedule():  globalThis.__finder.jobs(list, view)    adds the finder's wanted worker jobs to the ranked list
//   main.js  drawMap():   globalThis.__finder.drawMap(ctx, v, 'world' | 'screen')   biome highlight; structures and results
//   main.js  frame():     globalThis.__finder.icons3D(ctx, v)   the structure icons over the 3D view and fly
//   main.js  input:       globalThis.__finder.tap(x, y, view3d)   a click or tap on an icon opens its details
//   ui.js    panel:       #finderStructs and #finderBiomes (the Structures and Biomes sections) are filled here
// and reads the explorer through globalThis.__app (camera, seed, epoch, goto, mapLayers) and globalThis.__ui (say, icons).
import {VBIOMES, BIOME_COLORS, biomeLabel} from './exact.js';
import {spiralLength, LOCATE_BIOME, locateBiomeDist} from './vanilla/biome-locate.js';

const app = () => globalThis.__app, ui = () => globalThis.__ui;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const DEFAULT_HIDDEN = ['mineshafts', 'ruined_portals', 'shipwrecks', 'ocean_ruins', 'buried_treasures', 'nether_fossils'].map(k => 'minecraft:' + k);
const store = {get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } }};
const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('./finder.css', import.meta.url).href; document.head.append(css);

// ---- the overworld's structure sets (26.3) ------------------------------------------------------------------------------
// [set, label, icon, colour, underground, [[structure, variant label]…]]; spacing etc. come from the game data (defaults: 26.3)
const S = (set, label, icon, color, under, structures, place) => ({id: 'minecraft:' + set, key: set, label, icon, color, under,
    structures: structures.map(([id, v]) => ({id: 'minecraft:' + id, label: v})), ...place});
const CAMPS = 'bamboo_jungle birch_forest cherry_grove dappled_forest flower_forest forest meadow old_growth_pine_taiga old_growth_birch_forest old_growth_spruce_taiga pale_garden savanna snowy_taiga sparse_jungle swamp taiga windswept_forest wooded_badlands'.split(' ');
const OVERWORLD = [
    S('villages', 'Village', 'bell', '#f5c542', false, [['village_plains', 'Plains'], ['village_desert', 'Desert'], ['village_savanna', 'Savanna'], ['village_snowy', 'Snowy'], ['village_taiga', 'Taiga']], {type: 'random_spread', spacing: 34}),
    S('pillager_outposts', 'Pillager Outpost', 'crossbow', '#e74c3c', false, [['pillager_outpost', '']], {type: 'random_spread', spacing: 32, frequency: 0.2}),
    S('woodland_mansions', 'Woodland Mansion', 'totem', '#b0703c', false, [['mansion', '']], {type: 'random_spread', spacing: 80}),
    S('ocean_monuments', 'Ocean Monument', 'prismarine', '#1abc9c', false, [['monument', '']], {type: 'random_spread', spacing: 32}),
    S('strongholds', 'Stronghold', 'ender_eye', '#b388ff', true, [['stronghold', '']], {type: 'concentric_rings', spacing: 64}),
    S('ancient_cities', 'Ancient City', 'echo_shard', '#2bb5c4', true, [['ancient_city', '']], {type: 'random_spread', spacing: 24}),
    S('trial_chambers', 'Trial Chambers', 'trial_key', '#e08a3c', true, [['trial_chambers', '']], {type: 'random_spread', spacing: 34}),
    S('desert_pyramids', 'Desert Pyramid', 'sandstone', '#e6c07b', false, [['desert_pyramid', '']], {type: 'random_spread', spacing: 32}),
    S('jungle_temples', 'Jungle Temple', 'mossy_cobblestone', '#3fbf5f', false, [['jungle_pyramid', '']], {type: 'random_spread', spacing: 32}),
    S('swamp_huts', 'Swamp Hut', 'cauldron', '#8fa05a', false, [['swamp_hut', '']], {type: 'random_spread', spacing: 32}),
    S('igloos', 'Igloo', 'snowball', '#d6eaf8', false, [['igloo', '']], {type: 'random_spread', spacing: 32}),
    S('trail_ruins', 'Trail Ruins', 'brush', '#c0874f', false, [['trail_ruins', '']], {type: 'random_spread', spacing: 34}),
    S('abandoned_camp', 'Abandoned Camp', 'campfire', '#7cb342', false, CAMPS.map(b => ['abandoned_camp_' + b, b.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')]), {type: 'random_spread', spacing: 37}),
    S('ruined_portals', 'Ruined Portal', 'flint_and_steel', '#9b59b6', false, [['ruined_portal', ''], ['ruined_portal_desert', 'Desert'], ['ruined_portal_jungle', 'Jungle'], ['ruined_portal_swamp', 'Swamp'], ['ruined_portal_mountain', 'Mountain'], ['ruined_portal_ocean', 'Ocean'], ['ruined_portal_nether', 'Nether']], {type: 'random_spread', spacing: 40}),
    S('shipwrecks', 'Shipwreck', 'oak_boat', '#a0522d', false, [['shipwreck', 'Ocean'], ['shipwreck_beached', 'Beached']], {type: 'random_spread', spacing: 24}),
    S('ocean_ruins', 'Ocean Ruin', 'heart_of_the_sea', '#48c9b0', false, [['ocean_ruin_cold', 'Cold'], ['ocean_ruin_warm', 'Warm']], {type: 'random_spread', spacing: 20}),
    S('buried_treasures', 'Buried Treasure', 'filled_map', '#ffd54f', true, [['buried_treasure', '']], {type: 'random_spread', spacing: 1, frequency: 0.01}),
    S('mineshafts', 'Mineshaft', 'rail', '#a1887f', true, [['mineshaft', ''], ['mineshaft_mesa', 'Badlands']], {type: 'random_spread', spacing: 1, frequency: 0.004}),
];
// the Nether: fortresses and bastions share one structure set (nether_complexes, a weighted choice per start): two rows here,
// each showing its own structure (only), the set's placement jobs shared between them
const NETHER = [
    {...S('nether_complexes', 'Nether Fortress', 'nether_brick', '#c0392b', false, [['fortress', '']], {type: 'random_spread', spacing: 27}), key: 'fortress', uid: 'minecraft:fortress', only: 'minecraft:fortress'},
    {...S('nether_complexes', 'Bastion Remnant', 'gilded_blackstone', '#5d4c63', false, [['bastion_remnant', '']], {type: 'random_spread', spacing: 27}), key: 'bastion', uid: 'minecraft:bastion_remnant', only: 'minecraft:bastion_remnant'},
    {...S('nether_fossils', 'Nether Fossil', 'bone_block', '#e8e0c8', false, [['nether_fossil', '']], {type: 'random_spread', spacing: 2}), key: 'nether_fossils'},
    {...S('ruined_portals', 'Ruined Portal', 'flint_and_steel', '#9b59b6', false, [['ruined_portal_nether', '']], {type: 'random_spread', spacing: 40}), key: 'nether_portals'},
];
// the End: cities (a ship with an elytra in some of them: the pieces tell, finder-job.js)
const END = [S('end_cities', 'End City', 'purpur', '#c39bd3', false, [['end_city', '']], {type: 'random_spread', spacing: 20})];
const SETS_BY = {overworld: OVERWORLD, nether: NETHER, end: END};
let SETS = OVERWORLD, setById, structById, setsDim = null;
// ---- data packs (#29): the structure sets the game data really has (main.js app.structureSets): a pack's change to one of
// the game's sets (its spacing, structures it adds) and, in the overworld, a pack's own sets as rows of their own. With the
// game's own data nothing differs, and the rows above are used as they are.
const words = s => s.split('_').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
const nameOf = id => words(id.slice(id.indexOf(':') + 1).split('/').at(-1));
const PACK_COLOURS = ['#ff7eb6', '#7ee0ff', '#c6ff7e', '#ffb37e', '#b57eff', '#7effc4'];
function withData(list, dim) {
    const data = app()?.structureSets?.();
    if (!data?.size) return list;
    const spread = p => String(p?.type).replace(/^minecraft:/, '') === 'random_spread';
    const out = list.map(s => {
        const d = data.get(s.id); if (!d) return s;
        const known = new Set(s.structures.map(t => t.id)), extra = s.only ? [] : d.structures.filter(id => !known.has(id));
        const spacing = s.type === 'random_spread' && spread(d.placement) && d.placement.spacing !== s.spacing ? d.placement.spacing : s.spacing;
        if (!extra.length && spacing === s.spacing) return s;
        return {...s, spacing, structures: [...s.structures, ...extra.map(id => ({id, label: nameOf(id)}))]};
    });
    if (dim === 'overworld') {
        let k = 0;
        for (const [id, d] of data) {
            if (id.startsWith('minecraft:') || !spread(d.placement) || !d.structures.length) continue;
            const one = d.structures.length === 1, p = d.placement;
            out.push({id, key: id, label: one ? nameOf(d.structures[0]) : nameOf(id), icon: 'compass', color: PACK_COLOURS[k++ % PACK_COLOURS.length], under: false, pack: true,
                structures: d.structures.map(t => ({id: t, label: one ? '' : nameOf(t)})), type: 'random_spread', spacing: p.spacing,
                ...(typeof p.frequency === 'number' && p.frequency < 1 ? {frequency: p.frequency} : {})});
        }
    }
    return out;
}
/** The current dimension's sets (main.js app.dimension; it can change in place). */
function useDim(dim = app()?.dimension ?? 'overworld') {
    const key = dim + '|' + (app()?.setsGen ?? 0);
    if (key === setsDim) return;
    setsDim = key; SETS = withData(SETS_BY[dim] ?? OVERWORLD, dim);
    setById = new Map(SETS.map(s => [s.id, s]));
    structById = new Map(SETS.flatMap(s => s.structures.map(t => [t.id, {set: s, ...t}])));
    if (selected && !SETS.includes(selected)) { selected = null; results = []; }
}
const uidOf = s => s.uid ?? s.id;
// the /locate argument for "any variant": a structure tag when the game has one, else none (a set of several structures)
const LOCATE_TAG = {abandoned_camp: '#minecraft:abandoned_camp', villages: '#minecraft:village', ruined_portals: '#minecraft:ruined_portal', shipwrecks: '#minecraft:shipwreck', ocean_ruins: '#minecraft:ocean_ruin', mineshafts: '#minecraft:mineshaft'};
// extra variants that only the start's pieces tell apart
const EXTRA = {villages: [{key: 'zombie', label: 'Zombie (abandoned)', field: 'start', re: '/zombie/'}],
    ruined_portals: [{key: 'giant', label: 'Giant portal', field: 'template', re: 'giant_portal'}],
    nether_portals: [{key: 'giant', label: 'Giant portal', field: 'template', re: 'giant_portal'}],
    end_cities: [{key: 'ship', label: 'With a ship', field: 'ship', re: 'ship'}]};
for (const l of Object.values(EXTRA)) for (const e of l) { const re = new RegExp(e.re); e.test = st => re.test(st.info?.[e.field] ?? ''); }
/** Cells per worker job (n×n): 4 for sparse sets (16 cells: small jobs, so the first icons come back quickly and the view's
 *  blocks spread over every worker), more for the one-chunk grids (mineshafts, buried treasure: cheap cells). */
const blockN = s => s.spacing >= 16 ? 4 : s.spacing >= 4 ? 16 : 32;
const blockSpan = s => blockN(s) * s.spacing * 16;
/** Typical distance between starts, for deciding at which zoom a set's icons are worth drawing. */
const typical = s => s.type === 'concentric_rings' ? 6400 : s.spacing * 16 / Math.sqrt(s.frequency ?? 1);
const label = st => { const t = structById.get(st.id), s = t?.set; if (!s) return st.id; const v = t.label, z = EXTRA[s.key]?.find(e => e.test(st));
    if (s.key === 'end_cities') return 'End City' + (st.info?.ship === 'ship' ? ' with a ship' : '');
    return (z ? (s.key === 'villages' ? 'Zombie ' : 'Giant ') : '') + (v && s.key !== 'abandoned_camp' ? v + ' ' : '') + s.label; };
const fdiv = (a, b) => Math.floor(a / b);

// ---- state: worker results per seed/epoch ---------------------------------------------------------------------------------
let F = fresh();
const times = [];   // the last worker answers: [kind|set, ms in the worker, worker, page time] (tests, profiling)
function fresh() {
    return {epoch: -1, seed: null, cells: new Map(), byCell: new Map(), rings: new Map(), details: new Map(), grids: new Map(), masks: new Map(),
        wants: new Map(), pending: new Set(), fails: new Map()};
}
/** Ask the workers for something once (key), at a priority; cb gets the answer (or null after repeated failures). */
function want(key, pri, msg, cb, sticky = !!cb) {
    const w = F.wants.get(key);
    if (w) { w.pri = Math.min(w.pri, pri); w.seen = performance.now(); if (cb) { w.cbs.push(cb); w.sticky = true; } return; }
    F.wants.set(key, {pri, msg, cbs: cb ? [cb] : [], sticky, seen: performance.now()});
}
function unwant(prefix) { for (const k of F.wants.keys()) if (k.startsWith(prefix) && !F.pending.has(k)) F.wants.delete(k); }
function finish(key, d, f) {
    f.pending.delete(key);
    if (f !== F) return;   // the world changed meanwhile
    times.push([key.split('|').slice(0, 2).join('|'), Math.round(d.ms ?? 0), d.worker, Math.round(performance.now())]); if (times.length > 400) times.shift();
    const w = F.wants.get(key); F.wants.delete(key);
    store_(key, d);
    for (const cb of w?.cbs ?? []) cb(d);
}
function store_(key, d) {
    const [kind] = key.split('|');
    if (kind === 'cells') {
        F.cells.set(key, d.starts);
        const set = setById.get(key.split('|')[1]);
        for (const s of d.starts) F.byCell.set(s.set + '|' + fdiv(s.cx, set.spacing) + '|' + fdiv(s.cz, set.spacing), s);
        if (F.cells.size > 6000) { const k = F.cells.keys().next().value; F.cells.delete(k); }
    } else if (kind === 'rings' || kind === 'ringbox') {
        const r = F.rings.get(key.split('|')[1]) ?? {list: [], count: 0};
        for (const e of d.rings) r.list[e.ring] = e;
        r.count = d.count; F.rings.set(key.split('|')[1], r);
        if (kind === 'ringbox') (F.ringBoxes ??= new Set()).add(key);
    } else if (kind === 'detail') {
        F.details.set(key, d.detail);
        if (F.details.size > 3000) F.details.delete(F.details.keys().next().value);
    } else if (kind === 'grid') {
        F.grids.set(key, d.ids);
        if (F.grids.size > 3000) F.grids.delete(F.grids.keys().next().value);
    }
}
function checkEpoch() {
    const a = app();
    if (!a) return false;
    useDim(a.dimension);
    // the map's epoch, not the 3D view's: finds stay while the 3D chunks are cleared (game data arriving, the nether's cut)
    if (a.mapEpoch !== F.epoch || a.seed !== F.seed || a.dimension !== F.dim) {
        const was = F.seed;
        F = fresh(); F.epoch = a.mapEpoch; F.seed = a.seed; F.dim = a.dimension;
        focus = null; flash = null; results = []; selected = null;   // another world or dimension: nothing in it is in focus
        if (was === null) {   // what's shown: the visitor's own choice, else the bigger structures (the small, very common ones start hidden)
            const saved = store.get('seedx-hidden');
            const ids = saved !== null ? (() => { try { return JSON.parse(saved); } catch { return []; } })() : DEFAULT_HIDDEN;
            for (const id of ids) a.mapLayers.hidden.add(id);
        }
        searchToken++;
        if (was !== null) { structUI.refresh(); biomeUI.refresh(); }
    }
    return true;
}
/** main.js schedule(): the finder's wanted jobs, added to the frame's ranked list. */
// structure jobs wait for the templates they need (main.js templateLevel): starts 1 (jigsaw start pools…), pieces 2 (all)
const NEEDS_TEMPLATES = {cells: 1, rings: 1, nearest: 1, detail: 2};
function jobs(list, view) {
    if (!checkEpoch()) return;
    const now = performance.now(), f = F, level = app().templateLevel ?? 2;
    for (const [key, w] of F.wants) {
        if (F.pending.has(key)) continue;
        if (!w.sticky && now - w.seen > 1500) { F.wants.delete(key); continue; }   // the map moved on
        if ((NEEDS_TEMPLATES[w.msg.op] ?? 0) > level) continue;
        list.push({pri: w.pri, key, set: F.pending, msg: {type: 'find', ...w.msg}, done: d => finish(key, d, f)});
    }
}

// ---- requests ---------------------------------------------------------------------------------------------------------------
const cellsKey = (s, bx, bz) => `cells|${s.id}|${bx}|${bz}`;
function cellsBlock(s, bx, bz, pri, cb) {
    const key = cellsKey(s, bx, bz), have = F.cells.get(key);
    if (have) { cb?.(have); return have; }
    const n = blockN(s);
    want(key, pri, {op: 'cells', set: s.id, gx: bx * n, gz: bz * n, n}, cb ? d => cb(d.starts) : null);
    return null;
}
const cellsAsync = (s, bx, bz, pri) => new Promise(res => cellsBlock(s, bx, bz, pri, l => res(l ?? [])));
const RING_JOB = 16;
/** Concentric rings (strongholds): all positions, in RING_JOB-sized worker jobs. Returns the list when complete, else null. */
function ringsOf(s, pri, cb) {
    const r = F.rings.get(s.id);
    if (r && r.count && r.list.filter(Boolean).length >= r.count) { cb?.(r.list); return r.list; }
    let left = 0;
    for (let i0 = 0; i0 < 128; i0 += RING_JOB) {
        if (r?.count && r.list.slice(i0, Math.min(r.count, i0 + RING_JOB)).filter(Boolean).length >= Math.min(r.count, i0 + RING_JOB) - i0) continue;
        left++;
        want(`rings|${s.id}|${i0}`, pri, {op: 'rings', set: s.id, i0, i1: i0 + RING_JOB}, cb ? () => { if (--left === 0) cb(F.rings.get(s.id)?.list ?? []); } : null);
    }
    return null;
}
/** The map's strongholds: only the rings whose first guess falls in boxes of RING_BOX blocks over the view (resolving a ring's
 *  position is a biome search, ~0.2 s each: all 128 would hold the map's other icons up for seconds). */
const RING_BOX = 8192;
function ringsIn(s, x0, z0, x1, z1, pri) {
    for (let bz = fdiv(z0, RING_BOX); bz <= fdiv(z1, RING_BOX); bz++) for (let bx = fdiv(x0, RING_BOX); bx <= fdiv(x1, RING_BOX); bx++) {
        const key = `ringbox|${s.id}|${bx}|${bz}`;
        if (F.ringBoxes?.has(key)) continue;
        want(key, pri, {op: 'rings', set: s.id, box: [bx * RING_BOX, bz * RING_BOX, (bx + 1) * RING_BOX, (bz + 1) * RING_BOX]});
    }
    return (F.rings.get(s.id)?.list ?? []).filter(r => r?.start).map(r => r.start);
}
const ringsAsync = (s, pri) => new Promise(res => { const l = ringsOf(s, pri, res); if (l) res(l); });
const detailKey = st => `detail|${st.set}|${st.cx}|${st.cz}`;
/** Where a structure is shown, jumped to and given as coordinates: what /locate structure answers for it, so a /tp there in the
 *  game lands on the marker. */
const mid = st => [st.lx ?? st.x, st.lz ?? st.z];
function detailOf(st, pri, cb) {
    const key = detailKey(st);
    if (F.details.has(key)) { cb?.(F.details.get(key)); return F.details.get(key); }
    want(key, pri, {op: 'detail', set: st.set, cx: st.cx, cz: st.cz}, cb ? d => cb(d.detail) : null);
    return undefined;
}

// ---- filters (per set: which structures / variants are shown and searched) ----------------------------------------------------
let filters = {};
try { filters = JSON.parse(store.get('seedx-finder-filter') ?? '{}') ?? {}; } catch { filters = {}; }
const filterOf = s => filters[s.key] ?? 'any';
function matches(s, st, f = filterOf(s)) {
    if (s.only && st.id !== s.only) return false;
    if (f === 'any') return true;
    const ex = EXTRA[s.key]?.find(e => e.key === f);
    return ex ? ex.test(st) : st.id === f;
}
/** The /locate argument the filter stands for, or null (variants /locate can't ask for). */
function locateArg(s, f = filterOf(s)) {
    if (f === 'any') return s.structures.length === 1 ? s.structures[0].id : LOCATE_TAG[s.key] ?? null;
    return structById.has(f) ? f : null;
}
/** The filter as the workers take it (finder-job.js 'nearest'). */
function workerFilter(s, f = filterOf(s)) {
    const only = s.only ? {ids: [s.only]} : {};
    if (f === 'any') return s.only ? only : null;
    const ex = EXTRA[s.key]?.find(e => e.key === f);
    return ex ? {...only, field: ex.field, re: ex.re} : {ids: [f]};
}
const hidden = () => app()?.mapLayers?.hidden ?? new Set();

// ---- searches ---------------------------------------------------------------------------------------------------------------
let searchToken = 0;
const SEARCH_PRI = -3e7, ICON_PRI = -1.5e7;   // a search the visitor asked for first; the map's icons right after its first, coarse tiles
/** The N nearest starts of a set (matching its filter) to x, z: block rings outwards until no unseen block can be nearer. */
async function nearest(s, x, z, N, token, onProgress, maxDist = 60000) {
    const out = [];
    const keep = st => { if (matches(s, st) && !out.some(o => o.cx === st.cx && o.cz === st.cz)) out.push({...st, d: Math.hypot(st.x - x, st.z - z)}); };
    if (s.type === 'concentric_rings') {
        for (const r of await ringsAsync(s, SEARCH_PRI)) if (r?.start) keep(r.start);
    } else {
        const bs = blockSpan(s), bx0 = fdiv(x, bs), bz0 = fdiv(z, bs);
        const edge = Math.min(x - bx0 * bs, (bx0 + 1) * bs - x, z - bz0 * bs, (bz0 + 1) * bs - z);
        for (let r = 0; ; r++) {
            if (token !== searchToken) return null;
            const blocks = [];
            for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) blocks.push([bx0 + dx, bz0 + dz]);
            const lists = await Promise.all(blocks.map(([bx, bz], i) => cellsAsync(s, bx, bz, SEARCH_PRI + r * 100 + i)));
            if (token !== searchToken) return null;
            for (const l of lists) for (const st of l) keep(st);
            out.sort((a, b) => a.d - b.d);
            const reach = r * bs + edge - 160;   // nothing unseen is nearer (a start sits within its cell, give or take a piece)
            onProgress?.(Math.min(reach, maxDist), maxDist);
            if (out.length >= N && out[N - 1].d <= reach) break;
            if (reach >= maxDist) break;
        }
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, N);
}
/** The N nearest in one worker job (locate.js nearest: placement candidates nearest first, generated only while they can
 *  still be nearer than the finds). Resolves to {starts, reach} or null when cancelled. */
let nearSeq = 0;
function nearestFast(s, x, z, N, token, maxDist = 60000) {
    return new Promise(res => {
        const key = `near|${++nearSeq}`;
        want(key, SEARCH_PRI - 1, {op: 'nearest', set: s.id, x, z, n: N, filter: workerFilter(s), maxDist, timeLimit: 30000}, d => res(token === searchToken ? d : null));
        const poll = setInterval(() => { if (token !== searchToken) { clearInterval(poll); F.wants.delete(key); res(null); } else if (!F.wants.has(key)) clearInterval(poll); }, 100);
    });
}
/** What /locate structure answers from x, y, z (ChunkGenerator.findNearestMapStructure; locate.js has the same in the workers). */
async function gameLocate(s, wantIds, x, y, z, token) {
    const ok = st => st && (!wantIds || wantIds.has(st.id));
    if (s.type === 'concentric_rings') {
        let found = null, best = Infinity;
        for (const r of await ringsAsync(s, SEARCH_PRI)) {
            if (!r) continue;
            const d = ((r.cx << 4) + 8 - x) ** 2 + (32 - y) ** 2 + ((r.cz << 4) + 8 - z) ** 2;
            if (found && d >= best) continue;
            if (ok(r.start)) { found = r.start; best = d; }
        }
        return found && {start: found, dist: locateDist(x, z, found.lx, found.lz)};
    }
    const n = blockN(s), gx0 = fdiv(x >> 4, s.spacing), gz0 = fdiv(z >> 4, s.spacing);
    for (let r = 0; r <= 100; r++) {
        if (token !== searchToken) return null;
        const need = new Set();
        for (const gx of [gx0 - r, gx0 + r]) for (let gz = gz0 - r; gz <= gz0 + r; gz++) need.add(fdiv(gx, n) + ',' + fdiv(gz, n));
        for (const gz of [gz0 - r, gz0 + r]) for (let gx = gx0 - r; gx <= gx0 + r; gx++) need.add(fdiv(gx, n) + ',' + fdiv(gz, n));
        await Promise.all([...need].map(k => { const [bx, bz] = k.split(',').map(Number); return cellsAsync(s, bx, bz, SEARCH_PRI + r); }));
        if (token !== searchToken) return null;
        for (let i = -r; i <= r; i++) {
            const xEdge = i === -r || i === r;
            for (let k = -r; k <= r; k++) {
                if (!xEdge && k !== -r && k !== r) continue;
                const st = F.byCell.get(s.id + '|' + (gx0 + i) + '|' + (gz0 + k));
                if (ok(st)) return {start: st, dist: locateDist(x, z, st.lx, st.lz)};
            }
        }
    }
    return null;
}
/** LocateCommand's structure distance (Java int / float arithmetic; locate.js has the same). */
function locateDist(x0, z0, x1, z1) {
    const dx = (x1 - x0) | 0, dz = (z1 - z0) | 0, q = (Math.imul(dx, dx) + Math.imul(dz, dz)) | 0, f = Math.fround(Math.sqrt(Math.fround(q)));
    return Number.isNaN(f) ? 0 : Math.floor(f);
}
/** /locate biome from x, y, z: spiral ranges in parallel; the answer is the first hit along the spiral. more: {skip, onlyY}
 *  for the next patch (finder-job.js: columns in or next to visited patches don't count; one Y instead of the game's steps). */
function locateBiome(ids, x, y, z, token, onProgress, more = {}) {
    const total = spiralLength(Math.floor(LOCATE_BIOME.radius / LOCATE_BIOME.step)), bounds = [0, 1024, 4096];
    while (bounds.at(-1) < total) bounds.push(Math.min(total, bounds.at(-1) + 6144));
    const n = bounds.length - 1, res = new Array(n).fill(undefined), prefix = `bfind|${token}|`;
    return new Promise(resolve => {
        const settle = () => {
            if (token !== searchToken) { unwant(prefix); return resolve(null); }
            let doneTo = 0;
            for (let i = 0; i < n; i++) {
                if (res[i] === undefined) break;
                if (res[i]) { unwant(prefix); return resolve(res[i]); }
                doneTo = bounds[i + 1];
            }
            onProgress?.(doneTo / total);
            if (doneTo >= total) resolve(null);
        };
        for (let i = 0; i < n; i++) want(prefix + i, SEARCH_PRI + i, {op: 'biome', ids, x, y, z, i0: bounds[i], i1: bounds[i + 1], ...more}, d => { res[i] = d.hit ?? null; settle(); });
    });
}
/** A trail entry for a new hit: its patch and middle (a few ms of one worker's time: the jump waits for it). */
async function patchEntry(b, hit) { const pt = await patchOf(b, hit, layerY()); return {hit, mid: pt?.mid ?? {x: hit.x, y: hit.y, z: hit.z}, cells: pt?.cells ?? null}; }
/** The patch around a biome hit (finder-job.js 'patch': its 32-block cells at the layer's Y or the search's Ys, and its middle).
 *  Resolves to {cells, mid}, or null if the world changed meanwhile or the workers failed (then the hit stands in for both). */
function patchOf(b, hit, onlyY) {
    return new Promise(res => {
        const key = `patch|${b}|${hit.x}|${hit.y}|${hit.z}|${onlyY}`;
        let done = false;
        want(key, SEARCH_PRI - 1, {op: 'patch', ids: [b], x: hit.x, y: hit.y, z: hit.z, onlyY}, d => { done = true; res(d?.cells ? d : null); });
        const poll = setInterval(() => { if (done) clearInterval(poll); else if (!F.wants.has(key)) { clearInterval(poll); res(null); } }, 200);
    });
}

// ---- formatting, clipboard ------------------------------------------------------------------------------------------------------
const nf = new Intl.NumberFormat('en');
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Bearing from (x, z) to (tx, tz): degrees clockwise from north (−Z), and the 8-point compass word. */
function bearing(x, z, tx, tz) { const a = (Math.atan2(tx - x, -(tz - z)) * 180 / Math.PI + 360) % 360; return {deg: a, word: COMPASS[Math.round(a / 45) % 8]}; }
const arrow = deg => `<svg class="fl-arrow" viewBox="0 0 12 12" aria-hidden="true" style="transform: rotate(${deg.toFixed(0)}deg)"><path d="M6 1 L10 10 L6 8 L2 10 Z" fill="currentColor"/></svg>`;
async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); ui()?.say(`Copied ${what}: ${text}`); }
    catch { const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy'); ui()?.say(`Copied ${what}: ${text}`); } catch { ui()?.say(text); } t.remove(); }
}
const origin = () => { const a = app(), p = a.fly ?? a.cam; return {x: Math.round(p.x), z: Math.round(p.z), y: Math.round(a.fly ? a.fly.y : Math.max(63, a.ground))}; };
function go(x, z, dist) {
    const a = app(); if (!a) return;
    a.goto(x, z);
    if (dist && !a.fly && a.cam.dist > dist) a.cam.dist = dist;
    if (document.documentElement.classList.contains('narrow')) ui()?.setPanel(false);
}
// the row buttons' arrows: bold chevrons, next and previous
const chevron = d => `<svg class="fl-btn-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ARROW_GO = chevron('M6 3.5 10.5 8 6 12.5'), ARROW_BACK = chevron('M10 3.5 5.5 8 10 12.5');
// the first jump, before a structure type has a trail to step through: a map pin
const TARGET = `<svg class="fl-btn-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14.6s-4.8-4.6-4.8-8.3a4.8 4.8 0 0 1 9.6 0c0 3.7-4.8 8.3-4.8 8.3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="8" cy="6.3" r="1.7" fill="currentColor"/></svg>`;
function goStructure(st, s) { const [x, z] = mid(st); go(x, z, s.under ? 1400 : 700); }
const iconFor = (name, color) => ui()?.iconFor?.(name, color) ?? '';

// ---- the Structures section ---------------------------------------------------------------------------------------------------
let flash = null;      // {x, z, color, t0}: the structure just jumped to, ringed on the map for a moment
// the structure in focus (just found, or picked on the map): its outline on the map and in 3D / fly (boxes3D)
let focus = null;      // {st, s, t0}
const flashAt = (st, color, s = structById.get(st.id)?.set ?? setById.get(st.set)) => {
    flash = {st, color, t0: performance.now()};
    if (s) focus = {st, s, t0: performance.now()};
};
let drawn = [], drawnDpr = 1;        // the markers on the map last frame: {x, y (device px), st, s} — for picking one with a tap
let selected = null;   // the set whose results are open
let results = [];      // the open set's nearest starts, drawn numbered on the map
let resultsDrawn = [];   // their pins last frame: {x, y (device px), i} — a tap on one zooms to it and selects it in the list
// → on a row steps to the nearest structure not yet visited, and ← back: one trail per seed, dimension, set and variant filter
const trails = new Map();   // key → {list: [start], at: index of the one shown}
const trailOf = s => { const a = app(), k = `${a?.seed}|${a?.dimension}|${s.key}|${filterOf(s)}`; if (!trails.has(k)) trails.set(k, {list: [], at: -1}); return trails.get(k); };
const sameStart = (a, b) => a.cx === b.cx && a.cz === b.cz && a.id === b.id;
const structUI = {
    root: null,
    mount() {
        const root = this.root = $('finderStructs'); if (!root) return;
        root.innerHTML = `
            <div class="field"><input id="flStructQ" type="search" spellcheck="false" placeholder="Filter structures…" aria-label="Filter structures"></div>
            <div class="fl-panel" id="flStructPanel" hidden></div>
            <ul class="list fl-sets" id="flSets" aria-label="Structures"></ul>
            <p class="note" id="flStructNote"></p>
            <div class="fl-finds" id="flFinds"></div>`;
        $('flStructQ').addEventListener('input', () => this.list());
        findsUI.render();
        this.list();
    },
    refresh() { this.list(); if (selected) this.open(selected); },
    list() {
        if (!this.root) return;
        useDim();
        const a = app(), q = $('flStructQ').value.trim().toLowerCase(), exact = !!a?.exact;
        const ul = $('flSets'), note = $('flStructNote');
        if (!exact) {   // the approximate world: its own structure list and nearest-structure jump (main.js)
            const list = a?.structureList?.() ?? [];
            ul.replaceChildren(...list.filter(s => !q || String(s.label).toLowerCase().includes(q)).map(s => {
                const li = document.createElement('li');
                li.innerHTML = `<img alt="" class="icon"><span class="name">${esc(String(s.label).replace(/_/g, ' '))}</span><button class="btn ghost square go" type="button" aria-label="Go to the nearest" data-tip="Go to the nearest">${TARGET}</button>`;
                li.querySelector('img').src = iconFor('', s.color);
                li.querySelector('.go').onclick = async () => { const f = await a.locate(s.id); ui()?.say(f ? `${s.label} at ${Math.round(f.x)}, ${Math.round(f.z)}` : `No ${s.label} found nearby.`); };
                return li;
            }));
            $('flStructPanel').hidden = true;
            note.textContent = list.length ? 'Approximate placement (stand-in generator). Load the game data (Minecraft 26.3) for exact structures, /locate and biomes.' : 'Structures appear once the world has loaded.';
            return;
        }
        note.textContent = 'Exact placement for this seed: the game\'s structure sets, biome checks included. Checked against the official server.';
        const H = hidden();
        ul.replaceChildren(...SETS.filter(s => !q || s.label.toLowerCase().includes(q) || s.structures.some(t => t.label.toLowerCase().includes(q))).map(s => {
            const li = document.createElement('li'), f = filterOf(s), fl = f === 'any' ? '' : (structById.get(f)?.label || EXTRA[s.key]?.find(e => e.key === f)?.label || '');
            li.className = 'fl-set' + (selected === s ? ' on' : '');
            li.innerHTML = `<label class="check"><input type="checkbox"${H.has(uidOf(s)) ? '' : ' checked'} aria-label="Show ${esc(s.label)} on the map"><span class="box" aria-hidden="true"></span></label>
                <img alt="" class="icon"><button class="fl-name" type="button" aria-expanded="${selected === s}" data-tip="${esc(s.label)}${s.under ? '\nUnderground' : ''}\nShow the nearest, /locate and variants">${esc(s.label)}${fl ? `<span class="fl-tag">${esc(fl)}</span>` : ''}</button>
                <span class="dot${s.under ? ' under' : ''}" aria-hidden="true"></span>
                ${trailOf(s).list.length ? `<button class="btn ghost square back" type="button" aria-label="Previous ${esc(s.label)}" data-tip="Previous"${trailOf(s).at > 0 ? '' : ' disabled'}>${ARROW_BACK}</button>
                <button class="btn ghost square go" type="button" aria-label="Next nearest ${esc(s.label)}" data-tip="Next nearest">${ARROW_GO}</button>`
                : `<button class="btn ghost square go" type="button" aria-label="Go to the nearest ${esc(s.label)}" data-tip="Go to the nearest">${TARGET}</button>`}`;
            li.querySelector('img').src = iconFor(s.icon, s.color);
            li.style.setProperty('--dot', s.color);
            li.querySelector('input').addEventListener('change', e => {
                const h = hidden(); if (e.target.checked) h.delete(uidOf(s)); else h.add(uidOf(s));
                store.set('seedx-hidden', JSON.stringify([...h]));
            });
            li.querySelector('.fl-name').addEventListener('click', () => { if (selected === s) this.close(); else this.open(s); });
            li.querySelector('.go').addEventListener('click', e => this.goNearest(s, e.currentTarget));
            li.querySelector('.back')?.addEventListener('click', () => this.goBack(s));
            return li;
        }));
    },
    close() { selected = null; results = []; focus = null; searchToken++; $('flStructPanel').hidden = true; this.list(); },
    /** One structure, picked on the map: what it is, where, how far, and a /tp to copy; outlined on the map and in 3D. */
    showOne(s, st) {
        selected = null; results = []; searchToken++;
        focus = {st, s, t0: performance.now()};
        this.list();
        const p = $('flStructPanel'), o = origin(), b = bearing(o.x, o.z, st.lx, st.lz), dist = Math.round(Math.hypot(st.lx - o.x, st.lz - o.z));
        const y = st.y ?? '~', tp = `/tp @s ${st.lx} ~ ${st.lz}`, dim = app()?.dimension ?? 'overworld';
        const tpIn = dim === 'overworld' ? tp : `/execute in minecraft:${dim === 'nether' ? 'the_nether' : 'the_end'} run tp @s ${st.lx} ~ ${st.lz}`;
        p.hidden = false;
        p.innerHTML = `
            <div class="fl-head"><img alt="" class="icon" src="${iconFor(s.icon, s.color)}"><b>${esc(label(st))}</b><span class="grow"></span>
              <button class="btn ghost square" type="button" data-act="close" aria-label="Close" data-tip="Close">×</button></div>
            <dl class="fl-facts">
              <dt>Type</dt><dd>${esc(s.label)}${st.id !== s.structures[0]?.id || s.structures.length > 1 ? ` · ${esc(st.id.replace('minecraft:', ''))}` : ''}</dd>
              <dt>Position</dt><dd>X ${nf.format(st.lx)} · Y ${y} · Z ${nf.format(st.lz)}</dd>
              <dt>Distance</dt><dd>${arrow(b.deg)}${nf.format(dist)} blocks ${b.word} <span class="muted">from X ${o.x}, Z ${o.z}</span></dd>
              <dt>/locate</dt><dd>[${st.lx}, ~, ${st.lz}] <span class="muted">(the chunk corner the game reports)</span></dd>
              <dd class="fl-more" data-part="more"></dd>
            </dl>
            <div class="row"><button class="btn" type="button" data-act="go">Go there</button>
              <button class="btn" type="button" data-act="tp" data-tip="Copy: ${esc(tpIn)}">Copy /tp</button>
              <button class="btn ghost square fl-copy" type="button" data-act="xyz" aria-label="Copy coordinates" data-tip="Copy coordinates">⧉</button></div>`;
        p.querySelector('[data-act=close]').onclick = () => this.close();
        p.querySelector('[data-act=go]').onclick = () => { goStructure(st, s); flashAt(st, s.color, s); };
        p.querySelector('[data-act=tp]').onclick = () => copy(tpIn, 'command');
        p.querySelector('[data-act=xyz]').onclick = () => copy(`${st.lx} ${y} ${st.lz}`, 'coordinates');
        const more = p.querySelector('[data-part=more]'), token = searchToken;
        detailOf(st, SEARCH_PRI, d => {
            if (token !== searchToken || !d) return;
            const bits = [`${d.pieces} piece${d.pieces === 1 ? '' : 's'}`, `${d.bb[3] - d.bb[0] + 1} × ${d.bb[5] - d.bb[2] + 1} blocks, Y ${d.bb[1]} to ${d.bb[4]}`];
            if (d.portal) bits.push(`portal room at ${d.portal.join(', ')}`);
            if (s.key === 'end_cities') bits.push(d.ship ? 'has a ship (elytra)' : 'no ship');
            more.textContent = bits.join(' · ');
        });
        ui()?.showSection?.('structs');   // the panel sits above the list: in view with the section's top (phones: the sheet)
    },
    /** → on a row: forward along the trail if ← went back, otherwise the nearest one not yet visited (fast, one worker job).
     *  A spinner while it searches; click again to cancel. */
    async goNearest(s, btn) {
        if (btn.classList.contains('busy')) { searchToken++; return; }   // the second click cancels
        const h = trailOf(s);
        if (h.at < h.list.length - 1) { this.step(s, h, h.at + 1); return; }
        btn.classList.add('busy'); btn.innerHTML = '<span class="fl-spin" aria-hidden="true"></span>'; btn.setAttribute('aria-label', 'Searching… click to cancel'); btn.dataset.tip = 'Searching… click to cancel';
        const token = ++searchToken, o = origin();
        try {
            const r = await nearestFast(s, o.x, o.z, h.list.length + 1, token);   // one more than visited: at least one is new
            if (!r) return;
            const st = r.starts.find(v => !h.list.some(w => sameStart(v, w)));
            if (!st) { ui()?.say(`No ${h.list.length ? 'other ' : ''}${s.label} within ${nf.format(Math.round(r.reach))} blocks.`, 'warn'); return; }
            h.list.push(st); h.at = h.list.length - 1;
            goStructure(st, s);
            flashAt(st, s.color);
            ui()?.say(`${label(st)} at ${st.lx}, ${st.lz} · ${nf.format(Math.round(st.d))} blocks ${bearing(o.x, o.z, st.lx, st.lz).word}${h.at ? ` · ${h.at + 1} visited` : ''}`);
        } finally { btn.classList.remove('busy'); this.list(); }
    },
    /** ← on a row: the previous structure on its trail. */
    goBack(s) { const h = trailOf(s); if (h.at > 0) this.step(s, h, h.at - 1); },
    step(s, h, i) {
        searchToken++;
        h.at = i;
        const st = h.list[i];
        goStructure(st, s);
        flashAt(st, s.color);
        ui()?.say(`${label(st)} at ${st.lx}, ${st.lz} · ${i + 1} of ${h.list.length} visited`);
        this.list();
    },
    /** One of the open results, from its row or its numbered pin on the map: go there (as close as → goes, which keeps the
     *  2D map), outline it, and mark its row. */
    pickResult(i) {
        const st = results[i], s = selected; if (!st || !s) return;
        goStructure(st, s);
        flashAt(st, s.color, s);
        const rows = this.root?.querySelectorAll('.fl-results > li') ?? [];
        rows.forEach((li, k) => li.classList.toggle('on', k === i));
        rows[i]?.scrollIntoView({block: 'nearest'});
    },
    /** The results panel for one set: variant filter, the game's /locate answer, the nearest N. */
    async open(s, o = origin(), N = 10) {
        selected = s; this.list();
        const p = $('flStructPanel'); p.hidden = false;
        const f = filterOf(s), variants = [...(s.structures.length > 1 ? s.structures : []), ...(EXTRA[s.key] ?? [])];
        p.innerHTML = `
            <div class="fl-head"><img alt="" class="icon" src="${iconFor(s.icon, s.color)}"><b>${esc(s.label)}</b><span class="grow"></span>
              <button class="btn ghost square" type="button" data-act="refresh" aria-label="Search again from the view's centre" data-tip="Search again from here">↻</button>
              <button class="btn ghost square" type="button" data-act="close" aria-label="Close" data-tip="Close">×</button></div>
            ${variants.length ? `<label class="sel"><span>Type</span><select data-act="filter"><option value="any">Any</option>${variants.map(v => `<option value="${esc(v.id ?? v.key)}"${(v.id ?? v.key) === f ? ' selected' : ''}>${esc(v.label || ({'minecraft:mineshaft': 'Normal', 'minecraft:ruined_portal': 'Standard'})[v.id] || v.id)}</option>`).join('')}</select></label>` : ''}
            <p class="note">From X ${o.x}, Z ${o.z}${s.type === 'concentric_rings' ? ' · all 128 strongholds of this seed' : ''}</p>
            <div class="fl-locate" data-part="locate"><span class="fl-k">/locate</span><span class="fl-v muted">…</span></div>
            <ol class="fl-results" data-part="list"></ol>
            <div class="fl-status note" data-part="status"><span class="fl-bar"><span></span></span><span class="fl-st">Searching…</span></div>
            <button class="btn wide" type="button" data-act="more" hidden>Show 10 more</button>`;
        p.querySelector('[data-act=close]').onclick = () => this.close();
        p.querySelector('[data-act=refresh]').onclick = () => this.open(s, origin(), N);
        p.querySelector('[data-act=more]').onclick = () => this.open(s, o, N + 10);
        p.querySelector('[data-act=filter]')?.addEventListener('change', e => {
            filters[s.key] = e.target.value; store.set('seedx-finder-filter', JSON.stringify(filters)); this.open(s, o, N);
        });
        const token = ++searchToken, status = p.querySelector('[data-part=status]'), bar = status.querySelector('.fl-bar > span'), stt = status.querySelector('.fl-st');
        // the game's own answer, when the filter is something /locate can ask for
        const arg = locateArg(s), loc = p.querySelector('[data-part=locate] .fl-v');
        if (!arg) loc.textContent = 'not a /locate option (a variant only the pieces show)';
        else gameLocate(s, arg.startsWith('#') ? new Set(s.structures.map(t => t.id)) : new Set([arg]), o.x, o.y, o.z, token).then(r => {
            if (token !== searchToken) return;
            if (!r) { loc.textContent = `${arg}: none within 100 grid cells`; return; }
            const cmd = `/tp @s ${r.start.lx} ~ ${r.start.lz}`;
            loc.innerHTML = `<button class="fl-link" type="button" data-tip="Go there">[${r.start.lx}, ~, ${r.start.lz}]</button> ${nf.format(r.dist)} blocks
                <button class="btn ghost square fl-copy" type="button" aria-label="Copy the /locate command" data-tip="Copy: /locate structure ${esc(arg)}">⧉</button>`;
            loc.classList.remove('muted');
            loc.title = `What /locate structure ${arg} answers from here in the game (the chunk corner it reports; ${cmd})`;
            loc.querySelector('.fl-link').onclick = () => go(r.start.x, r.start.z, s.under ? 1400 : 700);
            loc.querySelector('.fl-copy').onclick = () => copy(`/locate structure ${arg}`, 'command');
        });
        bar.parentElement.classList.add('indet');
        const nr = await nearestFast(s, o.x, o.z, N, token);
        if (token !== searchToken || !nr) return;
        const r = nr.starts;
        results = r;
        status.hidden = true;
        const ol = p.querySelector('[data-part=list]');
        if (!r.length) { ol.innerHTML = `<li class="note">None within ${nf.format(Math.round(nr.reach))} blocks.</li>`; return; }
        ol.replaceChildren(...r.map((st, i) => {
            const b = bearing(o.x, o.z, st.lx, st.lz), li = document.createElement('li'), tp = `/tp @s ${st.lx} ~ ${st.lz}`;
            li.innerHTML = `<button class="fl-go" type="button" data-tip="Go there"><span class="fl-n">${i + 1}</span><span class="fl-main"><span class="fl-name2">${esc(label(st))}</span>
                <span class="fl-dist">${arrow(b.deg)}${nf.format(Math.round(st.d))} ${b.word}<span class="fl-sub">· ${st.lx}, ${st.lz}${s.under && s.key !== 'strongholds' ? ` · Y ${st.y}` : ''}</span></span></span></button>
                <button class="btn ghost square fl-copy" type="button" data-copy="xyz" aria-label="Copy coordinates" data-tip="Copy coordinates">⧉</button>
                <button class="btn ghost square fl-copy" type="button" data-copy="tp" aria-label="Copy a /tp command" data-tip="Copy: ${esc(tp)}">tp</button>`;
            li.querySelector('.fl-go').onclick = () => this.pickResult(i);
            li.querySelector('[data-copy=xyz]').onclick = () => copy(`${st.lx} ${st.y} ${st.lz}`, 'coordinates');
            li.querySelector('[data-copy=tp]').onclick = () => copy(tp, 'command');
            if (s.key === 'strongholds' && i < 10) detailOf(st, SEARCH_PRI + 50, d => {   // the portal room, from the pieces
                if (!d?.portal || token !== searchToken) return;
                const sub = li.querySelector('.fl-sub'); sub.textContent += ` · portal ${d.portal.join(', ')}`; li.querySelector('.fl-go').dataset.tip = `Go there
Portal room at ${d.portal.join(', ')}`;
                li.querySelector('[data-copy=xyz]').onclick = () => copy(d.portal.join(' '), 'portal room coordinates');
                li.querySelector('[data-copy=xyz]').dataset.tip = 'Copy the portal room\'s coordinates';
            });
            return li;
        }));
        p.querySelector('[data-act=more]').hidden = r.length < N;
    },
};

// ---- the Biomes section -------------------------------------------------------------------------------------------------------
// the biomes each dimension's generator places (the list shows the current dimension's)
const DIM_BIOMES = {nether: new Set(['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas'].map(n => 'minecraft:' + n)),
    end: new Set(['the_end', 'end_highlands', 'end_midlands', 'small_end_islands', 'end_barrens'].map(n => 'minecraft:' + n))};
const NOT_OVERWORLD = new Set([...DIM_BIOMES.nether, ...DIM_BIOMES.end, 'minecraft:the_void']);
const CAVE = new Set(['minecraft:lush_caves', 'minecraft:dripstone_caves', 'minecraft:deep_dark', 'minecraft:sulfur_caves']);
const LAYER_Y = {'minecraft:deep_dark': -40};
let biome = null, biomeLayer = 'surface', biomeOn = true, biomeHit = null, coverage = null;
// › on the open biome's row steps to the next nearest separate patch not yet visited, and ‹ back: one trail per seed,
// dimension, biome and layer. Each hit keeps its patch (patchOf, filled in the workers) so the next search steps around it, and
// the patch's middle, where the map's marker and the jumps go (the /locate answer still shows the game's own point).
const biomeTrails = new Map();   // key → {list: [{hit, mid: {x, y, z}, cells: Float64Array | null}], at}
const biomeTrailOf = b => { const a = app(), k = `${a?.seed}|${a?.dimension}|${b}|${biomeLayer}`; if (!biomeTrails.has(k)) biomeTrails.set(k, {list: [], at: -1}); return biomeTrails.get(k); };
const layerY = () => biomeLayer === 'surface' ? undefined : Number(biomeLayer);   // the Y a trail searches at (surface: the game's Ys)
const PATCH_STEP = 32, cellOf = (x, z) => (Math.floor(x / PATCH_STEP) + 2 ** 20) * 2 ** 21 + Math.floor(z / PATCH_STEP) + 2 ** 20;   // finder-job.js patchKey
/** Which visited patch (index on the trail) a hit is in or next to, or -1. */
function patchIndex(h, hit) {
    const c = cellOf(hit.x, hit.z);
    for (let j = 0; j < h.list.length; j++) {
        const e = h.list[j];
        if (e.hit.x === hit.x && e.hit.z === hit.z) return j;
        const set = e.set ??= new Set(e.cells ?? [cellOf(e.hit.x, e.hit.z)]);
        for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) if (set.has(c + i * 2 ** 21 + k)) return j;
    }
    return -1;
}
const swatch = b => { const c = BIOME_COLORS[b]; return `rgb(${c[0]},${c[1]},${c[2]})`; };
const biomeUI = {
    root: null,
    mount() {
        const root = this.root = $('finderBiomes'); if (!root) return;
        root.innerHTML = `
            <div class="field"><input id="flBiomeQ" type="search" spellcheck="false" placeholder="Find a biome…" aria-label="Find a biome"></div>
            <ul class="list fl-biomes" id="flBiomes" aria-label="Biomes"></ul>
            <div class="fl-panel" id="flBiomePanel" hidden></div>
            <p class="note" id="flBiomeNote"></p>`;
        $('flBiomeQ').addEventListener('input', () => this.list());
        this.list();
    },
    refresh() { this.list(); if (biome !== null) this.open(biome); },
    list() {
        if (!this.root) return;
        const q = $('flBiomeQ').value.trim().toLowerCase(), exact = !!app()?.exact;
        $('flBiomeNote').textContent = exact ? '' : 'The biome finder needs the game data (Minecraft 26.3).';
        const dim = app()?.dimension ?? 'overworld', inDim = n => (DIM_BIOMES[dim] ? DIM_BIOMES[dim].has(n) : !NOT_OVERWORLD.has(n));
        const ids = VBIOMES.map((n, i) => i).filter(i => inDim(VBIOMES[i])).filter(i => !q || biomeLabel(VBIOMES[i]).toLowerCase().includes(q) || VBIOMES[i].includes(q))
            .sort((a, b) => biomeLabel(VBIOMES[a]).localeCompare(biomeLabel(VBIOMES[b])));
        $('flBiomes').replaceChildren(...(exact ? ids : []).map(b => {
            const li = document.createElement('li');
            li.className = 'fl-biome' + (biome === b ? ' on' : '');
            const lb = esc(biomeLabel(VBIOMES[b])), h = biome === b ? biomeTrailOf(b) : null;   // the open biome's trail: ‹ ›
            li.innerHTML = `<button type="button" class="fl-bname" aria-pressed="${biome === b}"><span class="fl-sw" style="background:${swatch(b)}"></span>${lb}${CAVE.has(VBIOMES[b]) ? '<span class="fl-tag">cave</span>' : ''}</button>
                ${h?.list.length ? `<button class="btn ghost square back" type="button" aria-label="Previous ${lb} patch" data-tip="Previous patch"${h.at > 0 ? '' : ' disabled'}>${ARROW_BACK}</button>
                <button class="btn ghost square go" type="button" aria-label="Next nearest ${lb} patch" data-tip="Next nearest patch">${ARROW_GO}</button>`
                : `<button class="btn ghost square go" type="button" aria-label="Go to the nearest ${lb}" data-tip="Go to the nearest (/locate)">${TARGET}</button>`}`;
            li.querySelector('.fl-bname').onclick = () => { if (biome === b) this.close(); else this.open(b); };
            li.querySelector('.go').addEventListener('click', e => h?.list.length ? this.goNext(b, e.currentTarget) : this.open(b));
            li.querySelector('.back')?.addEventListener('click', () => this.goBack(b));
            return li;
        }));
    },
    close() { biome = null; biomeHit = null; searchToken++; F.masks.clear(); $('flBiomePanel').hidden = true; this.list(); },
    open(b, o = origin()) {
        if (biome !== b) { biomeLayer = CAVE.has(VBIOMES[b]) ? String(LAYER_Y[VBIOMES[b]] ?? 0) : 'surface'; F.masks.clear(); }
        biome = b; biomeHit = null; this.list();
        const p = $('flBiomePanel'), name = VBIOMES[b]; p.hidden = false;
        const ys = ['surface', '128', '64', '0', '-40'];
        p.innerHTML = `
            <div class="fl-head"><span class="fl-sw big" style="background:${swatch(b)}"></span><b>${esc(biomeLabel(name))}</b><span class="grow"></span>
              <button class="btn ghost square" type="button" data-act="refresh" aria-label="Search again from the view's centre" data-tip="Search again from here">↻</button>
              <button class="btn ghost square" type="button" data-act="close" aria-label="Close" data-tip="Close">×</button></div>
            <label class="check"><input type="checkbox" data-act="hl"${biomeOn ? ' checked' : ''}><span class="box" aria-hidden="true"></span><span class="txt">Highlight on the map</span></label>
            <label class="sel"><span>Layer</span><select data-act="layer">${ys.map(y => `<option value="${y}"${y === biomeLayer ? ' selected' : ''}>${y === 'surface' ? 'Surface (as the map)' : 'Y ' + y}</option>`).join('')}</select></label>
            <p class="note" data-part="cov"></p>
            <div class="fl-locate"><span class="fl-k">/locate</span><span class="fl-v muted" data-part="res">…</span></div>
            <div class="fl-status note" data-part="status"><span class="fl-bar"><span></span></span><span class="fl-st">Searching…</span><button class="btn ghost" type="button" data-act="cancel">Cancel</button></div>
            <p class="note">From X ${o.x}, Y ${o.y}, Z ${o.z}: the game's search (every 32 blocks out to 6400, every 64 blocks up and down).</p>`;
        p.querySelector('[data-act=close]').onclick = () => this.close();
        p.querySelector('[data-act=refresh]').onclick = () => this.open(b, origin());
        p.querySelector('[data-act=hl]').onchange = e => { biomeOn = e.target.checked; };
        p.querySelector('[data-act=layer]').onchange = e => { biomeLayer = e.target.value; F.masks.clear(); this.list(); };   // the layer's own trail
        const token = ++searchToken, status = p.querySelector('[data-part=status]'), bar = status.querySelector('.fl-bar > span'), res = p.querySelector('[data-part=res]');
        p.querySelector('[data-act=cancel]').onclick = () => { searchToken++; status.hidden = true; res.textContent = 'cancelled'; };
        locateBiome([b], o.x, o.y, o.z, token, f => { bar.style.width = (100 * f).toFixed(0) + '%'; }).then(async hit => {
            if (token !== searchToken) return;
            status.hidden = true;
            if (!hit) { res.textContent = `none within 6400 blocks`; return; }
            // the first find starts the trail (or, searched again from somewhere else, joins it where its patch already is)
            const h = biomeTrailOf(b), j = patchIndex(h, hit), e = j >= 0 ? h.list[j] : await patchEntry(b, hit);
            if (token !== searchToken) return;
            if (j >= 0) h.at = j; else { h.list.push(e); h.at = h.list.length - 1; }
            const mid = biomeHit = e.mid;   // the marker and the jumps: the patch's middle
            const d = locateBiomeDist(hit.x, hit.y, hit.z, o.x, o.y, o.z), bw = bearing(o.x, o.z, hit.x, hit.z);
            res.classList.remove('muted');
            res.innerHTML = `<button class="fl-link" type="button" data-tip="Go there">[${hit.x}, ${hit.y}, ${hit.z}]</button> ${nf.format(d)} blocks ${arrow(bw.deg)}<span class="muted">${bw.word}</span>
                <button class="btn ghost square fl-copy" type="button" aria-label="Copy a /tp command" data-tip="Copy: /tp @s ${hit.x} ${hit.y} ${hit.z}">tp</button>`;
            res.title = `What /locate biome ${name} answers from here in the game`;
            res.querySelector('.fl-link').dataset.tip = `Go to the middle of this patch (${mid.x}, ${mid.z})`;
            res.querySelector('.fl-link').onclick = () => go(mid.x, mid.z);
            res.querySelector('.fl-copy').onclick = () => copy(`/tp @s ${hit.x} ${hit.y} ${hit.z}`, 'command');
            go(mid.x, mid.z);
            ui()?.say(`${biomeLabel(name)} at ${mid.x}, ${mid.y}, ${mid.z} · /locate answers ${hit.x}, ${hit.y}, ${hit.z} (${nf.format(d)} blocks)`);
            this.list();
        });
    },
    /** › on the open biome's row: forward along the trail if ‹ went back, otherwise the nearest patch not yet visited, from the
     *  view's centre: the /locate spiral again (only the layer's Y when it is one), stepping around every visited patch (its
     *  cells and the cells next to them). A spinner while it searches; click again to cancel. */
    async goNext(b, btn) {
        if (btn.classList.contains('busy')) { searchToken++; return; }   // the second click cancels
        const h = biomeTrailOf(b), name = biomeLabel(VBIOMES[b]);
        if (h.at < h.list.length - 1) { this.step(b, h, h.at + 1); return; }
        btn.classList.add('busy'); btn.innerHTML = '<span class="fl-spin" aria-hidden="true"></span>'; btn.setAttribute('aria-label', 'Searching… click to cancel'); btn.dataset.tip = 'Searching… click to cancel';
        const token = ++searchToken, o = origin(), onlyY = layerY();
        try {
            const skip = [];
            for (const e of h.list) { if (e.cells) for (const c of e.cells) skip.push(c); else skip.push(cellOf(e.hit.x, e.hit.z)); }
            const hit = await locateBiome([b], o.x, onlyY ?? o.y, o.z, token, null, {skip: Float64Array.from(skip), onlyY});
            if (token !== searchToken) return;
            if (!hit) { ui()?.say(`No other ${name} patch within 6400 blocks${onlyY === undefined ? '' : ` at Y ${onlyY}`}.`, 'warn'); return; }
            const e = await patchEntry(b, hit), mid = e.mid;
            if (token !== searchToken) return;
            h.list.push(e); h.at = h.list.length - 1;
            biomeHit = mid;
            go(mid.x, mid.z);
            const d = Math.round(Math.hypot(mid.x - o.x, mid.z - o.z));
            ui()?.say(`${name} at ${mid.x}, ${mid.y}, ${mid.z} · ${nf.format(d)} blocks ${bearing(o.x, o.z, mid.x, mid.z).word} · ${h.at + 1} visited`);
        } finally { btn.classList.remove('busy'); this.list(); }
    },
    /** ‹ on the open biome's row: the previous patch on its trail. */
    goBack(b) { const h = biomeTrailOf(b); if (h.at > 0) this.step(b, h, h.at - 1); },
    step(b, h, i) {
        searchToken++;
        h.at = i;
        const mid = biomeHit = h.list[i].mid;
        go(mid.x, mid.z);
        ui()?.say(`${biomeLabel(VBIOMES[b])} at ${mid.x}, ${mid.y}, ${mid.z} · ${i + 1} of ${h.list.length} visited`);
        this.list();
    },
};

// ---- map drawing --------------------------------------------------------------------------------------------------------------
const DIM = [6, 8, 11], VEIL_ALPHA = 0.8;   // the highlight's veil over other biomes (drawn opaque into one layer, then blended once: no seams)
/** A 64x64 (S×S) veil canvas for one tile's biome ids: transparent where the biome is, dark elsewhere. */
function maskFor(key, ids, S, b, tint = false) {
    let m = F.masks.get(key);
    if (m) return m;
    m = new OffscreenCanvas(S, S);
    const x = m.getContext('2d'), img = x.createImageData(S, S), d = img.data, c = BIOME_COLORS[b].map(v => v * 0.6 + 255 * 0.4);
    for (let i = 0; i < S * S; i++) {
        if (ids[i] !== b) { d[i * 4] = DIM[0]; d[i * 4 + 1] = DIM[1]; d[i * 4 + 2] = DIM[2]; d[i * 4 + 3] = 255; }
        else if (tint) { d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 150; }   // a Y layer below the surface: the biome's colour
    }
    x.putImageData(img, 0, 0);
    if (F.masks.size > 2500) F.masks.delete(F.masks.keys().next().value);
    F.masks.set(key, m);
    return m;
}
let veil = null;
function drawHighlight(main, v) {
    if (biome === null || !biomeOn) return;
    const W = main.canvas.width, H = main.canvas.height;
    if (!veil || veil.width !== W || veil.height !== H) veil = new OffscreenCanvas(W, H);
    const ctx = veil.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.setTransform(main.getTransform()); ctx.imageSmoothingEnabled = false;
    drawVeil(ctx, v);
    main.save(); main.setTransform(1, 0, 0, 1, 0, 0); main.globalAlpha = VEIL_ALPHA; main.drawImage(veil, 0, 0); main.restore();
}
function drawVeil(ctx, v) {
    const {cam, MAP_TILE: S, bpp, span} = v, pad = 0.6 / v.z;
    let hit = 0, all = 0;
    if (biomeLayer === 'surface') {   // the map's own biome ids (main.js mapInfo): no extra sampling
        for (const [tx, tz] of v.tiles) {
            const x = tx * span - cam.x, y = tz * span - cam.z;
            let drawn = false;
            for (let pb = bpp; pb <= v.MAX_BPP * 4 && !drawn; pb *= 2) {
                const pspan = S * pb, ptx = fdiv(tx * span, pspan), ptz = fdiv(tz * span, pspan), key = pb + ',' + ptx + ',' + ptz, info = v.mapInfo.get(key);
                if (!info) continue;
                const m = maskFor('s|' + key, info.ids, S, biome);
                if (pb === bpp) { ctx.drawImage(m, x, y, span + pad, span + pad); for (let i = 0; i < info.ids.length; i += 7) { all++; if (info.ids[i] === biome) hit++; } }
                else ctx.drawImage(m, (tx * span - ptx * pspan) / pb, (tz * span - ptz * pspan) / pb, span / pb, span / pb, x, y, span + pad, span + pad);
                drawn = true;
            }
            if (!drawn) { ctx.fillStyle = 'rgb(6,8,11)'; ctx.fillRect(x, y, span + pad, span + pad); }
        }
    } else {   // a Y level: the workers sample biome grids (point path, as /locate) — 32×32 per tile, at ≥ 4× the map's blocks per pixel
        const y = Number(biomeLayer), G = 32, gb = Math.max(16, bpp * 4), gspan = G * gb, R = Math.hypot(v.W, v.H) / 2 / v.zc;
        for (let tz = fdiv(cam.z - R, gspan); tz <= fdiv(cam.z + R, gspan); tz++) for (let tx = fdiv(cam.x - R, gspan); tx <= fdiv(cam.x + R, gspan); tx++) {
            const key = `grid|${y}|${gb}|${tx}|${tz}`, ids = F.grids.get(key), x = tx * gspan - cam.x, zz = tz * gspan - cam.z;
            if (!ids) {
                want(key, -0.95e7 + Math.hypot(x + gspan / 2, zz + gspan / 2) * v.zc, {op: 'grid', tx, tz, bpp: gb, S: G, y});
                // a coarser grid stands in while this one is made
                let done = false;
                for (let pb = gb * 2; pb <= gb * 16 && !done; pb *= 2) {
                    const ps = G * pb, ptx = fdiv(tx * gspan, ps), ptz = fdiv(tz * gspan, ps), pk = `grid|${y}|${pb}|${ptx}|${ptz}`, pid = F.grids.get(pk);
                    if (!pid) continue;
                    ctx.drawImage(maskFor('g|' + pk, pid, G, biome, true), (tx * gspan - ptx * ps) / pb, (tz * gspan - ptz * ps) / pb, gspan / pb, gspan / pb, x, zz, gspan + pad, gspan + pad);
                    done = true;
                }
                if (!done) { ctx.fillStyle = 'rgb(6,8,11)'; ctx.fillRect(x, zz, gspan + pad, gspan + pad); }
                continue;
            }
            ctx.drawImage(maskFor('g|' + key, ids, G, biome, true), x, zz, gspan + pad, gspan + pad);
            for (let i = 0; i < ids.length; i += 3) { all++; if (ids[i] === biome) hit++; }
        }
    }
    coverage = all ? hit / all : null;
}
function drawStructures(ctx, v) {
    const a = app(), layers = a.mapLayers, {cam, zc, dpr, c, s: sn, cxp, cyp, z} = v;
    const R = Math.hypot(v.W, v.H) / 2 / zc, W = ctx.canvas.width, H = ctx.canvas.height;
    const scr = (x, y) => { const dx = x - cam.x, dz = y - cam.z; return [cxp + (c * dx + sn * dz) * z, cyp + (-sn * dx + c * dz) * z]; };
    const inView = ([sx, sy], m = 20) => sx > -m && sy > -m && sx < W + m && sy < H + m;
    const labels = [], boxes = zc >= 0.3, pieces = zc >= 1.2, drawnNow = [];
    let detailBudget = 40;
    drawn = drawnNow; drawnDpr = dpr;
    // a structure's results open: the map dims so their numbered pins stand out, and other structures' icons step back
    if (results.length) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(6, 8, 11, 0.55)'; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    const under = biome !== null && biomeOn;   // under a biome highlight the icons step back
    if (layers.structures) for (const s of SETS) {
        if (layers.hidden.has(uidOf(s)) || typical(s) * zc < 64) continue;
        ctx.globalAlpha = under || (results.length && s !== selected) ? 0.45 : 1;
        let starts = [];
        if (s.type === 'concentric_rings') starts = ringsIn(s, cam.x - R, cam.z - R, cam.x + R, cam.z + R, ICON_PRI + 1000);
        else {
            const bs = blockSpan(s), n0x = fdiv(cam.x - R, bs), n1x = fdiv(cam.x + R, bs), n0z = fdiv(cam.z - R, bs), n1z = fdiv(cam.z + R, bs);
            if ((n1x - n0x + 1) * (n1z - n0z + 1) > 600) continue;
            for (let bz = n0z; bz <= n1z; bz++) for (let bx = n0x; bx <= n1x; bx++) {
                // after the coarse levels of the map, ahead of the detailed one (main.js: -3e7 / -2e7 / -1e7 + distance): a
                // view's icons are a second or two of the workers' time
                const l = cellsBlock(s, bx, bz, ICON_PRI + Math.hypot((bx + 0.5) * bs - cam.x, (bz + 0.5) * bs - cam.z) * zc);
                if (l) for (const st of l) starts.push(st);
            }
        }
        for (const st of starts) {
            if (!matches(s, st)) continue;
            const p = scr(...mid(st));
            if (!inView(p, boxes ? 400 * dpr : 20)) continue;
            if (boxes && layers.outlines !== false && detailBudget > 0) {
                const d = detailOf(st, -0.9e7 + Math.hypot(p[0] - W / 2, p[1] - H / 2) / dpr);
                if (d === undefined) detailBudget--;
                else if (d) drawBox(ctx, scr, d, s.color, dpr, pieces);
            }
            if (!inView(p)) continue;
            marker(ctx, p, s, dpr, st);
            drawnNow.push({x: p[0], y: p[1], st, s});
            if (zc > 0.25 && layers.labels) labels.push([label(st), p[0], p[1]]);
        }
    }
    ctx.globalAlpha = 1;
    // the open results: numbered pins (drawn even when that set's icons are hidden)
    resultsDrawn = [];
    results.forEach((st, i) => {
        const p = scr(...mid(st)); if (!inView(p)) return;
        resultsDrawn.push({x: p[0], y: p[1], i});
        ctx.beginPath(); ctx.arc(p[0], p[1], 9 * dpr, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.lineWidth = 2 * dpr; ctx.strokeStyle = selected?.color ?? '#11161b'; ctx.stroke();
        ctx.fillStyle = '#11161b'; ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), p[0], p[1] + 0.5 * dpr); ctx.textAlign = 'start';
    });
    if (focus) {   // the structure in focus: its outline (any zoom), a ring round its marker
        const d = detailOf(focus.st, SEARCH_PRI + 10), p = scr(...mid(focus.st));
        if (d && layers.outlines !== false) drawBox(ctx, scr, d, focus.s.color, dpr, zc >= 0.3);
        if (inView(p)) ringAt(ctx, p, dpr);
    }
    if (flash) {   // a just-found structure: an expanding ring for a few seconds
        const t = (performance.now() - flash.t0) / 1000;
        if (t > 5) flash = null;
        else { const p = scr(...mid(flash.st)), k = (t % 1) / 1;
            for (const [w, c] of [[5, '#11161b'], [3, flash.color]]) {   // a dark edge keeps the ring visible on snow and sand
                ctx.lineWidth = w * dpr; ctx.strokeStyle = c; ctx.globalAlpha = 1 - k;
                ctx.beginPath(); ctx.arc(p[0], p[1], (12 + 36 * k) * dpr, 0, Math.PI * 2); ctx.stroke();
            }
            ctx.globalAlpha = 1;
            ctx.beginPath(); ctx.arc(p[0], p[1], 7 * dpr, 0, Math.PI * 2); ctx.fillStyle = flash.color; ctx.fill(); ctx.lineWidth = 2.5 * dpr; ctx.strokeStyle = '#11161b'; ctx.stroke(); }
    }
    if (biomeHit && biome !== null) {   // the biome search's answer: the middle of its patch
        const p = scr(biomeHit.x, biomeHit.z);
        if (inView(p)) { ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(p[0], p[1], 10 * dpr, 0, Math.PI * 2); ctx.stroke();
            ctx.beginPath(); ctx.arc(p[0], p[1], 3 * dpr, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); }
    }
    drawLabels(ctx, labels, dpr);
}
/** Structure names beside their icons, [[text, x, y]…] in device px; one is left out where it would overlap one already placed. */
function drawLabels(ctx, labels, dpr) {
    ctx.font = `${12 * dpr}px system-ui, sans-serif`; ctx.textBaseline = 'middle';
    const placed = [];
    for (const [t, sx, sy] of labels) {
        if (placed.some(([x, y]) => Math.abs(x - sx) < 130 * dpr && Math.abs(y - sy) < 16 * dpr)) continue;
        placed.push([sx, sy]); const lx = sx + (ui()?.gameIcon?.('deco/plains_village') ? 18 : 9) * dpr;   // clear of the icon (game icons are bigger than the dots)
        ctx.lineWidth = 3 * dpr; ctx.strokeStyle = '#11161b'; ctx.strokeText(t, lx, sy); ctx.fillStyle = '#fff'; ctx.fillText(t, lx, sy);
    }
}
/** A ring round a marker: the structure in focus (white), or the one a click would pick (hover: the structure's colour). */
function ringAt(ctx, [sx, sy], dpr, color = '#ffffff') {
    for (const [w, c] of [[5, '#11161b'], [2.5, color]]) { ctx.lineWidth = w * dpr; ctx.strokeStyle = c; ctx.beginPath(); ctx.arc(sx, sy, 13 * dpr, 0, Math.PI * 2); ctx.stroke(); }
}

// ---- structure icons in 3D and fly ----------------------------------------------------------------------------------------------
// The map's icons over the 3D view (main.js draws them on their own canvas, #icons3d, every frame in 3D and fly): the structures
// within v.R blocks of the camera, each over its /locate spot at the surface (v.height), nearer ones on top and the far ones
// fainter. A click or tap on one opens its details, as on the map (tap). They're never hidden by the terrain: like the world
// spawn's marker, they say where to look.
let drawn3D = [];   // as drawn, for the 3D view: {x, y (device px), st, s}
let aim = null;     // main.js: where a click would land, [x, y (CSS px), reach (px)]: the icon there gets a ring (the cursor; in
                    // fly with the mouse captured, the middle of the view)
const ICONS_3D = 60;   // at most this many, the nearest
function icons3D(ctx, v) {
    drawn3D = [];
    if (!v) return;   // the 3D view closed
    drawnDpr = v.dpr;
    const a = app();
    if (!checkEpoch() || !a.exact || !a.mapLayers.structures) return;
    const {project, x: cx, z: cz, R, dpr, height} = v, W = ctx.canvas.width, H = ctx.canvas.height, layers = a.mapLayers;
    const near = [];
    for (const s of SETS) {
        if (layers.hidden.has(uidOf(s))) continue;
        let starts = [];
        if (s.type === 'concentric_rings') starts = ringsIn(s, cx - R, cz - R, cx + R, cz + R, ICON_PRI + 1000);
        else {
            const bs = blockSpan(s), n0x = fdiv(cx - R, bs), n1x = fdiv(cx + R, bs), n0z = fdiv(cz - R, bs), n1z = fdiv(cz + R, bs);
            if ((n1x - n0x + 1) * (n1z - n0z + 1) > 100) continue;
            for (let bz = n0z; bz <= n1z; bz++) for (let bx = n0x; bx <= n1x; bx++) {
                const l = cellsBlock(s, bx, bz, ICON_PRI + Math.hypot((bx + 0.5) * bs - cx, (bz + 0.5) * bs - cz));
                if (l) for (const st of l) starts.push(st);
            }
        }
        for (const st of starts) {
            if (!matches(s, st)) continue;
            const [x, z] = mid(st), d = Math.hypot(x - cx, z - cz);
            if (d <= R) near.push({st, s, x, z, d});
        }
    }
    near.sort((p, q) => p.d - q.d);
    const list = near.slice(0, ICONS_3D).reverse(), labels = [];   // far first: the nearer ones over them
    const inView = ([sx, sy]) => sx > -20 && sy > -20 && sx < W + 20 && sy < H + 20;
    for (const {st, s, x, z, d} of list) {
        const q = project(x + 0.5, height(x, z) + 1.5, z + 0.5); if (!q) continue;
        const p = [q[0] * dpr, q[1] * dpr]; if (!inView(p)) continue;
        ctx.globalAlpha = 1 - 0.45 * Math.max(0, Math.min(1, (d - 0.5 * R) / (0.5 * R)));
        marker(ctx, p, s, dpr, st);
        drawn3D.push({x: p[0], y: p[1], st, s});
        if (layers.labels && d < 0.5 * R) labels.push([label(st), p[0], p[1]]);
    }
    ctx.globalAlpha = 1;
    drawLabels(ctx, labels.reverse(), dpr);   // the nearest names first: they win where two would overlap
    if (focus) for (const m of drawn3D) if (sameStart(m.st, focus.st)) ringAt(ctx, [m.x, m.y], dpr);
    const hot = aim && pick(aim[0], aim[1], true, aim[2]);
    if (hot?.st && !(focus && sameStart(hot.st, focus.st))) ringAt(ctx, [hot.x, hot.y], dpr, hot.s.color);
}
// The game's own explorer-map markers (textures/map/decorations in the visitor's jar) where it has one for the structure;
// otherwise the set's item icon as it is; a coloured dot until the game data is in.
const DECO = {village_plains: 'plains_village', village_desert: 'desert_village', village_savanna: 'savanna_village', village_snowy: 'snowy_village',
    village_taiga: 'taiga_village', mansion: 'woodland_mansion', monument: 'ocean_monument', ancient_city: 'ancient_city', trial_chambers: 'trial_chambers',
    desert_pyramid: 'desert_pyramid', jungle_pyramid: 'jungle_temple', swamp_hut: 'swamp_hut', mineshaft: 'mineshaft', mineshaft_mesa: 'mineshaft',
    ocean_ruin_warm: 'warm_ocean_ruins', ocean_ruin_cold: 'warm_ocean_ruins', buried_treasure: 'red_x'};
const decoOf = id => DECO[String(id).replace('minecraft:', '')] ?? null;   // abandoned camps: the campfire item reads better than the game's tent marker
const images = new Map();
function imageOf(url) {
    if (!url) return null;
    let im = images.get(url);
    if (!im) { im = new Image(); im.src = url; images.set(url, im); }
    return im.complete && im.naturalWidth ? im : null;
}
/** An item texture with a one-texel dark outline, the way the game draws its own map markers: it reads on any biome. */
const outlines = new Map();
function outlinedOf(im) {
    let c = outlines.get(im);
    if (c) return c;
    const w = im.naturalWidth, h = im.naturalHeight, sil = Object.assign(document.createElement('canvas'), {width: w, height: h}), sx = sil.getContext('2d');
    sx.drawImage(im, 0, 0); sx.globalCompositeOperation = 'source-in'; sx.fillStyle = '#11161b'; sx.fillRect(0, 0, w, h);
    c = Object.assign(document.createElement('canvas'), {width: w + 2, height: h + 2});
    const x = c.getContext('2d');
    for (const [dx, dy] of [[0, 1], [2, 1], [1, 0], [1, 2]]) x.drawImage(sil, dx, dy);   // up, down, left, right: a pixel-art outline
    x.drawImage(im, 1, 1);
    outlines.set(im, c); return c;
}
addEventListener('ui-icons', () => { images.clear(); outlines.clear(); });
function marker(ctx, [sx, sy], s, dpr, st) {
    const game = ui()?.gameIcon, d = st && decoOf(st.id), deco = d && game?.('deco/' + d), item = !deco && game?.(s.icon);
    const im = imageOf(deco || item);
    if (im) {
        ctx.save(); ctx.imageSmoothingEnabled = false;
        if (deco) {   // 8x8 pixel art with its own outline, at a whole multiple (3x: 24 px) so its pixels stay crisp
            const k = Math.max(3, Math.round(3 * dpr)), w = im.naturalWidth * k, h = im.naturalHeight * k;
            ctx.drawImage(im, Math.round(sx - w / 2), Math.round(sy - h / 2), w, h);
        } else {   // the 16x16 item with its outline (18x18), at a whole multiple (2x: 36 px)
            const o = outlinedOf(im), w = o.width * Math.max(2, Math.round(2 * dpr)); ctx.drawImage(o, Math.round(sx - w / 2), Math.round(sy - w / 2), w, w);
        }
        ctx.restore(); return;
    }
    ctx.beginPath(); ctx.arc(sx, sy, 5.5 * dpr, 0, Math.PI * 2); ctx.fillStyle = s.color; ctx.fill();
    ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#11161b'; ctx.stroke();
    if (s.under) { ctx.beginPath(); ctx.arc(sx, sy, 2 * dpr, 0, Math.PI * 2); ctx.fillStyle = '#11161b'; ctx.fill(); }   // underground: a hollow dot
}
function drawBox(ctx, scr, d, color, dpr, pieces) {
    const quad = b => { const p = [scr(b[0], b[2]), scr(b[3] + 1, b[2]), scr(b[3] + 1, b[5] + 1), scr(b[0], b[5] + 1)]; ctx.moveTo(...p[0]); for (let i = 1; i < 4; i++) ctx.lineTo(...p[i]); ctx.closePath(); };
    if (pieces && d.boxes.length > 1) {
        ctx.beginPath(); for (const b of d.boxes) quad(b);
        ctx.fillStyle = color + '22'; ctx.fill(); ctx.lineWidth = 1 * dpr; ctx.strokeStyle = color + 'aa'; ctx.stroke();
    }
    ctx.beginPath(); quad(d.bb); ctx.setLineDash([4 * dpr, 3 * dpr]); ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = color; ctx.stroke(); ctx.setLineDash([]);
    if (d.portal) { const p = scr(d.portal[0], d.portal[2]); ctx.fillStyle = '#7cf'; ctx.fillRect(p[0] - 3 * dpr, p[1] - 3 * dpr, 6 * dpr, 6 * dpr); }
}
function drawMap(ctx, v, phase) {
    if (!checkEpoch()) return;
    if (phase === 'world') drawHighlight(ctx, v); else drawStructures(ctx, v);
}

useDim('overworld');   // until the explorer says which dimension it shows

// ---- wiring -------------------------------------------------------------------------------------------------------------------
/** The marker under CSS px (x, y), nearest within r px: a numbered result pin ({i}, the map only) or a structure ({st, s}), with
 *  where it's drawn (x, y in device px); null if none. view3d: the 3D view's icons (icons3D), else the map's. */
function pick(x, y, view3d, r = 14) {
    if (!app()?.exact) return null;
    const k = drawnDpr, R = r * k;
    let best = null, bd = R;
    // the last drawn wins a tie: it's on top
    if (!view3d) for (const m of resultsDrawn) { const d = Math.hypot(m.x - x * k, m.y - y * k); if (d <= bd) { bd = d; best = m; } }
    if (best) return best;
    for (const m of view3d ? drawn3D : drawn) { const d = Math.hypot(m.x - x * k, m.y - y * k); if (d <= bd) { bd = d; best = m; } }
    return best;
}
/** main.js: a tap or click on the map or the 3D view at CSS px (x, y): the marker under it opens its details, as picking it
 *  from the Structures list does (a result pin selects that result). True if there was one. */
function tap(x, y, view3d = false, r = 14) {
    const m = pick(x, y, view3d, r);
    if (!m) return false;
    if (m.st) structUI.showOne(m.s, m.st); else structUI.pickResult(m.i);
    return true;
}
/** main.js draw3D(): the structure in focus as outlines in 3D (its bounding box and pieces), once its pieces are in. */
function boxes3D() {
    if (!focus || !app()?.exact || app().mapLayers?.outlines === false) return null;   // only with 'Structure outlines' ticked
    const d = detailOf(focus.st, SEARCH_PRI), pulse = 0.75 + 0.25 * Math.cos((performance.now() - focus.t0) / 300);
    return d ? [{boxes: [d.bb, ...(d.boxes.length > 1 ? d.boxes.slice(0, 400) : [])], color: focus.s.color, pulse}] : null;
}
// ---- decoration finds: wells, fossils, geodes, dungeons --------------------------------------------------------------------------
// Their places come from the decoration pass itself (exact.js reports what decorate.js places), so only where chunks have been
// generated: the 3D view and the fly camera find them as they load. Kept per seed and dimension in this browser.
const FINDS = {
    'minecraft:desert_well': {key: 'well', label: 'Desert well', icon: 'water_bucket', color: '#e6c07b'},
    'minecraft:fossil_upper': {key: 'fossil', label: 'Fossil', icon: 'bone_block', color: '#eeeeee'},
    'minecraft:fossil_lower': {key: 'fossil', label: 'Fossil (deep)', icon: 'bone_block', color: '#cfcfcf'},
    'minecraft:amethyst_geode': {key: 'geode', label: 'Amethyst geode', icon: 'amethyst_shard', color: '#a77bd9'},
    'minecraft:monster_room': {key: 'dungeon', label: 'Dungeon', icon: 'spawner', color: '#7f8c8d'},
    'minecraft:monster_room_deep': {key: 'dungeon', label: 'Dungeon (deep)', icon: 'spawner', color: '#6c7a7b'},
};
const FIND_KINDS = [['well', 'Desert wells'], ['fossil', 'Fossils'], ['geode', 'Amethyst geodes'], ['dungeon', 'Dungeons']];
let finds = {key: null, map: new Map()};   // 'x,y,z' → {id, x, y, z, mob?}
const findsKey = () => { const a = app(); return a ? `seedx-finds|${a.seed}|${a.dimension}` : null; };
function findsFor() {
    const k = findsKey();
    if (k && finds.key !== k) {
        finds = {key: k, map: new Map()};
        try { for (const f of JSON.parse(store.get(k) ?? '[]')) finds.map.set(f.x + ',' + f.y + ',' + f.z, f); } catch { /* none */ }
    }
    return finds.map;
}
let saveTimer = 0;
function addFinds(list, dim) {
    if (dim !== app()?.dimension) return;
    const m = findsFor(); let n = 0;
    for (const [id, x, y, z, mob, alone] of list) {
        const k = x + ',' + y + ',' + z;
        if (!FINDS[id] || m.has(k)) continue;
        // alone (exact.js takeFinds): the dungeon depends on the order the game decorates the chunks around it
        m.set(k, mob ? (alone === undefined ? {id, x, y, z, mob} : {id, x, y, z, mob, alone}) : {id, x, y, z}); n++;
    }
    if (!n) return;
    while (m.size > 3000) m.delete(m.keys().next().value);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { store.set(finds.key, JSON.stringify([...finds.map.values()])); findsUI.render(); }, 600);
}
// a dungeon that depends on which neighbouring chunks the game decorates first (its threads decide): it may not be there, or
// may have another spawner
const orderNote = f => f.alone === undefined ? '' : f.alone ? ` (or ${esc(f.alone)}: depends on the order the game generates chunks)` : ' (may not be there: depends on the order the game generates chunks)';
const findsUI = {
    open: new Set(),
    render() {
        const el = $('flFinds'); if (!el) return;
        const a = app(), m = findsFor(), o = a ? origin() : {x: 0, z: 0};
        if (!a?.exact) { el.innerHTML = ''; return; }
        const all = [...m.values()].map(f => ({...f, d: Math.hypot(f.x - o.x, f.z - o.z)})).sort((p, q) => p.d - q.d);
        const kinds = FIND_KINDS.filter(([k]) => a.dimension === 'overworld' || all.some(f => FINDS[f.id].key === k));
        el.innerHTML = `<p class="fl-sub-h">Found so far near you</p>
            <p class="note">Wells, fossils, geodes and dungeons are placed while chunks decorate, so they turn up as the 3D view and fly camera load the world (kept in this browser).</p>
            <ul class="list fl-findlist">${kinds.map(([k, title]) => {
                const l = all.filter(f => FINDS[f.id].key === k), first = FINDS[Object.keys(FINDS).find(id => FINDS[id].key === k)];
                return `<li class="fl-set${this.open.has(k) ? ' on' : ''}" data-kind="${k}"><img alt="" class="icon" src="${iconFor(first.icon, first.color)}">
                    <button class="fl-name" type="button" aria-expanded="${this.open.has(k)}">${esc(title)}<span class="fl-tag">${l.length || 'none yet'}</span></button></li>
                    ${this.open.has(k) ? l.slice(0, 8).map(f => {
                        const b = bearing(o.x, o.z, f.x, f.z), tp = `/tp @s ${f.x} ${f.y} ${f.z}`;
                        return `<li class="fl-find" data-k="${f.x},${f.y},${f.z}"><button class="fl-go" type="button" data-tip="Go there"><span class="fl-main"><span class="fl-name2">${esc(FINDS[f.id].label)}${f.mob ? ` · ${esc(f.mob)} spawner` : ''}${orderNote(f)}</span>
                            <span class="fl-dist">${arrow(b.deg)}${nf.format(Math.round(f.d))} ${b.word}<span class="fl-sub">· ${f.x}, ${f.y}, ${f.z}</span></span></span></button>
                            <button class="btn ghost square fl-copy" type="button" data-tp="${esc(tp)}" aria-label="Copy a /tp command" data-tip="Copy: ${esc(tp)}">tp</button></li>`;
                    }).join('') : ''}`;
            }).join('')}</ul>`;
        for (const li of el.querySelectorAll('li[data-kind]')) li.querySelector('button').onclick = () => { const k = li.dataset.kind; this.open.has(k) ? this.open.delete(k) : this.open.add(k); this.render(); };
        for (const li of el.querySelectorAll('li[data-k]')) {
            const f = m.get(li.dataset.k);
            li.querySelector('.fl-go').onclick = () => { go(f.x, f.z, 300); flashAt({x: f.x, z: f.z}, FINDS[f.id].color, null); };
            li.querySelector('.fl-copy').onclick = e => copy(e.currentTarget.dataset.tp, 'command');
        }
    },
};
setInterval(() => { if (findsUI.open.size && document.getElementById('sec-structs')?.open) findsUI.render(); }, 3000);   // distances follow the view
addEventListener('app-dimension', () => findsUI.render());
addEventListener('ui-icons', () => findsUI.render());   // the game's item icons, once they're in

globalThis.__finder = {jobs, drawMap, icons3D, tap, hit: (x, y, view3d, r) => !!pick(x, y, view3d, r), set aim(p) { aim = p; }, boxes3D, addFinds, get finds() { return findsFor(); }, get drawn() { return drawn; }, get drawn3D() { return drawn3D; }, get resultsDrawn() { return resultsDrawn; }, get focus() { return focus; }, get state() { return F; }, times,
    /** Structure-placement jobs for the map still to come back (the loading indicator). */
    get loadingCells() { let n = 0; for (const k of F.wants.keys()) if (k.startsWith('cells|')) n++; return n; }, sets: SETS, nearest: (setKey, x, z, n = 10) => nearest(SETS.find(s => s.key === setKey), x, z, n, searchToken),
    locate: (setKey, x, y, z) => { const s = SETS.find(t => t.key === setKey), arg = locateArg(s); return gameLocate(s, arg?.startsWith('#') ? new Set(s.structures.map(t => t.id)) : arg ? new Set([arg]) : null, x, y, z, searchToken); },
    locateBiome: (name, x, y, z) => locateBiome([VBIOMES.indexOf(name)], x, y, z, searchToken)};
function mountAll() { structUI.mount(); biomeUI.mount(); }
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', mountAll); else mountAll();
addEventListener('app-gamedata', () => { checkEpoch(); structUI.list(); biomeUI.list(); });
addEventListener('ui-icons', () => { structUI.list(); if (selected) { const img = $('flStructPanel')?.querySelector('.fl-head img'); if (img) img.src = iconFor(selected.icon, selected.color); } });
// the coverage line under an open biome, a few times a second
setInterval(() => {
    const el = biome !== null && document.querySelector('#flBiomePanel [data-part=cov]');
    if (el) el.textContent = !biomeOn ? '' : coverage == null ? 'Drawing the highlight…' : `${(coverage * 100).toFixed(coverage < 0.01 ? 2 : 1)}% of the map in view`;
}, 400);
