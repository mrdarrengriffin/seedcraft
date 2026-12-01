// seed.js — Minecraft seeds are signed 64-bit longs. The page keeps a seed as its canonical decimal string (exact generator,
// chunk-cache keys, URL hash, structure placement, map); only the approximate stand-in generator folds it to 32 bits.
const MIN = -(2n ** 63n), MAX = 2n ** 63n - 1n;
/** Java String.hashCode (UTF-16 code units, 32-bit, sign-extended) */
export function javaHashCode(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; }
/** The game's WorldOptions.parseSeed: trim; a Long.parseLong-able string is used as-is (optional + or -, decimal digits, in range);
 *  any other text → String.hashCode. Empty → a random 64-bit seed. Returns {seed: decimal string, text: bool, random: bool}. */
export function parseSeed(t) {
    t = String(t ?? '').trim();
    if (!t) { const r = new BigUint64Array(1); crypto.getRandomValues(r); return {seed: BigInt.asIntN(64, r[0]).toString(), random: true}; }
    if (/^[+-]?\d+$/.test(t)) { const v = BigInt(t); if (v >= MIN && v <= MAX) return {seed: v.toString(), text: false}; }
    return {seed: String(javaHashCode(t)), text: true};
}
/** A seed value from a URL/number/string → canonical decimal string (numbers outside the long range or text → parseSeed rules). */
export const canonicalSeed = v => parseSeed(typeof v === 'bigint' ? v.toString() : v).seed;
/** 32-bit int for the approximate generator: the seed itself when it fits, else the long's low 32 bits xor high 32 bits. */
export function seed32(seed) { const v = BigInt(seed); return v === BigInt.asIntN(32, v) ? Number(v) : Number(BigInt.asIntN(32, v ^ (v >> 32n))) | 0; }
