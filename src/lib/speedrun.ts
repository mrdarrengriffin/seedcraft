// src/lib/speedrun.ts — the speedrun tool's filters (src/pages/speedrun): presets in the style of filtered-seed speedruns
// (MCSR Ranked's seed types, speedrun.com's Filtered Seed Glitchless filters), turned into seed finder queries
// (demo/seedfinder/query.js). The search is the seed finder's own (demo/seedfinder/search.js, in its workers); this file only
// says what to ask. No DOM, so it can be tested on its own.
//
// Everything is measured the way the seed finder measures: flat (x, z) distance to the spot /locate reports, from the exact
// world spawn block (the game's spawn search, then the first dry block in the spawn chunk, with trees and buildings in place:
// demo/seedfinder/exact-spawn.js).
// Nether distances are Nether blocks from the spawn's Nether point (spawn x and z ÷ 8): where a portal lit at spawn leads.

export type StartKey = 'village' | 'shipwreck' | 'village_or_shipwreck' | 'desert_pyramid' | 'jungle_pyramid' | 'buried_treasure' | 'ruined_portal' | 'none';
export interface Filter {
    start: StartKey;            // the Overworld structure the run starts at
    startR: number;             // …within this many blocks of spawn
    portal: 'off' | 'start' | 'spawn';   // a ruined portal near the start structure, or near spawn
    portalR: number;
    bastion: boolean;           // a bastion remnant within bastionR Nether blocks of spawn ÷ 8
    bastionR: number;
    fortress: 'off' | 'spawn' | 'bastion';   // a fortress near spawn ÷ 8, or near the bastion
    fortressR: number;
    stronghold: boolean;        // a stronghold within strongholdR blocks of spawn
    strongholdR: number;
}

export const START_LABEL: Record<StartKey, string> = {
    village: 'Village', shipwreck: 'Shipwreck', village_or_shipwreck: 'Village or shipwreck', desert_pyramid: 'Desert temple',
    jungle_pyramid: 'Jungle temple', buried_treasure: 'Buried treasure', ruined_portal: 'Ruined portal', none: 'No Overworld structure',
};

const BASE: Filter = {start: 'village', startR: 100, portal: 'off', portalR: 100, bastion: true, bastionR: 150, fortress: 'spawn', fortressR: 150, stronghold: false, strongholdR: 1800};
const f = (o: Partial<Filter>): Filter => ({...BASE, ...o});

export interface Preset { key: string; label: string; group: 'ranked' | 'fsg' | 'more'; blurb: string; filter: Filter; slow?: boolean }
export const PRESETS: Preset[] = [
    // MCSR Ranked's five Overworld seed types, each with a bastion and a fortress close to the Nether side of spawn
    {key: 'village', label: 'Village', group: 'ranked', filter: f({start: 'village'}),
        blurb: 'A village within 100 blocks of spawn; a bastion and a fortress within 150 Nether blocks of spawn ÷ 8.'},
    {key: 'shipwreck', label: 'Shipwreck', group: 'ranked', filter: f({start: 'shipwreck'}),
        blurb: 'A shipwreck within 100 blocks of spawn; a bastion and a fortress within 150 Nether blocks of spawn ÷ 8.'},
    {key: 'desert-temple', label: 'Desert temple', group: 'ranked', filter: f({start: 'desert_pyramid'}),
        blurb: 'A desert temple within 100 blocks of spawn; a bastion and a fortress within 150 Nether blocks of spawn ÷ 8.'},
    {key: 'ruined-portal', label: 'Ruined portal', group: 'ranked', filter: f({start: 'ruined_portal'}),
        blurb: 'A ruined portal within 100 blocks of spawn; a bastion and a fortress within 150 Nether blocks of spawn ÷ 8.'},
    {key: 'buried-treasure', label: 'Buried treasure', group: 'ranked', filter: f({start: 'buried_treasure'}),
        blurb: 'Buried treasure within 100 blocks of spawn; a bastion and a fortress within 150 Nether blocks of spawn ÷ 8.'},
    // speedrun.com FSG's 1.16 filters, by their distances (the loot and portal checks can't be made here: see LIMITS)
    {key: 'fsg-village', label: 'FSG-style village', group: 'fsg',
        filter: f({start: 'village', startR: 64, portal: 'start', portalR: 48, bastionR: 96, fortress: 'bastion', fortressR: 256}),
        blurb: 'A village within 64 blocks of spawn with a ruined portal within 48 blocks of it; a bastion within 96 Nether blocks of spawn ÷ 8 and a fortress within 256 of the bastion.'},
    {key: 'fsg-desert', label: 'FSG-style desert temple', group: 'fsg', slow: true,
        filter: f({start: 'desert_pyramid', startR: 64, portal: 'start', portalR: 64, bastionR: 96, fortress: 'bastion', fortressR: 256}),
        blurb: 'A desert temple within 64 blocks of spawn with a ruined portal within 64 blocks of it; Nether as FSG.'},
    {key: 'fsg-jungle', label: 'FSG-style jungle temple', group: 'fsg', slow: true,
        filter: f({start: 'jungle_pyramid', startR: 64, portal: 'start', portalR: 32, bastionR: 96, fortress: 'bastion', fortressR: 256}),
        blurb: 'A jungle temple within 64 blocks of spawn with a ruined portal within 32 blocks of it; Nether as FSG.'},
    {key: 'fsg-shipwreck', label: 'FSG-style shipwreck', group: 'fsg',
        filter: f({start: 'shipwreck', startR: 64, bastionR: 96, fortress: 'bastion', fortressR: 256}),
        blurb: 'A shipwreck within 64 blocks of spawn; a bastion within 96 Nether blocks of spawn ÷ 8 and a fortress within 256 of the bastion.'},
    // more
    {key: 'village-portal', label: 'Village and ruined portal', group: 'more', filter: f({start: 'village', portal: 'spawn', portalR: 150}),
        blurb: 'A village within 100 blocks of spawn and a ruined portal within 150; a bastion and a fortress within 150 Nether blocks of spawn ÷ 8.'},
    {key: 'close-stronghold', label: 'Close stronghold', group: 'more', filter: f({start: 'village_or_shipwreck', stronghold: true, strongholdR: 1600}),
        blurb: 'A village or shipwreck within 100 blocks of spawn, the Nether pair within 150 Nether blocks, and a stronghold within 1,600 blocks of spawn.'},
    {key: 'nether-only', label: 'Nether only', group: 'more', filter: f({start: 'none'}),
        blurb: 'A bastion and a fortress within 150 Nether blocks of spawn ÷ 8; the Overworld is up to you.'},
];
export const presetByKey = (k: string | null) => PRESETS.find(p => p.key === k) ?? null;
export const DEFAULT_PRESET = 'village';

/** What the filters can't check, said plainly on the page (the seed finder decides structures and biomes only). */
export const LIMITS = [
    'Loot: what is in a chest (iron, flint and steel, food, obsidian from a bastion) depends on the chest, not the structure, and isn\'t checked.',
    'Ruined portals: how much obsidian a portal has, whether it is complete, and whether it has lava next to it aren\'t checked. Any ruined portal counts.',
    'Lava pools aren\'t structures, so "lava near spawn" can\'t be asked for.',
    'Types and shapes: bastion type (bridge, housing, stables, treasure), an upright or sideways shipwreck, and a village\'s type within "village" aren\'t filtered.',
    'Terrain: ravines, open air between bastion and fortress, and the End\'s towers aren\'t checked.',
];

export interface Node { t: string; id?: string; c?: Node[]; s?: string; n?: number; r?: number; at?: string | number[] }

/** Practice seeds are looked for among seeds whose structures are near 0, 0, where most spawns are (half of all spawns are
 *  within ~32 blocks of 0, 0 and nine in ten within ~500): every condition measured from spawn also gets a twin measured from
 *  0, 0, with HINT_REACH more room (÷ 8 in the Nether). The twins rule out whole structure layouts at once, before any spawn is
 *  worked out, which makes rare filters tens of times faster. They only narrow where the search looks: a seed is still reported
 *  only when it matches the filter itself, exactly. */
export const HINT_REACH = 256;

/** The seed finder query (demo/seedfinder/query.js) for a filter. Node ids: ow* start, rp portal, ba bastion, fo fortress,
 *  sh stronghold; h* the search hints (hint: true, see HINT_REACH). */
export function toQuery(x: Filter, {hint = false} = {}): Node {
    const c: Node[] = [];
    const s = (id: string, key: string, r: number, at: string): Node => ({t: 's', id, s: key, n: 1, r, at});
    if (x.start === 'village_or_shipwreck') c.push({t: 'any', id: 'owa', c: [s('ov', 'village', x.startR, 's'), s('os', 'shipwreck', x.startR, 's')]});
    else if (x.start !== 'none') c.push(s('ow', x.start, x.startR, 's'));
    if (x.portal !== 'off' && x.start !== 'ruined_portal') {
        const fromStart = x.portal === 'start' && x.start !== 'none' && x.start !== 'village_or_shipwreck';
        c.push(s('rp', 'ruined_portal', x.portalR, fromStart ? '#ow' : 's'));
    }
    if (x.bastion) c.push(s('ba', 'bastion', x.bastionR, 's'));
    if (x.fortress !== 'off') c.push(s('fo', 'fortress', x.fortressR, x.fortress === 'bastion' && x.bastion ? '#ba' : 's'));
    if (x.stronghold) c.push(s('sh', 'stronghold', x.strongholdR, 's'));
    if (hint) {
        // a twin of each condition measured from spawn (and of those measured from such a condition, from its twin)
        const twins: Node[] = [];
        const twin = (n: Node): Node | null => {
            if (n.t === 'any') { const k = n.c!.map(twin).filter(Boolean) as Node[]; return k.length === n.c!.length ? {t: 'any', id: 'h' + n.id, c: k} : null; }
            if (n.t !== 's' || n.s === 'stronghold') return null;
            if (n.at === 's') return {...n, id: 'h' + n.id, at: 'o', r: n.r! + (n.s === 'bastion' || n.s === 'fortress' ? HINT_REACH / 8 : HINT_REACH)};
            if (typeof n.at === 'string' && n.at[0] === '#' && twins.some(t => t.id === 'h' + n.at!.slice(1))) return {...n, id: 'h' + n.id, at: '#h' + n.at.slice(1)};
            return null;
        };
        for (const n of c) { const t = twin(n); if (t) twins.push(t); }
        c.push(...twins);
    }
    return {t: 'all', id: 'root', c};
}

// ---- the filter in the link: #p=<preset> when it is one unchanged, else the fields
const clampInt = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const RANGES = {startR: [16, 1000], portalR: [16, 1000], bastionR: [16, 1000], fortressR: [16, 1000], strongholdR: [200, 6000]} as const;

export function same(a: Filter, b: Filter) { return (Object.keys(a) as (keyof Filter)[]).every(k => a[k] === b[k]); }
export function writeFilter(p: URLSearchParams, x: Filter, presetKey: string | null) {
    const pre = presetByKey(presetKey);
    if (pre && same(pre.filter, x)) { p.set('p', pre.key); return; }
    p.set('s', x.start); p.set('sr', String(x.startR));
    p.set('rp', x.portal); if (x.portal !== 'off') p.set('rr', String(x.portalR));
    p.set('b', x.bastion ? String(x.bastionR) : '0');
    p.set('f', x.fortress); if (x.fortress !== 'off') p.set('fr', String(x.fortressR));
    if (x.stronghold) p.set('sh', String(x.strongholdR));
}
export function readFilter(p: URLSearchParams): {filter: Filter; preset: string | null} {
    const pre = presetByKey(p.get('p'));
    if (pre || !p.has('s')) { const k = pre ?? presetByKey(DEFAULT_PRESET)!; return {filter: {...k.filter}, preset: k.key}; }
    const start = Object.hasOwn(START_LABEL, p.get('s') ?? '') ? p.get('s') as StartKey : 'village';
    const portal = ['off', 'start', 'spawn'].includes(p.get('rp') ?? '') ? p.get('rp') as Filter['portal'] : 'off';
    const fortress = ['off', 'spawn', 'bastion'].includes(p.get('f') ?? '') ? p.get('f') as Filter['fortress'] : 'spawn';
    const b = clampInt(p.get('b'), 0, RANGES.bastionR[1], 150);
    const filter: Filter = {
        start, startR: clampInt(p.get('sr'), ...RANGES.startR, 100),
        portal, portalR: clampInt(p.get('rr'), ...RANGES.portalR, 100),
        bastion: b > 0, bastionR: b > 0 ? Math.max(RANGES.bastionR[0], b) : 150,
        fortress, fortressR: clampInt(p.get('fr'), ...RANGES.fortressR, 150),
        stronghold: p.has('sh'), strongholdR: clampInt(p.get('sh'), ...RANGES.strongholdR, 1800),
    };
    const match = PRESETS.find(q => same(q.filter, filter));
    return {filter, preset: match?.key ?? null};
}

// ---- route helpers
/** Compass word for the heading from (x0, z0) to (x1, z1) (north is −z). */
export function compass(x0: number, z0: number, x1: number, z1: number) {
    const a = (Math.atan2(x1 - x0, -(z1 - z0)) * 180 / Math.PI + 360) % 360;
    return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
}
