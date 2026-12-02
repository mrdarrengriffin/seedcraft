// seedfinder/rng.js — the seed finder's integer stage: java.util.Random over the lower 48 bits of a seed, allocation-free,
// for random_spread structure placement (RandomSpreadStructurePlacement.getPotentialStructureChunk). It is only a fast
// filter: every candidate it keeps is checked again by the exact engine (vanilla/structures/placement.js isStructureChunk,
// locate.js startAt). The 48-bit Random state is held as two 24-bit halves in doubles, so every product stays below 2^53.
// tools/seedfinder/rng-test.mjs checks it against the engine's StructurePlacement.potentialChunk.
//
//   setLower(L)                                         L: the seed's lower 48 bits, a Number in [0, 2^48)
//   potential(spacing, separation, triangular, salt, gx, gz)   the candidate chunk of grid cell (gx, gz) → OUT[0], OUT[1]
const T24 = 16777216;
const MH = 0x5de, ML = 0xece66d;            // 0x5DEECE66D = MH * 2^24 + ML
const AH = 20377, AL = 3798280;             // 341873128712 = AH * 2^24 + AL
const BH = 7921, BL = 5659605;              // 132897987541 = BH * 2^24 + BL
if (AH * T24 + AL !== 341873128712 || BH * T24 + BL !== 132897987541 || MH * T24 + ML !== 0x5deece66d) throw new Error('seedfinder/rng.js: bad constants');

let sh = 0, sl = 0;     // the Random's scrambled state, high and low 24 bits
let LH = 0, LL = 0;     // the seed's lower 48 bits, high and low 24 bits
export const OUT = new Int32Array(2);
const mod24 = v => { v %= T24; return v < 0 ? v + T24 : v; };

/** The seed's lower 48 bits: everything structure placement reads (Random.setSeed keeps only those). */
export function setLower(L) { LH = Math.floor(L / T24); LL = L - LH * T24; }

/** Random.setSeed(gx * 341873128712 + gz * 132897987541 + seed + salt): WorldgenRandom.setLargeFeatureWithSalt. */
function seedSalted(gx, gz, salt) {
    const s48 = ((salt % 281474976710656) + 281474976710656) % 281474976710656, saltH = Math.floor(s48 / T24), saltL = s48 - saltH * T24;
    const low = gx * AL + gz * BL + LL + saltL, c = Math.floor(low / T24);
    sl = (low - c * T24) ^ ML;
    sh = mod24(gx * AH + gz * BH + LH + saltH + c) ^ MH;
}
/** Random.next(bits) */
function next(bits) {
    const low = sl * ML + 0xb, c = Math.floor(low / T24);
    const nl = low - c * T24;
    sh = mod24(sh * ML + sl * MH + c);
    sl = nl;
    return Math.floor((sh * T24 + sl) / 2 ** (48 - bits)) | 0;
}
/** Random.nextInt(bound), for the small bounds placement uses (bound * 2^31 stays exact) */
function nextInt(bound) {
    if ((bound & -bound) === bound) return Math.floor(bound * next(31) / 2147483648);
    let r, m;
    do { r = next(31); m = r % bound; } while (r - m + (bound - 1) > 2147483647);
    return m;
}
/** RandomSpreadStructurePlacement.getPotentialStructureChunk for grid cell (gx, gz) → OUT (chunk x, chunk z). */
export function potential(spacing, separation, triangular, salt, gx, gz) {
    seedSalted(gx, gz, salt);
    const lim = spacing - separation;
    let sx, sz;
    if (triangular) { sx = (nextInt(lim) + nextInt(lim)) >> 1; sz = (nextInt(lim) + nextInt(lim)) >> 1; }
    else { sx = nextInt(lim); sz = nextInt(lim); }
    OUT[0] = gx * spacing + sx; OUT[1] = gz * spacing + sz;
}

/** A signed 64-bit seed (BigInt) ↔ its lower 48 bits and upper 16 bits. */
export const lowerOf = seed => Number(BigInt.asUintN(48, seed));
export const upperOf = seed => Number(BigInt.asUintN(64, seed) >> 48n);
export const seedOf = (L, U) => BigInt.asIntN(64, (BigInt(U) << 48n) | BigInt(L));
