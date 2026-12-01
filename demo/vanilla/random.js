// Minecraft 26.3 random sources, ported for bit-exact parity.
// 64-bit values are handled as (hi, lo) signed int32 pairs in hot paths; BigInt is only used at API edges.
//
// Exports:
//   Xoroshiro(seedLoHi, seedLoLo, seedHiHi, seedHiLo) / Xoroshiro.fromSeed(long) — XoroshiroRandomSource
//   Legacy.fromSeed(long) — LegacyRandomSource (java.util.Random LCG)
//   XoroshiroPositional, LegacyPositional — PositionalRandomFactory
//   md5(bytes) → Uint8Array(16), seedFromHashOf(str) → [loHi, loLo, hiHi, hiLo]
//   getSeed(x, y, z) → BigInt (Mth.getSeed), getSeedPair(x,y,z) → sets R64.hi/lo
//   javaStringHash(str) → int
//   toLong(hi, lo) → BigInt, fromLong(BigInt|number) → sets R64.hi/lo

// Scratch "return registers" for 64-bit results.
export const R64 = { hi: 0, lo: 0 };

export function toLong(hi, lo) {
  return BigInt.asIntN(64, (BigInt(hi | 0) << 32n) | BigInt(lo >>> 0));
}
export function fromLong(v) {
  const b = BigInt.asUintN(64, BigInt(v));
  R64.hi = Number(b >> 32n) | 0;
  R64.lo = Number(b & 0xffffffffn) | 0;
  return R64;
}

// 64-bit wrapping add / mul on int32 pairs → R64
function add64(ahi, alo, bhi, blo) {
  const lo = (alo >>> 0) + (blo >>> 0);
  R64.hi = (ahi + bhi + (lo > 0xffffffff ? 1 : 0)) | 0;
  R64.lo = lo | 0;
}
export function mul64(ahi, alo, bhi, blo) {
  const a48 = ahi >>> 16, a32 = ahi & 0xffff, a16 = alo >>> 16, a00 = alo & 0xffff;
  const b48 = bhi >>> 16, b32 = bhi & 0xffff, b16 = blo >>> 16, b00 = blo & 0xffff;
  let c48 = 0, c32 = 0, c16 = 0, c00 = 0;
  c00 += a00 * b00; c16 += c00 >>> 16; c00 &= 0xffff;
  c16 += a16 * b00; c32 += c16 >>> 16; c16 &= 0xffff;
  c16 += a00 * b16; c32 += c16 >>> 16; c16 &= 0xffff;
  c32 += a32 * b00; c48 += c32 >>> 16; c32 &= 0xffff;
  c32 += a16 * b16; c48 += c32 >>> 16; c32 &= 0xffff;
  c32 += a00 * b32; c48 += c32 >>> 16; c32 &= 0xffff;
  c48 += a48 * b00 + a32 * b16 + a16 * b32 + a00 * b48; c48 &= 0xffff;
  R64.hi = (c48 << 16) | c32;
  R64.lo = (c16 << 16) | c00;
}

// RandomSupport.mixStafford13
function mixStafford13(hi, lo) {
  // z = (z ^ z >>> 30) * -4658895280553007687L
  let l = lo ^ ((lo >>> 30) | (hi << 2)), h = hi ^ (hi >>> 30);
  mul64(h, l, 0xbf58476d | 0, 0x1ce4e5b9 | 0);
  h = R64.hi; l = R64.lo;
  // z = (z ^ z >>> 27) * -7723592293110705685L
  l = l ^ ((l >>> 27) | (h << 5)); h = h ^ (h >>> 27);
  mul64(h, l, 0x94d049bb | 0, 0x133111eb | 0);
  h = R64.hi; l = R64.lo;
  // z ^ z >>> 31
  R64.lo = l ^ ((l >>> 31) | (h << 1));
  R64.hi = h ^ (h >>> 31);
}

// Mth.getSeed(x, y, z) → R64
export function getSeedPair(x, y, z) {
  // long l = (long)(x * 3129871) ^ (long)z * 116129781L ^ (long)y
  const a = Math.imul(x, 3129871);
  mul64(z >> 31, z | 0, 0, 116129781);
  let h = (a >> 31) ^ R64.hi ^ (y >> 31), l = a ^ R64.lo ^ y;
  // l = l * l * 42317861L + l * 11L
  mul64(h, l, h, l); mul64(R64.hi, R64.lo, 0, 42317861);
  const sh = R64.hi, sl = R64.lo;
  mul64(h, l, 0, 11);
  add64(sh, sl, R64.hi, R64.lo);
  // >> 16 (arithmetic)
  const rh = R64.hi, rl = R64.lo;
  R64.lo = (rl >>> 16) | (rh << 16);
  R64.hi = rh >> 16;
  return R64;
}
export function getSeed(x, y, z) { getSeedPair(x, y, z); return toLong(R64.hi, R64.lo); }

export function javaStringHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}

// ---------------------------------------------------------------- MD5 (RFC 1321)
const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K = new Int32Array(64);
for (let i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;

export function md5(bytes) {
  const n = bytes.length, total = ((n + 8) >>> 6) * 64 + 64;
  const buf = new Uint8Array(total);
  buf.set(bytes); buf[n] = 0x80;
  const bits = n * 8;
  buf[total - 8] = bits & 255; buf[total - 7] = (bits >>> 8) & 255; buf[total - 6] = (bits >>> 16) & 255; buf[total - 5] = (bits >>> 24) & 255;
  buf[total - 4] = Math.floor(bits / 4294967296) & 255;
  let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
  const M = new Int32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = buf[off + i * 4] | (buf[off + i * 4 + 1] << 8) | (buf[off + i * 4 + 2] << 16) | (buf[off + i * 4 + 3] << 24);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      F = (F + A + MD5_K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      B = (B + ((F << MD5_S[i]) | (F >>> (32 - MD5_S[i])))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((w, i) => { out[i * 4] = w & 255; out[i * 4 + 1] = (w >>> 8) & 255; out[i * 4 + 2] = (w >>> 16) & 255; out[i * 4 + 3] = (w >>> 24) & 255; });
  return out;
}

// RandomSupport.seedFromHashOf → [loHi, loLo, hiHi, hiLo] (big-endian longs from the MD5 bytes)
export function seedFromHashOf(str) {
  const h = md5(new TextEncoder().encode(str));
  const be = o => (h[o] << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return [be(0), be(4), be(8), be(12)];
}

// ---------------------------------------------------------------- Xoroshiro128++
export class Xoroshiro {
  constructor(loHi, loLo, hiHi, hiLo) {
    if ((loHi | loLo | hiHi | hiLo) === 0) { loHi = 0x9e3779b9 | 0; loLo = 0x7f4a7c15; hiHi = 0x6a09e667; hiLo = 0xf3bcc909 | 0; }
    this.aH = loHi | 0; this.aL = loLo | 0; this.bH = hiHi | 0; this.bL = hiLo | 0;
  }
  // XoroshiroRandomSource(long seed): upgradeSeedTo128bit (xor silver ratio, add golden ratio, mix)
  static fromSeed(seed) {
    fromLong(seed);
    const lh = R64.hi ^ 0x6a09e667, ll = R64.lo ^ (0xf3bcc909 | 0);
    add64(lh, ll, 0x9e3779b9 | 0, 0x7f4a7c15);
    const hh = R64.hi, hl = R64.lo;
    mixStafford13(lh, ll); const a = R64.hi, b = R64.lo;
    mixStafford13(hh, hl);
    return new Xoroshiro(a, b, R64.hi, R64.lo);
  }
  // nextLong → R64
  next64() {
    const s0h = this.aH, s0l = this.aL; let s1h = this.bH, s1l = this.bL;
    // result = rotl(s0 + s1, 17) + s0
    add64(s0h, s0l, s1h, s1l);
    const th = R64.hi, tl = R64.lo;
    const rh = (th << 17) | (tl >>> 15), rl = (tl << 17) | (th >>> 15);
    add64(rh, rl, s0h, s0l);
    const resH = R64.hi, resL = R64.lo;
    s1h ^= s0h; s1l ^= s0l;
    // seedLo = rotl(s0, 49) ^ s1 ^ (s1 << 21); rotl 49 = swap halves then rotl 17
    const r49h = (s0l << 17) | (s0h >>> 15), r49l = (s0h << 17) | (s0l >>> 15);
    this.aH = r49h ^ s1h ^ ((s1h << 21) | (s1l >>> 11));
    this.aL = r49l ^ s1l ^ (s1l << 21);
    // seedHi = rotl(s1, 28)
    this.bH = (s1h << 28) | (s1l >>> 4);
    this.bL = (s1l << 28) | (s1h >>> 4);
    R64.hi = resH; R64.lo = resL;
    return R64;
  }
  nextLong() { this.next64(); return toLong(R64.hi, R64.lo); }
  nextInt() { return this.next64().lo; }
  nextIntBound(bound) {
    let r = this.next64().lo >>> 0;
    let low = Math.imul(r, bound) >>> 0;
    if (low < bound) {
      const threshold = (4294967296 - bound) % bound;
      while (low < threshold) { r = this.next64().lo >>> 0; low = Math.imul(r, bound) >>> 0; }
    }
    // high 32 bits of r * bound
    const p1 = (r >>> 16) * bound, p0 = (r & 0xffff) * bound;
    const p1h = Math.floor(p1 / 65536), p1l = p1 - p1h * 65536;
    return (p1h + Math.floor((p1l * 65536 + p0) / 4294967296)) | 0;
  }
  nextDouble() { this.next64(); return ((R64.hi >>> 0) * 2097152 + (R64.lo >>> 11)) * 1.1102230246251565e-16; }
  nextFloat() { this.next64(); return (R64.hi >>> 8) * 5.9604644775390625e-8; }
  nextBoolean() { return (this.next64().lo & 1) !== 0; }
  consumeCount(n) { for (let i = 0; i < n; i++) this.next64(); }
  fork() { this.next64(); const h = R64.hi, l = R64.lo; this.next64(); return new Xoroshiro(h, l, R64.hi, R64.lo); }
  forkPositional() { this.next64(); const h = R64.hi, l = R64.lo; this.next64(); return new XoroshiroPositional(h, l, R64.hi, R64.lo); }
}

export class XoroshiroPositional {
  constructor(loHi, loLo, hiHi, hiLo) { this.aH = loHi | 0; this.aL = loLo | 0; this.bH = hiHi | 0; this.bL = hiLo | 0; }
  at(x, y, z) { getSeedPair(x, y, z); return new Xoroshiro(R64.hi ^ this.aH, R64.lo ^ this.aL, this.bH, this.bL); }
  fromHashOf(name) { const s = seedFromHashOf(name); return new Xoroshiro(s[0] ^ this.aH, s[1] ^ this.aL, s[2] ^ this.bH, s[3] ^ this.bL); }
  fromSeed(seed) { fromLong(seed); return new Xoroshiro(R64.hi ^ this.aH, R64.lo ^ this.aL, R64.hi ^ this.bH, R64.lo ^ this.bL); }
}

// ---------------------------------------------------------------- java.util.Random LCG (LegacyRandomSource)
const TWO24 = 16777216, TWO48 = 281474976710656;
export class Legacy {
  constructor() { this.seed = 0; }  // 48-bit scrambled state held exactly in a double
  static fromSeed(seed) { const r = new Legacy(); r.setSeed(seed); return r; }
  setSeed(seed) { fromLong(seed); this.setSeedPair(R64.hi, R64.lo); }
  setSeedPair(hi, lo) {
    const h = (hi ^ 0x5) & 0xffff, l = (lo ^ (0xdeece66d | 0)) >>> 0;
    this.seed = h * 4294967296 + l;
  }
  next(bits) {
    const s = this.seed, sh = Math.floor(s / TWO24), sl = s - sh * TWO24;
    const mid = (sh * 0xece66d + sl * 0x5de) % TWO24;
    let ns = sl * 0xece66d + mid * TWO24 + 11;
    ns %= TWO48;
    this.seed = ns;
    return Math.floor(ns / 2 ** (48 - bits)) | 0;
  }
  nextInt() { return this.next(32); }
  nextIntBound(bound) {
    if ((bound & (bound - 1)) === 0) return Math.floor(bound * this.next(31) / 2147483648) | 0;
    let sample, mod;
    do { sample = this.next(31); mod = sample % bound; } while (sample - mod + (bound - 1) > 2147483647);
    return mod;
  }
  next64() { const u = this.next(32), l = this.next(32); add64(u, 0, l >> 31, l); return R64; }
  nextLong() { this.next64(); return toLong(R64.hi, R64.lo); }
  nextBoolean() { return this.next(1) !== 0; }
  nextFloat() { return this.next(24) * 5.9604644775390625e-8; }
  nextDouble() { const u = this.next(26), l = this.next(27); return (u * 134217728 + l) * 1.1102230246251565e-16; }
  consumeCount(n) { for (let i = 0; i < n; i++) this.next(32); }
  fork() { this.next64(); const r = new Legacy(); r.setSeedPair(R64.hi, R64.lo); return r; }
  forkPositional() { this.next64(); return new LegacyPositional(R64.hi, R64.lo); }
}

export class LegacyPositional {
  constructor(hi, lo) { this.hi = hi | 0; this.lo = lo | 0; }
  at(x, y, z) { getSeedPair(x, y, z); const r = new Legacy(); r.setSeedPair(R64.hi ^ this.hi, R64.lo ^ this.lo); return r; }
  fromHashOf(name) { const h = javaStringHash(name); const r = new Legacy(); r.setSeedPair((h >> 31) ^ this.hi, h ^ this.lo); return r; }
  fromSeed(seed) { return Legacy.fromSeed(seed); }
}
