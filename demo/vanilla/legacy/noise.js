// The noise of the 1.18 – 26.2 world generator (synth/ImprovedNoise, PerlinNoise, NormalNoise, BlendedNoise), in doubles.
// Before 26.3 every noise value is a double (26.3 moved the noise to floats: ../noise.js), so there is one evaluation path:
// a value depends only on the position, never on how it is asked for.
//
//   import { normalNoise, blendedNoise } from './legacy/noise.js';
//   const n = normalNoise(random, {firstOctave, amplitudes});   n.get(x, y, z)

// gradient table (SimplexNoise.GRADIENT), one array per component
const GX = new Int8Array([1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0]);
const GY = new Int8Array([1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1]);
const GZ = new Int8Array([0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1]);
const EPS = Math.fround(1.0e-7);   // the float constant the y fudge adds, widened to double
const ROUND = 33554432;

/** PerlinNoise.wrap: keeps coordinates within ±2^24 (exact for smaller values). */
export function wrap(x) { return x - Math.floor(x / ROUND + 0.5) * ROUND; }
const smooth = x => x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
const lerp = (a, p0, p1) => p0 + a * (p1 - p0);

/** One octave (ImprovedNoise): a permutation table and an offset drawn from the random source. */
export class Octave {
  constructor(random) {
    this.xo = random.nextDouble() * 256.0; this.yo = random.nextDouble() * 256.0; this.zo = random.nextDouble() * 256.0;
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 0; i < 256; i++) { const o = random.nextIntBound(256 - i), t = p[i]; p[i] = p[i + o]; p[i + o] = t; }
    this.p = p;
  }
  /** noise(x, y, z, yScale, yFudge): yScale ≠ 0 snaps the y used by the gradients to a multiple of yScale (BlendedNoise's
   *  smearing); the y used for the smooth step stays the true one. */
  noise(_x, _y, _z, yScale = 0.0, yFudge = 0.0) {
    const x = _x + this.xo, y = _y + this.yo, z = _z + this.zo;
    const xf = Math.floor(x), yf = Math.floor(y), zf = Math.floor(z);
    const xr = x - xf, yr = y - yf, zr = z - zf;
    let yrf = 0.0;
    if (yScale !== 0.0) { const lim = yFudge >= 0.0 && yFudge < yr ? yFudge : yr; yrf = Math.floor(lim / yScale + EPS) * yScale; }
    return this.sample(xf | 0, yf | 0, zf | 0, xr, yr - yrf, zr, yr);
  }
  sample(x, y, z, xr, yr, zr, yr0) {
    const p = this.p;
    const x0 = p[x & 255], x1 = p[(x + 1) & 255];
    const a = p[(x0 + y) & 255], b = p[(x0 + y + 1) & 255], c = p[(x1 + y) & 255], d = p[(x1 + y + 1) & 255];
    const g = (h, rx, ry, rz) => { h &= 15; return GX[h] * rx + GY[h] * ry + GZ[h] * rz; };
    const d000 = g(p[(a + z) & 255], xr, yr, zr), d100 = g(p[(c + z) & 255], xr - 1.0, yr, zr);
    const d010 = g(p[(b + z) & 255], xr, yr - 1.0, zr), d110 = g(p[(d + z) & 255], xr - 1.0, yr - 1.0, zr);
    const d001 = g(p[(a + z + 1) & 255], xr, yr, zr - 1.0), d101 = g(p[(c + z + 1) & 255], xr - 1.0, yr, zr - 1.0);
    const d011 = g(p[(b + z + 1) & 255], xr, yr - 1.0, zr - 1.0), d111 = g(p[(d + z + 1) & 255], xr - 1.0, yr - 1.0, zr - 1.0);
    const ax = smooth(xr), ay = smooth(yr0), az = smooth(zr);
    // Mth.lerp3: x, then y, then z
    return lerp(az, lerp(ay, lerp(ax, d000, d100), lerp(ax, d010, d110)), lerp(ay, lerp(ax, d001, d101), lerp(ax, d011, d111)));
  }
}

/** PerlinNoise: octaves firstOctave .. firstOctave + amplitudes.length - 1, the lowest frequency first.
 *  legacy: the old initialisation (one random source drawn in sequence, from octave 0 down; BlendedNoise, the legacy Nether
 *  biome noise); otherwise each octave's source is the positional factory's fromHashOf("octave_<n>"). */
export class Perlin {
  constructor(random, firstOctave, amplitudes, legacy = false) {
    const n = amplitudes.length, zero = -firstOctave;
    this.amps = Float64Array.from(amplitudes); this.levels = new Array(n).fill(null);
    if (!legacy) {
      const pos = random.forkPositional();
      for (let i = 0; i < n; i++) if (amplitudes[i] !== 0.0) this.levels[i] = new Octave(pos.fromHashOf('octave_' + (firstOctave + i)));
    } else {
      const z0 = new Octave(random);
      if (zero >= 0 && zero < n && amplitudes[zero] !== 0.0) this.levels[zero] = z0;
      for (let i = zero - 1; i >= 0; i--) {
        if (i < n && amplitudes[i] !== 0.0) this.levels[i] = new Octave(random);
        else random.consumeCount(262);
      }
      if (zero < n - 1) throw new Error('positive octaves are not supported by the legacy initialisation');
    }
    this.inFactor = Math.pow(2.0, -zero);
    this.valFactor = Math.pow(2.0, n - 1) / (Math.pow(2.0, n) - 1.0);
    this.maxValue = this.edgeValue(2.0);
  }
  edgeValue(v) { let s = 0.0, f = this.valFactor; for (let i = 0; i < this.levels.length; i++) { if (this.levels[i]) s += this.amps[i] * v * f; f /= 2.0; } return s; }
  get(x, y, z) {
    let v = 0.0, f = this.inFactor, vf = this.valFactor;
    const L = this.levels;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o) v += this.amps[i] * o.noise(wrap(x * f), wrap(y * f), wrap(z * f)) * vf;
      f *= 2.0; vf /= 2.0;
    }
    return v;
  }
  /** getOctaveNoise(i): the i-th octave counting from the highest frequency. */
  octave(i) { return this.levels[this.levels.length - 1 - i]; }
}

/** NormalNoise: two Perlin noises, the second at 1.0181268882175227 × the coordinates. */
export class Normal {
  constructor(random, params, legacy = false) {
    const amps = params.amplitudes, first = params.firstOctave;
    this.a = new Perlin(random, first, amps, legacy);
    this.b = new Perlin(random, first, amps, legacy);
    let lo = Infinity, hi = -Infinity;
    amps.forEach((v, i) => { if (v !== 0.0) { lo = Math.min(lo, i); hi = Math.max(hi, i); } });
    this.valueFactor = 0.16666666666666666 / (0.1 * (1.0 + 1.0 / (hi - lo + 1)));
    this.maxValue = (this.a.maxValue + this.b.maxValue) * this.valueFactor;
  }
  get(x, y, z) {
    const k = 1.0181268882175227;
    return (this.a.get(x, y, z) + this.b.get(x * k, y * k, z * k)) * this.valueFactor;
  }
}

/** BlendedNoise (old_blended_noise): three legacy Perlin stacks; the main noise picks between the min and max limit noises. */
export class Blended {
  constructor(random, { xz_scale, y_scale, xz_factor, y_factor, smear_scale_multiplier }) {
    const octs = (lo) => { const a = []; for (let o = lo; o <= 0; o++) a.push(1.0); return a; };
    this.min = new Perlin(random, -15, octs(-15), true);
    this.max = new Perlin(random, -15, octs(-15), true);
    this.main = new Perlin(random, -7, octs(-7), true);
    this.xzMul = 684.412 * xz_scale; this.yMul = 684.412 * y_scale;
    this.xzFactor = xz_factor; this.yFactor = y_factor; this.smear = smear_scale_multiplier;
  }
  get(bx, by, bz) {
    const limX = bx * this.xzMul, limY = by * this.yMul, limZ = bz * this.xzMul;
    const mainX = limX / this.xzFactor, mainY = limY / this.yFactor, mainZ = limZ / this.xzFactor;
    const limSmear = this.yMul * this.smear, mainSmear = limSmear / this.yFactor;
    let bmin = 0.0, bmax = 0.0, main = 0.0, pow = 1.0;
    for (let i = 0; i < 8; i++) {
      const o = this.main.octave(i);
      if (o) main += o.noise(wrap(mainX * pow), wrap(mainY * pow), wrap(mainZ * pow), mainSmear * pow, mainY * pow) / pow;
      pow /= 2.0;
    }
    const factor = (main / 10.0 + 1.0) / 2.0, isMax = factor >= 1.0, isMin = factor <= 0.0;
    pow = 1.0;
    for (let i = 0; i < 16; i++) {
      const wx = wrap(limX * pow), wy = wrap(limY * pow), wz = wrap(limZ * pow), ys = limSmear * pow;
      if (!isMax) { const o = this.min.octave(i); if (o) bmin += o.noise(wx, wy, wz, ys, limY * pow) / pow; }
      if (!isMin) { const o = this.max.octave(i); if (o) bmax += o.noise(wx, wy, wz, ys, limY * pow) / pow; }
      pow /= 2.0;
    }
    const a = bmin / 512.0, b = bmax / 512.0;
    return (factor < 0.0 ? a : factor > 1.0 ? b : lerp(factor, a, b)) / 128.0;
  }
}
