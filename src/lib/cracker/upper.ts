// src/lib/cracker/upper.ts — the seed cracker's underground clues: the bedrock floor and dungeons. No DOM: the page, the
// lift worker and tools/cracker-test.mjs use it.
//
// Both come from xoroshiro random sources seeded with the WHOLE 64-bit world seed (put through a hash-like mixer), so unlike
// structures they say nothing about the lower 48 bits on their own. They pin the upper 16 bits instead: once the structures
// have given the structure seed, each of the 65,536 full seeds is tested against them in a few microseconds (no terrain).
//
// Bedrock floor (the material rule "minecraft:bedrock_floor", a vertical_gradient from the bottom of the world, Y -64, where
// it's always bedrock, to Y -59, where it never is): at Y -63, -62, -61 and -60 a block is bedrock when
//   positional random (world seed) → fromHashOf("minecraft:bedrock_floor") → forkPositional → at(x, y, z) → nextFloat() < p
// with p = 0.8, 0.6, 0.4 and 0.2. Each block seen is worth -log2(the chance a wrong seed agrees with it): about 1 bit at
// Y -61 and -62, 0.3 to 2.3 bits at -60 and -63.
//
// Dungeons (placed features monster_room, 10 tries a chunk at Y 0 to 319, and monster_room_deep, 4 tries at Y -58 to -1,
// both MonsterRoomFeature, in the underground structures step): the decoration random is setDecorationSeed(world seed, chunk
// corner) then setFeatureSeed(…, the feature's index, step). Each try draws x = nextInt(16), z = nextInt(16), y (uniform),
// then the room's half-sizes nextInt(2) + 2 for x and z, and, if the room fits the terrain, one nextInt(4) per floor block
// (x outer, z inner; 0 is cobblestone, else mossy cobblestone) over the floor and the ring under the walls, skipping floor
// blocks over a hole (they become air). A try that doesn't fit draws nothing more, so the cracker assumes the tries before the
// dungeon in its chunk didn't fit (the usual case: one dungeon in a chunk at most). The spawner is at the try's position.
// A dungeon's spawner position is worth about 11 bits (Y below 0) or 13 bits (Y 0 and up), its size 2 bits, and each floor
// block 0.4 bits (mossy) or 2 bits (plain cobblestone).

// ---------------------------------------------------------------- what the visitor enters
/** A patch of the bedrock floor at one Y: cells row by row (north to south), each row west to east, from (x, z) at its
 *  north-west corner. Cells: 'b' bedrock, 'o' something else, '.' not looked at. */
export interface BedrockClue { x: number; y: number; z: number; w: number; h: number; cells: string }
/** A dungeon: the spawner's block, the room's inside size (5 or 7 each way; 0 unknown) and its floor, row by row (north to
 *  south), each row west to east, over the inside only (sx × sz cells): 'm' mossy cobblestone, 'c' cobblestone, 'h' a hole
 *  (air), '.' not looked at. */
export interface DungeonClue { x: number; y: number; z: number; sx: 0 | 5 | 7; sz: 0 | 5 | 7; floor: string }

export const BEDROCK_YS = [-63, -62, -61, -60];
/** chance a block at this Y is bedrock (0 or 1 outside the gradient) */
export const bedrockChance = (y: number) => y <= -64 ? 1 : y >= -59 ? 0 : 1 - (y + 64) / 5;
const lg = (p: number) => p > 0 && p < 1 ? -Math.log2(p) : 0;

/** Bits a bedrock patch's blocks add up to: for each cell, -log2 of the chance a wrong seed agrees with it */
export function bedrockBlockBits(c: BedrockClue): number {
    const p = bedrockChance(c.y);
    let bits = 0;
    for (const ch of c.cells) if (ch === 'b') bits += lg(p); else if (ch === 'o') bits += lg(1 - p);
    return bits;
}
/** What bedrock really tells about the upper 16 bits. Each block's random source is a xoroshiro whose first draw isn't mixed
 *  (its state is the seed's positional key XOR the block's position hash), so a few of the 65,536 full seeds share almost the
 *  whole floor with the true one. Measured over all 65,536 upper halves of random seeds (tools/cracker-test.mjs --upper):
 *  a 3 × 3 patch tells about 6 bits, 5 × 5 about 10, 8 × 8 only 13 to 14, and more patches, even far apart, little more
 *  (the look-alike seeds share nearly the whole floor: two 8 × 8 patches still left 1 to 5 of them in the reference worlds).
 *  So a patch counts half its blocks' bits, at most 12, and all bedrock together at most 14: it narrows the last 16 bits to
 *  a handful of seeds, and a dungeon, biomes or the structures' own biome checks pick between them. */
export const BEDROCK_PATCH_MAX = 12, BEDROCK_MAX = 14;
export const bedrockBits = (c: BedrockClue) => Math.min(BEDROCK_PATCH_MAX, bedrockBlockBits(c) / 2);
/** A biome seen with F3 (the cracker checks it with the fuzzy zoom, so a wrong seed often agrees): roughly */
export const BIOME_BITS = 3;
/** What all the clues for the upper 16 bits tell together */
export function upperBits(bedrock: BedrockClue[], dungeons: DungeonClue[], biomes: number) {
    const bed = Math.min(BEDROCK_MAX, bedrock.reduce((s, c) => s + bedrockBits(c), 0));
    const dun = dungeons.reduce((s, d) => s + dungeonBits(d), 0);
    return {bedrock: bed, dungeons: dun, biomes: biomes * BIOME_BITS, total: bed + dun + biomes * BIOME_BITS};
}
export const ROOM_Y = {room: [0, 319], deep: [-58, -1]};
/** Bits a dungeon is worth: its position, its size, its floor */
export function dungeonParts(d: DungeonClue): {position: number; size: number; floor: number} {
    const inRoom = d.y >= ROOM_Y.room[0] && d.y <= ROOM_Y.room[1], inDeep = d.y >= ROOM_Y.deep[0] && d.y <= ROOM_Y.deep[1];
    const p = (inRoom ? 10 / (256 * 320) : 0) + (inDeep ? 4 / (256 * 58) : 0);
    let floor = 0;
    for (const ch of d.floor) if (ch === 'm') floor += lg(0.75); else if (ch === 'c') floor += lg(0.25);
    return {position: p > 0 ? -Math.log2(p) : 0, size: (d.sx ? 1 : 0) + (d.sz ? 1 : 0), floor};
}
export const dungeonBits = (d: DungeonClue) => { const p = dungeonParts(d); return p.position + p.size + p.floor; };
export function dungeonError(d: DungeonClue): string | null {
    if (d.y < ROOM_Y.deep[0] || d.y > ROOM_Y.room[1]) return `dungeons only generate from Y ${ROOM_Y.deep[0]} to ${ROOM_Y.room[1]}`;
    return null;
}

// ---------------------------------------------------------------- checking a full seed
/** The engine pieces the checks need (demo/vanilla/random.js Xoroshiro, demo/vanilla/features/rand.js DecoRandom), passed in
 *  so this file stays free of run-time imports from /demo/ */
export interface Engine { Xoroshiro: any; DecoRandom: any }
/** Where the dungeon features sit in the decoration order: the step, and each placed feature's index in it */
export interface DungeonOrder { step: number; room: number; deep: number }

/** The feature order the game builds (FeatureSorter over the biome source's biomes): monster_room's and monster_room_deep's
 *  step and indices. `sortFeatures` is demo/vanilla/features/placement.js's; `biomeNames` the biome source's names in order. */
export function dungeonOrder(sortFeatures: (lists: string[][][]) => string[][], biomeNames: string[], json: (path: string) => any): DungeonOrder | null {
    const lists = biomeNames.map(n => (json(`minecraft/worldgen/biome/${n.replace(/^minecraft:/, '')}.json`).features as string[][])
        .map(s => s.map(f => f.includes(':') ? f : 'minecraft:' + f)));
    const steps = sortFeatures(lists);
    for (let s = 0; s < steps.length; s++) {
        const room = steps[s].indexOf('minecraft:monster_room'), deep = steps[s].indexOf('minecraft:monster_room_deep');
        if (room >= 0 && deep >= 0) return {step: s, room, deep};
    }
    return null;
}

/** One clue's result for a seed: the bits it was worth and the bits that matched */
export interface ClueScore {
    kind: 'bedrock' | 'dungeon';
    /** the bits its parts add up to, and those that matched (a full match: matched === bits) */
    bits: number; matched: number;
    /** what it's worth next to other clues (bedrock counts for less than its blocks add up to: bedrockBits) */
    weight: number;
    detail: string;
}

/** A checker for the underground clues: score(seed) → one ClueScore per clue (bedrock patches first, then dungeons). */
export function upperChecker(E: Engine, order: DungeonOrder | null, bedrock: BedrockClue[], dungeons: DungeonClue[]) {
    const bed = bedrock.map(c => {
        const p = bedrockChance(c.y), cells: {x: number; z: number; want: boolean; bits: number}[] = [];
        for (let r = 0; r < c.h; r++) for (let q = 0; q < c.w; q++) {
            const ch = c.cells[r * c.w + q];
            if (ch === 'b' || ch === 'o') cells.push({x: c.x + q, z: c.z + r, want: ch === 'b', bits: ch === 'b' ? lg(p) : lg(1 - p)});
        }
        return {c, p, cells, bits: cells.reduce((s, k) => s + k.bits, 0), weight: bedrockBits(c)};
    }).filter(b => b.cells.length);
    // all bedrock together is worth at most BEDROCK_MAX: share it out
    const bedW = bed.reduce((s, b) => s + b.weight, 0);
    if (bedW > BEDROCK_MAX) for (const b of bed) b.weight *= BEDROCK_MAX / bedW;
    const dun = dungeons.map(d => {
        const parts = dungeonParts(d);
        return {d, parts, bits: parts.position + parts.size + parts.floor, cx: d.x >> 4, cz: d.z >> 4};
    });
    return {
        /** how many clues there are to check */
        clues: bed.length + dun.length,
        bits: bed.reduce((s, b) => s + b.bits, 0) + dun.reduce((s, d) => s + d.bits, 0),
        score(seed: bigint): ClueScore[] {
            const out: ClueScore[] = [];
            if (bed.length) {
                const f = E.Xoroshiro.fromSeed(seed).forkPositional().fromHashOf('minecraft:bedrock_floor').forkPositional();
                for (const b of bed) {
                    let matched = 0, agree = 0;
                    for (const k of b.cells) if ((f.at(k.x, b.c.y, k.z).nextFloat() < b.p) === k.want) { matched += k.bits; agree++; }
                    out.push({kind: 'bedrock', bits: b.bits, matched, weight: b.weight, detail: `${agree} of ${b.cells.length} blocks`});
                }
            }
            for (const u of dun) out.push(scoreDungeon(E, order, seed, u.d, u.parts, u.cx, u.cz));
            return out;
        },
    };
}

/** The clues' worth together, and how much of it a seed matched (each clue: its weight × its share of matched bits) */
export function clueFraction(scores: ClueScore[]): {weight: number; matched: number} {
    let weight = 0, matched = 0;
    for (const s of scores) if (s.bits > 0) { weight += s.weight; matched += s.weight * s.matched / s.bits; }
    return {weight, matched};
}

/** A full seed's match score over everything entered: structures (their information each), biomes (BIOME_BITS each) and the
 *  underground clues (their weight), as a share from 0 to 1 */
export function matchScore(structures: {ok: boolean; bits: number}[], biomes: {ok: boolean}[], clues: ClueScore[]): number {
    const cl = clueFraction(clues);
    let weight = cl.weight + biomes.length * BIOME_BITS, matched = cl.matched + biomes.filter(b => b.ok).length * BIOME_BITS;
    for (const s of structures) { weight += s.bits; if (s.ok) matched += s.bits; }
    return weight ? matched / weight : 1;
}

/** Replays a chunk's dungeon tries for a seed: the try that lands on the spawner, then its size and floor */
function scoreDungeon(E: Engine, order: DungeonOrder | null, seed: bigint, d: DungeonClue, parts: ReturnType<typeof dungeonParts>, cx: number, cz: number): ClueScore {
    const bits = parts.position + parts.size + parts.floor, miss: ClueScore = {kind: 'dungeon', bits, matched: 0, weight: bits, detail: 'no dungeon tried there'};
    if (!order) return miss;
    const r = new E.DecoRandom(), ox = cx * 16, oz = cz * 16;
    const dec = r.setDecorationSeed(seed, ox, oz);
    for (const [index, count, [y0, y1]] of [[order.room, 10, ROOM_Y.room], [order.deep, 4, ROOM_Y.deep]] as const) {
        if (d.y < y0 || d.y > y1) continue;
        r.setFeatureSeed(dec, index, order.step);
        for (let i = 0; i < count; i++) {
            const x = ox + r.nextIntBound(16), z = oz + r.nextIntBound(16), y = y0 + r.nextIntBound(y1 - y0 + 1);
            const xr = r.nextIntBound(2) + 2, zr = r.nextIntBound(2) + 2;
            if (x !== d.x || y !== d.y || z !== d.z) continue;   // a try that didn't fit: nothing more drawn
            let matched = parts.position, agree = 0, seen = 0;
            const sx = 2 * xr + 1, sz = 2 * zr + 1;
            if (d.sx) matched += d.sx === sx ? 1 : 0;
            if (d.sz) matched += d.sz === sz ? 1 : 0;
            const sizeOk = (!d.sx || d.sx === sx) && (!d.sz || d.sz === sz);
            // the floor, x outer and z inner over the whole floor (the ring under the walls too): one draw per block not
            // over a hole. The visitor's grid covers the inside (d.sx × d.sz); the ring and unseen cells are drawn but not
            // compared. A size that doesn't match leaves the floor unscored.
            if (sizeOk && parts.floor > 0) {
                const fw = d.sx || sx, fh = d.sz || sz, cells: string[] = [];
                for (let dx = -xr - 1; dx <= xr + 1; dx++) for (let dz = -zr - 1; dz <= zr + 1; dz++) {
                    const q = dx + (fw >> 1), row = dz + (fh >> 1);
                    cells.push(q >= 0 && q < fw && row >= 0 && row < fh ? d.floor[row * fw + q] : 'r');   // r: the ring
                }
                const draws: boolean[] = [];
                for (let i = 0; i < cells.length; i++) draws.push(r.nextIntBound(4) !== 0);
                const best = alignFloor(cells, draws);
                matched += best.bits; agree = best.agree; seen = best.seen;
            }
            const what = `${sx} × ${sz} room` + (seen ? `, ${agree} of ${seen} floor blocks` : '');
            return {kind: 'dungeon', bits, matched, weight: bits, detail: what};
        }
    }
    return miss;
}

/** The floor's draws against what was seen. A floor block over a hole draws nothing, and the visitor can't see the ring under
 *  the walls (nor the blocks they left as '.'), so any of those may have skipped its draw and shifted the rest: the best
 *  alignment with at most MAX_SKIPS such skips (dynamic programming over cells × skips) is the one scored. Checked against
 *  server worlds: dungeons over caves have holes in the ring, which shift every later draw. */
const MAX_SKIPS = 6;
function alignFloor(cells: string[], draws: boolean[]): {bits: number; agree: number; seen: number} {
    const n = cells.length, K = MAX_SKIPS + 1, NEG = -1e9;
    // best[k] after each cell: [bits, agree] with k skips so far (the draw used by cell i is i - k)
    let cur = Array.from({length: K}, (_, k) => k ? [NEG, 0] : [0, 0]);
    let seen = 0;
    for (let i = 0; i < n; i++) {
        const ch = cells[i], next = Array.from({length: K}, () => [NEG, 0]);
        if (ch === 'm' || ch === 'c') seen++;
        for (let k = 0; k < K; k++) {
            if (cur[k][0] <= NEG) continue;
            const take = (kk: number, add: number, ag: number) => { if (cur[k][0] + add > next[kk][0]) next[kk] = [cur[k][0] + add, cur[k][1] + ag]; };
            if (ch === 'h') { take(k, 0, 0); continue; }   // a hole seen: no draw, and no skip counted
            const mossy = draws[i - k];
            if (ch === 'm' || ch === 'c') { const ok = (ch === 'm') === mossy; take(k, ok ? (ch === 'm' ? lg(0.75) : lg(0.25)) : 0, ok ? 1 : 0); }
            else { take(k, 0, 0); if (k + 1 < K) take(k + 1, 0, 0); }   // ring or unseen: drawn, or over a hole
        }
        cur = next;
    }
    const b = cur.reduce((a, c) => c[0] > a[0] ? c : a);
    return {bits: b[0], agree: b[1], seen};
}

// ---------------------------------------------------------------- the link (the page's hash)
// bedrock: x:y:z:w:h:cells (cells as b/o/. runs, e.g. "b3o2.4"), dungeons: x:y:z:sx:sz:floor (m/c/h/. runs)
const rle = (s: string) => s.replace(/(.)\1*/g, m => m.length > 1 ? m[0] + m.length : m[0]);
const unrle = (s: string) => s.replace(/([a-z.])(\d+)/g, (_, c, n) => c.repeat(Math.min(400, +n)));
export const bedrockToHash = (c: BedrockClue) => `${c.x}:${c.y}:${c.z}:${c.w}:${c.h}:${rle(c.cells)}`;
export const dungeonToHash = (d: DungeonClue) => `${d.x}:${d.y}:${d.z}:${d.sx}:${d.sz}:${rle(d.floor)}`;
const int = (s: string) => /^[-+]?\d+$/.test(s ?? '') ? parseInt(s, 10) : NaN;
export function bedrockFromHash(s: string): BedrockClue | null {
    const [x, y, z, w, h, cells = ''] = s.split(':'), c = {x: int(x), y: int(y), z: int(z), w: int(w), h: int(h), cells: unrle(cells)};
    if ([c.x, c.y, c.z, c.w, c.h].some(isNaN) || c.w < 1 || c.h < 1 || c.w > 16 || c.h > 16) return null;
    c.cells = c.cells.replace(/[^bo.]/g, '.').padEnd(c.w * c.h, '.').slice(0, c.w * c.h);
    return c;
}
export function dungeonFromHash(s: string): DungeonClue | null {
    const [x, y, z, sx, sz, floor = ''] = s.split(':');
    const d = {x: int(x), y: int(y), z: int(z), sx: int(sx), sz: int(sz), floor: unrle(floor)};
    if ([d.x, d.y, d.z].some(isNaN)) return null;
    const size = (v: number) => (v === 5 || v === 7 ? v : 0) as 0 | 5 | 7;
    const out: DungeonClue = {x: d.x, y: d.y, z: d.z, sx: size(d.sx), sz: size(d.sz), floor: ''};
    const n = (out.sx || 7) * (out.sz || 7);
    out.floor = d.floor.replace(/[^mch.]/g, '.').padEnd(n, '.').slice(0, n);
    return out;
}
