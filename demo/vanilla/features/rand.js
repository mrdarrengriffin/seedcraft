// Random sources used by the decoration step.
//
// DecoRandom = WorldgenRandom(XoroshiroRandomSource): a LegacyRandomSource subclass whose next(bits) is
// (int)(xoroshiro.nextLong() >>> 64 - bits), so nextInt(bound)/nextFloat/nextDouble/nextLong use the java.util.Random
// algorithms on top of xoroshiro bits. setSeed() re-seeds the xoroshiro (upgradeSeedTo128bit) but does NOT reset the
// Marsaglia gaussian cache (WorldgenRandom overrides setSeed without calling super), so a spare gaussian survives into the
// next feature. fork()/forkPositional() delegate to the xoroshiro.

import { Xoroshiro, R64, fromLong, toLong, mul64 } from '../random.js';

export class DecoRandom {
  constructor() { this.x = Xoroshiro.fromSeed(0n); this.haveG = false; this.nextG = 0; }
  setSeedPair(hi, lo) { this.x = Xoroshiro.fromSeed(toLong(hi, lo)); }
  setSeed(seed) { this.x = Xoroshiro.fromSeed(seed); }
  next(bits) {
    const r = this.x.next64();
    return bits === 32 ? r.hi | 0 : (r.hi >>> (32 - bits)) | 0;
  }
  nextInt() { return this.next(32); }
  nextIntBound(bound) {
    if ((bound & (bound - 1)) === 0) return Math.floor(bound * this.next(31) / 2147483648) | 0;
    let sample, mod;
    do { sample = this.next(31); mod = sample % bound; } while (sample - mod + (bound - 1) > 2147483647);
    return mod;
  }
  nextIntBetween(min, max) { return this.nextIntBound(max - min + 1) + min; }
  // nextLong → R64 (hi, lo) = ((long)upper << 32) + lower (lower sign-extended)
  next64() {
    const u = this.next(32), l = this.next(32);
    const lo = (l >>> 0), hi = (u + (l < 0 ? -1 : 0)) | 0;
    R64.hi = hi; R64.lo = lo | 0; return R64;
  }
  nextLong() { this.next64(); return toLong(R64.hi, R64.lo); }
  nextBoolean() { return this.next(1) !== 0; }
  nextFloat() { return this.next(24) * 5.9604644775390625e-8; }
  nextDouble() { const u = this.next(26), l = this.next(27); return (u * 134217728 + l) * 1.1102230246251565e-16; }
  nextGaussian() { return gaussian(this); }
  consumeCount(n) { for (let i = 0; i < n; i++) this.next(32); }
  fork() { return withGaussian(this.x.fork()); }
  forkPositional() { return this.x.forkPositional(); }
  // WorldgenRandom.setDecorationSeed → returns decoration seed as [hi, lo]
  setDecorationSeed(worldSeed, minX, minZ) {
    this.setSeed(worldSeed);
    const a = this.next64(), ah = a.hi, al = a.lo | 1;
    const b = this.next64(), bh = b.hi, bl = b.lo | 1;
    // chunkX * xScale + chunkZ * zScale ^ seed  (precedence: (x*a + z*b) ^ seed)
    mul64(minX >> 31, minX, ah, al); const p1h = R64.hi, p1l = R64.lo;
    mul64(minZ >> 31, minZ, bh, bl);
    const lo = (p1l >>> 0) + (R64.lo >>> 0);
    let hi = (p1h + R64.hi + (lo > 0xffffffff ? 1 : 0)) | 0, l = lo | 0;
    fromLong(worldSeed); hi ^= R64.hi; l ^= R64.lo;
    this.setSeedPair(hi, l);
    return [hi, l];
  }
  // setFeatureSeed(decorationSeed, index, step): seed + index + 10000 * step
  setFeatureSeed(dec, index, step) {
    const add = index + 10000 * step;
    const lo = (dec[1] >>> 0) + (add >>> 0);
    const hi = (dec[0] + (add < 0 ? -1 : 0) + (lo > 0xffffffff ? 1 : 0)) | 0;
    this.setSeedPair(hi, lo | 0);
  }
}

// Marsaglia polar gaussian with a cached spare (MarsagliaPolarGaussian); r needs nextDouble + haveG/nextG fields.
export function gaussian(r) {
  if (r.haveG) { r.haveG = false; return r.nextG; }
  let x, y, s;
  do { x = 2.0 * r.nextDouble() - 1.0; y = 2.0 * r.nextDouble() - 1.0; s = x * x + y * y; } while (s >= 1.0 || s === 0.0);
  const m = Math.sqrt(-2.0 * Math.log(s) / s);
  r.nextG = y * m; r.haveG = true;
  return x * m;
}
// Give a Xoroshiro / Legacy instance the common helper methods used by features.
export function withGaussian(r) {
  r.haveG = false; r.nextG = 0;
  r.nextGaussian = () => gaussian(r);
  r.nextIntBetween = (a, b) => r.nextIntBound(b - a + 1) + a;
  return r;
}
