// src/lib/my-seed.ts — the Seed finder's "Search my seed" mode (issue #10): chains of steps inside one seed. A chain starts at a
// point (0, 0, the world spawn or one typed in), then each step is found near the step before it: a structure within r blocks,
// a biome patch within r blocks, or a cluster of structures close enough for one farm. Results are whole chains, nearest first.
// The engine is the Explorer's own finder in workers (demo/finder-api.js: exact structure placement and biome checks, the
// /locate biome search and the patch flood fill); nothing here generates terrain.
const load = (u: string) => import(/* @vite-ignore */ u);

export type Kind = 'structure' | 'biome' | 'cluster';
/** One step. structure: s (a src seed finder STRUCTURES key) and v (a variant: 'zombie', 'giant'); biome: b (a biome name);
 *  cluster: s and n (how many). r: how far from `f`, the place it's measured from: the step before (left out), 'start', an
 *  earlier step's index (0 = step 1), or a fixed place: 's' the world spawn, 'o' 0, 0, [x, z] a point. So a chain can mix
 *  steps relative to each other with searches around fixed places. */
export type From = 'start' | 's' | 'o' | number | [number, number];
export interface Step { k: Kind; s?: string; b?: string; v?: string; n?: number; r: number; f?: From }
export type Start = 'o' | 's' | [number, number];
export interface Chain { seed: string; start: Start; steps: Step[] }
/** What a step found: the point the next step measures from, and what to show. */
export interface Found { x: number; z: number; y?: number; dim: Dim; label: string; d: number; of?: string; detail?: string; members?: {x: number; z: number; label: string}[] }
type Dim = 'overworld' | 'nether' | 'end';
type Pt = {x: number; z: number};

/** Structures a cluster can be made of, and the range everything must be within (the AFK spot's mob-spawning reach). */
export const CLUSTERS: Record<string, {label: string; range: number}> = {
    swamp_hut: {label: 'witch huts', range: 128}, monument: {label: 'ocean monuments', range: 128}, pillager_outpost: {label: 'pillager outposts', range: 128},
};
export const VARIANTS: Record<string, {key: string; label: string; field: string; re: string}[]> = {
    village: [{key: 'zombie', label: 'Zombie (abandoned)', field: 'start', re: '/zombie/'}],
    ruined_portal: [{key: 'giant', label: 'Giant portal', field: 'template', re: 'giant_portal'}],
};
export const PRESETS: {key: string; label: string; chain: Omit<Chain, 'seed'>}[] = [
    {key: 'quad-huts', label: 'Quad witch huts', chain: {start: 'o', steps: [{k: 'cluster', s: 'swamp_hut', n: 4, r: 10000}]}},
    {key: 'triple-huts', label: 'Triple witch huts', chain: {start: 'o', steps: [{k: 'cluster', s: 'swamp_hut', n: 3, r: 5000}]}},
    {key: 'double-huts', label: 'Double witch huts', chain: {start: 's', steps: [{k: 'cluster', s: 'swamp_hut', n: 2, r: 3000}]}},
    {key: 'double-monuments', label: 'Double ocean monuments', chain: {start: 'o', steps: [{k: 'cluster', s: 'monument', n: 2, r: 5000}]}},
    {key: 'village-portal', label: 'Village next to a ruined portal', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 1500}, {k: 'structure', s: 'ruined_portal', r: 150}]}},
    {key: 'mushroom-spawn', label: 'Mushroom island near spawn', chain: {start: 's', steps: [{k: 'biome', b: 'mushroom_fields', r: 3000}]}},
    {key: 'stronghold-village', label: 'Stronghold under a village', chain: {start: 's', steps: [{k: 'structure', s: 'stronghold', r: 3000}, {k: 'structure', s: 'village', r: 150}]}},
    {key: 'chain', label: 'Village, then a mushroom island, then a stronghold', chain: {start: 's', steps: [{k: 'structure', s: 'village', r: 500}, {k: 'biome', b: 'mushroom_fields', r: 2500}, {k: 'structure', s: 'stronghold', r: 2500}]}},
];

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.z - b.z);
/** A point in another dimension: the Nether is the Overworld ÷ 8; the End has its own origin. */
function into(p: Pt, from: Dim, to: Dim): Pt {
    if (from === to) return p;
    if (to === 'end' || from === 'end') return {x: 0, z: 0};
    return to === 'nether' ? {x: Math.floor(p.x / 8), z: Math.floor(p.z / 8)} : {x: p.x * 8, z: p.z * 8};
}

/** The smallest circle around some points (brute force over pairs and triples: a cluster has at most 16 corners). */
function enclosing(pts: Pt[]): {x: number; z: number; r: number} {
    const inside = (c: {x: number; z: number; r: number}) => pts.every(p => dist(p, c) <= c.r + 1e-7);
    let best = {x: pts[0].x, z: pts[0].z, r: Infinity};
    const take = (c: {x: number; z: number; r: number} | null) => { if (c && c.r < best.r && inside(c)) best = c; };
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const c = {x: (pts[i].x + pts[j].x) / 2, z: (pts[i].z + pts[j].z) / 2}; take({...c, r: dist(pts[i], c)});
        for (let k = j + 1; k < pts.length; k++) take(circum(pts[i], pts[j], pts[k]));
    }
    return best.r === Infinity ? {x: pts[0].x, z: pts[0].z, r: 0} : best;
}
function circum(a: Pt, b: Pt, c: Pt) {
    const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
    if (Math.abs(d) < 1e-9) return null;
    const a2 = a.x * a.x + a.z * a.z, b2 = b.x * b.x + b.z * b.z, c2 = c.x * c.x + c.z * c.z;
    const x = (a2 * (b.z - c.z) + b2 * (c.z - a.z) + c2 * (a.z - b.z)) / d, z = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
    return {x, z, r: dist({x, z}, a)};
}

/** What a search will probably find and cost, before it runs (estimate()): expected matches per step, the expected number of
 *  whole chains, the chance of at least one, and a rough time. */
export interface Estimate { steps: {expected: number; note: string}[]; chains: number; chance: number; seconds: number }
/** Rough seconds per search job, by kind (on a few workers): measured on a desktop, so a phone's will be longer. */
const JOB_S = {structure: 0.05, biome: 0.5, cluster: 1.5};

/** The search: one pool of finder workers for a seed and version. */
export class ChainSearch {
    stopped = false;
    private pool: any; private Q: any; private VBIOMES: string[] = []; private spiralLength: (r: number) => number = r => (2 * r + 1) ** 2;
    private details = new Map<string, any>();
    constructor(private seed: string, private version: string, private onStatus: (t: string) => void) {}

    async ready() {
        const api: any = await load('/demo/finder-api.js');
        this.Q = await load('/demo/seedfinder/query.js');
        ({VBIOMES: this.VBIOMES} = await load('/demo/exact.js'));
        ({spiralLength: this.spiralLength} = await load('/demo/vanilla/biome-locate.js'));
        const data = await api.loadFinderData({version: this.version, onProgress: (t: string) => this.onStatus(t)});
        this.pool = new api.FinderPool(data.pack);
        return data;
    }
    stop() { this.stopped = true; this.pool?.terminate(); }

    /** The world spawn's chunk (the game's spawn search, as the Spawn tool works it out), as a point. */
    async spawn(): Promise<Pt> {
        const api: any = await load('/demo/spawn-api.js');
        const w = new api.SpawnWorker();
        await api.loadSpawnData({version: this.version, onPack: (pack: any, o: any) => w.data(pack, o?.templates)});
        try { const r = await w.ask({op: 'origin', seed: this.seed}); return {x: r.origin.x, z: r.origin.z}; } finally { w.terminate?.(); }
    }

    /** Every chain, nearest first, handed to onChain as it's found; at most `max`. The first step keeps its `first` nearest
     *  matches, later steps their `each` nearest to the step before. */
    /** Estimate a chain from samples of this seed: each step's structures counted around the start (biome checks included),
     *  biome patches counted on a coarse map of about 8,000 blocks square, clusters from how often the structures sit close.
     *  The densities are kept, so changing a distance re-estimates at once. */
    async estimate(chain: Omit<Chain, 'seed'>, {first = 40, each = 3} = {}): Promise<Estimate> {
        const centre: Pt = chain.start === 's' ? await (this.spawnP ??= this.spawn()) : chain.start === 'o' ? {x: 0, z: 0} : {x: chain.start[0], z: chain.start[1]};
        const steps: Estimate['steps'] = [];
        let chains = 1, reach = 1, seconds = chain.start === 's' && !this.spawnDone ? 1 : 0;
        this.spawnDone = true;
        for (let i = 0; i < chain.steps.length; i++) {
            const s = chain.steps[i], dim = this.dimOf(s), d = await this.density(s, into(centre, 'overworld', dim), dim);
            const expected = d * Math.PI * s.r * s.r, relative = i > 0 && (s.f === undefined || typeof s.f === 'number');
            const cap = relative ? each : first, used = Math.min(cap, expected);
            seconds += (relative ? reach : 1) * JOB_S[s.k] * (s.k === 'biome' ? Math.max(1, Math.min(cap, Math.ceil(expected))) : 1);
            chains *= relative ? Math.min(expected, cap) : used;
            reach *= Math.max(1, Math.ceil(used));
            steps.push({expected, note: expected >= 10 ? `about ${Math.round(expected)} in range` : expected >= 1 ? `about ${expected.toFixed(1)} in range` :
                expected >= 0.05 ? `about ${expected.toFixed(2)} in range: a larger distance helps` : 'very rare at this distance'});
        }
        return {steps, chains, chance: 1 - Math.exp(-chains), seconds: seconds / Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)) + 0.5};
    }
    private spawnP: Promise<Pt> | null = null; private spawnDone = false;
    private dens = new Map<string, Promise<number>>();
    /** Matches per block² near `c`: structures, biome patches or clusters (0 when none turned up in the sample). */
    private density(s: Step, c: Pt, dim: Dim): Promise<number> {
        const key = [s.k, s.s, s.b, s.v, s.n, dim].join('|');
        if (!this.dens.has(key)) this.dens.set(key, (async () => {
            if (s.k === 'biome') {   // patches on a coarse map: 2 × 2 tiles of 64 × 64 samples, 64 blocks apart, around c
                const id = this.VBIOMES.indexOf('minecraft:' + s.b), S = 64, bpp = 64, span = S * bpp;
                const tx = Math.floor(c.x / span), tz = Math.floor(c.z / span);
                const tiles = await Promise.all([[tx - 1, tz - 1], [tx, tz - 1], [tx - 1, tz], [tx, tz]].map(([x, z]) => this.pool.run({op: 'grid', seed: this.seed, dim: 'overworld', tx: x, tz: z, bpp, S, y: 64})));
                const W = 2 * S, grid = new Uint8Array(W * W);
                tiles.forEach((t: any, k) => { const ox = (k % 2) * S, oz = (k >> 1) * S; for (let j = 0; j < S; j++) for (let q = 0; q < S; q++) grid[(oz + j) * W + ox + q] = t.ids[j * S + q] === id ? 1 : 0; });
                let patches = 0;
                for (let k = 0; k < grid.length; k++) if (grid[k] === 1) {   // count 4-connected patches
                    patches++; const st = [k]; grid[k] = 2;
                    while (st.length) { const v = st.pop()!, x = v % W, z = (v - x) / W;
                        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, nz = z + dz, n = nz * W + nx; if (nx >= 0 && nz >= 0 && nx < W && nz < W && grid[n] === 1) { grid[n] = 2; st.push(n); } } }
                }
                return patches / (W * bpp) ** 2;
            }
            const {set, filter} = this.target(s), R = dim === 'nether' ? 1500 : s.k === 'cluster' ? 6000 : 4000;
            const res = await this.pool.nearest({seed: this.seed, dim, set, x: c.x, z: c.z, n: 400, filter, maxDist: R, timeLimit: 30000});
            const sts = (res.starts as any[]).filter(st => Math.hypot(st.x - c.x, st.z - c.z) <= R);
            if (s.k === 'structure') return sts.length / (Math.PI * R * R);
            // clusters: groups whose centres are close enough (the real check also needs their outlines: about half pass)
            const n = Math.max(2, s.n ?? 2), range = CLUSTERS[s.s!]?.range ?? 128, near = (p: any, q: any) => Math.hypot(p.x - q.x, p.z - q.z) <= 2 * range;
            let groups = 0;
            const grow = (g: any[], from: number) => { if (g.length === n) { groups++; return; } for (let i = from; i < sts.length && groups < 500; i++) if (g.every(m => near(m, sts[i]))) grow([...g, sts[i]], i + 1); };
            for (let i = 0; i < sts.length; i++) grow([sts[i]], i + 1);
            return 0.5 * groups / (Math.PI * R * R);
        })());
        return this.dens.get(key)!;
    }

    async run(chain: Chain, onChain: (found: Found[]) => void, {max = 20, first = 40, each = 3, onProgress = (_f: number) => {}} = {}) {
        let count = 0, spawn: Promise<Pt> | null = null;
        const spawnPt = () => spawn ??= this.spawn();
        const fixed = async (f: 's' | 'o' | [number, number]): Promise<Pt> => f === 'o' ? {x: 0, z: 0} : f === 's' ? spawnPt() : {x: f[0], z: f[1]};
        const start = await fixed(chain.start);
        // where a step measures from, and in which dimension: the step before, an earlier step, the start or a fixed place
        const anchor = async (f: From | undefined, i: number, path: Found[]): Promise<[Pt, Dim]> => {
            if (f === undefined) return i ? [path[i - 1], path[i - 1].dim] : [start, 'overworld'];
            if (typeof f === 'number') return f >= 0 && f < i ? [path[f], path[f].dim] : [start, 'overworld'];
            return f === 'start' ? [start, 'overworld'] : [await fixed(f), 'overworld'];
        };
        // a search around a fixed place gives the same answer whatever came before: asked once
        const cache = new Map<string, Promise<Found[]>>();
        const walk = async (i: number, path: Found[]): Promise<void> => {
            if (this.stopped || count >= max) return;
            if (i === chain.steps.length) { count++; onChain(path); return; }
            const step = chain.steps[i], dim = this.dimOf(step), [at, atDim] = await anchor(step.f, i, path), a = into(at, atDim, dim);
            const relative = step.f === undefined || typeof step.f === 'number', k = i === 0 || !relative ? first : each;
            this.onStatus(`Step ${i + 1} of ${chain.steps.length}: looking near ${Math.round(a.x)}, ${Math.round(a.z)}…`);
            const key = relative ? '' : `${i}|${a.x}|${a.z}`;
            const found = await (key ? (cache.get(key) ?? (cache.set(key, this.find(step, a, dim, k)), cache.get(key)!)) : this.find(step, a, dim, k));
            const of = step.f === undefined ? (i ? 'the step before' : 'the start') : typeof step.f === 'number' ? `step ${step.f + 1}`
                : step.f === 'start' ? 'the start' : step.f === 's' ? 'spawn' : step.f === 'o' ? '0, 0' : `${step.f[0]}, ${step.f[1]}`;
            for (let q = 0; q < found.length; q++) {
                await walk(i + 1, [...path, {...found[q], of}]);
                if (i === 0) onProgress((q + 1) / found.length);   // progress: through the first step's matches
                if (this.stopped || count >= max) return;
            }
        };
        await walk(0, []);
        return count;
    }

    private dimOf(step: Step): Dim { return step.k === 'biome' ? 'overworld' : (this.Q.STRUCTURE_BY_KEY[step.s!]?.dim ?? 'overworld'); }

    private find(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        return step.k === 'biome' ? this.biomes(step, a, k) : step.k === 'cluster' ? this.clusters(step, a, dim, k) : this.structures(step, a, dim, k);
    }

    private target(step: Step) {
        const S = this.Q.STRUCTURE_BY_KEY[step.s!], set = 'minecraft:' + S.set;
        const v = VARIANTS[step.s!]?.find(x => x.key === step.v);
        const filter = {...(S.ids ? {ids: S.ids.map((x: string) => 'minecraft:' + x)} : {}), ...(S.ship ? {field: 'ship', re: 'ship'} : {}), ...(v ? {field: v.field, re: v.re} : {})};
        return {S, set, filter: Object.keys(filter).length ? filter : null, label: (v ? v.label.split(' ')[0] + ' ' : '') + S.label};
    }

    /** The nearest structures within r of a, at the position /locate reports. */
    private async structures(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        const {set, filter, label} = this.target(step);
        const res = await this.pool.nearest({seed: this.seed, dim, set, x: a.x, z: a.z, n: k + 4, filter, maxDist: step.r + 200});
        return (res.starts as any[]).map(st => ({x: st.lx ?? st.x, z: st.lz ?? st.z, y: st.y, dim, label: labelOf(label, st), d: dist(a, {x: st.lx ?? st.x, z: st.lz ?? st.z})}))
            .filter(f => f.d <= step.r).sort((p, q) => p.d - q.d).slice(0, k);
    }

    /** The nearest separate patches of a biome within r of a, each at its middle (the Explorer's biome stepping). */
    private async biomes(step: Step, a: Pt, k: number): Promise<Found[]> {
        const id = this.VBIOMES.indexOf('minecraft:' + step.b), out: Found[] = [], skip: number[] = [];
        if (id < 0) return out;
        const total = Math.min(this.spiralLength(Math.ceil(step.r / 32)), this.spiralLength(200));
        while (out.length < k && !this.stopped) {
            const hit = await this.biomeHit([id], a, total, skip);
            if (!hit || dist(a, hit) > step.r) break;
            const p = await this.pool.run({op: 'patch', seed: this.seed, dim: 'overworld', ids: [id], x: hit.x, y: hit.y, z: hit.z});
            for (const c of p.cells) skip.push(c);
            out.push({x: p.mid.x, z: p.mid.z, y: p.mid.y, dim: 'overworld', label: biomeLabel(step.b!), d: dist(a, p.mid), detail: `about ${(p.samples * 1024).toLocaleString('en-GB')} blocks²`});
        }
        return out;
    }
    /** /locate biome over the spiral, in ranges on every worker; the answer is the first hit along the spiral. */
    private async biomeHit(ids: number[], a: Pt, total: number, skip: number[]) {
        const bounds = [0, Math.min(total, 1024)];
        while (bounds.at(-1)! < total) bounds.push(Math.min(total, bounds.at(-1)! + 6144));
        const jobs = bounds.slice(1).map((b, i) => this.pool.run({op: 'biome', seed: this.seed, dim: 'overworld', ids, x: Math.round(a.x), y: 64, z: Math.round(a.z), i0: bounds[i], i1: b, skip}));
        for (const j of jobs) { const r = await j; if (r.hit) return r.hit; }
        return null;
    }

    /** Groups of n structures whose outlines all fit within the farm range of one AFK spot, that spot within r of a. */
    private async clusters(step: Step, a: Pt, dim: Dim, k: number): Promise<Found[]> {
        const {set, filter, label} = this.target(step), n = Math.max(2, step.n ?? 2), range = CLUSTERS[step.s!]?.range ?? 128;
        const res = await this.pool.nearest({seed: this.seed, dim, set, x: a.x, z: a.z, n: 400, filter, maxDist: step.r + 2 * range, timeLimit: 60000});
        const sts: any[] = res.starts, near = (p: any, q: any) => Math.hypot(p.x - q.x, p.z - q.z) <= 2 * range + 64;
        const groups: any[][] = [];
        const grow = (g: any[], from: number) => {
            if (g.length === n) { groups.push(g); return; }
            for (let i = from; i < sts.length; i++) if (g.every(m => near(m, sts[i]))) grow([...g, sts[i]], i + 1);
        };
        for (let i = 0; i < sts.length && groups.length < 2000; i++) grow([sts[i]], i + 1);
        const out: Found[] = [];
        for (const g of groups) {
            if (this.stopped) break;
            const boxes = await Promise.all(g.map(st => this.box(set, st)));
            const corners = boxes.flatMap(b => [{x: b[0], z: b[2]}, {x: b[3] + 1, z: b[2]}, {x: b[0], z: b[5] + 1}, {x: b[3] + 1, z: b[5] + 1}]);
            const c = enclosing(corners);
            if (c.r > range) continue;
            const spot = {x: Math.round(c.x), z: Math.round(c.z)}, d = dist(a, spot);
            if (d > step.r) continue;
            out.push({...spot, dim, label: `${n} ${CLUSTERS[step.s!]?.label ?? label}`, d,
                detail: `AFK spot within ${Math.ceil(c.r)} blocks of every part (range ${range})`,
                members: g.map(st => ({x: st.lx ?? st.x, z: st.lz ?? st.z, label: labelOf(label, st)}))});
        }
        return out.sort((p, q) => p.d - q.d).slice(0, k);
    }
    private async box(set: string, st: any): Promise<number[]> {
        const key = set + '|' + st.cx + '|' + st.cz;
        if (!this.details.has(key)) this.details.set(key, this.pool.run({op: 'detail', seed: this.seed, dim: 'overworld', set, cx: st.cx, cz: st.cz}).then((d: any) => d.detail?.bb ?? null));
        return (await this.details.get(key)) ?? [st.x - 4, 0, st.z - 4, st.x + 4, 0, st.z + 4];
    }
}

const biomeLabel = (b: string) => b.split('_').map((w, i) => i ? w : w[0].toUpperCase() + w.slice(1)).join(' ');
const labelOf = (label: string, st: any) => {
    const t = String(st.id ?? '').replace('minecraft:', '').replace(/^village_/, '');
    return /^(minecraft:)?village_/.test(String(st.id)) ? `${t[0].toUpperCase() + t.slice(1)} village` : label;
};

const fromOf = (f: any, i: number): From | undefined =>
    f === 'start' || f === 's' || f === 'o' ? f : Number.isInteger(f) && f >= 0 && f < i ? f : Array.isArray(f) ? [Math.round(+f[0] || 0), Math.round(+f[1] || 0)] : undefined;
/** A chain in the link (compact JSON, base64url) and back. */
export function encodeChain(c: Omit<Chain, 'seed'>) { return btoa(JSON.stringify(c)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
export function decodeChain(t: string): Omit<Chain, 'seed'> | null {
    try {
        const c = JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/')));
        const start: Start = c.start === 's' || c.start === 'o' ? c.start : Array.isArray(c.start) ? [Math.round(+c.start[0] || 0), Math.round(+c.start[1] || 0)] : 'o';
        const steps: Step[] = (Array.isArray(c.steps) ? c.steps : []).slice(0, 8).filter((s: any) => ['structure', 'biome', 'cluster'].includes(s?.k))
            .map((s: any, i: number) => ({k: s.k, s: s.s && String(s.s).slice(0, 40), b: s.b && String(s.b).slice(0, 40), v: s.v && String(s.v).slice(0, 20), n: s.n ? Math.min(4, Math.max(2, Math.round(s.n))) : undefined, r: Math.min(30000, Math.max(16, Math.round(+s.r || 500))), f: fromOf(s.f, i)}));
        return steps.length ? {start, steps} : null;
    } catch { return null; }
}
