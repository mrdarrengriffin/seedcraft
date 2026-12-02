// src/lib/cracker/core.ts — the seed cracker's maths: structure observations → the lower 48 bits of the world seed (the
// "structure seed"), then the special 64-bit seeds it can be. No DOM: the page, its workers and tools/cracker-test.mjs use it.
//
// How a random_spread structure set picks its chunk (RandomSpreadStructurePlacement.getPotentialStructureChunk):
//   region (gx, gz) = floor(chunk / spacing);  lim = spacing - separation
//   random = new Random(gx * 341873128712 + gz * 132897987541 + worldSeed + salt)     (WorldgenRandom.setLargeFeatureWithSalt)
//   offset x = nextInt(lim), z = nextInt(lim)    (triangular: x = (nextInt(lim) + nextInt(lim)) / 2, then z the same way)
// java.util.Random keeps 48 bits of state, so only the world seed's lower 48 bits matter, and every structure seen gives about
// 2 * log2(lim) bits about them. The search:
//  1. Low-bit sieve. nextInt(lim) is next(31) % lim, and next(31) is bits 17..47 of the state. When lim = 2^k * odd, the
//     offset's low k bits are bits 17..16+k of the state, which depend only on the seed's low 17+k bits. So every structure
//     whose lim is even prunes the seed's low 18..20 bits on its own (a pyramid, lim 24: 6 bits; a village, lim 26: 2 bits).
//  2. The rest, 2^(35-B) "middle" values times 2^13 "top" values per surviving low part. With the low 35 bits fixed, every
//     structure's state is linear in the top 13 bits (the scrambling XOR, 0x5DEECE66D, only touches bits 0..34), so each
//     next(31) is r = (rP + 2^18 * (a_k * top mod 2^13)) mod 2^31: integer maths, no BigInt. One "anchor" offset is solved
//     for directly (r ≡ offset mod lim is an arithmetic progression in a_k * top), so only ~8192 / odd(lim) tops per middle
//     value are looked at, each checked against the other structures.
//  3. Each survivor is checked exactly (rejection sampling, triangular spreads, outposts' frequency and village exclusion).
// Then the upper 16 bits: seeds typed as numbers or text, and seeds the game picked itself (Random.nextLong()), are a handful
// of candidates per structure seed; any other seed needs biome observations (lift-worker.ts tries all 65,536).

// ---------------------------------------------------------------- java.util.Random over doubles (48-bit states held exactly)
export const TWO13 = 8192, TWO17 = 131072, TWO24 = 16777216, TWO31 = 2147483648, TWO35 = 34359738368, TWO48 = 281474976710656;
const AH = 0x5de, AL = 0xece66d;           // the multiplier 0x5DEECE66D in 24-bit halves (it is also the setSeed XOR mask)
const MASK_H = 0x5, MASK_L = 0xdeece66d;
/** state → next state: (s * 0x5DEECE66D + 11) mod 2^48 */
export function step(s: number): number {
    const sh = Math.floor(s / TWO24), sl = s - sh * TWO24;
    const mid = (sh * AL + sl * AH) % TWO24;
    return (sl * AL + mid * TWO24 + 11) % TWO48;
}
/** setSeed's scrambling: (seed ^ 0x5DEECE66D) & (2^48 - 1), for a seed already reduced mod 2^48 */
export function scramble(u: number): number {
    const hi = Math.floor(u / TWO24), lo = u - hi * TWO24;
    return ((hi ^ AH) >>> 0) * TWO24 + ((lo ^ AL) >>> 0);
}
/** a java.util.Random-like cursor over a 48-bit state */
export class Rand {
    s: number;
    constructor(state: number) { this.s = state; }
    static fromLow48(u: number) { return new Rand(scramble(u)); }
    next31() { this.s = step(this.s); return Math.floor(this.s / TWO17); }
    next32() { this.s = step(this.s); return Math.floor(this.s / 65536) | 0; }
    nextInt(bound: number): number {
        if ((bound & (bound - 1)) === 0) return Math.floor(bound * this.next31() / TWO31);
        for (;;) { const r = this.next31(), v = r % bound; if (r - v + bound - 1 < TWO31) return v; }
    }
}
const mod48 = (v: bigint) => Number(BigInt.asUintN(48, v));

// ---------------------------------------------------------------- the game's placements (from structure_set JSON)
export interface Placement {
    set: string; spacing: number; separation: number; salt: number; triangular: boolean;
    frequency: number; method: string; exclusion: {set: string; chunkCount: number} | null; structures: string[];
}
/** worldgen/structure_set JSON → Placement (random_spread only; null for other placements) */
export function placementOf(set: string, json: any): Placement | null {
    const p = json?.placement;
    if (!p || p.type?.replace('minecraft:', '') !== 'random_spread') return null;
    return {
        set, spacing: p.spacing, separation: p.separation, salt: p.salt ?? 0, triangular: p.spread_type === 'triangular',
        frequency: Math.fround(p.frequency ?? 1), method: p.frequency_reduction_method ?? 'default',
        exclusion: p.exclusion_zone ? {set: p.exclusion_zone.other_set, chunkCount: p.exclusion_zone.chunk_count} : null,
        structures: (json.structures ?? []).map((s: any) => s.structure),
    };
}

// ---------------------------------------------------------------- what the visitor can enter
export interface StructureType {
    key: string; label: string; set: string;
    /** where the middle of the structure (what the help asks for) sits from its start chunk's north-west corner, in blocks:
     *  [min, max] along x and z (measured over many starts with the exact generator; rotations and variants included) */
    middle: [number, number, number, number];
    hint: string;
}
// Middle ranges: tools/cracker-test.mjs --middles measures them (start-piece centre for villages and outposts, the whole
// structure's centre for the rest), widened by a block or two.
export const TYPES: StructureType[] = [
    {key: 'desert_pyramid', label: 'Desert pyramid', set: 'minecraft:desert_pyramids', middle: [10, 10, 10, 10], hint: 'the middle of the pyramid (the blue terracotta on the floor)'},
    {key: 'jungle_temple', label: 'Jungle temple', set: 'minecraft:jungle_temples', middle: [5, 7.5, 5, 7.5], hint: 'the middle of the temple'},
    {key: 'swamp_hut', label: 'Swamp hut', set: 'minecraft:swamp_huts', middle: [3, 4.5, 3, 4.5], hint: 'the middle of the hut'},
    {key: 'igloo', label: 'Igloo', set: 'minecraft:igloos', middle: [2, 4.5, 2, 4.5], hint: 'the middle of the igloo (above ground)'},
    {key: 'pillager_outpost', label: 'Pillager outpost', set: 'minecraft:pillager_outposts', middle: [-8, 8, -8, 8], hint: 'the middle of the watchtower'},
    {key: 'shipwreck', label: 'Shipwreck', set: 'minecraft:shipwrecks', middle: [-14, 23, -14, 23], hint: 'the middle of the ship'},
    {key: 'ocean_monument', label: 'Ocean monument', set: 'minecraft:ocean_monuments', middle: [-1, 0, -1, 0], hint: 'the middle of the monument (the top of its central tower)'},
    {key: 'village', label: 'Village', set: 'minecraft:villages', middle: [-11, 11, -11, 11], hint: 'the village’s meeting point: the well, bell or campfire it grew from'},
    {key: 'ruined_portal', label: 'Ruined portal', set: 'minecraft:ruined_portals', middle: [-8, 22, -8, 22], hint: 'the middle of the portal frame'},
    {key: 'trial_chambers', label: 'Trial chambers', set: 'minecraft:trial_chambers', middle: [-40, 44, -40, 44], hint: 'roughly the middle of the chambers'},
    {key: 'ocean_ruin', label: 'Ocean ruin', set: 'minecraft:ocean_ruins', middle: [-20, 24, -20, 24], hint: 'the middle of the ruin'},
    {key: 'trail_ruins', label: 'Trail ruins', set: 'minecraft:trail_ruins', middle: [-18, 32, -18, 32], hint: 'the middle of the ruin'},
    {key: 'ancient_city', label: 'Ancient city', set: 'minecraft:ancient_cities', middle: [-24, 28, -24, 28], hint: 'the big portal-shaped frame in the middle'},
    {key: 'woodland_mansion', label: 'Woodland mansion', set: 'minecraft:woodland_mansions', middle: [-40, 56, -40, 56], hint: 'the middle of the mansion'},
];
export const typeByKey = (k: string) => TYPES.find(t => t.key === k);

export interface Observation {
    type: string;
    /** 'chunk': x, z are the start chunk itself (F3's "Chunk" line, or /locate's answer ÷ 16); 'middle': x, z are block
     *  coordinates of the structure's middle (the type's hint), and the start chunk is worked out with a margin */
    mode: 'chunk' | 'middle';
    x: number; z: number;
}
export interface BiomeObservation { biome: string; x: number; y: number; z: number }

/** The start chunks an observation allows: [cxs, czs] (independent per axis) */
export function startChunks(o: Observation, t: StructureType, margin = 3): [number[], number[]] {
    if (o.mode === 'chunk') return [[o.x], [o.z]];
    const range = (p: number, lo: number, hi: number) => {
        const out: number[] = [];
        for (let c = Math.ceil((p - hi - margin) / 16); c <= Math.floor((p - lo + margin) / 16); c++) out.push(c);
        return out;
    };
    return [range(o.x, t.middle[0], t.middle[1]), range(o.z, t.middle[2], t.middle[3])];
}

// ---------------------------------------------------------------- constraints
/** One observation, as the search uses it. */
export interface Constraint {
    label: string; set: string; lim: number; tri: boolean; pow2: number;   // pow2: log2(lim) when lim is a power of two, else -1
    gx: number; gz: number; K: number;          // region and (gx*341873128712 + gz*132897987541 + salt) mod 2^48
    xs: number[]; zs: number[];                 // allowed offsets in the region
    okX: Uint8Array; okZ: Uint8Array;           // allowed offsets as flags (length lim)
    k: number;                                  // 2-adic valuation of lim (low-bit sieve depth), 0 when tri or pow2
    bits: number;                               // information: -log2(probability a random seed passes)
    calls: number;                              // nextInt calls the offsets take (2, or 4 when triangular)
    usable: boolean;                            // false: only checked at the end (offsets span regions)
    chunks: [number[], number[]];               // allowed start chunks (exact check)
    placement: Placement;
}
export interface Problem {
    constraints: Constraint[];
    placements: Record<string, Placement>;
    errors: string[];
    bits: number;                                // information, bits (the sum, capped by what the top 13 bits can learn)
    sumBits: number;                             // the plain sum over the observations
    topBits: number;                             // what they tell about the seed's top 13 bits (see topInformation)
}

const v2 = (n: number) => { let k = 0; while (n % 2 === 0 && n > 0) { n /= 2; k++; } return k; };
/** probability that a (triangular) offset lands on each value 0..lim-1 */
function offsetOdds(lim: number, tri: boolean): number[] {
    const p = new Array(lim).fill(tri ? 0 : 1 / lim);
    if (tri) for (let a = 0; a < lim; a++) for (let b = 0; b < lim; b++) p[(a + b) >> 1] += 1 / (lim * lim);
    return p;
}

export function buildProblem(obs: Observation[], placements: Record<string, Placement>): Problem {
    const constraints: Constraint[] = [], errors: string[] = [];
    obs.forEach((o, i) => {
        const t = typeByKey(o.type), pl = t && placements[t.set];
        const name = `${t?.label ?? o.type} ${i + 1}`;
        if (!t || !pl) { errors.push(`${name}: this game version has no such structure set`); return; }
        const lim = pl.spacing - pl.separation;
        const [cxs, czs] = startChunks(o, t);
        // keep only chunks a start can be in (offset < lim): the others are outside every region's allowed square
        const ok = (c: number) => { const off = c - Math.floor(c / pl.spacing) * pl.spacing; return off < lim; };
        const vx = cxs.filter(ok), vz = czs.filter(ok);
        if (!vx.length || !vz.length) { errors.push(`${name}: no ${t.label.toLowerCase()} can start ${o.mode === 'chunk' ? 'in that chunk' : 'there'}. Check the coordinates${o.mode === 'chunk' ? ' (chunk, not block)' : ''}.`); return; }
        const gxs = new Set(vx.map(c => Math.floor(c / pl.spacing))), gzs = new Set(vz.map(c => Math.floor(c / pl.spacing)));
        const gx = Math.floor(vx[0] / pl.spacing), gz = Math.floor(vz[0] / pl.spacing);
        const usable = gxs.size === 1 && gzs.size === 1;
        const xs = vx.filter(c => Math.floor(c / pl.spacing) === gx).map(c => c - gx * pl.spacing);
        const zs = vz.filter(c => Math.floor(c / pl.spacing) === gz).map(c => c - gz * pl.spacing);
        const okX = new Uint8Array(lim), okZ = new Uint8Array(lim);
        xs.forEach(v => okX[v] = 1); zs.forEach(v => okZ[v] = 1);
        const odds = offsetOdds(lim, pl.triangular);
        let pass = xs.reduce((s, v) => s + odds[v], 0) * zs.reduce((s, v) => s + odds[v], 0);
        if (!usable) pass = Math.min(1, pass * gxs.size * gzs.size);
        if (pl.frequency < 1) pass *= pl.frequency;
        const pow2 = (lim & (lim - 1)) === 0 ? Math.log2(lim) : -1;
        constraints.push({
            label: name, set: pl.set, lim, tri: pl.triangular, pow2, gx, gz,
            K: mod48(BigInt(gx) * 341873128712n + BigInt(gz) * 132897987541n + BigInt(pl.salt)),
            xs, zs, okX, okZ, k: pl.triangular || pow2 >= 0 ? 0 : v2(lim), bits: -Math.log2(pass), calls: pl.triangular ? 4 : 2,
            usable, chunks: [vx, vz], placement: pl,
        });
    });
    const sumBits = constraints.reduce((s, c) => s + c.bits, 0), topBits = topInformation(constraints);
    return {constraints, placements, errors, sumBits, topBits, bits: Math.min(sumBits, 35 + topBits)};
}
/** The top 13 bits of the seed only reach each offset as (A^k * top mod 2^13) << 18 added to next(31), the same for every
 *  structure's k-th call. So all offsets drawn by the same call learn the same thing about them: the residue mod the odd part
 *  of lim (a power-of-two lim: its top bits). Structures that share a lim's odd part add nothing new there: four pyramids
 *  pin the low 35 bits but leave ~8192 / 9 tops. Information = sum over calls of log2(lcm of those odd parts), at most 13. */
export function topInformation(cs: Constraint[]): number {
    const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
    const per = new Map<number, number>();
    for (const c of cs) {
        if (!c.usable) continue;
        const q = c.pow2 >= 0 ? 2 ** c.pow2 : oddPart(c.lim);
        for (let call = 1; call <= c.calls; call++) { const l = per.get(call) ?? 1; per.set(call, l / gcd(l, q) * q); }
    }
    let bits = 0;
    for (const l of per.values()) bits += Math.log2(l);
    return Math.min(13, bits);
}

// ---------------------------------------------------------------- 1. the low-bit sieve
/** Seeds' low B bits that every even-lim structure allows. levels: survivors after each bit (for the page's readout). */
export function lowSieve(cs: Constraint[]): {B: number; low: Float64Array; levels: {bits: number; count: number}[]} {
    const lifting = cs.filter(c => c.usable && c.k > 0);
    const kmax = lifting.reduce((m, c) => Math.max(m, c.k), 0);
    const B = 17 + kmax, levels: {bits: number; count: number}[] = [];
    // residues allowed for t known bits: [constraint][t] → flags over 2^t
    const res = lifting.map(c => {
        const rx: Uint8Array[] = [], rz: Uint8Array[] = [];
        for (let t = 1; t <= c.k; t++) {
            const fx = new Uint8Array(1 << t), fz = new Uint8Array(1 << t);
            c.xs.forEach(v => fx[v & ((1 << t) - 1)] = 1); c.zs.forEach(v => fz[v & ((1 << t) - 1)] = 1);
            rx[t] = fx; rz[t] = fz;
        }
        return {c, rx, rz};
    });
    const passes = (L: number, b: number) => {
        const t = b - 17, mb = 2 ** b, mask = (1 << t) - 1, Ab = 0x5deece66d % mb, Mb = 0x5deece66d % mb;
        for (const {c, rx, rz} of res) {
            if (c.k < t) continue;
            const u = (L + c.K) % mb;
            const s0 = (u ^ Mb) >>> 0;                 // b ≤ 20: plain int maths
            const s1 = (s0 * Ab + 11) % mb, s2 = (s1 * Ab + 11) % mb;
            if (!rx[t][Math.floor(s1 / TWO17) & mask] || !rz[t][Math.floor(s2 / TWO17) & mask]) return false;
        }
        return true;
    };
    if (kmax === 0) { levels.push({bits: 17, count: TWO17}); return {B, low: Float64Array.from({length: TWO17}, (_, i) => i), levels}; }
    let cur: number[] = [];
    for (let L = 0; L < 1 << 18; L++) if (passes(L, 18)) cur.push(L);
    levels.push({bits: 18, count: cur.length});
    for (let b = 19; b <= B; b++) {
        const next: number[] = [], half = 2 ** (b - 1);
        for (const L of cur) { if (passes(L, b)) next.push(L); if (passes(L + half, b)) next.push(L + half); }
        cur = next; levels.push({bits: b, count: cur.length});
    }
    return {B, low: Float64Array.from(cur), levels};
}

// ---------------------------------------------------------------- 2. the search plan, shared with the workers
export interface PlanCheck { j: number; axis: 0 | 1 }
export interface Plan {
    B: number; low: number[];
    cs: {K: number; lim: number; tri: boolean; pow2: number; okX: number[]; okZ: number[]; calls: number}[];
    anchor: {j: number; call: number; q: number; k: number; lim: number; vals: number[]; inv18: number; invA: number} | null;
    checks: PlanCheck[];
    mCount: number;                              // middle values per low candidate: 2^(35-B)
    exact: ExactSpec;
}
/** A^k mod 2^13 (the multiplier of the top bits in the k-th state) */
export function topMult(k: number) { let a = 1; for (let i = 0; i < k; i++) a = Math.imul(a, 0x5deece66d % TWO13) & 8191; return a; }
function invMod(a: number, m: number) { let [g, x, g2, x2] = [a % m, 1, m, 0]; while (g2) { const q = Math.floor(g / g2); [g, g2] = [g2, g - q * g2]; [x, x2] = [x2, x - q * x2]; } return ((x % m) + m) % m; }
const oddPart = (n: number) => n / 2 ** v2(n);

export function makePlan(p: Problem, sieve: {B: number; low: Float64Array}): Plan {
    const used = p.constraints.filter(c => c.usable);
    const cs = used.map(c => ({K: c.K, lim: c.lim, tri: c.tri, pow2: c.pow2, okX: Array.from(c.okX), okZ: Array.from(c.okZ), calls: c.calls}));
    // anchor: the plain (not triangular, not a power of two) offset that leaves the fewest tops to look at
    let anchor: Plan['anchor'] = null, best = Infinity;
    used.forEach((c, j) => {
        if (c.tri || c.pow2 >= 0) return;
        for (const axis of [0, 1]) {
            const vals = axis ? c.zs : c.xs, q = oddPart(c.lim), cost = vals.length / q;
            if (cost < best) { best = cost; anchor = {j, call: axis + 1, q, k: v2(c.lim), lim: c.lim, vals: vals.slice(), inv18: q > 1 ? invMod(TWO31 / 8192 % q, q) : 0, invA: invMod(topMult(axis + 1), TWO13)}; }
        }
    });
    // inv18 is the inverse of 2^18 mod q: (2^31 / 2^13) = 2^18
    const an = anchor as Plan['anchor'], checks: PlanCheck[] = [];
    used.map((c, j) => ({c, j})).sort((a, b) => b.c.bits - a.c.bits).forEach(({j}) => {
        for (const axis of [0, 1] as const) if (!(an && an.j === j && an.call === axis + 1 && !cs[j].tri)) checks.push({j, axis});
    });
    return {B: sieve.B, low: Array.from(sieve.low), cs, anchor: an, checks, mCount: 2 ** (35 - sieve.B), exact: exactSpec(p)};
}

// fast nextInt from a next(31) value; -1 when rejection sampling would draw again (the caller lets it through)
function fastInt(r: number, lim: number, pow2: number) {
    if (pow2 >= 0) return Math.floor(r / 2 ** (31 - pow2));
    const v = r % lim;
    return r - v + lim - 1 >= TWO31 ? -1 : v;
}

/** Search one low candidate's middle values [m0, m1). onHit(w48) for each seed that passes every usable constraint and the
 *  exact check. Returns the number of tops looked at (for the readout). */
export function searchRange(plan: Plan, L: number, m0: number, m1: number, onHit: (w: number) => void): number {
    const n = plan.cs.length, rP = new Int32Array(n * 4), mul = [0, topMult(1), topMult(2), topMult(3), topMult(4)];
    const twoB = 2 ** plan.B, a = plan.anchor;
    // the checks as flat arrays (the hot loop below runs ~10^8 times a second-ish: no closures, no objects)
    const nc = plan.checks.length, ci1 = new Int32Array(nc), ci2 = new Int32Array(nc), cm1 = new Int32Array(nc), cm2 = new Int32Array(nc);
    const clim = new Int32Array(nc), cdiv = new Float64Array(nc), cok = new Int32Array(nc), ctri = new Uint8Array(nc);
    const okFlat: number[] = [];
    plan.checks.forEach((ch, i) => {
        const c = plan.cs[ch.j], call = c.tri ? ch.axis * 2 + 1 : ch.axis + 1;
        ci1[i] = ch.j * 4 + call - 1; cm1[i] = mul[call] << 18;
        ci2[i] = ch.j * 4 + call; cm2[i] = c.tri ? mul[call + 1] << 18 : 0;
        clim[i] = c.lim; cdiv[i] = c.pow2 >= 0 ? 2 ** (31 - c.pow2) : 0; ctri[i] = c.tri ? 1 : 0;
        cok[i] = okFlat.length; okFlat.push(...(ch.axis ? c.okZ : c.okX));
    });
    const ok = Uint8Array.from(okFlat), buf = new Int32Array(TWO13 * Math.max(1, a?.vals.length ?? 1));
    // (rP + Math.imul(a_k << 18, top)) & 0x7fffffff is next(31): rP plus (a_k * top mod 2^13) << 18, mod 2^31
    let looked = 0;
    for (let m = m0; m < m1; m++) {
        const w35 = L + m * twoB;
        for (let j = 0; j < n; j++) {
            let u = w35 + plan.cs[j].K; if (u >= TWO48) u -= TWO48;
            let s = scramble(u);
            for (let c = 0; c < plan.cs[j].calls; c++) { s = step(s); rP[j * 4 + c] = Math.floor(s / TWO17); }
        }
        // candidate tops: every top, or the anchor's solutions. The anchor: r = rP + 2^18 y (y = a_k * top mod 2^13), less 2^31
        // once it wraps; r ≡ val (mod lim) is solved for y (y ≡ (val - rP) / 2^18 mod q, the odd part of lim; the 2^k part
        // is the same for every top and the sieve already matched it)
        let nb = 0;
        if (!a) for (let top = 0; top < TWO13; top++) buf[nb++] = top;
        else {
            const rp = rP[a.j * 4 + a.call - 1], lowMask = 2 ** a.k, yT = Math.min(TWO13, Math.ceil((TWO31 - rp) / 262144));
            for (const val of a.vals) {
                if ((rp - val) % lowMask !== 0) continue;
                const y0 = ((((val - rp) % a.q) + a.q) % a.q) * a.inv18 % a.q;
                for (let y = y0; y < yT; y += a.q) buf[nb++] = Math.imul(y, a.invA) & 8191;
                const y1 = ((((val - rp + TWO31) % a.q) + a.q) % a.q) * a.inv18 % a.q;
                for (let y = yT + ((y1 - yT % a.q) + a.q) % a.q; y < TWO13; y += a.q) buf[nb++] = Math.imul(y, a.invA) & 8191;
            }
        }
        looked += nb;
        next: for (let b = 0; b < nb; b++) {
            const top = buf[b];
            for (let i = 0; i < nc; i++) {
                const r1 = (rP[ci1[i]] + Math.imul(cm1[i], top)) & 0x7fffffff, d = cdiv[i];
                let v: number;
                if (d) v = Math.floor(r1 / d);
                else { const lim = clim[i]; v = r1 % lim; if (r1 - v + lim - 1 >= TWO31) continue; }
                if (ctri[i]) {
                    const r2 = (rP[ci2[i]] + Math.imul(cm2[i], top)) & 0x7fffffff;
                    let v2: number;
                    if (d) v2 = Math.floor(r2 / d);
                    else { const lim = clim[i]; v2 = r2 % lim; if (r2 - v2 + lim - 1 >= TWO31) continue; }
                    v = (v + v2) >> 1;
                }
                if (!ok[cok[i] + v]) continue next;
            }
            const w = w35 + top * TWO35;
            if (exactCheck(plan.exact, w)) onHit(w);
        }
    }
    return looked;
}

// ---------------------------------------------------------------- 3. the exact check of a 48-bit seed
export interface ExactSpec {
    obs: {lim: number; tri: boolean; spacing: number; salt: number; chunks: [number[], number[]];
        freq: null | {method: string; p: number}; exclusion: null | {spacing: number; separation: number; salt: number; tri: boolean; n: number}}[];
}
export function exactSpec(p: Problem): ExactSpec {
    return {obs: p.constraints.map(c => {
        const pl = c.placement, ex = pl.exclusion && p.placements[pl.exclusion.set];
        return {
            lim: c.lim, tri: c.tri, spacing: pl.spacing, salt: pl.salt, chunks: c.chunks,
            freq: pl.frequency < 1 ? {method: pl.method, p: pl.frequency} : null,
            exclusion: ex ? {spacing: ex.spacing, separation: ex.separation, salt: ex.salt, tri: ex.triangular, n: pl.exclusion!.chunkCount} : null,
        };
    })};
}
/** RandomSpreadStructurePlacement.getPotentialStructureChunk for a 48-bit seed (as a double) */
export function potentialChunk(w: number, spacing: number, separation: number, salt: number, tri: boolean, cx: number, cz: number): [number, number] {
    const gx = Math.floor(cx / spacing), gz = Math.floor(cz / spacing), lim = spacing - separation;
    const K = mod48(BigInt(gx) * 341873128712n + BigInt(gz) * 132897987541n + BigInt(salt));
    const r = Rand.fromLow48((w + K) % TWO48);
    const ox = tri ? (r.nextInt(lim) + r.nextInt(lim)) >> 1 : r.nextInt(lim);
    const oz = tri ? (r.nextInt(lim) + r.nextInt(lim)) >> 1 : r.nextInt(lim);
    return [gx * spacing + ox, gz * spacing + oz];
}
/** Whether a 48-bit seed puts a start in one of each observation's allowed chunks (placement, frequency and exclusion
 *  zone: everything but the biome check, which needs all 64 bits) */
export function exactCheck(spec: ExactSpec, w: number): boolean {
    for (const o of spec.obs) {
        const sep = o.spacing - o.lim;
        let hit: [number, number] | null = null;
        for (const cx of o.chunks[0]) {
            for (const cz of o.chunks[1]) {
                const [px, pz] = potentialChunk(w, o.spacing, sep, o.salt, o.tri, cx, cz);
                if (px === cx && pz === cz) { hit = [cx, cz]; break; }
            }
            if (hit) break;
        }
        if (!hit) return false;
        if (o.freq && !frequencyPasses(o.freq.method, o.freq.p, w, o.salt, hit[0], hit[1])) return false;
        if (o.exclusion) {
            const e = o.exclusion, [cx, cz] = hit;
            for (let gx = Math.floor((cx - e.n) / e.spacing); gx <= Math.floor((cx + e.n) / e.spacing); gx++)
                for (let gz = Math.floor((cz - e.n) / e.spacing); gz <= Math.floor((cz + e.n) / e.spacing); gz++) {
                    const [vx, vz] = potentialChunk(w, e.spacing, e.separation, e.salt, e.tri, gx * e.spacing, gz * e.spacing);
                    if (Math.abs(vx - cx) <= e.n && Math.abs(vz - cz) <= e.n) return false;
                }
        }
    }
    return true;
}
/** Each observation's start chunk under a 48-bit seed (the allowed chunk its placement picks), or null */
export function hitChunks(spec: ExactSpec, w: number): ([number, number] | null)[] {
    return spec.obs.map(o => {
        for (const cx of o.chunks[0]) for (const cz of o.chunks[1]) {
            const [px, pz] = potentialChunk(w, o.spacing, o.spacing - o.lim, o.salt, o.tri, cx, cz);
            if (px === cx && pz === cz) return [cx, cz] as [number, number];
        }
        return null;
    });
}
/** AbstractSpreadingStructurePlacement frequency reduction; only the low 48 bits of the seed matter in each */
function frequencyPasses(method: string, p: number, w: number, salt: number, x: number, z: number): boolean {
    const W = BigInt(w);
    if (method === 'legacy_type_1') {
        const r = Rand.fromLow48(mod48(BigInt((x >> 4) ^ ((z >> 4) << 4)) ^ W));
        r.next32();
        return r.nextInt(Math.trunc(Math.fround(1 / p))) === 0;
    }
    const nextFloat = (r: Rand) => { r.s = step(r.s); return Math.floor(r.s / TWO24) * 5.9604644775390625e-8; };
    if (method === 'legacy_type_2') return nextFloat(Rand.fromLow48(mod48(BigInt(x) * 341873128712n + BigInt(z) * 132897987541n + W + 10387320n))) < p;
    if (method === 'legacy_type_3') return true;   // a double from largeFeatureRandom: not worth it here (mineshafts aren't offered)
    // the game passes (seed, salt, x, z) to setLargeFeatureWithSalt(seed, x, z, salt): salt and the coordinates swap places
    return nextFloat(Rand.fromLow48(mod48(BigInt(salt) * 341873128712n + BigInt(x) * 132897987541n + W + BigInt(z)))) < p;
}

// ---------------------------------------------------------------- the work ahead
/** Rough cost of a search: tops looked at, given the sieve's survivors. */
export function workEstimate(plan: Plan): {tops: number; middles: number} {
    const middles = plan.low.length * plan.mCount;
    const a = plan.anchor;
    const perMiddle = a ? Math.max(1, a.vals.length / 2 ** a.k) * TWO13 / a.q : TWO13;
    return {tops: middles * perMiddle, middles};
}

// ---------------------------------------------------------------- the upper 16 bits
const A = 0x5deece66dn, M48 = (1n << 48n) - 1n, AINV = 246154705703781n;   // AINV: A^-1 mod 2^48
/** World seeds whose low 48 bits are `s` and that Random.nextLong() can return (the game picks those for a blank seed box):
 *  nextLong() = (next(32) << 32) + next(32), so the low 32 bits fix the second state's top 32 bits; 2^16 tries of its low 16
 *  bits, each stepped back, must give the first next(32)'s low 16 bits. Usually one answer, sometimes none or two. */
export function nextLongSeeds(s: bigint): bigint[] {
    const low32 = s & 0xffffffffn, i2 = BigInt.asIntN(32, low32);
    const want = ((s >> 32n) + (i2 < 0n ? 1n : 0n)) & 0xffffn, out: bigint[] = [];
    for (let e = 0n; e < 65536n; e++) {
        const s2 = (low32 << 16n) | e, s1 = ((s2 - 11n) * AINV) & M48;
        if (((s1 >> 16n) & 0xffffn) === want) {
            const seed = BigInt.asIntN(64, (BigInt.asIntN(32, s1 >> 16n) << 32n) + i2);
            if ((BigInt.asUintN(64, seed) & M48) === s) out.push(seed);
        }
    }
    return out;
}
/** The seeds worth trying first for a structure seed: typed numbers and text (upper 16 bits all 0 or all 1: every seed
 *  from -2^47 to 2^47, which takes in every text seed) and the ones the game picks itself. */
export function specialSeeds(s: bigint): {seed: bigint; why: string}[] {
    const out: {seed: bigint; why: string}[] = [];
    const add = (seed: bigint, why: string) => { if (!out.some(o => o.seed === seed)) out.push({seed, why}); };
    const signed = BigInt.asIntN(48, s);
    add(signed, signed >= -(1n << 31n) && signed < 1n << 31n ? 'a short number or text seed' : 'a typed number');
    if (signed < 0n) add(s, 'a typed number');   // the same low bits with the upper 16 bits clear
    for (const seed of nextLongSeeds(s)) add(seed, 'a random seed the game picked');
    return out;
}
/** The 64-bit seed with these upper 16 bits */
export const withUpper = (s: bigint, upper: number) => BigInt.asIntN(64, (BigInt(upper) << 48n) | s);
void A;
