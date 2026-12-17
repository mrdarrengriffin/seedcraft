// seedfinder/search.js — the seed finder's search, run in its workers (worker.js) and in Node tests. Everything it reports
// is decided by the exact engine (demo/vanilla); the cheaper stages before it only rule seeds out.
//
// A seed's structure layout depends only on its lower 48 bits (java.util.Random keeps 48 bits of its seed), its biomes on all
// 64. So the search walks "structure seeds" L (lower 48 bits) and, for the few whose layout can satisfy the query, the 65,536
// seeds that share it (upper 16 bits U):
//
//   1. layout(L): every structure condition's candidate chunks from the placement arithmetic (rng.js, allocation-free), then
//      the engine's own placement test (frequency, exclusion zones). Nether and End conditions are decided here, exactly:
//      both dimensions' terrain, biomes and structures depend only on the lower 48 bits.
//   2. seed(L, U), cheap pass: the seed's climate noises only (vanilla/density.js samplers, built lazily): biome conditions are
//      decided; a structure candidate is ruled out when its generation point's biome can't be one it allows (checked one
//      climate parameter at a time against the biome table's intervals, then the biome itself); the spawn search. A query
//      that is still undecided goes on to
//   3. the full engine for that seed (terrain, biomes, structure starts: vanilla/structures/locate.js startAt, the same code
//      the Explorer's finder uses): structure conditions decided exactly.
//
// Conditions are three-valued (no / yes / maybe) through all/any/none/at-least-k groups; children run cheapest first. An
// at-least-k group ('k') asks every child (it stops only when k can't be reached), so a match's score, how many of its
// children hold, is known (the Manhunt preset ranks seeds by it).
import { createDensityContext, SamplerContext } from '../vanilla/density.js';
import { createBiomeSource, overworldTable } from '../vanilla/biomes.js';
import { createGenerator } from '../vanilla/terrain.js';
import { createChunkGenerator } from '../vanilla/chunkgen.js';
import { detectWorldgenVersion, isLegacyWorldgen } from '../vanilla/version.js';
import { createLegacyDensity, K_POINT } from '../vanilla/legacy/density.js';
import { createLegacyGenerator } from '../vanilla/legacy/terrain.js';
import { createStructureGenerator, STRUCTURE_SETS } from '../vanilla/structures/index.js';
import { createLocator } from '../vanilla/structures/locate.js';
import { StructurePlacement, generateRingPositions } from '../vanilla/structures/placement.js';
import { STRUCTURE_TYPES } from '../vanilla/structures/types.js';
import { largeFeatureRandom } from '../vanilla/structures/util.js';
import { createTags } from '../vanilla/structures/tags.js';
import { setLower, potential, OUT, seedOf } from './rng.js';
import { spawnSearch, spawnBlock, legacySpawnSource } from './spawn.js';
import { STRUCTURE_BY_KEY, CAVE_BIOMES, normalise, nodes, gridStep } from './query.js';

const F = 0, T = 1, M = 2;                     // no, yes, maybe
const SPAWN_REACH = 2600;                      // the spawn search ends within 2048 + 512 blocks of 0, 0 (+ the chunk)
const NETHER_SPAWN_REACH = Math.ceil(SPAWN_REACH / 8) + 1;   // the same for the spawn's Nether point (x, z ÷ 8)
const SURFACE_QY = 64;                         // biome conditions read the surface biome: the biome at y 256 (see surfaceBiome)
const DIMS = ['temperature', 'vegetation', 'continents', 'erosion', 'depth', 'ridges'];   // climate parameter order (biomes.js)
const STAGED = [0, 1, 3, 2, 5];                // the five y-independent parameters, cheapest first
const quant = v => Math.trunc(Math.fround(v * 10000));
const RING_MOVE = 112 + 16;                    // a stronghold ring position moves at most 112 blocks (its biome search)
// While only the spawn chunk is known (exact mode, before the spawn block is worked out), spawn is measured from the chunk's
// middle (corner + 8): every column of the chunk is within 8√2 blocks of it, and its Nether point (÷ 8) within √2 of the
// middle's. The spawn block is in the spawn chunk unless that chunk has no dry column at all (then the game looks in the
// chunks around it, up to 5 away); such seeds can be missed, never wrongly reported.
const SPAWN_SLACK = 12, NETHER_SPAWN_SLACK = 2;

const and3 = (a, b) => a === F || b === F ? F : a === T && b === T ? T : M;
const not3 = a => a === T ? F : a === F ? T : M;
/** An at-least-k group: yes once k children hold, no as soon as k can't be reached (it stops there), else maybe. Every child
 *  is asked (not only until k hold), each one's value going into `kids`, so a match's score is known. */
function atLeast(n, each, kids = []) {
    let t = 0, m = 0, left = n.c.length;
    for (const c of n.c) {
        const v = each(c); kids.push(v); left--;
        if (v === T) t++; else if (v === M) m++;
        if (t + m + left < n.k) return F;
    }
    return t >= n.k ? T : M;
}

export class Searcher {
    /** loader: {json(path under data/)}; templates(id) → parsed structure template | null. */
    constructor(loader, templates) {
        this.loader = loader; this.templates = templates;
        this.version = detectWorldgenVersion(loader);
        this.legacy = isLegacyWorldgen(this.version);   // before 26.3: the older generator (vanilla/legacy/), in doubles
        this.settings = loader.json('minecraft/worldgen/noise_settings/overworld.json');
        this.tags = createTags(loader);
        // structure sets of every dimension, with the engine's placements (the exclusion zones look each other up here)
        this.sets = new Map();
        for (const [dim, ids] of Object.entries(STRUCTURE_SETS)) for (const id of ids) {
            if (this.sets.has(id)) { this.sets.get(id).dims.add(dim); continue; }
            let json; try { json = loader.json(`minecraft/worldgen/structure_set/${id.slice(10)}.json`); } catch { continue; }
            this.sets.set(id, {id, json, dims: new Set([dim]), structures: json.structures.map(e => e.structure)});
        }
        for (const s of this.sets.values()) s.placement = new StructurePlacement(s.json.placement, this.sets);
        this.structureDefs = new Map();
        // the biome table: per climate parameter, the interval boundaries (a value on one is a tie in the game's search)
        const tab = overworldTable(this.version);
        this.table = tab;
        this.biomeIndex = new Map(tab.BIOMES.map((b, i) => [b, i]));
        this.surfaceBiomes = tab.BIOMES.filter(b => !CAVE_BIOMES.has(b.slice(10)));
        this.edges = DIMS.map(() => new Set());
        this.cover = DIMS.map(() => [Infinity, -Infinity]);   // what the surface entries cover, per parameter
        const E = tab.ENTRIES, I = tab.INTERVALS;
        for (let e = 0; e < E.length; e += 8) for (let d = 0; d < 6; d++) {
            const i = E[e + 1 + d], lo = I[i * 2], hi = I[i * 2 + 1];
            this.edges[d].add(lo); this.edges[d].add(hi);
            if (!CAVE_BIOMES.has(tab.BIOMES[E[e]].slice(10))) { this.cover[d][0] = Math.min(this.cover[d][0], lo); this.cover[d][1] = Math.max(this.cover[d][1], hi); }
        }
        this.biomeSpecs = new Map();
        this.placeholderSg = new Map();
    }

    /** What the loaded data offers: version, structure keys present, surface biomes. */
    info() {
        const keys = Object.values(STRUCTURE_BY_KEY).filter(S => this.sets.has('minecraft:' + S.set)).map(S => S.key);
        return {version: this.version, structures: keys, biomes: this.surfaceBiomes.map(b => b.slice(10))};
    }

    // ---- the biome table, per set of biomes: the intervals of each climate parameter its surface cells span
    biomeSpec(names) {
        const key = [...names].sort().join(',');
        let s = this.biomeSpecs.get(key);
        if (s) return s;
        const want = new Set([...names].map(n => n.includes(':') ? n : 'minecraft:' + n));
        const ids = new Set([...want].map(n => this.biomeIndex.get(n)).filter(i => i !== undefined));
        const surfaceOnly = [...want].every(n => !CAVE_BIOMES.has(n.slice(10)));
        const E = this.table.ENTRIES, I = this.table.INTERVALS, iv = DIMS.map(() => []);
        for (let e = 0; e < E.length; e += 8) {
            if (!ids.has(E[e])) continue;
            for (let d = 0; d < 6; d++) { const i = E[e + 1 + d]; iv[d].push([I[i * 2], I[i * 2 + 1]]); }
        }
        // merge each parameter's intervals (sorted, touching ones joined)
        const merged = iv.map(list => {
            list.sort((a, b) => a[0] - b[0]);
            const out = [];
            for (const [lo, hi] of list) { const l = out[out.length - 1]; if (l && lo <= l[1]) l[1] = Math.max(l[1], hi); else out.push([lo, hi]); }
            return out;
        });
        // the parameters worth reading first: those the wanted cells cover least of (a parameter they cover whole rules nothing out)
        const frac = d => merged[d].reduce((a, [lo, hi]) => a + Math.max(0, Math.min(hi, this.cover[d][1]) - Math.max(lo, this.cover[d][0])), 0) / Math.max(1, this.cover[d][1] - this.cover[d][0]);
        const order = STAGED.filter(d => frac(d) < 0.999).sort((a, b) => frac(a) - frac(b));
        s = {want, ids, surfaceOnly, iv: merged, order};
        this.biomeSpecs.set(key, s);
        return s;
    }
    structureDef(id) {
        let s = this.structureDefs.get(id);
        if (!s) {
            const def = this.loader.json(`minecraft/worldgen/structure/${id.replace(/^minecraft:/, '')}.json`);
            s = {id, def, type: def.type.replace('minecraft:', ''), biomes: this.tags.biomeSet(def.biomes)};
            s.spec = this.biomeSpec([...s.biomes]);
            this.structureDefs.set(id, s);
        }
        return s;
    }

    // ---- the query
    setQuery(q) {
        this.q = normalise(q);
        this.all = nodes(this.q);
        this.byId = new Map(this.all.map(n => [n.id, n]));
        for (const n of this.all) {
            n._cost = undefined;
            if (n.t === 's' || n.t === 'q') {
                const S = STRUCTURE_BY_KEY[n.s], set = this.sets.get('minecraft:' + S.set);
                n._S = S; n._set = set; n._dim = S.dim;
                n._ids = set ? new Set((S.ids ?? set.structures.map(x => x.slice(10))).map(x => 'minecraft:' + x).filter(x => set.structures.includes(x))) : new Set();
            }
            if (n.t === 'b') n._spec = this.biomeSpec(n.b);
        }
        for (const n of this.all) if (n.t === 's' || n.t === 'q') n._bound = this.bound(n);
        const cost = n => n._cost ??= n.t === 'b' ? (n.m === 'at' ? 2 : n.m === 'near' ? 5 : 8) + (n.at === 's' ? 3 : 0) + (typeof n.at === 'string' && n.at[0] === '#' ? cost(this.byId.get(n.at.slice(1))) : 0)
            : n.t === 's' || n.t === 'q' ? (n._dim !== 'overworld' ? 1.5 : n._set?.placement.type === 'concentric_rings' ? 9 : 1) + (n.at === 's' ? 3 : 0) + (typeof n.at === 'string' && n.at[0] === '#' ? cost(this.byId.get(n.at.slice(1))) : 0)
            : n.c.reduce((a, c) => a + cost(c), 0);
        for (const n of this.all) if (n.c) n.c.sort((a, b) => cost(a) - cost(b));
        this.needsLayout = this.all.some(n => (n.t === 's' || n.t === 'q'));
        this.scored = this.all.filter(n => n.t === 'k');
        this.roughUseful = this.all.some(n => (n.t === 's' || n.t === 'q') && n.at === 's');
        // conditions measured from the spawn (directly or through another condition): with setExactSpawn, a seed is checked
        // from the spawn chunk first, with room for wherever the spawn block is in it, and then from the exact spawn block
        const fromSpawn = n => { for (let k = 0; n && k < 64; k++) { if (n.at === 's') return true; if (typeof n.at !== 'string' || n.at[0] !== '#') return false; n = this.byId.get(n.at.slice(1)); } return false; };
        this.spawnBased = this.all.some(n => (n.t === 's' || n.t === 'q' || n.t === 'b') && fromSpawn(n));
        // each condition's side: +1, or -1 under an odd number of 'none' groups (there the room is taken off, not added, so
        // the first check still lets through every seed the exact one would)
        const side = (n, s) => { n._side = s; for (const c of n.c ?? []) side(c, n.t === 'none' ? -s : s); };
        side(this.q, 1);
        return this.q;
    }
    /** fn(seed) → {pos: [x, y, z], fallback}: the exact spawn block (exact-spawn.js). Conditions measured from the spawn are then
     *  decided from that block, not from the spawn chunk's corner. */
    setExactSpawn(fn) { this.exactSpawn = fn; }
    get exactMode() { return !!(this.exactSpawn && this.spawnBased); }
    /** A condition's radius in a context: while the spawn is known only to its chunk (cx.loose), a condition measured straight
     *  from it gets the room the spawn block can be from the chunk's middle (more under a 'none': less). */
    radius(n, cx) {
        if (!cx?.loose || n.at !== 's') return n.r;
        return Math.max(0, n.r + (n._side ?? 1) * (n._dim === 'nether' ? NETHER_SPAWN_SLACK : SPAWN_SLACK));
    }
    /** The circle every start a structure condition can count lies in: [x, z, radius] (the anchor's own reach added). */
    bound(n) {
        if (n._bound) return n._bound;
        const extra = n.t === 'q' ? n.span : 0;
        let b;
        if (n.at === 'o') b = [0, 0, n.r + extra];
        else if (n.at === 's') b = [0, 0, n.r + extra + (n._dim === 'nether' ? NETHER_SPAWN_REACH : SPAWN_REACH)];
        else if (Array.isArray(n.at)) b = [n.at[0], n.at[1], n.r + extra];
        else { const ref = this.bound(this.byId.get(n.at.slice(1))); b = [ref[0], ref[1], ref[2] + n.r + extra]; }
        return n._bound = b;
    }

    // ================================================================ stage 1: the structure layout of L (lower 48 bits)
    /** null when no seed with these lower 48 bits can match; else the layout the seeds of this family share. */
    layout(L) {
        const lay = {L, seed: BigInt(L), cands: new Map(), dimRes: new Map(), stubs: new Map(), nether: null, end: null};
        if (!this.needsLayout) return lay;
        setLower(L);
        const v = this.eval48(this.q, lay);
        return v === F ? null : lay;
    }
    eval48(n, lay) {
        if (n.t === 'k') return atLeast(n, c => this.eval48(c, lay));
        if (n.t === 'all' || n.t === 'any' || n.t === 'none') {
            let acc = n.t === 'all' ? T : F;
            for (const c of n.c) {
                const v = this.eval48(c, lay);
                if (n.t === 'all') { acc = and3(acc, v); if (acc === F) return F; }
                else { acc = acc === T || v === T ? T : acc === M || v === M ? M : F; if (acc === T) break; }
            }
            return n.t === 'none' ? not3(acc) : acc;
        }
        if (n.t === 'b') return M;
        if (n._dim !== 'overworld') return this.dimNode(n, lay).v;
        const cands = this.candidates(n, lay);
        if (cands.length < n.n) return F;
        if (n.t === 'q' && !cluster(cands, n.n, n.span, this.anchors48(n), n.r)) return F;
        // measured from another Overworld structure condition: its starts can only be at its candidates, so at least n of this
        // node's candidates must be within reach of one of them (a ruined portal near a village near 0, 0: most layouts end here)
        if (n.t === 's' && typeof n.at === 'string' && n.at[0] === '#') {
            const ref = this.byId.get(n.at.slice(1));
            if (ref && (ref.t === 's' || ref.t === 'q') && ref._dim === 'overworld') {
                const rc = this.candidates(ref, lay);
                let k = 0;
                for (const c of cands) {
                    const reach = n.r + (c.ring !== undefined ? RING_MOVE : 0);
                    if (rc.some(a => dist([a.lx, a.lz], c) <= reach + (a.ring !== undefined ? RING_MOVE : 0)) && ++k >= n.n) break;
                }
                if (k < n.n) return F;
            }
        }
        return M;
    }
    /** Fixed anchor points for the 48-bit stage, or null when they aren't known yet (spawn, another structure). */
    anchors48(n) { return n.at === 'o' ? [[0, 0]] : Array.isArray(n.at) ? [n.at] : null; }

    /** The node's candidate chunks: placement positions within its bound circle that pass the engine's placement test. */
    candidates(n, lay) {
        let c = lay.cands.get(n.id);
        if (c) return c;
        c = [];
        const set = n._set;
        if (!set || !n._ids.size) { lay.cands.set(n.id, c); return c; }
        const p = set.placement, off = p.locateOffset ?? [0, 0, 0], [bx, bz, R] = n._bound, R2 = R * R;
        const state = {seed: lay.seed, ringPositions: pp => (lay.rings ??= new Map()).get(pp) ?? lay.rings.set(pp, generateRingPositions(lay.seed, pp, {getNoiseBiome: () => null}, new Set())).get(pp)};
        if (p.type === 'random_spread') {
            const sp = p.spacing;
            const c0x = Math.floor((bx - R - off[0]) / 16), c1x = Math.floor((bx + R - off[0]) / 16);
            const c0z = Math.floor((bz - R - off[2]) / 16), c1z = Math.floor((bz + R - off[2]) / 16);
            for (let gz = Math.floor(c0z / sp); gz <= Math.floor(c1z / sp); gz++) for (let gx = Math.floor(c0x / sp); gx <= Math.floor(c1x / sp); gx++) {
                potential(sp, p.separation, p.triangular, p.salt, gx, gz);
                const cx = OUT[0], cz = OUT[1], lx = cx * 16 + off[0], lz = cz * 16 + off[2];
                if ((lx - bx) ** 2 + (lz - bz) ** 2 > R2) continue;
                if (p.frequency < 1 || p.exclusion) { if (!p.isStructureChunk(state, cx, cz)) continue; }
                c.push({cx, cz, lx, lz});
            }
        } else if (p.type === 'concentric_rings') {
            // the ring positions before their biome search (which moves them up to 112 blocks): exact per seed later
            state.ringPositions(p).forEach((g, i) => {
                const x = g.ix * 16 + 8, z = g.iz * 16 + 8;
                if (Math.hypot(x - bx, z - bz) <= R + RING_MOVE) c.push({ring: i, cx: g.ix, cz: g.iz, lx: x, lz: z});
            });
        }
        lay.cands.set(n.id, c);
        return c;
    }

    /** Whether a Nether/End condition's anchor depends on the whole seed (the spawn, or a condition measured from it). */
    seedDep(n) {
        if (n._dep !== undefined) return n._dep;
        n._dep = false;   // (a loop of references is a problem the page reports; this only stops recursing)
        if (n.at === 's') return n._dep = true;
        if (typeof n.at === 'string' && n.at[0] === '#') { const ref = this.byId.get(n.at.slice(1)); return n._dep = !!ref && (ref._dim === 'overworld' || this.seedDep(ref)); }
        return false;
    }

    // ---- Nether and End: decided per layout with the exact engine (their worlds depend only on the lower 48 bits). A
    // condition measured from the spawn's Nether point is a maybe per layout (its structures found once per layout), then
    // decided per seed, once the spawn is known.
    dimWorld(lay, dim) {
        if (lay[dim]) return lay[dim];
        const cg = createChunkGenerator(lay.seed, this.loader, {dimension: dim});
        const sg = createStructureGenerator({seed: lay.seed, loader: this.loader, generator: cg.gen, biomeSource: cg.biomes, templates: this.templates, dimension: dim});
        return lay[dim] = {cg, sg, L: createLocator(sg)};
    }
    dimStarts(n, lay) {
        let starts = (lay.dimStarts ??= new Map()).get(n.id);
        if (starts) return starts;
        const cands = this.candidates(n, lay);
        starts = [];
        if (cands.length >= n.n) {
            const w = this.dimWorld(lay, n._dim);
            for (const c of cands) {
                const st = w.L.startAt(n._set.id, c.cx, c.cz);
                if (!st || !n._ids.has(st.id)) continue;
                if (n._S.ship && !this.hasShip(w, st)) continue;
                starts.push(st);
            }
        }
        lay.dimStarts.set(n.id, starts);
        return starts;
    }
    /** A Nether or End condition: per layout, or (measured from the spawn) per seed when cx (a seed's context) is given. */
    dimNode(n, lay, cx = null) {
        if (this.seedDep(n)) {
            if (!cx?.seed) {   // the layout stage: enough structures anywhere in reach, or certainly not
                let r = lay.dimRes.get(n.id);
                if (r) return r;
                const starts = this.dimStarts(n, lay);
                const ok = starts.length >= n.n && (n.t !== 'q' || cluster(starts, n.n, n.span, null, 0));
                r = ok ? {v: M, items: [], starts: [], maybe: true} : {v: F, items: [], starts: []};
                lay.dimRes.set(n.id, r);
                return r;
            }
            let r = cx.memo.get(n.id);
            if (r) return r;
            const anchors = this.anchorPoints(n, cx);
            r = this.countNode(n, this.dimStarts(n, lay), anchors.points, anchors.sure ? T : M, this.radius(n, cx));
            cx.memo.set(n.id, r);
            return r;
        }
        let r = lay.dimRes.get(n.id);
        if (r) return r;
        const anchors = this.anchorPoints(n, {lay, phase: 'L'});
        r = this.countNode(n, this.dimStarts(n, lay), anchors.points, T);
        lay.dimRes.set(n.id, r);
        return r;
    }
    hasShip(w, st) {
        const s = w.L.sg.getStructure(st.id), stub = STRUCTURE_TYPES[s.type]?.(w.L.sg.makeContext(s, st.cx, st.cz), s.def);
        const pieces = typeof stub?.pieces === 'function' ? stub.pieces() : stub?.pieces ?? [];
        return pieces.some(q => /end_city\/ship/.test(q.templateId ?? ''));
    }

    // ---- the counting rule of 's' and 'q' nodes over found starts (positions lx, lz) and anchor points
    countNode(n, starts, anchors, yes, r = n.r) {
        if (!anchors.length) return {v: F, items: []};
        if (n.t === 'q') {
            const near = starts.filter(s => anchors.some(a => dist(a, s) <= r + n.span));
            const c = cluster(near, n.n, n.span, anchors, r);
            return c ? {v: yes, items: c.members.map(s => this.item(n, s, c.centre)), centre: c.centre} : {v: F, items: []};
        }
        const near = [];
        for (const s of starts) {
            let best = Infinity, at = null;
            for (const a of anchors) { const d = dist(a, s); if (d < best) { best = d; at = a; } }
            if (best <= r) near.push({s, d: best, at});
        }
        near.sort((a, b) => a.d - b.d);
        return near.length >= n.n ? {v: yes, items: near.map(x => this.item(n, x.s, x.at, x.d)), starts: near.map(x => x.s)} : {v: F, items: [], starts: []};
    }
    item(n, s, at, d = dist(at, s)) {
        return {node: n.id, kind: 'structure', label: n._S.label, id: s.id, dim: n._dim, x: s.lx, z: s.lz, d: Math.floor(d), y: s.y, from: at};
    }

    /** The anchor points of a node in a context: {points, sure} (sure: every point certainly exists). */
    anchorPoints(n, cx) {
        if (n.at === 'o') return {points: [[0, 0]], sure: true};
        if (Array.isArray(n.at)) return {points: [n.at], sure: true};
        if (n.at === 's') { const [x, z] = cx.loose ? cx.seed.spawnMiddle() : cx.seed.spawn(); return {points: [n._dim === 'nether' ? [Math.floor(x / 8), Math.floor(z / 8)] : [x, z]], sure: true}; }
        const ref = this.byId.get(n.at.slice(1));
        const r = ref._dim !== 'overworld' ? this.dimNode(ref, cx.lay, cx) : this.structNode(ref, cx);
        return {points: (r.starts ?? []).map(s => [s.lx, s.lz]), sure: r.v === T};
    }

    // ================================================================ stages 2 and 3: one seed
    seedCtx(seed) { return new SeedCtx(this, BigInt(seed)); }
    /** The seed (lower 48 bits L of the layout, upper 16 bits U) if it matches: {seed, spawn, items}; else null. */
    evalSeed(lay, U) {
        const seed = seedOf(lay.L, U), sc = this.seedCtx(seed);
        let cx;
        // loose: the spawn known only to its chunk (exact mode's first pass, with room for the spawn block anywhere in it)
        const decide = loose => {
            if (this.roughUseful && !sc.exact) {   // phase 0: conditions measured from the spawn, against its first search step (rules out only)
                cx = {lay, seed: sc, phase: '0', memo: new Map(), loose};
                if (this.evalNode(this.q, cx) === F) return false;
            }
            cx = {lay, seed: sc, phase: 'A', memo: new Map(), loose};
            let v = this.evalNode(this.q, cx);
            if (v === F) return false;
            // a match whose score isn't settled yet (a scored group's child still a maybe after the cheap pass): the full engine too
            const unsure = () => this.scored.some(g => cx.memo.get(g.id)?.kids?.includes(M));
            if (v === M || (this.scored.length && unsure())) {
                cx = {lay, seed: sc, phase: 'B', memo: new Map(), loose};
                v = this.evalNode(this.q, cx);
                if (v !== T) return false;
            }
            return true;
        };
        const exact = this.exactMode;
        if (!decide(exact)) return null;
        // exact mode: the seed matches from somewhere in the spawn chunk; now from the spawn block itself (decorates the chunk)
        if (exact) { sc.setSpawn(this.exactSpawn(sc.seed).pos); if (!decide(false)) return null; }
        // what matched: each condition's nearest n (a condition others measure from: the ones they used)
        const negated = new Set(nodes(this.q).filter(x => x.t === 'none').flatMap(x => nodes(x).slice(1)).map(x => x.id));
        const kept = [...cx.memo].filter(([id, r]) => r.v === T && r.items && !negated.has(id));
        const used = new Set(), lists = new Map();
        const isRef = n => typeof n.at === 'string' && n.at[0] === '#';
        for (const [id, r] of kept) {   // conditions measured from another first: their nearest n, and the starts they used
            const n = this.byId.get(id);
            if (!isRef(n)) continue;
            const list = n.t === 's' ? r.items.slice(0, n.n) : r.items;
            for (const i of list) if (i.from) used.add(i.from.join(','));
            lists.set(id, list);
        }
        for (const [id, r] of kept) {
            const n = this.byId.get(id);
            if (lists.has(id)) continue;
            const mine = n.t === 's' ? r.items.filter(i => used.has(i.x + ',' + i.z)) : [];
            lists.set(id, mine.length ? mine : n.t === 's' ? r.items.slice(0, n.n) : r.items);
        }
        const items = [];
        for (const [id] of kept) items.push(...lists.get(id).map(({from, ...i}) => i));
        // the score: how many children of the at-least-k groups hold (of how many)
        const score = this.scored.length ? {got: this.scored.reduce((a, g) => a + (cx.memo.get(g.id)?.kids ?? []).filter(v => v === T).length, 0), of: this.scored.reduce((a, g) => a + g.c.length, 0)} : undefined;
        return {seed: seed.toString(), spawn: sc.spawn(), ...(sc.exact ? {spawnY: sc.spawnY, spawnExact: true} : {}), items, stage: cx.phase, ...(score ? {score} : {})};
    }
    evalNode(n, cx) {
        if (n.t === 'k') { const kids = [], v = atLeast(n, c => this.evalNode(c, cx), kids); cx.memo.set(n.id, {v, kids}); return v; }
        if (n.t === 'all' || n.t === 'any' || n.t === 'none') {
            let acc = n.t === 'all' ? T : F;
            for (const c of n.c) {
                const v = this.evalNode(c, cx);
                if (n.t === 'all') { acc = and3(acc, v); if (acc === F) return F; }
                else { acc = acc === T || v === T ? T : acc === M || v === M ? M : F; if (acc === T) break; }
            }
            return n.t === 'none' ? not3(acc) : acc;
        }
        if (cx.phase === '0') return this.roughNode(n, cx).v;
        if (n.t === 'b') return this.biomeNode(n, cx).v;
        if (n._dim !== 'overworld') { const r = this.dimNode(n, cx.lay, cx); cx.memo.set(n.id, r); return r.v; }
        return this.structNode(n, cx).v;
    }

    /** Phase 0: a structure condition measured straight from the spawn, with the spawn known only to within `slack` blocks
     *  (its search's first step): no when no structure (placement only, for the Overworld) is within reach of that whole disc;
     *  else maybe. Anything else is a maybe here. */
    roughNode(n, cx) {
        let r = cx.memo.get(n.id);
        if (r) return r;
        r = {v: M, items: []};
        if ((n.t === 's' || n.t === 'q') && n.at === 's') {
            const {point, slack} = cx.seed.roughSpawn(), nether = n._dim === 'nether';
            const a = nether ? [Math.floor(point[0] / 8), Math.floor(point[1] / 8)] : point;
            // (exact mode: the spawn block is anywhere in the spawn chunk, up to 15√2 blocks from its corner)
            const sl = (nether ? Math.ceil(slack / 8) + 1 : slack) + (this.exactMode ? (nether ? 3 : 22) : 0);
            const reach = n.r + sl + (n.t === 'q' ? n.span : 0);
            const list = nether ? this.dimStarts(n, cx.lay) : this.candidates(n, cx.lay);
            const near = list.filter(c => dist(a, c) <= reach + (c.ring !== undefined ? RING_MOVE : 0));
            const ok = near.length >= n.n && (n.t !== 'q' || cluster(near, n.n, n.span, [a], n.r + sl));
            if (!ok) r = {v: F, items: []};
        }
        cx.memo.set(n.id, r);
        return r;
    }

    /** An overworld structure condition for one seed: phase A rules out what can't be, phase B decides with the full engine. */
    structNode(n, cx) {
        let r = cx.memo.get(n.id);
        if (r) return r;
        const anchors = this.anchorPoints(n, cx), rad = this.radius(n, cx);
        const reach = rad + (n.t === 'q' ? n.span : 0);
        let cands = this.candidates(n, cx.lay).filter(c => anchors.points.some(a => dist(a, c) <= reach + (c.ring !== undefined ? RING_MOVE : 0)));
        let starts = [];
        if (cx.phase === 'A') {
            for (const c of cands) {
                if (c.ring !== undefined) { const p = cx.seed.ring(n._set, c.ring); starts.push({...c, cx: p[0], cz: p[1], lx: p[0] * 16 + 8, lz: p[1] * 16 + 8}); continue; }
                if (this.possible(n, c, cx)) starts.push(c);
            }
            r = this.countNode(n, starts, anchors.points, M, rad);
        } else {
            const L = cx.seed.full().L;
            for (const c of cands) {
                let at = [c.cx, c.cz];
                if (c.ring !== undefined) at = cx.seed.full().sg.state.ringPositions(n._set.placement)[c.ring].resolve();
                const st = L.startAt(n._set.id, at[0], at[1]);
                if (st && n._ids.has(st.id)) starts.push(st);
            }
            r = this.countNode(n, starts, anchors.points, anchors.sure ? T : M, rad);
        }
        cx.memo.set(n.id, r);
        return r;
    }

    /** Phase A: can this candidate chunk hold one of the node's structures in this seed? false only when it certainly can't. */
    possible(n, c, cx) {
        for (const id of n._ids) {
            const stub = this.stub(cx.lay, n._set, id, c.cx, c.cz), sd = this.structureDef(id);
            if (!stub) return true;                       // unknown without the terrain: keep it
            if (stub.fixedY) { if (sd.biomes.has(cx.seed.biome(stub.x, stub.y, stub.z))) return true; continue; }
            if (!sd.spec.surfaceOnly) return true;
            if (cx.seed.couldBe(sd.spec, stub.x, stub.z)) return true;
        }
        return false;
    }
    /** Where a structure would check its biome in a chunk, from the engine's own generator on stand-in terrain at two heights
     *  (cached per layout: it depends only on the lower 48 bits): {x, y, z, fixedY} | null (unknown). */
    stub(lay, set, id, cx, cz) {
        const key = id + '|' + cx + '|' + cz;
        if (lay.stubs.has(key)) return lay.stubs.get(key);
        let res = null;
        try {
            const s = this.structureDef(id), gen = STRUCTURE_TYPES[s.type];
            const run = h => {
                const sg = this.standIn(h), ctx = sg.makeContext({id, def: s.def, biomes: s.biomes, type: s.type}, cx, cz);
                ctx.seed = lay.seed; ctx.random = largeFeatureRandom(lay.seed, cx, cz);
                // any biome passes: where the structure stands is what is asked here, not whether its biome fits
                ctx.biomeAt = () => ANY_BIOME; ctx.validBiome = () => true; ctx.couldExistInColumn = () => true;
                return gen(ctx, s.def);
            };
            // where it stands doesn't depend on the terrain's height, only whether it stands (a mansion needs y 60): one answer will do
            const a = run(40), b = run(160), p = a ?? b;
            if (p && (!a || !b || (a.pos[0] === b.pos[0] && a.pos[2] === b.pos[2]))) res = {x: p.pos[0], y: p.pos[1], z: p.pos[2], fixedY: !!(a && b) && a.pos[1] === b.pos[1]};
        } catch { res = null; }
        lay.stubs.set(key, res);
        return res;
    }
    /** A structure generator over flat stand-in terrain (stone up to y h), used only to find where a structure would stand. */
    standIn(h) {
        let sg = this.placeholderSg.get(h);
        if (sg) return sg;
        const minY = -64, height = 384, col = new Uint8Array(height); col.fill(1, 0, h - minY);
        const gen = {minY, height, seaLevel: 63, genDepth: height, settings: this.settings, baseColumn: () => col};
        sg = createStructureGenerator({seed: 0n, loader: this.loader, generator: gen, biomeSource: {getNoiseBiome: () => ANY_BIOME}, templates: this.templates});
        this.placeholderSg.set(h, sg);
        return sg;
    }

    /** A biome condition (decided exactly in both phases; only a reference to another structure can leave it a maybe). */
    biomeNode(n, cx) {
        let r = cx.memo.get(n.id);
        if (r) return r;
        const {points, sure} = this.anchorPoints(n, cx), sc = cx.seed, spec = n._spec;
        r = {v: F, items: []};
        const hit = (x, z, extra = {}) => ({node: n.id, kind: 'biome', label: n.b.length === 1 ? n.b[0] : n.b.join('/'), biome: sc.surfaceName(x, z), x, z, ...extra});
        for (const [ax, az] of points) {
            if (n.m === 'at' && cx.loose && n.at === 's') {
                // the spawn block is somewhere in its chunk: its 16 biome cells (4 × 4 blocks each). A condition's side +1: one
                // of them will do; under a 'none' (side -1): only when all of them are
                const all = (n._side ?? 1) < 0;
                let hits = 0, first = null;
                for (let i = 0; i < 16; i++) {
                    const x = ax - 8 + (i & 3) * 4 + 2, z = az - 8 + (i >> 2) * 4 + 2;
                    if (sc.inSurface(spec, x, z) === T) { hits++; first ??= [x, z]; }
                }
                if (all ? hits === 16 : hits > 0) { r = {v: sure ? T : M, items: [hit(first[0], first[1], {d: 0})]}; break; }
                continue;
            }
            if (n.m === 'at') {
                if (sc.inSurface(spec, ax, az) === T) { r = {v: sure ? T : M, items: [hit(ax, az, {d: 0})]}; break; }
                continue;
            }
            const rad = this.radius(n, cx), step = gridStep(rad), steps = Math.floor(rad / step), R2 = steps * steps;
            if (n.m === 'near') {
                // coarse to fine: every 64 blocks, then 32, then 16 (each pass skips the points already read)
                let found = null;
                for (const k of [4, 2, 1]) {
                    for (let j = -steps; j <= steps && !found; j++) for (let i = -steps; i <= steps; i++) {
                        if (i % k || j % k || i * i + j * j > R2) continue;
                        if (k < 4 && i % (k * 2) === 0 && j % (k * 2) === 0) continue;
                        if (sc.inSurface(spec, ax + i * step, az + j * step) === T) { found = [ax + i * step, az + j * step, Math.round(step * Math.hypot(i, j))]; break; }
                    }
                    if (found) break;
                }
                if (found) { r = {v: sure ? T : M, items: [hit(found[0], found[1], {d: found[2]})]}; break; }
                continue;
            }
            // area: one sample per step x step blocks within r; enough samples → yes (stops early either way)
            const need = Math.ceil(n.a / (step * step));
            let total = 0; for (let j = -steps; j <= steps; j++) for (let i = -steps; i <= steps; i++) if (i * i + j * j <= R2) total++;
            let got = 0, left = total, first = null;
            for (let j = -steps; j <= steps && got < need && got + left >= need; j++) for (let i = -steps; i <= steps; i++) {
                if (i * i + j * j > R2) continue;
                left--;
                if (sc.inSurface(spec, ax + i * step, az + j * step) === T) { got++; first ??= [ax + i * step, az + j * step]; if (got >= need) break; }
                if (got + left < need) break;
            }
            if (got >= need) { r = {v: sure ? T : M, items: [hit(first[0], first[1], {area: got * step * step})]}; break; }
        }
        cx.memo.set(n.id, r);
        return r;
    }
}

const ANY_BIOME = 'minecraft:the_void';
export { gridStep };
const dist = (a, s) => Math.hypot((s.lx ?? s[0]) - a[0], (s.lz ?? s[1]) - a[1]);

/** n of `list` (starts with lx, lz) inside one circle of radius `span` whose centre (the smallest circle round them) is within
 *  r of an anchor (anchors null: anywhere). → {members, centre} | null. */
function cluster(list, n, span, anchors, r) {
    if (list.length < n) return null;
    // members must be pairwise within 2 * span: neighbour lists from a sweep along x, then cliques of size n among them
    const d = 2 * span, d2 = d * d, ord = list.map((s, i) => i).sort((a, b) => list[a].lx - list[b].lx);
    const nb = list.map(() => []);
    for (let a = 0; a < ord.length; a++) for (let b = a + 1; b < ord.length; b++) {
        const i = ord[a], j = ord[b], dx = list[j].lx - list[i].lx;
        if (dx > d) break;
        if (dx * dx + (list[j].lz - list[i].lz) ** 2 <= d2) { nb[i].push(j); nb[j].push(i); }
    }
    const pick = [];
    let found = null;
    const rec = cands => {
        if (found) return;
        if (pick.length === n) {
            const c = minCircle(pick.map(i => [list[i].lx, list[i].lz]));
            if (c[2] <= span + 1e-9 && (!anchors || anchors.some(a => Math.hypot(c[0] - a[0], c[1] - a[1]) <= r))) found = {members: pick.map(i => list[i]), centre: [Math.round(c[0]), Math.round(c[1])]};
            return;
        }
        for (let k = 0; k < cands.length && !found; k++) {
            const i = cands[k];
            if (cands.length - k < n - pick.length) return;
            pick.push(i); rec(cands.slice(k + 1).filter(j => nb[i].includes(j))); pick.pop();
        }
    };
    for (let i = 0; i < list.length && !found; i++) if (nb[i].length >= n - 1) { pick.push(i); rec(nb[i].filter(j => j > i)); pick.pop(); }
    return found;
}
/** The smallest circle round a few points: [x, z, radius] (every pair's and triple's circle, smallest that holds all). */
function minCircle(p) {
    if (p.length === 1) return [p[0][0], p[0][1], 0];
    const holds = c => p.every(q => Math.hypot(q[0] - c[0], q[1] - c[1]) <= c[2] + 1e-7);
    let best = null;
    const consider = c => { if (c && (!best || c[2] < best[2]) && holds(c)) best = c; };
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
        consider([(p[i][0] + p[j][0]) / 2, (p[i][1] + p[j][1]) / 2, Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]) / 2]);
        for (let k = j + 1; k < p.length; k++) consider(circum(p[i], p[j], p[k]));
    }
    return best;
}
function circum(a, b, c) {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-12) return null;
    const a2 = a[0] ** 2 + a[1] ** 2, b2 = b[0] ** 2 + b[1] ** 2, c2 = c[0] ** 2 + c[1] ** 2;
    const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, z = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
    return [x, z, Math.hypot(a[0] - x, a[1] - z)];
}

/** One seed's climate (built lazily, parameter by parameter) and, when needed, its full world. */
class SeedCtx {
    constructor(S, seed) { this.S = S; this.seed = seed; this.fns = new Array(6); this.memo = new Map(); this.sctx = new SamplerContext(); }
    get dc() {
        return this._dc ??= this.S.legacy ? createLegacyDensity(this.seed, this.S.loader, {legacyRandom: !!this.S.settings.legacy_random_source})
            : createDensityContext(this.seed, this.S.loader, {});
    }
    fn(d) {
        if (this.fns[d] !== undefined) return this.fns[d];
        const R = this.S.settings.noise_router;
        if (R[DIMS[d]] === undefined) return this.fns[d] = null;
        if (!this.S.legacy) return this.fns[d] = this.dc.getSampler(R[DIMS[d]]);
        // before 26.3: the router's function at a single point, cast to float as Climate.Sampler does (legacy/terrain.js)
        const g = this.dc.fn(R[DIMS[d]]);
        return this.fns[d] = {sampleValue: (ctx, x, y, z) => Math.fround(g(x, y, z, K_POINT)), sampleVolume(ctx, out, v) {
            let i = 0;
            for (let z = 0; z < v.sizeZ; z++) for (let x = 0; x < v.sizeX; x++) for (let y = 0; y < v.sizeY; y++, i++)
                out[i] = Math.fround(g(v.minX + x * v.stepX, v.minY + y * v.stepY, v.minZ + z * v.stepZ, K_POINT));
        }};
    }
    /** The quantised climate parameter d at block x, z (the five y-independent ones: sampled at y 0). */
    param(d, x, z) { return quant(this.fn(d).sampleValue(this.sctx, x, 0, z)); }
    get bs() {
        return this._bs ??= createBiomeSource({seed: this.seed, version: this.S.version, minY: -64, height: 384,
            router: Object.fromEntries(DIMS.map((k, d) => [k, {sampler: this.fn(d)}]))});
    }
    /** The biome at a block (the game's point path: the biome a structure checks). */
    biome(x, y, z) { return this.bs.getNoiseBiome(x >> 2, y >> 2, z >> 2); }
    /** The surface biome of a column: the biome its climate cell gives above the terrain (cave biomes don't count). */
    surfaceId(x, z) { const k = (x >> 2) * 67108864 + (z >> 2); let b = this.memo.get(k); if (b === undefined) { b = this.bs.getNoiseBiomeId(x >> 2, SURFACE_QY, z >> 2); this.memo.set(k, b); } return b; }
    surfaceName(x, z) { return this.S.table.BIOMES[this.surfaceId(x, z)].slice(10); }
    /** Whether the column's surface biome is one of spec's: T / F. Rules out one climate parameter at a time first: a value
     *  outside every interval the wanted biomes' cells span can't give one of them (when the value is inside the table). */
    inSurface(spec, x, z) {
        const qx = (x >> 2) << 2, qz = (z >> 2) << 2;
        if (spec.surfaceOnly) {
            for (const d of spec.order) {
                const v = this.param(d, qx, qz), cov = this.S.cover[d];
                if (v < cov[0] || v > cov[1]) continue;
                if (!spec.iv[d].some(([lo, hi]) => v >= lo && v <= hi)) return F;
            }
        }
        return spec.ids.has(this.surfaceId(x, z)) ? T : F;
    }
    /** For ruling a structure out: false only when the biome at x, z (at any height) certainly isn't one of spec's surface
     *  biomes. A surface biome the game's search returns is always that of the surface cell holding the five y-independent
     *  parameters (every surface entry is listed at depth 0 and 1); a value outside the table or on an interval's edge (a tie
     *  the search breaks by its own order) keeps the candidate. */
    couldBe(spec, x, z) {
        const qx = (x >> 2) << 2, qz = (z >> 2) << 2, S = this.S;
        for (const d of spec.order) {   // the telling parameters first: most candidates end here
            const v = this.param(d, qx, qz), cov = S.cover[d];
            if (v >= cov[0] && v <= cov[1] && !spec.iv[d].some(([lo, hi]) => v >= lo && v <= hi)) return false;
        }
        if (spec.ids.has(this.surfaceId(x, z))) return true;
        // not one of them on the surface: certain unless a parameter is outside the table or on an interval's edge
        for (const d of STAGED) {
            const v = this.param(d, qx, qz), cov = S.cover[d];
            if (v < cov[0] || v > cov[1] || S.edges[d].has(v)) return true;
        }
        return false;
    }
    /** What the spawn search samples (seedfinder/spawn.js spawnTargets' dc): before 26.3 the climate parameters. */
    get spawnSource() { return this.S.legacy ? legacySpawnSource(k => this.fn(DIMS.indexOf(k))) : this.dc; }
    get spawnSearch() { return this._ss ??= spawnSearch(this.spawnSource, this.S.settings, this.S.version); }
    spawn() { return this._spawn ??= spawnBlock(this.spawnSearch.chunk()); }
    /** The spawn chunk's middle (corner + 8): every column of the chunk is within SPAWN_SLACK of it. */
    spawnMiddle() { const [x, z] = spawnBlock(this.spawnSearch.chunk()); return [x + 8, z + 8]; }
    /** Sets the exact spawn block (search.js exact mode): conditions measured from the spawn use it from now on. */
    setSpawn(pos) { this._spawn = [pos[0], pos[2]]; this.spawnY = pos[1]; this.exact = true; }
    /** Phase 0: the spawn's first, wide search step only: {point, slack} (the spawn is within slack blocks of point). */
    roughSpawn() { const s = this.spawnSearch; return {point: s.coarse, slack: s.slack}; }
    /** A stronghold ring position after its biome search (the climate is enough for it). */
    ring(set, i) {
        this._rings ??= generateRingPositions(this.seed, set.placement, {getNoiseBiome: (qx, qy, qz) => this.bs.getNoiseBiome(qx, qy, qz)}, this.S.tags.biomeSet(set.placement.preferredBiomes));
        return this._rings[i].resolve();
    }
    /** The full engine for this seed: terrain generator, biome source, structure generator and locator (as the Explorer's finder). */
    full() {
        if (this._full) return this._full;
        const gen = this.S.legacy ? createLegacyGenerator(this.seed, this.S.loader, {version: this.S.version}) : createGenerator(this.seed, this.S.loader);
        const bs = createBiomeSource(gen);
        const sg = createStructureGenerator({seed: this.seed, loader: this.S.loader, generator: gen, biomeSource: bs, templates: this.S.templates});
        return this._full = {gen, bs, sg, L: createLocator(sg)};
    }
}
