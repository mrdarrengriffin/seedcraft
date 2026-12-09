// seedfinder/query.js — the seed finder's query: what can be asked (structures, biomes), the condition tree, presets, the
// link format and plain-English descriptions. Shared by the page (src/pages/seed-finder) and the search workers (search.js).
//
// A query is a tree:
//   {t: 'all' | 'any' | 'none', c: [node…]}                    every / at least one / none of the conditions
//   {t: 'k', k, c: [node…]}                                     at least k of the conditions (a match's score: how many hold)
//   {t: 's', id, s, n, r, at}                                   at least n of structure s within r blocks of `at`
//   {t: 'q', id, s, n, span, r, at}                             n of structure s all within `span` blocks of one spot, that
//                                                               spot within r blocks of `at` (quad witch huts: n 4, span 128)
//   {t: 'b', id, b: [biome…], m: 'at' | 'near' | 'area', r, a, at}   the biome at `at`; one within r; at least a blocks² within r
// `at`: 'o' (0, 0), 's' (the world spawn; for a Nether structure the spawn's Nether point, x and z ÷ 8: where a portal built
// at spawn leads), [x, z], or '#<id>' (a structure another condition found). Coordinates are the structure's dimension's (a
// fortress: nether blocks). Distances are horizontal, to the position /locate reports.

/** The structures a condition can ask for. set: the structure set; ids: which of its structures count (null: all). */
export const STRUCTURES = [
    {key: 'village', label: 'Village', dim: 'overworld', set: 'villages', ids: null},
    {key: 'village_plains', label: 'Plains village', dim: 'overworld', set: 'villages', ids: ['village_plains']},
    {key: 'village_desert', label: 'Desert village', dim: 'overworld', set: 'villages', ids: ['village_desert']},
    {key: 'village_savanna', label: 'Savanna village', dim: 'overworld', set: 'villages', ids: ['village_savanna']},
    {key: 'village_snowy', label: 'Snowy village', dim: 'overworld', set: 'villages', ids: ['village_snowy']},
    {key: 'village_taiga', label: 'Taiga village', dim: 'overworld', set: 'villages', ids: ['village_taiga']},
    {key: 'swamp_hut', label: 'Witch hut', dim: 'overworld', set: 'swamp_huts', ids: null},
    {key: 'desert_pyramid', label: 'Desert temple', dim: 'overworld', set: 'desert_pyramids', ids: null},
    {key: 'jungle_pyramid', label: 'Jungle temple', dim: 'overworld', set: 'jungle_temples', ids: null},
    {key: 'igloo', label: 'Igloo', dim: 'overworld', set: 'igloos', ids: null},
    {key: 'pillager_outpost', label: 'Pillager outpost', dim: 'overworld', set: 'pillager_outposts', ids: null},
    {key: 'mansion', label: 'Woodland mansion', dim: 'overworld', set: 'woodland_mansions', ids: null},
    {key: 'monument', label: 'Ocean monument', dim: 'overworld', set: 'ocean_monuments', ids: null},
    {key: 'ancient_city', label: 'Ancient city', dim: 'overworld', set: 'ancient_cities', ids: null},
    {key: 'trial_chambers', label: 'Trial chambers', dim: 'overworld', set: 'trial_chambers', ids: null},
    {key: 'trail_ruins', label: 'Trail ruins', dim: 'overworld', set: 'trail_ruins', ids: null},
    {key: 'ruined_portal', label: 'Ruined portal', dim: 'overworld', set: 'ruined_portals',
        ids: ['ruined_portal', 'ruined_portal_desert', 'ruined_portal_jungle', 'ruined_portal_swamp', 'ruined_portal_mountain', 'ruined_portal_ocean']},
    {key: 'shipwreck', label: 'Shipwreck', dim: 'overworld', set: 'shipwrecks', ids: null},
    {key: 'ocean_ruin', label: 'Ocean ruins', dim: 'overworld', set: 'ocean_ruins', ids: null},
    {key: 'buried_treasure', label: 'Buried treasure', dim: 'overworld', set: 'buried_treasures', ids: null},
    {key: 'abandoned_camp', label: 'Abandoned camp', dim: 'overworld', set: 'abandoned_camp', ids: null},
    {key: 'stronghold', label: 'Stronghold', dim: 'overworld', set: 'strongholds', ids: null},
    {key: 'fortress', label: 'Nether fortress', dim: 'nether', set: 'nether_complexes', ids: ['fortress']},
    {key: 'bastion', label: 'Bastion remnant', dim: 'nether', set: 'nether_complexes', ids: ['bastion_remnant']},
    {key: 'nether_portal', label: 'Ruined portal (nether)', dim: 'nether', set: 'ruined_portals', ids: ['ruined_portal_nether']},
    {key: 'end_city', label: 'End city', dim: 'end', set: 'end_cities', ids: null},
    {key: 'end_ship', label: 'End city with a ship', dim: 'end', set: 'end_cities', ids: null, ship: true},
];
export const STRUCTURE_BY_KEY = Object.fromEntries(STRUCTURES.map(s => [s.key, s]));
export const DIM_LABEL = {overworld: 'Overworld', nether: 'Nether', end: 'The End'};

/** Biomes a condition can ask for (surface biomes: the cave biomes don't reach the surface). Names without 'minecraft:'. */
export const CAVE_BIOMES = new Set(['dripstone_caves', 'lush_caves', 'deep_dark', 'sulfur_caves', 'ice_caves']);
export const biomeLabel = b => b.replace(/^minecraft:/, '').split('_').map((w, i) => i ? w : w[0].toUpperCase() + w.slice(1)).join(' ');

// ---- limits (also what a link may ask for)
export const LIMITS = {r: [0, 30000], n: [1, 8], span: [16, 1000], a: [256, 4000000], coord: [-30000000, 30000000], nodes: 24, biomes: 12, areaR: 2048};
const clamp = (v, [lo, hi], d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

let nextId = 1;
const newId = () => 'n' + (nextId++).toString(36);

/** A tidy, valid copy of a query tree (from a link or the builder): unknown fields dropped, numbers clamped, ids unique. */
export function normalise(q, budget = {n: LIMITS.nodes}, seen = new Set()) {
    if (!q || typeof q !== 'object' || budget.n-- <= 0) return null;
    const id = typeof q.id === 'string' && /^[a-z0-9]{1,8}$/.test(q.id) && !seen.has(q.id) ? q.id : newId();
    seen.add(id);
    const at = normAt(q.at);
    if (q.t === 'all' || q.t === 'any' || q.t === 'none' || q.t === 'k') {
        const c = (Array.isArray(q.c) ? q.c : []).map(x => normalise(x, budget, seen)).filter(Boolean);
        return q.t === 'k' ? {t: 'k', id, k: clamp(q.k, [1, Math.max(1, c.length)], 1), c} : {t: q.t, id, c};
    }
    if (q.t === 's' || q.t === 'q') {
        const s = STRUCTURE_BY_KEY[q.s] ? q.s : 'village';
        const n = clamp(q.n, LIMITS.n, q.t === 'q' ? 4 : 1);
        const out = {t: q.t, id, s, n, r: clamp(q.r, LIMITS.r, 500), at: STRUCTURE_BY_KEY[s].dim === 'end' && at === 's' ? 'o' : at};
        if (q.t === 'q') { out.span = clamp(q.span, LIMITS.span, 128); out.n = Math.max(2, out.n); }
        return out;
    }
    if (q.t === 'b') {
        const b = [...new Set((Array.isArray(q.b) ? q.b : []).map(String).map(x => x.replace(/^minecraft:/, '')).filter(x => /^[a-z0-9_]{1,40}$/.test(x)))].slice(0, LIMITS.biomes);
        const m = ['at', 'near', 'area'].includes(q.m) ? q.m : 'near';
        const out = {t: 'b', id, b: b.length ? b : ['plains'], m, at};
        if (m !== 'at') out.r = clamp(q.r, m === 'area' ? [16, LIMITS.areaR] : LIMITS.r, 500);
        if (m === 'area') out.a = clamp(q.a, LIMITS.a, 10000);
        return out;
    }
    return null;
}
function normAt(at) {
    if (at === 's' || at === 'o') return at;
    if (typeof at === 'string' && /^#[a-z0-9]{1,8}$/.test(at)) return at;
    if (Array.isArray(at) && at.length === 2) return [clamp(at[0], LIMITS.coord, 0), clamp(at[1], LIMITS.coord, 0)];
    return 'o';
}

/** Every node of a tree, depth first. */
export function nodes(q, out = []) { if (q) { out.push(q); for (const c of q.c ?? []) nodes(c, out); } return out; }
/** The dimension a node's coordinates are in. */
export const dimOf = n => n.t === 's' || n.t === 'q' ? STRUCTURE_BY_KEY[n.s].dim : 'overworld';
/** Problems that stop a search: references to missing or other-dimension conditions, loops. [] when fine. */
export function problems(q) {
    const all = nodes(q), byId = new Map(all.map(n => [n.id, n])), out = [];
    if (!all.some(n => n.t === 's' || n.t === 'q' || n.t === 'b')) out.push('Add at least one condition.');
    for (const n of all) {
        if (typeof n.at !== 'string' || !n.at.startsWith('#')) continue;
        const ref = byId.get(n.at.slice(1));
        if (!ref || ref.t !== 's') { out.push(`“${describe(n, byId)}” refers to a structure condition that isn't there.`); continue; }
        if (dimOf(ref) !== dimOf(n)) out.push(`“${describe(n, byId)}” refers to a structure in another dimension.`);
        // a loop of references
        let k = ref, steps = 0;
        while (k && typeof k.at === 'string' && k.at.startsWith('#') && steps++ < 30) { if (k === n) break; k = byId.get(k.at.slice(1)); }
        if (k === n) out.push('Two conditions refer to each other.');
    }
    return [...new Set(out)];
}

/** Biome conditions over an area read one biome per step x step blocks: 16 within 256 blocks, 32 within 512, 48 within 768… */
export const gridStep = r => 16 * Math.max(1, Math.ceil(r / 256));

// ---- words
const plural = (n, one, many = one + 's') => n === 1 ? one : many;
export function atWords(at, byId, dim = 'overworld') {
    if (at === 's') return dim === 'nether' ? 'spawn ÷ 8 (the Nether side of spawn)' : 'spawn';
    if (at === 'o') return dim === 'nether' ? 'nether 0, 0' : '0, 0';
    if (Array.isArray(at)) return `${at[0]}, ${at[1]}`;
    const ref = byId?.get(at.slice(1));
    return ref ? `the ${STRUCTURE_BY_KEY[ref.s]?.label.toLowerCase() ?? 'structure'}` : 'another structure';
}
/** One plain sentence for a node. byId: id → node (for references). */
export function describe(n, byId) {
    if (n.t === 'all' || n.t === 'any' || n.t === 'none' || n.t === 'k') {
        const w = n.t === 'k' ? `At least ${n.k} of` : {all: 'All of', any: 'Any of', none: 'None of'}[n.t];
        const low = t => /^(A|An) /.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
        return `${w}: ${n.c.map(c => low(describe(c, byId))).join('; ') || 'nothing yet'}`;
    }
    if (n.t === 's' || n.t === 'q') {
        const S = STRUCTURE_BY_KEY[n.s], lbl = S.label.toLowerCase(), already = /(chambers|ruins)$/.test(lbl);   // trial chambers, ocean ruins…
        const many = n.n > 1 ? `${n.n} ${already ? lbl : lbl.replace(/(ss)$/, '$1e') + 's'}` : already ? S.label : `A ${lbl}`.replace(/^A ([aeiou])/i, 'An $1');
        if (n.t === 'q') return `${n.n} ${lbl}s within ${n.span} blocks of one spot, within ${n.r} blocks of ${atWords(n.at, byId, S.dim)}`;
        return `${many} within ${n.r} blocks of ${atWords(n.at, byId, S.dim)}`;
    }
    const names = n.b.map(biomeLabel).join(' or ');
    if (n.m === 'at') return `${names} at ${atWords(n.at, byId)}`;
    if (n.m === 'near') return `${names} within ${n.r} blocks of ${atWords(n.at, byId)} (looked at every ${gridStep(n.r)} blocks)`;
    return `At least ${n.a.toLocaleString('en-GB')} blocks² of ${names} within ${n.r} blocks of ${atWords(n.at, byId)} (one biome per ${gridStep(n.r)} × ${gridStep(n.r)} blocks)`;
}

// ---- links: the tree as compact JSON, base64url
export function encodeQuery(q) {
    const strip = n => { const o = {...n}; if (o.c) o.c = o.c.map(strip); return o; };
    const bytes = new TextEncoder().encode(JSON.stringify(strip(q)));
    let s = ''; for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeQuery(text) {
    try {
        const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
        const q = normalise(JSON.parse(new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0)))));
        if (!q) return null;
        return q.t === 'all' || q.t === 'any' || q.t === 'none' || q.t === 'k' ? q : {t: 'all', id: newId(), c: [q]};
    } catch { return null; }
}

// ---- presets
export const PRESETS = [
    {key: 'village-spawn', label: 'Village at spawn', blurb: 'A village within 150 blocks of the world spawn.',
        q: {t: 'all', c: [{t: 's', s: 'village', n: 1, r: 150, at: 's'}]}},
    {key: 'quad-huts', label: 'Quad witch huts', blurb: 'Four witch huts close enough for one farm (all within 128 blocks of one spot), within 3,000 blocks of 0, 0.',
        q: {t: 'all', c: [{t: 'q', s: 'swamp_hut', n: 4, span: 128, r: 3000, at: 'o'}]}},
    {key: 'mushroom-spawn', label: 'Mushroom island near spawn', blurb: 'Mushroom fields within 1,000 blocks of spawn.',
        q: {t: 'all', c: [{t: 'b', b: ['mushroom_fields'], m: 'near', r: 1000, at: 's'}]}},
    {key: 'city-chambers', label: 'Ancient city and trial chambers', blurb: 'An ancient city within 1,500 blocks of 0, 0 with trial chambers within 300 blocks of it.',
        q: {t: 'all', c: [{t: 's', id: 'city', s: 'ancient_city', n: 1, r: 1500, at: 'o'}, {t: 's', s: 'trial_chambers', n: 1, r: 300, at: '#city'}]}},
    {key: 'speedrun', label: 'Speedrun start', blurb: 'A village and a ruined portal near spawn, and a fortress and a bastion near nether 0, 0.',
        q: {t: 'all', c: [{t: 's', s: 'fortress', n: 1, r: 200, at: 'o'}, {t: 's', s: 'bastion', n: 1, r: 200, at: 'o'},
            {t: 's', s: 'village', n: 1, r: 250, at: 's'}, {t: 's', s: 'ruined_portal', n: 1, r: 250, at: 's'}]}},
];
// Manhunt (one runner, several hunters): variety and places to hide or ambush packed round spawn, and a stronghold to reach.
// Seeds are ranked by how many of the "at least" conditions they have (search.js: a match's score).
const near = (b, r = 600) => ({t: 'b', b, m: 'near', r, at: 's'}), by = (s, r = 400) => ({t: 's', s, n: 1, r, at: 's'});
PRESETS.push({key: 'manhunt', label: 'Manhunt', score: true,
    blurb: 'For a Manhunt: a stronghold within 2,000 blocks of spawn, and at least 5 of these near spawn: mushroom fields, badlands, ice spikes, jungle or a cherry grove within 600 blocks; a village, a ruined portal, a shipwreck, a desert or jungle temple, or a pillager outpost within 400. Ranked by how many it has.',
    q: {t: 'all', c: [by('stronghold', 2000), {t: 'k', k: 5, c: [
        near(['mushroom_fields']), near(['badlands', 'eroded_badlands', 'wooded_badlands']), near(['ice_spikes']),
        near(['jungle', 'bamboo_jungle', 'sparse_jungle']), near(['cherry_grove']),
        by('village'), by('ruined_portal'), by('shipwreck'), {t: 'any', c: [by('desert_pyramid'), by('jungle_pyramid')]}, by('pillager_outpost')]}]}});
export const preset = key => { const p = PRESETS.find(x => x.key === key); return p ? normalise(structuredClone(p.q)) : null; };
