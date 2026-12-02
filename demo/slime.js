// slime.js — slime chunks: where slimes can spawn below y 40 in any biome (not mushroom fields). The game's test (Slime.
// checkSlimeSpawnRules, 26.x) is WorldgenRandom.seedSlimeChunk(chunkX, chunkZ, worldSeed, 987234911L).nextInt(10) == 0:
//
//   seed + (long)(x * x * 4987142) + (long)(x * 5947611) + (long)(z * z) * 4392871L + (long)(z * 389711) ^ 987234911L
//
// (the int products wrap at 32 bits before they are widened; + binds before ^), used as the seed of Java's LCG
// (java.util.Random / the game's SingleThreadedRandomSource), then nextInt(10). Only the low 48 bits of that seed matter, so
// everything here is exact arithmetic on 48-bit numbers held as two 24-bit halves (no BigInt in the inner loop).
//
//   import {slimeChecker, isSlimeChunk} from './slime.js';
//   const isSlime = slimeChecker('20261130');   // the world seed (decimal string or BigInt)
//   isSlime(cx, cz)                              // -> boolean, chunk coordinates (block >> 4)
//   isSlimeChunkBig(seed, cx, cz)               // the same with BigInt (a reference for the tests)
//   chunkTerm(cx, cz), seedHL(seed), slimeHL(…)  // the parts, for seed searches (a chunk's term is the same for every seed)
//
// Checked against the game's own code (WorldgenRandom.seedSlimeChunk from the 26.3 server jar, run on a JDK) in
// tools/vtest/slime-test.mjs.

const T24 = 16777216, M24 = 0xffffff;
const ML = 0xece66d, MH = 0x5de;          // 0x5DEECE66D = MH * 2^24 + ML (Java Random's multiplier)
const SALT = 987234911;                    // 0x3AD8025F
const SL = SALT & M24, SH = SALT >>> 24;

/** a (any integer below 2^53 in magnitude, may be negative) mod 2^48 → [hi, lo] 24-bit halves */
function split48(a) {
    let hi = Math.floor(a / T24), lo = a - hi * T24;   // lo in [0, 2^24)
    hi = ((hi % T24) + T24) % T24;
    return [hi, lo];
}
/** (hi, lo) * m mod 2^48, m < 2^24 */
function mulSmall(hi, lo, m) {
    const p = lo * m, c = Math.floor(p / T24);
    return [(hi * m + c) % T24, p - c * T24];
}

/** The chunk's part of the sum (it doesn't depend on the seed), mod 2^48: [hi, lo]. */
export function chunkTerm(cx, cz) {
    let hi = 0, lo = 0, t;
    t = split48(Math.imul(Math.imul(cx, cx), 4987142)); hi += t[0]; lo += t[1];
    t = split48(Math.imul(cx, 5947611)); hi += t[0]; lo += t[1];
    const zz = split48(Math.imul(cz, cz)); t = mulSmall(zz[0], zz[1], 4392871); hi += t[0]; lo += t[1];
    t = split48(Math.imul(cz, 389711)); hi += t[0]; lo += t[1];
    const c = Math.floor(lo / T24);
    return [(hi + c) % T24, lo - c * T24];
}
/** The seed's 48 low bits as [hi, lo] 24-bit halves. */
export function seedHL(worldSeed) {
    const s = BigInt.asUintN(48, BigInt(worldSeed));
    return [Number(s >> 24n), Number(s & 0xffffffn)];
}
/** Whether a chunk is a slime chunk, from the seed's halves and the chunk's term (seed searches: terms computed once). */
export function slimeHL(sHi, sLo, tHi, tLo) {
    let lo = sLo + tLo, hi = sHi + tHi;
    if (lo >= T24) { lo -= T24; hi++; }
    if (hi >= T24) hi -= T24;
    // ^ the salt, then Random's scramble (^ 0x5DEECE66D)
    return nextInt10(hi ^ SH ^ MH, lo ^ SL ^ ML) === 0;
}

/** A test for one world seed: (cx, cz) → whether that chunk is a slime chunk. */
export function slimeChecker(worldSeed) {
    const [sHi, sLo] = seedHL(worldSeed);
    return (cx, cz) => { const t = chunkTerm(cx, cz); return slimeHL(sHi, sLo, t[0], t[1]); };
}

/** Java Random.nextInt(10) from a scrambled 48-bit state (hi, lo). */
function nextInt10(hi, lo) {
    for (;;) {
        // state = state * 0x5DEECE66D + 0xB mod 2^48
        const p = lo * ML + 0xb, c = Math.floor(p / T24), nlo = p - c * T24;
        const nhi = (lo * MH + hi * ML + c) % T24;
        hi = nhi; lo = nlo;
        const u = hi * 128 + (lo >>> 17);   // next(31): state >>> 17
        const r = u % 10;
        if (u - r + 9 < 2147483648) return r;   // Java: while (u - r + (bound - 1) < 0) (int overflow) draw again
    }
}

/** Reference implementation with BigInt (64-bit long arithmetic exactly as the game's bytecode). */
export function isSlimeChunkBig(worldSeed, cx, cz) {
    const L = v => BigInt.asIntN(64, v);
    const seed = L(L(BigInt(worldSeed) + BigInt(Math.imul(Math.imul(cx, cx), 4987142)) + BigInt(Math.imul(cx, 5947611))
        + L(BigInt(Math.imul(cz, cz)) * 4392871n) + BigInt(Math.imul(cz, 389711))) ^ 987234911n);
    const MASK = (1n << 48n) - 1n;
    let st = (seed ^ 0x5DEECE66Dn) & MASK;
    for (;;) {
        st = (st * 0x5DEECE66Dn + 0xBn) & MASK;
        const u = Number(st >> 17n), r = u % 10;
        if (u - r + 9 < 2 ** 31) return r === 0;
    }
}

/** Convenience: one chunk of one seed. */
export const isSlimeChunk = (worldSeed, cx, cz) => slimeChecker(worldSeed)(cx, cz);
