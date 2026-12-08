// Minecraft 26.3 noise (synth/*), float-exact. Java float semantics are reproduced with Math.fround after
// every float operation; doubles stay doubles. Two evaluation paths exist and differ in rounding order:
//   get(x, y, z)                      — point path (gradient dot computed x, y, z)
//   addToVolume(buf, vol, xz, y, amp) — bulk path (dot computed x, z first, then + gy * ry), adds amp*value into buf
// Chunk generation uses the bulk path for un-shifted noise density functions and the point path for
// shifted noise (see density.js), so both must be exact.
//
// Exports: PerlinNoise, SmearedPerlinNoise, NoiseStack, NormalNoise (params from worldgen/noise/*.json),
//          createBlendedFbmSet(params, random), Volume helpers (makeVolume).

const fr = Math.fround;

// Gradient table (GradientNoise.GRADIENT), as separate component arrays.
const GX = new Int8Array([1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0]);
const GY = new Int8Array([1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1]);
const GZ = new Int8Array([0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1]);

const HALF_ROUND_OFF = 16777215.999999998; // Math.nextDown(1.6777216E7)
export function wrap(x) {
  return x >= -HALF_ROUND_OFF && x < HALF_ROUND_OFF ? x : x - Math.floor(x / 3.3554432e7 + 0.5) * 3.3554432e7;
}

export function smoothstep(x) {
  return fr(fr(fr(x * x) * x) * fr(fr(x * fr(fr(x * 6) - 15)) + 10));
}
export function lerp(a, p0, p1) { return fr(p0 + fr(a * fr(p1 - p0))); }
export function lerp3(a1, a2, a3, x000, x100, x010, x110, x001, x101, x011, x111) {
  const l0 = lerp(a2, lerp(a1, x000, x100), lerp(a1, x010, x110));
  const l1 = lerp(a2, lerp(a1, x001, x101), lerp(a1, x011, x111));
  return lerp(a3, l0, l1);
}
function gradDot(h, x, y, z) { h &= 15; return fr(fr(GX[h] * x + GY[h] * y) + GZ[h] * z); }

// DensityVolume (record) — plain object; index = y + (x + z * sizeX) * sizeY
export function makeVolume(sizeX, sizeY, sizeZ, minX, minY, minZ, stepX = 1, stepY = 1, stepZ = 1) {
  return { sizeX, sizeY, sizeZ, minX, minY, minZ, stepX, stepY, stepZ, size: sizeX * sizeY * sizeZ };
}
export function volumeEquals(a, b) {
  return a.sizeX === b.sizeX && a.sizeY === b.sizeY && a.sizeZ === b.sizeZ && a.minX === b.minX && a.minY === b.minY && a.minZ === b.minZ
    && a.stepX === b.stepX && a.stepY === b.stepY && a.stepZ === b.stepZ;
}

export class PerlinNoise {
  constructor(random) {
    this.ox = random.nextDouble() * 256;
    this.oy = random.nextDouble() * 256;
    this.oz = random.nextDouble() * 256;
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 0; i < 256; i++) {
      const o = random.nextIntBound(256 - i);
      const t = p[i]; p[i] = p[o + i]; p[o + i] = t;
    }
    // doubled table so permute(a + b) with a, b < 256 needs no mask; arbitrary ints still use & 255
    this.p = p;
    this.wp = 0;   // offset of p in the WebAssembly kernel's memory (0: not registered)
  }
  get2(x, y) { return this.get(wrap(x), 0, wrap(y)); }
  get(_x, _y, _z) {
    const x = wrap(_x) + this.ox, y = wrap(_y) + this.oy, z = wrap(_z) + this.oz;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const rx = fr(x - fx), ry = fr(y - fy), rz = fr(z - fz);
    return this.sampleAndLerp(fx | 0, fy | 0, fz | 0, rx, ry, rz, ry);
  }
  sampleAndLerp(x, y, z, rx, ry, rz, ory) {
    const p = this.p;
    const x0 = p[x & 255], x1 = p[(x + 1) & 255];
    const xy00 = p[(x0 + y) & 255], xy01 = p[(x0 + y + 1) & 255], xy10 = p[(x1 + y) & 255], xy11 = p[(x1 + y + 1) & 255];
    const rx1 = fr(rx - 1), ry1 = fr(ry - 1), rz1 = fr(rz - 1);
    const d000 = gradDot(p[(xy00 + z) & 255], rx, ry, rz);
    const d100 = gradDot(p[(xy10 + z) & 255], rx1, ry, rz);
    const d010 = gradDot(p[(xy01 + z) & 255], rx, ry1, rz);
    const d110 = gradDot(p[(xy11 + z) & 255], rx1, ry1, rz);
    const d001 = gradDot(p[(xy00 + z + 1) & 255], rx, ry, rz1);
    const d101 = gradDot(p[(xy10 + z + 1) & 255], rx1, ry, rz1);
    const d011 = gradDot(p[(xy01 + z + 1) & 255], rx, ry1, rz1);
    const d111 = gradDot(p[(xy11 + z + 1) & 255], rx1, ry1, rz1);
    return lerp3(smoothstep(rx), smoothstep(ory), smoothstep(rz), d000, d100, d010, d110, d001, d101, d011, d111);
  }
  // Bulk path (PerlinNoise.addToVolume). fudge: optional SmearedPerlin y-fudge scale.
  addToVolume(buf, vol, xzScale, yScale, amplitude) { this._addToVolume(buf, vol, xzScale, yScale, amplitude, 0); }
  _addToVolume(buf, vol, xzScale, yScale, amplitude, fudgeScale) {
    const p = this.p;
    const { sizeX, sizeY, sizeZ, minX, minY, minZ, stepX, stepY, stepZ } = vol;
    // The y terms (cell, relative y, smoothstep) don't depend on x/z: compute them once per call.
    if (YT_FY.length < sizeY) { YT_FY = new Int32Array(sizeY); YT_RY = new Float64Array(sizeY); YT_AY = new Float64Array(sizeY); }
    const TFY = YT_FY, TRY = YT_RY, TAY = YT_AY, oy = this.oy;
    for (let iy = 0; iy < sizeY; iy++) {
      const origY = (minY + iy * stepY) * yScale;
      const y = wrap(origY) + oy;
      const fy = Math.floor(y) | 0;
      TFY[iy] = fy;
      if (fudgeScale) {
        const ryd = y - fy;
        TAY[iy] = smoothstep(fr(ryd));
        TRY[iy] = fr(ryd - computeFudgeY(origY, ryd, fudgeScale));
      } else {
        const ry = fr(y - fy);
        TRY[iy] = ry; TAY[iy] = smoothstep(ry);
      }
    }
    let d000xz = 0, d100xz = 0, d010xz = 0, d110xz = 0, d001xz = 0, d101xz = 0, d011xz = 0, d111xz = 0;
    let g000y = 0, g100y = 0, g010y = 0, g110y = 0, g001y = 0, g101y = 0, g011y = 0, g111y = 0;
    let index = 0;
    for (let iz = 0; iz < sizeZ; iz++) {
      const z = wrap((minZ + iz * stepZ) * xzScale) + this.oz;
      const fz = Math.floor(z) | 0;
      const rz = fr(z - fz), rz1 = fr(rz - 1);
      const az = smoothstep(rz);
      for (let ix = 0; ix < sizeX; ix++) {
        const x = wrap((minX + ix * stepX) * xzScale) + this.ox;
        const fx = Math.floor(x) | 0;
        const rx = fr(x - fx), rx1 = fr(rx - 1);
        const x0 = p[fx & 255], x1 = p[(fx + 1) & 255];
        const ax = smoothstep(rx);
        let lastFy = -2147483648;
        for (let iy = 0; iy < sizeY; iy++) {
          const fy = TFY[iy], ry = TRY[iy], ay = TAY[iy];
          if (lastFy !== fy) {
            const xy00 = p[(x0 + fy) & 255], xy01 = p[(x0 + fy + 1) & 255], xy10 = p[(x1 + fy) & 255], xy11 = p[(x1 + fy + 1) & 255];
            let h;
            h = p[(xy00 + fz) & 255] & 15; d000xz = fr(GX[h] * rx + GZ[h] * rz); g000y = GY[h];
            h = p[(xy10 + fz) & 255] & 15; d100xz = fr(GX[h] * rx1 + GZ[h] * rz); g100y = GY[h];
            h = p[(xy01 + fz) & 255] & 15; d010xz = fr(GX[h] * rx + GZ[h] * rz); g010y = GY[h];
            h = p[(xy11 + fz) & 255] & 15; d110xz = fr(GX[h] * rx1 + GZ[h] * rz); g110y = GY[h];
            h = p[(xy00 + fz + 1) & 255] & 15; d001xz = fr(GX[h] * rx + GZ[h] * rz1); g001y = GY[h];
            h = p[(xy10 + fz + 1) & 255] & 15; d101xz = fr(GX[h] * rx1 + GZ[h] * rz1); g101y = GY[h];
            h = p[(xy01 + fz + 1) & 255] & 15; d011xz = fr(GX[h] * rx + GZ[h] * rz1); g011y = GY[h];
            h = p[(xy11 + fz + 1) & 255] & 15; d111xz = fr(GX[h] * rx1 + GZ[h] * rz1); g111y = GY[h];
            lastFy = fy;
          }
          const ry1 = fr(ry - 1);
          // lerp3(ax, ay, az, …) inlined: x-lerps, then y, then z (same operation order and float rounding)
          const x000 = fr(d000xz + g000y * ry), x100 = fr(d100xz + g100y * ry), x010 = fr(d010xz + g010y * ry1), x110 = fr(d110xz + g110y * ry1);
          const x001 = fr(d001xz + g001y * ry), x101 = fr(d101xz + g101y * ry), x011 = fr(d011xz + g011y * ry1), x111 = fr(d111xz + g111y * ry1);
          const a00 = fr(x000 + fr(ax * fr(x100 - x000))), a10 = fr(x010 + fr(ax * fr(x110 - x010)));
          const a01 = fr(x001 + fr(ax * fr(x101 - x001))), a11 = fr(x011 + fr(ax * fr(x111 - x011)));
          const l0 = fr(a00 + fr(ay * fr(a10 - a00))), l1 = fr(a01 + fr(ay * fr(a11 - a01)));
          const v = fr(l0 + fr(az * fr(l1 - l0)));
          buf[index] = buf[index] + fr(amplitude * v);
          index++;
        }
      }
    }
  }
}
let YT_FY = new Int32Array(0), YT_RY = new Float64Array(0), YT_AY = new Float64Array(0);

const SHIFT_UP_EPSILON = Math.fround(1e-7);
function computeFudgeY(originalY, relativeY, fudgeYScale) {
  const limit = originalY >= 0 && originalY < relativeY ? originalY : relativeY;
  return Math.floor(limit / fudgeYScale + SHIFT_UP_EPSILON) * fudgeYScale;
}

export class SmearedPerlinNoise extends PerlinNoise {
  constructor(random, fudgeYScale) { super(random); this.fudge = fudgeYScale; }
  get(_x, _y, _z) {
    const x = wrap(_x) + this.ox, y = wrap(_y) + this.oy, z = wrap(_z) + this.oz;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const rx = fr(x - fx), ryd = y - fy, rz = fr(z - fz);
    const fudged = fr(ryd - computeFudgeY(_y, ryd, this.fudge));
    return this.sampleAndLerp(fx | 0, fy | 0, fz | 0, rx, fudged, rz, fr(ryd));
  }
  addToVolume(buf, vol, xzScale, yScale, amplitude) { this._addToVolume(buf, vol, xzScale, yScale, amplitude, this.fudge); }
}

export class NoiseStack {
  constructor(noises, freqs, amps) {
    this.noises = noises; this.freqs = Float64Array.from(freqs); this.amps = Float32Array.from(amps); this.n = noises.length;
    this.memo = null;   // [{xs, ys, zs, vs}]: get() answers from these at point MEMO_I when the coordinates match exactly
  }
  /** get() at n points (Float64Array coordinates) into out (Float64Array): every value bit-identical to get(xs[p], ys[p], zs[p]).
   *  One WebAssembly call for all the points (octave by octave, reusing a lattice cell's gradients between neighbours). */
  getMany(xs, ys, zs, n, out) {
    if (this.wd === undefined) { const K = wasmKernel(); this.wd = K ? K.describe(this) : 0; }
    const K = KERNEL;
    if (this.wd === 0 || !K.stackMany) { for (let p = 0; p < n; p++) out[p] = this.get(xs[p], ys[p], zs[p]); return out; }
    const base = K.buf(7 * n), f64 = K.f64(), b = base >> 3;
    f64.set(xs.subarray(0, n), b); f64.set(ys.subarray(0, n), b + n); f64.set(zs.subarray(0, n), b + 2 * n);
    const o = (base + 24 * n) >> 2, f32 = K.f32;
    f32.fill(0, o, o + n);
    // four points at a time where no octave is smeared (stackMany4); the rest one at a time. yconst: one y for all the points
    // (the climate noises); nowrap: no coordinate times frequency reaches wrap()'s range limit, so wrap leaves them alone
    const n4 = this.smear === undefined ? (this.smear = this.noises.some(q => q.fudge)) : this.smear ? 0 : n & ~3;
    if (n4 && K.stackMany4) {
      let yconst = 1, m = 0; const y0 = ys[0];
      for (let p = 0; p < n; p++) { if (ys[p] !== y0) yconst = 0; const a = Math.max(Math.abs(xs[p]), Math.abs(ys[p]), Math.abs(zs[p])); if (!(a <= m)) m = a; }
      const nowrap = m * Math.max(...this.freqs) < 16777215 ? 1 : 0;
      K.stackMany4(this.wd, this.n, base, base + 8 * n, base + 16 * n, base + 24 * n, n4, yconst, nowrap);
      if (n4 < n) K.stackMany(this.wd, this.n, base + 8 * n4, base + 8 * n + 8 * n4, base + 16 * n + 8 * n4, base + 24 * n + 4 * n4, n - n4);
    } else K.stackMany(this.wd, this.n, base, base + 8 * n, base + 16 * n, base + 24 * n, n);
    for (let p = 0; p < n; p++) out[p] = f32[o + p];
    return out;
  }
  /** getMany with the coordinates written by fill(X, Y, Z) straight into the kernel's memory (the same buffers each call):
   *  returns the values as a Float32Array that the next call overwrites (copy it to keep it). */
  getManyInto(n, fill) {
    if (this.wd === undefined) { const K = wasmKernel(); this.wd = K ? K.describe(this) : 0; }
    const K = KERNEL;
    if (this.wd === 0 || !K.stackMany) {
      const X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n), out = new Float32Array(n);
      fill(X, Y, Z); for (let p = 0; p < n; p++) out[p] = this.get(X[p], Y[p], Z[p]); return out;
    }
    const base = K.buf(7 * n), f64 = K.f64(), b = base >> 3;
    const X = f64.subarray(b, b + n), Y = f64.subarray(b + n, b + 2 * n), Z = f64.subarray(b + 2 * n, b + 3 * n);
    fill(X, Y, Z);
    this.run(K, base, X, Y, Z, n);
    const o = (base + 24 * n) >> 2;
    return K.f32.subarray(o, o + n);
  }
  // the kernel over coordinates already in its memory at base (X, Y, Z: views of them); values to base + 24 n (f32)
  run(K, base, X, Y, Z, n) {
    const o = (base + 24 * n) >> 2;
    K.f32.fill(0, o, o + n);
    const n4 = this.smear === undefined ? (this.smear = this.noises.some(q => q.fudge)) : this.smear ? 0 : n & ~3;
    if (n4 && K.stackMany4) {
      let yconst = 1, m = 0; const y0 = Y[0];
      for (let p = 0; p < n; p++) { const y = Y[p]; if (y !== y0) yconst = 0; const ax = X[p] < 0 ? -X[p] : X[p], ay = y < 0 ? -y : y, az = Z[p] < 0 ? -Z[p] : Z[p]; if (ax > m) m = ax; if (ay > m) m = ay; if (az > m) m = az; }
      const nowrap = m * (this.maxFreq ??= Math.max(...this.freqs)) < 16777215 ? 1 : 0;
      K.stackMany4(this.wd, this.n, base, base + 8 * n, base + 16 * n, base + 24 * n, n4, yconst, nowrap);
      if (n4 < n) K.stackMany(this.wd, this.n, base + 8 * n4, base + 8 * n + 8 * n4, base + 16 * n + 8 * n4, base + 24 * n + 4 * n4, n - n4);
    } else K.stackMany(this.wd, this.n, base, base + 8 * n, base + 16 * n, base + 24 * n, n);
  }
  /** Keep values from getMany for get() to answer with at the matching point index (setMemoPoint). */
  remember(xs, ys, zs, vs) { (this.memo ??= []).push({ xs, ys, zs, vs }); }
  forget() { this.memo = null; }
  get(x, y, z) {
    if (this.memo !== null) {   // values worked out ahead for the current point of a batch (getMany, setMemoPoint)
      const i = MEMO_I, m = this.memo;
      for (let k = 0; k < m.length; k++) { const e = m[k]; if (e.xs[i] === x && e.ys[i] === y && e.zs[i] === z) return e.vs[i]; }
      MEMO.misses++;
    }
    if (this.wd === undefined) { const K = wasmKernel(); this.wd = K ? K.describe(this) : 0; }
    if (this.wd !== 0) return KERNEL.stackGet(this.wd, this.n, x, y, z);
    let v = 0;
    for (let i = 0; i < this.n; i++) {
      const f = this.freqs[i];
      v = fr(v + fr(this.amps[i] * this.noises[i].get(x * f, y * f, z * f)));
    }
    return v;
  }
  get2(x, y) {
    let v = 0;
    for (let i = 0; i < this.n; i++) {
      const f = this.freqs[i];
      v = fr(v + fr(this.amps[i] * this.noises[i].get2(x * f, y * f)));
    }
    return v;
  }
  addToVolume(buf, vol, xzScale, yScale, amplitude) {
    const K = vol.sizeY <= 1024 ? wasmKernel() : null;
    if (K) {   // all octaves in the WebAssembly kernel on a copy of the buffer in its memory
      const n = vol.size, base = K.buf(n);
      for (let i = 0; i < this.n; i++) if (this.noises[i].wp === 0 && !K.register(this.noises[i])) return this.addToVolumeJs(buf, vol, xzScale, yScale, amplitude);
      K.f32.set(n === buf.length ? buf : buf.subarray(0, n), base >> 2);
      const { sizeX, sizeY, sizeZ, minX, minY, minZ, stepX, stepY, stepZ } = vol;
      for (let i = 0; i < this.n; i++) {
        const f = this.freqs[i], p = this.noises[i];
        K.octave(p.wp, p.ox, p.oy, p.oz, base, sizeX, sizeY, sizeZ, minX, minY, minZ, stepX, stepY, stepZ, xzScale * f, yScale * f, fr(amplitude * this.amps[i]), p.fudge ?? 0);
      }
      buf.set(K.f32.subarray(base >> 2, (base >> 2) + n));
      return;
    }
    this.addToVolumeJs(buf, vol, xzScale, yScale, amplitude);
  }
  addToVolumeJs(buf, vol, xzScale, yScale, amplitude) {
    for (let i = 0; i < this.n; i++) {
      const f = this.freqs[i];
      this.noises[i].addToVolume(buf, vol, xzScale * f, yScale * f, fr(amplitude * this.amps[i]));
    }
  }
}

// ---------------------------------------------------------------- WebAssembly kernel for the bulk path
// perlin.wat (tools/vtest/wasm): PerlinNoise._addToVolume with native f32 arithmetic — Java float rounding without the
// Math.fround round trips; same operation order, so bit-identical to the JS path (noise-test / golden-test check both).
// Instantiated synchronously on first use (1.5 KB, fine on any thread); without WebAssembly the JS path runs.
const PERLIN_WASM = 'AGFzbQEAAAABsgEXYAF8AXxgAX0BfWADf319AX1gAX8BfWASf3x8fH9/f398fHx8fHx8fH18AGAFf399fX0BfWADfX19AX1gBH98fHwBfWAFf398fHwBfWACf38BfWACf38Bf2AFf39/f38Be2AHf39/f39/fwBgA39/fwBgBX9/f39/AGABfwBgAXsBe2ABfwF7YAR/e3t7AXtgA3t7ewF7YAl/f39/f39/f38AYAN/f38Bf2AEfHx8fAF8AxsaAAECAwQFBgcICQoACwwNDg8QEBESExQVFg4FAwEAIAc/BgNtZW0CAAZvY3RhdmUABAhzdGFja0dldAAICXN0YWNrTWFueQANCnN0YWNrTWFueTQAFghjZWxsTWFueQAZCqYwGkUAIABE////////b8FmIABE////////b0FjcQR8IAAFIAAgAEQAAAAAAACAQaNEAAAAAAAA4D+gnEQAAAAAAACAQaKhCwsiACAAIACUIACUIAAgAEMAAMBAlEMAAHBBk5RDAAAgQZKUCyABAX8gAEEPcUECdCEDIAMqAgAgAZQgAyoCgAEgApSSCw0AIABBD3FBAnQqAkALhwgNA38CfAF/A3wBfwN9AXwBfwN9A38DfQd/GX1BACESAkADQCASIAZODQEgCSAStyAMoqAgD6IhFSAVEAAgAqAhFiAWnPwCIRcgEkECdCEqICogFzYCgAIgFiAXt6EhGCARRAAAAAAAAAAAYgRAICogGLYQATgCgEIgFSAYIBVEAAAAAAAAAABmIBUgGGNxGyEZICogGCAZIBGjRAAAAKDy13o+oJwgEaKhtjgCgCIFIBi2IScgKiAnOAKAIiAqICcQATgCgEILIBJBAWohEgwACwsgBCErQQAhFAJAA0AgFCAHTg0BIAogFLcgDaKgIA6iEAAgA6AhGiAanPwCIRsgGiAbt6G2IRwgHEMAAIA/kyEdIBwQASEeQQAhEwJAA0AgEyAFTg0BIAggE7cgC6KgIA6iEAAgAaAhHyAfnPwCISAgHyAgt6G2ISEgIUMAAIA/kyEiIAAgIEH/AXFqLQAAISQgACAgQQFqQf8BcWotAAAhJSAhEAEhI0GAgICAeCEmQQAhEgJAA0AgEiAGTg0BIBJBAnQhKiAqKAKAAiEXICoqAoAiIScgKioCgEIhKSAmIBdHBEAgACAkIBdqQf8BcWotAAAhLCAAICQgF2pBAWpB/wFxai0AACEtIAAgJSAXakH/AXFqLQAAIS4gACAlIBdqQQFqQf8BcWotAAAhLyAAICwgG2pB/wFxai0AACEwIDAgISAcEAIhMSAwEAMhOSAAIC4gG2pB/wFxai0AACEwIDAgIiAcEAIhMiAwEAMhOiAAIC0gG2pB/wFxai0AACEwIDAgISAcEAIhMyAwEAMhOyAAIC8gG2pB/wFxai0AACEwIDAgIiAcEAIhNCAwEAMhPCAAICwgG2pBAWpB/wFxai0AACEwIDAgISAdEAIhNSAwEAMhPSAAIC4gG2pBAWpB/wFxai0AACEwIDAgIiAdEAIhNiAwEAMhPiAAIC0gG2pBAWpB/wFxai0AACEwIDAgISAdEAIhNyAwEAMhPyAAIC8gG2pBAWpB/wFxai0AACEwIDAgIiAdEAIhOCAwEAMhQCAXISYLICdDAACAP5MhKCAxIDkgJ5SSIUUgMiA6ICeUkiFGIEUgIyBGIEWTlJIhQSAzIDsgKJSSIUUgNCA8ICiUkiFGIEUgIyBGIEWTlJIhQiA1ID0gJ5SSIUUgNiA+ICeUkiFGIEUgIyBGIEWTlJIhQyA3ID8gKJSSIUUgOCBAICiUkiFGIEUgIyBGIEWTlJIhRCBBICkgQiBBk5SSIUcgQyApIEQgQ5OUkiFIIEcgHiBIIEeTlJIhSSArICsqAgAgECBJlJI4AgAgK0EEaiErIBJBAWohEgwACwsgE0EBaiETDAALCyAUQQFqIRQMAAsLCzMBAX8gACABQf8BcWotAABBD3FBAnQhBSAFKgIAIAKUIAUqAkAgA5SSIAUqAoABIASUkgsNACABIAAgAiABk5SSC5UEBwF/A3wDfwR9A3wGfw59IAAoAgAhBCABEAAgACsDCKAhBSACEAAgACsDEKAhBiADEAAgACsDGKAhByAFnPwCIQggBpz8AiEJIAec/AIhCiAFIAWcobYhCyAHIAecobYhDSAGIAacoSEPIAArAyghECAPtiEOIBBEAAAAAAAAAABiBEAgAiAPIAJEAAAAAAAAAABmIAIgD2NxGyERIA8gESAQo0QAAACg8td6PqCcIBCiobYhDAUgDiEMCyAEIAhB/wFxai0AACESIAQgCEEBakH/AXFqLQAAIRMgBCASIAlqQf8BcWotAAAhFCAEIBIgCWpBAWpB/wFxai0AACEVIAQgEyAJakH/AXFqLQAAIRYgBCATIAlqQQFqQf8BcWotAAAhFyALQwAAgD+TIRggDEMAAIA/kyEZIA1DAACAP5MhGiAEIBQgCmogCyAMIA0QBSEeIAQgFiAKaiAYIAwgDRAFIR8gBCAVIApqIAsgGSANEAUhICAEIBcgCmogGCAZIA0QBSEhIAQgFCAKakEBaiALIAwgGhAFISIgBCAWIApqQQFqIBggDCAaEAUhIyAEIBUgCmpBAWogCyAZIBoQBSEkIAQgFyAKakEBaiAYIBkgGhAFISUgCxABIRsgDhABIRwgDRABIR0gHSAcIBsgHiAfEAYgGyAgICEQBhAGIBwgGyAiICMQBiAbICQgJRAGEAYQBgtQAwF9An8BfCAAIQcCQANAIAYgAU4NASAHKwMgIQggBSAHKgIEIAcgAiAIoiADIAiiIAQgCKIQB5SSIQUgB0EwaiEHIAZBAWohBgwACwsgBQsKACAAIAFqKgIACxQAIAAgAUH/AXFqLQAAQQ9xQQJ0C0UAIABE////////b8FmIABE////////b0FjcQR8IAAFIAAgAEQAAAAAAACAQaNEAAAAAAAA4D+gnEQAAAAAAACAQaKhCwslACAAIAQQCf0TIAEgBBAJ/SABIAIgBBAJ/SACIAMgBBAJ/SADC+kHCwN/AX0FfAZ/B3wDfwR9AnwOfwt7CX0gACEIAkADQCAHIAFODQEgCCgCACEJIAgqAgQhCiAIKwMIIQsgCCsDECEMIAgrAxghDSAIKwMgIQ4gCCsDKCEPQQAhEUEAIRACQANAIBAgBk4NASAQQQN0IRUgAyAVaisDACAOoiEWIAIgFWorAwAgDqIQCyALoCEXIBYQCyAMoCEYIAQgFWorAwAgDqIQCyANoCEZIBecIRogGJwhGyAZnCEcIBr8AiEdIBv8AiEeIBz8AiEfIBcgGqG2ISAgGSAcobYhIiAYIBuhISQgJLYhIyAPRAAAAAAAAAAAYgRAIBYgJCAWRAAAAAAAAAAAZiAWICRjcRshJSAkICUgD6NEAAAAoPLXej6gnCAPoqG2ISEFICMhIQsgEUUgHSASRyAeIBNHIB8gFEdycnIEQEEBIREgHSESIB4hEyAfIRQgCSAdQf8BcWotAAAhJiAJIB1BAWpB/wFxai0AACEnIAkgJiAeakH/AXFqLQAAISggCSAmIB5qQQFqQf8BcWotAAAhKSAJICcgHmpB/wFxai0AACEqIAkgJyAeakEBakH/AXFqLQAAISsgCSAoIB9qEAohLCAJICogH2oQCiEtIAkgKSAfahAKIS4gCSArIB9qEAohLyAJICggH2pBAWoQCiEwIAkgKiAfakEBahAKITEgCSApIB9qQQFqEAohMiAJICsgH2pBAWoQCiEzICwgLiAwIDJBABAMITQgLCAuIDAgMkHAABAMITUgLCAuIDAgMkGAARAMITYgLSAvIDEgM0EAEAwhNyAtIC8gMSAzQcAAEAwhOCAtIC8gMSAzQYABEAwhOQsgIf0TICFDAACAP5P9IAEgIUMAAIA/k/0gAyE6ICL9EyAiQwAAgD+T/SACICJDAACAP5P9IAMhOyA0ICD9E/3mASA1IDr95gH95AEgNiA7/eYB/eQBITwgNyAgQwAAgD+T/RP95gEgOCA6/eYB/eQBIDkgO/3mAf3kASE9ICAgIJQgIJQgICAgQwAAwECUQwAAcEGTlEMAACBBkpQhPyAjICOUICOUICMgI0MAAMBAlEMAAHBBk5RDAAAgQZKUIUAgIiAilCAilCAiICJDAADAQJRDAABwQZOUQwAAIEGSlCFBIDwgP/0TID0gPP3lAf3mAf3kASE+ID79HwAhQiA+/R8BIUMgPv0fAiFEID79HwMhRSBCIEAgQyBCk5SSIUYgRCBAIEUgRJOUkiFHIAUgEEECdGohFSAVIBUqAgAgCiBGIEEgRyBGk5SSlJI4AgAgEEEBaiEQDAALCyAIQTBqIQggB0EBaiEHDAALCws3AQF/QYDkACABQQJ0IAJqQQJ0aiEDIAMgACoCADgCACADIAAqAkA4AoABIAMgACoCgAE4AoACC7kEAQh/IAAgAUH/AXFqLQAAIQUgACABQQFqQf8BcWotAAAhBiAAIAUgAmpB/wFxai0AACADaiEHIAAgBSACakEBakH/AXFqLQAAIANqIQggACAGIAJqQf8BcWotAAAgA2ohCSAAIAYgAmpBAWpB/wFxai0AACADaiEKQYDkACAEQQJ0aiELIAAgB0H/AXFqLQAAQQ9xQQJ0IQwgCyAMKgIAOAIAIAsgDCoCQDgCgAEgCyAMKgKAATgCgAIgACAJQf8BcWotAABBD3FBAnQhDCALIAwqAgA4AhAgCyAMKgJAOAKQASALIAwqAoABOAKQAiAAIAhB/wFxai0AAEEPcUECdCEMIAsgDCoCADgCICALIAwqAkA4AqABIAsgDCoCgAE4AqACIAAgCkH/AXFqLQAAQQ9xQQJ0IQwgCyAMKgIAOAIwIAsgDCoCQDgCsAEgCyAMKgKAATgCsAIgACAHQQFqQf8BcWotAABBD3FBAnQhDCALIAwqAgA4AkAgCyAMKgJAOALAASALIAwqAoABOALAAiAAIAlBAWpB/wFxai0AAEEPcUECdCEMIAsgDCoCADgCUCALIAwqAkA4AtABIAsgDCoCgAE4AtACIAAgCEEBakH/AXFqLQAAQQ9xQQJ0IQwgCyAMKgIAOAJgIAsgDCoCQDgC4AEgCyAMKgKAATgC4AIgACAKQQFqQf8BcWotAABBD3FBAnQhDCALIAwqAgA4AnAgCyAMKgJAOALwASALIAwqAoABOALwAgvoAgEBf0GA5AAgAEECdGohASABIAFBBGsqAgA4AgAgASABQQRrKgIQOAIQIAEgAUEEayoCIDgCICABIAFBBGsqAjA4AjAgASABQQRrKgJAOAJAIAEgAUEEayoCUDgCUCABIAFBBGsqAmA4AmAgASABQQRrKgJwOAJwIAEgAUEEayoCgAE4AoABIAEgAUEEayoCkAE4ApABIAEgAUEEayoCoAE4AqABIAEgAUEEayoCsAE4ArABIAEgAUEEayoCwAE4AsABIAEgAUEEayoC0AE4AtABIAEgAUEEayoC4AE4AuABIAEgAUEEayoC8AE4AvABIAEgAUEEayoCgAI4AoACIAEgAUEEayoCkAI4ApACIAEgAUEEayoCoAI4AqACIAEgAUEEayoCsAI4ArACIAEgAUEEayoCwAI4AsACIAEgAUEEayoC0AI4AtACIAEgAUEEayoC4AI4AuACIAEgAUEEayoC8AI4AvACC1kAIAAgACAARAAAAAAAAIBB/RT98wFEAAAAAAAA4D/9FP3wAf11RAAAAAAAAIBB/RT98gH98QEgAET///////9vwf0U/UwgAET///////9vQf0U/Un9Tv1SCzYAIAAgAP3mASAA/eYBIAAgAEMAAMBA/RP95gFDAABwQf0T/eUB/eYBQwAAIEH9E/3kAf3mAQsQAEGA5AAgAEEEdGr9AAQACykAIAAQEyAB/eYBIABBCGoQEyAC/eYB/eQBIABBEGoQEyAD/eYB/eQBCxMAIAEgACACIAH95QH95gH95AELyAkHA38FewV/FnsCfAF9D38gACEKAkADQCAJIAFODQEgCigCACELIAoqAgT9EyEQIAorAwj9FCENIAorAxD9FCEOIAorAxj9FCEPIAorAyD9FCEMIAcEQCADKwMAIAorAyCiEAAgCisDEKAhLCAsnCEtIC38Av0RIRsgLCAtobYhLiAu/RMhHiAeEBIhIAtBACETQQAhEQJAA0AgESAGTg0BIBFBA3QhEiACIBJq/QAEACAM/fIBIRYgAiASav0ABBAgDP3yASEXIAhFBEAgFhARIRYgFxARIRcLIBYgDf3wASEWIBcgDf3wASEXIBb9dSEYIBf9dSEZIBj9/AEgGf38Af0NAAECAwQFBgcQERITFBUWFyEaIBYgGP3xAf1eIBcgGf3xAf1e/Q0AAQIDBAUGBxAREhMUFRYXIR0gBCASav0ABAAgDP3yASEWIAQgEmr9AAQQIAz98gEhFyAIRQRAIBYQESEWIBcQESEXCyAWIA/98AEhFiAXIA/98AEhFyAW/XUhGCAX/XUhGSAY/fwBIBn9/AH9DQABAgMEBQYHEBESExQVFhchHCAWIBj98QH9XiAXIBn98QH9Xv0NAAECAwQFBgcQERITFBUWFyEfIAdFBEAgAyASav0ABAAgDP3yASEWIAMgEmr9AAQQIAz98gEhFyAIRQRAIBYQESEWIBcQESEXCyAWIA798AEhFiAXIA798AEhFyAW/XUhGCAX/XUhGSAY/fwBIBn9/AH9DQABAgMEBQYHEBESExQVFhchGyAWIBj98QH9XiAXIBn98QH9Xv0NAAECAwQFBgcQERITFBUWFyEeIB4QEiEgCyAa/RsAITsgG/0bACE8IBz9GwAhPSATRSA7IC9HIDwgMEcgPSAxR3JycgRAIDshLyA8ITAgPSExIAsgOyA8ID1BABAPCyAa/RsBITsgG/0bASE8IBz9GwEhPSATRSA7IDJHIDwgM0cgPSA0R3JycgRAIDshMiA8ITMgPSE0IDsgL0YgPCAwRiA9IDFGcXEEQEEBEBAFIAsgOyA8ID1BARAPCwsgGv0bAiE7IBv9GwIhPCAc/RsCIT0gE0UgOyA1RyA8IDZHID0gN0dycnIEQCA7ITUgPCE2ID0hNyA7IDJGIDwgM0YgPSA0RnFxBEBBAhAQBSALIDsgPCA9QQIQDwsLIBr9GwMhOyAb/RsDITwgHP0bAyE9IBNFIDsgOEcgPCA5RyA9IDpHcnJyBEAgOyE4IDwhOSA9ITogOyA1RiA8IDZGID0gN0ZxcQRAQQMQEAUgCyA7IDwgPUEDEA8LC0EBIRMgHUMAAIA//RP95QEhISAeQwAAgD/9E/3lASEiIB9DAACAP/0T/eUBISMgHRASISQgHxASISUgJEEAIB0gHiAfEBRBASAhIB4gHxAUEBUhJiAkQQIgHSAiIB8QFEEDICEgIiAfEBQQFSEnICRBBCAdIB4gIxAUQQUgISAeICMQFBAVISggJEEGIB0gIiAjEBRBByAhICIgIxAUEBUhKSAgICYgJxAVISogICAoICkQFSErIAUgEUECdGohFSAVIBX9AAQAIBAgJSAqICsQFf3mAf3kAf0LBAAgEUEEaiERDAALCyAKQTBqIQogCUEBaiEJDAALCwtAAQN/IAEhBAJAA0AgAyAETg0BIAMgBGpBAXYhBSAAIAVBAnRqKAIAIAJMBEAgBUEBaiEDBSAFIQQLDAALCyADC0IBAnwgAyABoSACoCEEIAAgA6EhBSAERAAAAAAAAAAAZAR8IAQFIAVEAAAAAAAAAABkBHwgBQVEAAAAAAAAAAALCwvWBAUGfwF8B38DfAN/IAAoAgAhCSAAKAIEIQogACgCCLchCwJAA0AgBSABTg0BIAMgBUEYbGohDEEAIQYCQANAIAZBBk4NASAMIAZBAnRqIAIgBiABbCAFakEDdGorAwBEAAAAAACIw0CitvwANgIAIAZBAWohBgwACwtBfyERQQAhEkQAAAAAAADwfyETAkBBACEHAkADQCAHIAlODQEgACgCDCAHQdAAbGohCCAIKAIARQRAQQAhDUEAIQ4CQANAIA5BBU4NAUEFIA4gDkEERhshGCAIIA5BAnRqKAIcIQ8gDSAPQQFqbCAIIA5BAnRqKAIIIA8gDCAYQQJ0aigCABAXaiENIA5BAWohDgwACwsLIAgoAgQgDUECdGooAgAhECAQQQBIBEBBfyERQQEhEgwDCyAIKwMwIAgrAzggCyAMKAIQtxAYIRUgFSAVoiAIKwNAoCEUIBQgE2MEQCAUIRMgECERQQEhEgUgFCATYQRAIBJBAWohEgsLIAdBAWohBwwACwtBACEXAkADQCAXIApODQEgACgCECAXQfAAbGohFiAWKwNgIRRBACEGAkADQCAGQQZOIBQgE2RyDQEgFiAGQQN0aisDACAWIAZBA3RqKwMwIAsgDCAGQQJ0aigCALcQGCEVIBQgFSAVoqAhFCAGQQFqIQYMAAsLIBQgE2MEQCAUIRMgFigCaCERQQEhEgUgFCATYQRAIBJBAWohEgsLIBdBAWohFwwACwsLIAQgBUECdGogEUF+QX8gEUEAThsgEkEBRhs2AgAgBUEBaiEFDAALCwsL0gEDAEEAC0AAAIA/AACAvwAAgD8AAIC/AACAPwAAgL8AAIA/AACAvwAAAAAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAgL8AAAAAAEHAAAtAAACAPwAAgD8AAIC/AACAvwAAAAAAAAAAAAAAAAAAAAAAAIA/AACAvwAAgD8AAIC/AACAPwAAgL8AAIA/AACAvwBBgAELQAAAAAAAAAAAAAAAAAAAAAAAAIA/AACAPwAAgL8AAIC/AACAPwAAgD8AAIC/AACAvwAAAAAAAIA/AAAAAAAAgL8=';
const PERM_BASE = 16384, PERM_END = 16384 + 4096 * 256, DESC_END = PERM_END + 65536;
let KERNEL;
// NoiseStack memos (getMany + remember): the point index the next get() calls are for, and how often a memo didn't match
let MEMO_I = -1;
export const MEMO = { misses: 0 };
export function setMemoPoint(i) { MEMO_I = i; }
export function wasmKernel() {
  if (KERNEL !== undefined) return KERNEL;
  KERNEL = null;
  try {
    if (typeof WebAssembly !== 'object' || (typeof globalThis.process === 'object' && globalThis.process.env?.NO_WASM)) return null;
    const bin = typeof atob === 'function' ? Uint8Array.from(atob(PERLIN_WASM), c => c.charCodeAt(0)) : Uint8Array.from(Buffer.from(PERLIN_WASM, 'base64'));
    const inst = new WebAssembly.Instance(new WebAssembly.Module(bin), {});
    const mem = inst.exports.mem;
    let nextPerm = PERM_BASE, nextDesc = PERM_END, f64v = null, i32v = null, dyn = DESC_END;   // dyn: the volume buffer (after alloc()'s data)
    const K = {
      octave: inst.exports.octave, stackGet: inst.exports.stackGet, stackMany: inst.exports.stackMany, stackMany4: inst.exports.stackMany4, cellMany: inst.exports.cellMany,
      f32: new Float32Array(mem.buffer), u8: new Uint8Array(mem.buffer),
      f64() { if (!f64v || f64v.buffer !== mem.buffer) f64v = new Float64Array(mem.buffer); return f64v; },
      i32() { if (!i32v || i32v.buffer !== mem.buffer) i32v = new Int32Array(mem.buffer); return i32v; },
      /** bytes of memory kept for good (16-byte aligned; biomes.js's cell tables), placed before the volume buffer. */
      alloc(bytes) { const at = dyn; dyn += (bytes + 15) & ~15; K.buf(0); return at; },
      // a NoiseStack's octave records for stackGet: perm, amp, offsets, frequency, smear fudge (0 if it can't be placed)
      describe(st) {
        if (nextDesc + 48 * st.n > DESC_END) return 0;
        for (const p of st.noises) if (p.wp === 0 && !K.register(p)) return 0;
        const d = nextDesc; nextDesc += 48 * st.n;
        const dv = new DataView(mem.buffer);
        for (let i = 0; i < st.n; i++) {
          const p = st.noises[i], o = d + 48 * i;
          dv.setInt32(o, p.wp, true); dv.setFloat32(o + 4, st.amps[i], true); dv.setFloat64(o + 8, p.ox, true); dv.setFloat64(o + 16, p.oy, true);
          dv.setFloat64(o + 24, p.oz, true); dv.setFloat64(o + 32, st.freqs[i], true); dv.setFloat64(o + 40, p.fudge ?? 0, true);
        }
        return d;
      },
      register(p) {
        if (nextPerm >= PERM_END) return false;
        p.wp = nextPerm; nextPerm += 256;
        K.u8.set(p.p, p.wp);
        return true;
      },
      buf(n) {   // the volume buffer lives after the permutation tables (and alloc()'s data)
        const need = dyn + n * 4;
        if (need > mem.buffer.byteLength) {
          mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536));
          K.f32 = new Float32Array(mem.buffer); K.u8 = new Uint8Array(mem.buffer);
        }
        return dyn;
      },
    };
    KERNEL = K;
  } catch { KERNEL = null; }
  return KERNEL;
}

// ---------------------------------------------------------------- NormalNoise (26.x)
const INPUT_FACTOR = 1.0181268882175227;

// java DoubleStream.sum(): Kahan-compensated (JDK 25 Collectors.sumWithCompensation/computeFinalSum)
function javaDoubleSum(values) {
  let s0 = 0, s1 = 0, simple = 0;
  for (const v of values) {
    const tmp = v - s1, sum = s0, velvel = sum + tmp;
    s1 = (velvel - sum) - tmp; s0 = velvel; simple += v;
  }
  const t = s0 - s1;
  return Number.isNaN(t) && !Number.isFinite(simple) ? simple : t;
}

export class NormalNoise {
  // params: worldgen/noise JSON: {base_amplitude?, base_octave, octave_count?, normalize?, amplitude_modifiers?}
  constructor(json) {
    const baseAmplitude = json.base_amplitude ?? 1.0, baseOctave = json.base_octave, octaveCount = json.octave_count ?? 1;
    const norm = json.normalize === undefined || json.normalize === true ? 'enabled' : json.normalize === false ? 'disabled' : 'legacy';
    const mods = json.amplitude_modifiers ?? [];
    const mod = i => mods.length === 0 ? 1.0 : mods[i];
    const octaves = buildOctaves(baseOctave, baseAmplitude, octaveCount, norm !== 'disabled', mod);
    let target = javaDoubleSum(octaves.map(o => Math.abs(o.amplitude)));
    let nf = computeNormalizationFactor(target, octaves);
    if (norm === 'legacy' && nf !== 0) {
      const parity = computeParityNormalizationFactor(baseAmplitude, octaveCount, mod);
      target *= parity / nf;
      nf = parity;
    }
    this.octaves = octaves; this.normalizationFactor = nf; this.json = json;
  }
  // create(RandomSource) → NoiseStack
  create(random) {
    const first = random.forkPositional(), second = random.forkPositional();
    const noises = [], freqs = [], amps = [];
    for (const o of this.octaves) {
      const seed = 'octave_' + o.index;
      const a = new PerlinNoise(first.fromHashOf(seed)), b = new PerlinNoise(second.fromHashOf(seed));
      const vf = fr(this.normalizationFactor * o.amplitude);
      noises.push(a, b); freqs.push(o.frequency, o.frequency * INPUT_FACTOR); amps.push(vf, vf);
    }
    return new NoiseStack(noises, freqs, amps);
  }
}
function buildOctaves(baseOctave, baseAmplitude, octaveCount, normalize, mod) {
  let frequency = Math.pow(2, baseOctave), amplitude = baseAmplitude;
  if (normalize) amplitude *= Math.pow(0.5, -(octaveCount - 1)) / (Math.pow(0.5, -octaveCount) - 1.0);
  const out = [];
  for (let i = 0; i < octaveCount; i++) {
    const m = mod(i);
    if (m !== 0) out.push({ index: baseOctave + i, frequency, amplitude: amplitude * m });
    frequency *= 2; amplitude *= 0.5;
  }
  return out;
}
function computeNormalizationFactor(target, octaves) {
  let variance = 0;
  for (const o of octaves) { const d = 0.2702247831245211 * Math.abs(o.amplitude); variance += d * d; }
  const dev = Math.sqrt(variance);
  if (dev === 0) return 0;
  return (target * 0.3333333333333333) / (dev * Math.sqrt(2.0));
}
function computeParityNormalizationFactor(baseAmplitude, octaveCount, mod) {
  let mn = 2147483647, mx = -2147483648;
  for (let i = 0; i < octaveCount; i++) if (mod(i) !== 0) { mn = Math.min(mn, i); mx = Math.max(mx, i); }
  return baseAmplitude * 0.5 * 0.3333333333333333 / (0.1 * (1.0 + 1.0 / (mx - mn + 1)));
}

// ---------------------------------------------------------------- BlendedNoise (old_blended_noise)
function createFbm(random, firstOctave, smearScaleY, valueFactor) {
  const octaves = -firstOctave + 1;
  let factor = 1.0;
  valueFactor /= Math.pow(2.0, octaves) - 1.0;
  const noises = [], freqs = [], amps = [];
  for (let i = octaves - 1; i >= 0; i--) {
    noises.push(new SmearedPerlinNoise(random, smearScaleY * factor)); freqs.push(factor); amps.push(fr(valueFactor));
    factor /= 2.0; valueFactor *= 2.0;
  }
  return new NoiseStack(noises, freqs, amps);
}
// params: {xz_scale, y_scale, xz_factor, y_factor, smear_scale_multiplier}; random: fromHashOf("minecraft:terrain")
export function createBlendedFbmSet(params, random) {
  const xzMul = 684.412 * params.xz_scale, yMul = 684.412 * params.y_scale;
  const limitSmear = yMul * params.smear_scale_multiplier, mainSmear = limitSmear / params.y_factor;
  const LIMIT = 0.9999847412109375; // (double)0.99998474F
  const minLimit = createFbm(random, -15, limitSmear, LIMIT);
  const maxLimit = createFbm(random, -15, limitSmear, LIMIT);
  const main = createFbm(random, -7, mainSmear, 12.75);
  return { minLimit, maxLimit, main, xzMul, yMul, mainXzMul: xzMul / params.xz_factor, mainYMul: yMul / params.y_factor };
}

// NormalNoise.createForLegacyNetherBiome (nether temperature / vegetation): two LegacyFbmInitializer stacks drawn one after
// the other from one legacy random (seed + 0 / seed + 1), combined like NormalNoise.create (second at INPUT_FACTOR).
export function createLegacyNetherNoise(json, random) {
  const nn = new NormalNoise(json);
  const count = json.octave_count ?? 1, baseOctave = json.base_octave;
  const amps = json.amplitude_modifiers?.length ? json.amplitude_modifiers : new Array(count).fill(1.0);
  const fbm = () => {   // LegacyFbmInitializer.createForLegacyNetherBiome → layers [noise, frequency, amplitude]
    const octaves = amps.length, zero = -baseOctave, levels = new Array(octaves).fill(null);
    const zeroNoise = new PerlinNoise(random);
    if (zero >= 0 && zero < octaves && amps[zero] !== 0) levels[zero] = zeroNoise;
    for (let i = zero - 1; i >= 0; i--) {
      if (i < octaves && amps[i] !== 0) levels[i] = new PerlinNoise(random);
      else random.consumeCount(262);
    }
    if (zero < octaves - 1) throw new Error('Positive octaves are temporarily disabled');
    let factor = Math.pow(2.0, -zero), valueFactor = Math.pow(2.0, octaves - 1) / (Math.pow(2.0, octaves) - 1.0);
    const out = [];
    for (let i = 0; i < octaves; i++) {
      if (levels[i]) out.push([levels[i], factor, fr(valueFactor * amps[i])]);
      factor *= 2.0; valueFactor /= 2.0;
    }
    return out;
  };
  const first = fbm(), second = fbm();
  const vf = fr(nn.normalizationFactor * (json.base_amplitude ?? 1.0));
  const noises = [], freqs = [], as = [];
  for (const [n, f, a] of first) { noises.push(n); freqs.push(f * 1.0); as.push(fr(a * vf)); }
  for (const [n, f, a] of second) { noises.push(n); freqs.push(f * INPUT_FACTOR); as.push(fr(a * vf)); }
  return new NoiseStack(noises, freqs, as);
}
