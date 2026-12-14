// Density functions of the 1.18 – 26.2 world generator (DensityFunctions + NoiseChunk's wrappers), in doubles.
//
//   const dc = createLegacyDensity(seed, loader, settings);
//   const f = dc.fn(json);              // a density function (inline JSON or "namespace:id")
//   f(x, y, z, K_POINT)                 // the router as RandomState holds it (markers do nothing)
//   dc.nc.begin(cx, cz, {...}); f(x, y, z, K_CHUNK)   // inside a chunk's NoiseChunk (see below)
//
// Values only depend on the position, except where NoiseChunk wraps a function (NoiseChunk.wrapNew). A function is called
// with one of three contexts:
//   K_POINT  the router itself (RandomState.router / the climate sampler): every marker passes its input through;
//   K_SINGLE a NoiseChunk-wrapped function asked at a single point (the aquifer's noises, preliminary surface level…):
//            flat_cache answers with its per-chunk grid (the value at the quart's corner, y 0), interpolated computes directly;
//   K_CHUNK  the NoiseChunk itself is the context (the noise fill): interpolated answers from its cell corners, either as the
//            cell fill does (Mth.lerp3: x, then y, then z) while `nc.filling`, or as the block loop's step-by-step updates do
//            (y, then x, then z: ore veins).
// cache_2d, cache_once and cache_all_in_cell never change a value, so they pass through. Blending (old chunks next to new
// ones) isn't modelled: blend_alpha 1, blend_offset 0, blend_density passes through, as for any newly made world.

import { Normal, Blended } from './noise.js';
import { Legacy, Xoroshiro } from '../random.js';

export const K_POINT = 0, K_SINGLE = 1, K_CHUNK = 2;
const NC_FIELDS = ['active', 'filling', 'x0', 'z0', 'qx0', 'qz0', 'cellW', 'cellH', 'cellMinY', 'cellCountY', 'cellCountXZ', 'flatSize', 'flat', 'corners', 'interps', 'beard'];
const fr = Math.fround;
const lerp = (a, p0, p1) => p0 + a * (p1 - p0);
const clampedLerp = (a, lo, hi) => (a < 0.0 ? lo : a > 1.0 ? hi : lerp(a, lo, hi));
const clamp = (v, lo, hi) => (v < lo ? lo : Math.min(v, hi));
const flerp = (a, p0, p1) => fr(p0 + fr(a * fr(p1 - p0)));
const norm = id => (id.includes(':') ? id : 'minecraft:' + id);
const pathOf = (id, kind) => { const [ns, p] = norm(id).split(':'); return `${ns}/worldgen/${kind}/${p}.json`; };

// weird_scaled_sampler (1.18 – 1.21) rarity mappers (NoiseRouterData.QuantizedSpaghettiRarity)
const RARITY = {
  type_1: v => (v < -0.5 ? 0.75 : v < 0.0 ? 1.0 : v < 0.5 ? 1.5 : 2.0),
  type_2: v => (v < -0.75 ? 0.5 : v < -0.5 ? 0.75 : v < 0.5 ? 1.0 : v < 0.75 ? 2.0 : 3.0),
};

export function createLegacyDensity(seed, loader, { legacyRandom = false } = {}) {
  seed = BigInt.asIntN(64, BigInt(seed));
  const posRandom = (legacyRandom ? Legacy.fromSeed(seed) : Xoroshiro.fromSeed(seed)).forkPositional();
  const noises = new Map(), refs = new Map(), compiled = new Map();
  let blended = null, endNoise = null;

  function noise(id) {
    id = norm(typeof id === 'string' ? id : JSON.stringify(id));
    let n = noises.get(id);
    if (!n) {
      const params = id.startsWith('{') ? JSON.parse(id.slice(10)) : loader.json(pathOf(id, 'noise'));
      // RandomState: the Nether's biome noises keep the legacy initialisation from LegacyRandomSource(seed + 0 / + 1)
      if (id === 'minecraft:nether/temperature' || id === 'minecraft:nether/vegetation')
        n = new Normal(Legacy.fromSeed(BigInt.asIntN(64, seed + (id.endsWith('temperature') ? 0n : 1n))), params, true);
      // before 26.1 the Nether's router read the overworld's temperature, vegetation and offset noises, which a legacy random
      // source swaps in code for the same legacy noises (first octave -7, two octaves of 1) and a flat offset (no shift)
      else if (legacyRandom && (id === 'minecraft:temperature' || id === 'minecraft:vegetation'))
        n = new Normal(Legacy.fromSeed(BigInt.asIntN(64, seed + (id.endsWith('temperature') ? 0n : 1n))), { firstOctave: -7, amplitudes: [1, 1] }, true);
      else if (legacyRandom && id === 'minecraft:offset') n = new Normal(posRandom.fromHashOf(id), { firstOctave: 0, amplitudes: [0] });
      else n = new Normal(posRandom.fromHashOf(id), params);
      noises.set(id, n);
    }
    return n;
  }

  // ---- the chunk being generated (NoiseChunk): its flat caches and interpolators' corners
  const nc = {
    active: false, filling: false, x0: 0, z0: 0, qx0: 0, qz0: 0, cellW: 4, cellH: 8, cellMinY: 0, cellCountY: 0, cellCountXZ: 4,
    flat: new Map(), corners: new Map(), interps: [], beard: null,
    /** Starts a NoiseChunk for the chunk at block (x0, z0) (cellCountXZ cells wide: 4 for a chunk, 1 for a single column).
     *  interps: the interpolated nodes whose corners the fill needs (NoiseChunk fills every one it wraps). */
    begin(x0, z0, { noiseMinY, noiseHeight, cellW, cellH, cellCountXZ = 16 / cellW, beard = null, interps = [] }) {
      this.active = true; this.filling = false; this.x0 = x0; this.z0 = z0; this.qx0 = x0 >> 2; this.qz0 = z0 >> 2;
      this.cellW = cellW; this.cellH = cellH; this.cellCountXZ = cellCountXZ;
      this.cellMinY = Math.floor(noiseMinY / cellH); this.cellCountY = Math.floor(noiseHeight / cellH);
      this.flatSize = ((cellCountXZ * cellW) >> 2) + 1;
      this.flat = new Map(); this.corners = new Map(); this.beard = beard;
      this.interps = interps;
      const n = cellCountXZ + 1, ny = this.cellCountY + 1;
      for (const node of interps) {
        const f = compile(node.input), c = new Float64Array(n * n * ny);
        for (let cx = 0; cx < n; cx++) for (let cz = 0; cz < n; cz++) {
          const bx = x0 + cx * cellW, bz = z0 + cz * cellW, o = (cx * n + cz) * ny;
          for (let cy = 0; cy < ny; cy++) c[o + cy] = f(bx, (cy + this.cellMinY) * cellH, bz, K_CHUNK);
        }
        this.corners.set(node, c);
      }
    },
    end() { this.active = false; this.flat = new Map(); this.corners = new Map(); this.beard = null; },
    /** The open NoiseChunk, to put back with restore() after another one was used in between (a column's heights). */
    save() { const s = {}; for (const k of NC_FIELDS) s[k] = this[k]; return s; },
    restore(s) { Object.assign(this, s); },
  };
  function interpValue(node, input, x, y, z) {
    const c = nc.corners.get(node);
    if (!c) return input(x, y, z, K_SINGLE);
    const W = nc.cellW, H = nc.cellH, n = nc.cellCountXZ + 1, ny = nc.cellCountY + 1;
    const lx = x - nc.x0, lz = z - nc.z0, ly = y - nc.cellMinY * H;
    const cx = Math.floor(lx / W), cz = Math.floor(lz / W), cy = Math.floor(ly / H);
    const ix = lx - cx * W, iz = lz - cz * W, iy = ly - cy * H;
    const o0 = (cx * n + cz) * ny + cy, o1 = ((cx + 1) * n + cz) * ny + cy, o0z = o0 + ny, o1z = o1 + ny;
    const n000 = c[o0], n010 = c[o0 + 1], n100 = c[o1], n110 = c[o1 + 1], n001 = c[o0z], n011 = c[o0z + 1], n101 = c[o1z], n111 = c[o1z + 1];
    const fx = ix / W, fy = iy / H, fz = iz / W;
    if (nc.filling) {   // Mth.lerp3
      return lerp(fz, lerp(fy, lerp(fx, n000, n100), lerp(fx, n010, n110)), lerp(fy, lerp(fx, n001, n101), lerp(fx, n011, n111)));
    }
    // updateForY, updateForX, updateForZ
    const a00 = lerp(fy, n000, n010), a10 = lerp(fy, n100, n110), a01 = lerp(fy, n001, n011), a11 = lerp(fy, n101, n111);
    return lerp(fz, lerp(fx, a00, a10), lerp(fx, a01, a11));
  }

  // ---- parsing: JSON → nodes (references resolved once per id, so a shared function is one node)
  const parsedObjects = new WeakMap();   // inline JSON objects parse once (the same object is the same node)
  function parse(j) {
    if (j && typeof j === 'object') { let n = parsedObjects.get(j); if (!n) { n = parseNew(j); parsedObjects.set(j, n); } return n; }
    return parseNew(j);
  }
  function parseNew(j) {
    if (typeof j === 'number') return { t: 'constant', v: j };
    if (typeof j === 'string') {
      const id = norm(j);
      let r = refs.get(id);
      if (!r) { r = { t: 'ref', id, target: null }; refs.set(id, r); r.target = parse(loader.json(pathOf(id, 'density_function'))); }
      return r;
    }
    const t = j.type.replace(/^minecraft:/, '');
    switch (t) {
      case 'constant': return { t, v: j.argument };
      case 'add': case 'mul': case 'min': case 'max': {
        const a = parse(j.argument1), b = parse(j.argument2);
        // TwoArgumentSimpleFunction.create: add/mul with an inline constant becomes MulOrAdd (no zero shortcut)
        if ((t === 'add' || t === 'mul') && a.t === 'constant') return { t: t + '_c', input: b, c: a.v };
        if ((t === 'add' || t === 'mul') && b.t === 'constant') return { t: t + '_c', input: a, c: b.v };
        return { t, a, b };
      }
      case 'abs': case 'square': case 'cube': case 'half_negative': case 'quarter_negative': case 'invert': case 'squeeze':
        return { t: 'mapped', op: t, input: parse(j.argument) };
      case 'clamp': return { t, input: parse(j.input), min: j.min, max: j.max };
      case 'interpolated': case 'flat_cache': case 'cache_2d': case 'cache_once': case 'cache_all_in_cell': case 'blend_density':
        return { t, input: parse(j.argument) };
      case 'blend_alpha': case 'blend_offset': case 'beardifier': case 'end_islands': return { t };
      case 'old_blended_noise': return { t, params: j };
      case 'noise': return { t, noise: j.noise, xz: j.xz_scale, y: j.y_scale };
      case 'shift_a': case 'shift_b': case 'shift': return { t, noise: j.argument };
      case 'shifted_noise': return { t, noise: j.noise, xz: j.xz_scale, y: j.y_scale, sx: parse(j.shift_x), sy: parse(j.shift_y), sz: parse(j.shift_z) };
      case 'weird_scaled_sampler': return { t, noise: j.noise, input: parse(j.input), mapper: j.rarity_value_mapper };
      case 'y_clamped_gradient': return { t, fromY: j.from_y, toY: j.to_y, fromV: j.from_value, toV: j.to_value };
      case 'range_choice': return { t, input: parse(j.input), lo: j.min_inclusive, hi: j.max_exclusive, inR: parse(j.when_in_range), outR: parse(j.when_out_of_range) };
      case 'interval_select': return { t, input: parse(j.input), thresholds: j.thresholds, fns: j.functions.map(parse) };
      case 'find_top_surface': return { t, density: parse(j.density), upper: parse(j.upper_bound), lower: j.lower_bound, cell: j.cell_height };
      case 'spline': return { t, spline: parseSpline(j.spline) };
      default: throw new Error('legacy density function type ' + j.type);
    }
  }
  function parseSpline(s) {
    if (typeof s === 'number') return { k: fr(s) };
    return { coord: parse(s.coordinate), loc: Float32Array.from(s.points.map(p => p.location)),
      values: s.points.map(p => parseSpline(p.value)), der: Float32Array.from(s.points.map(p => p.derivative)) };
  }

  // ---- compiling: node → (x, y, z, k) => double
  function compile(n) {
    let f = compiled.get(n);
    if (!f) { f = make(n); compiled.set(n, f); }
    return f;
  }
  function make(n) {
    switch (n.t) {
      case 'constant': { const v = n.v; return () => v; }
      case 'ref': { let g = null; return (x, y, z, k) => (g ??= compile(n.target))(x, y, z, k); }
      case 'add': { const a = compile(n.a), b = compile(n.b); return (x, y, z, k) => a(x, y, z, k) + b(x, y, z, k); }
      case 'mul': { const a = compile(n.a), b = compile(n.b); return (x, y, z, k) => { const v = a(x, y, z, k); return v === 0.0 ? 0.0 : v * b(x, y, z, k); }; }
      case 'min': { const a = compile(n.a), b = compile(n.b); return (x, y, z, k) => Math.min(a(x, y, z, k), b(x, y, z, k)); }
      case 'max': { const a = compile(n.a), b = compile(n.b); return (x, y, z, k) => Math.max(a(x, y, z, k), b(x, y, z, k)); }
      case 'add_c': { const a = compile(n.input), c = n.c; return (x, y, z, k) => a(x, y, z, k) + c; }
      case 'mul_c': { const a = compile(n.input), c = n.c; return (x, y, z, k) => a(x, y, z, k) * c; }
      case 'mapped': {
        const a = compile(n.input);
        switch (n.op) {
          case 'abs': return (x, y, z, k) => Math.abs(a(x, y, z, k));
          case 'square': return (x, y, z, k) => { const v = a(x, y, z, k); return v * v; };
          case 'cube': return (x, y, z, k) => { const v = a(x, y, z, k); return v * v * v; };
          case 'half_negative': return (x, y, z, k) => { const v = a(x, y, z, k); return v > 0.0 ? v : v * 0.5; };
          case 'quarter_negative': return (x, y, z, k) => { const v = a(x, y, z, k); return v > 0.0 ? v : v * 0.25; };
          case 'invert': return (x, y, z, k) => 1.0 / a(x, y, z, k);
          case 'squeeze': return (x, y, z, k) => { const c = clamp(a(x, y, z, k), -1.0, 1.0); return c / 2.0 - c * c * c / 24.0; };
        }
        break;
      }
      case 'clamp': { const a = compile(n.input), lo = n.min, hi = n.max; return (x, y, z, k) => clamp(a(x, y, z, k), lo, hi); }
      case 'cache_2d': case 'cache_once': case 'cache_all_in_cell': case 'blend_density': return compile(n.input);
      case 'interpolated': {
        const a = compile(n.input);
        return (x, y, z, k) => (k === K_CHUNK && nc.active ? interpValue(n, a, x, y, z) : a(x, y, z, k));
      }
      case 'flat_cache': {
        const a = compile(n.input);
        return (x, y, z, k) => {
          if (k === K_POINT || !nc.active) return a(x, y, z, k);
          const qx = (x >> 2) - nc.qx0, qz = (z >> 2) - nc.qz0, S = nc.flatSize;
          if (qx < 0 || qz < 0 || qx >= S || qz >= S) return a(x, y, z, k);
          let g = nc.flat.get(n);
          if (!g) { g = new Float64Array(S * S).fill(NaN); nc.flat.set(n, g); }
          const i = qx + qz * S;
          let v = g[i];
          if (Number.isNaN(v)) g[i] = v = a((nc.qx0 + qx) << 2, 0, (nc.qz0 + qz) << 2, K_SINGLE);
          return v;
        };
      }
      case 'blend_alpha': return () => 1.0;
      case 'blend_offset': return () => 0.0;
      case 'beardifier': return (x, y, z, k) => (k === K_CHUNK && nc.active && nc.beard ? nc.beard(x, y, z) : 0.0);
      case 'old_blended_noise': {
        const b = blended ??= new Blended(legacyRandom ? Legacy.fromSeed(seed) : posRandom.fromHashOf('minecraft:terrain'), n.params);
        return (x, y, z) => b.get(x, y, z);
      }
      case 'noise': { const N = noise(n.noise), xz = n.xz, ys = n.y; return (x, y, z) => N.get(x * xz, y * ys, z * xz); }
      case 'shift_a': { const N = noise(n.noise); return (x, y, z) => N.get(x * 0.25, 0.0, z * 0.25) * 4.0; }
      case 'shift_b': { const N = noise(n.noise); return (x, y, z) => N.get(z * 0.25, x * 0.25, 0.0) * 4.0; }
      case 'shift': { const N = noise(n.noise); return (x, y, z) => N.get(x * 0.25, y * 0.25, z * 0.25) * 4.0; }
      case 'shifted_noise': {
        const N = noise(n.noise), xz = n.xz, ys = n.y, sx = compile(n.sx), sy = compile(n.sy), sz = compile(n.sz);
        return (x, y, z, k) => N.get(x * xz + sx(x, y, z, k), y * ys + sy(x, y, z, k), z * xz + sz(x, y, z, k));
      }
      case 'weird_scaled_sampler': {
        const N = noise(n.noise), a = compile(n.input), m = RARITY[n.mapper];
        return (x, y, z, k) => { const r = m(a(x, y, z, k)); return r * Math.abs(N.get(x / r, y / r, z / r)); };
      }
      case 'y_clamped_gradient': {
        const { fromY, toY, fromV, toV } = n;
        return (x, y) => clampedLerp((y - fromY) / (toY - fromY), fromV, toV);
      }
      case 'range_choice': {
        const a = compile(n.input), i = compile(n.inR), o = compile(n.outR), lo = n.lo, hi = n.hi;
        return (x, y, z, k) => { const v = a(x, y, z, k); return v >= lo && v < hi ? i(x, y, z, k) : o(x, y, z, k); };
      }
      case 'interval_select': {
        const a = compile(n.input), th = n.thresholds, fs = n.fns.map(compile);
        return (x, y, z, k) => { const v = a(x, y, z, k); for (let i = 0; i < th.length; i++) if (v < th[i]) return fs[i](x, y, z, k); return fs[fs.length - 1](x, y, z, k); };
      }
      case 'find_top_surface': {
        const d = compile(n.density), u = compile(n.upper), lower = n.lower, cell = n.cell;
        return (x, y, z, k) => {
          const top = Math.floor(u(x, y, z, k) / cell) * cell;
          if (top <= lower) return lower;
          const kk = k === K_POINT ? K_POINT : K_SINGLE;
          for (let by = top; by >= lower; by -= cell) if (d(x, by, z, kk) > 0.0) return by;
          return lower;
        };
      }
      case 'spline': {
        const conv = s => (s.k !== undefined ? s : { f: compile(s.coord), loc: s.loc, der: s.der, values: s.values.map(conv) });
        const root = conv(n.spline);
        return (x, y, z, k) => splineAt(root, x, y, z, k);
      }
      case 'end_islands': {
        const N = endNoise ??= endIslandNoise(seed);
        return (x, y, z) => (endHeight(N, Math.trunc(x / 8), Math.trunc(z / 8)) - 8.0) / 128.0;
      }
    }
    throw new Error('legacy density: ' + n.t);
  }

  /** A density function (JSON or id) as (x, y, z, k) => value. */
  const fn = j => compile(parse(j));
  /** The interpolated nodes reachable from these functions (the ones a NoiseChunk fill needs corners for). */
  function interpolatorsOf(js) {
    const out = new Set(), seen = new Set();
    const visitSpline = s => { if (s.k === undefined) { visit(s.coord); s.values.forEach(visitSpline); } };
    function visit(n) {
      if (seen.has(n)) return; seen.add(n);
      if (n.t === 'interpolated') out.add(n);
      if (n.t === 'ref') visit(n.target);
      else if (n.t === 'spline') visitSpline(n.spline);
      for (const key of ['a', 'b', 'input', 'sx', 'sy', 'sz', 'inR', 'outR', 'density', 'upper']) if (n[key]) visit(n[key]);
      if (n.fns) n.fns.forEach(visit);
    }
    for (const j of js) visit(parse(j));
    return [...out];
  }
  return { seed, posRandom, noise, fn, parse, compile, nc, interpolatorsOf };
}

// CubicSpline (float arithmetic, as in every version); coordinates are the (float) value of their function
function splineAt(s, x, y, z, k) {
  if (s.k !== undefined) return s.k;
  const loc = s.loc, v = fr(s.f(x, y, z, k)), last = loc.length - 1;
  let from = 0, len = loc.length;
  while (len > 0) { const half = len >> 1, mid = from + half; if (v < loc[mid]) len = half; else { from = mid + 1; len -= half + 1; } }
  const start = from - 1;
  if (start < 0) return extend(v, loc, splineAt(s.values[0], x, y, z, k), s.der, 0);
  if (start === last) return extend(v, loc, splineAt(s.values[last], x, y, z, k), s.der, last);
  const x1 = loc[start], x2 = loc[start + 1], dx = fr(x2 - x1), t = fr(fr(v - x1) / dx);
  const y1 = splineAt(s.values[start], x, y, z, k), y2 = splineAt(s.values[start + 1], x, y, z, k);
  const d1 = s.der[start], d2 = s.der[start + 1], dy = fr(y2 - y1);
  const a = fr(fr(d1 * dx) - dy), b = fr(fr(-d2 * dx) + dy);
  return fr(flerp(t, y1, y2) + fr(fr(t * fr(1 - t)) * flerp(t, a, b)));
}
function extend(x, loc, value, der, i) { const d = der[i]; return d === 0 ? value : fr(value + fr(d * fr(x - loc[i]))); }

// ---- End islands (DensityFunctions.EndIslandDensityFunction): SimplexNoise from LegacyRandomSource(seed) after 17292 draws
const F2 = 0.5 * (Math.sqrt(3.0) - 1.0), G2 = (3.0 - Math.sqrt(3.0)) / 6.0;
const SG = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0, 1], [0, -1]];
function endIslandNoise(seed) {
  const r = Legacy.fromSeed(seed); r.consumeCount(17292);
  r.nextDouble(); r.nextDouble(); r.nextDouble();   // the offsets: drawn, but the 2D getValue ignores them
  const p = new Uint8Array(256); for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 0; i < 256; i++) { const o = r.nextIntBound(256 - i), t = p[i]; p[i] = p[i + o]; p[i + o] = t; }
  const corner = (g, x, y) => { let t = 0.5 - x * x - y * y; if (t < 0.0) return 0.0; t *= t; return t * t * (SG[g][0] * x + SG[g][1] * y); };
  return (X, Y) => {
    const xin = X, yin = Y, s = (xin + yin) * F2, i = Math.floor(xin + s), j = Math.floor(yin + s), t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t), i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1.0 + 2.0 * G2, y2 = y0 - 1.0 + 2.0 * G2, ii = i & 255, jj = j & 255;
    const g0 = p[(ii + p[jj]) & 255] % 12, g1 = p[(ii + i1 + p[(jj + j1) & 255]) & 255] % 12, g2 = p[(ii + 1 + p[(jj + 1) & 255]) & 255] % 12;
    return 70.0 * (corner(g0, x0, y0) + corner(g1, x1, y1) + corner(g2, x2, y2));
  };
}
function endHeight(N, sx, sz) {
  const cx = Math.trunc(sx / 2), cz = Math.trunc(sz / 2), ox = sx % 2, oz = sz % 2;
  let d = fr(100.0 - fr(fr(Math.sqrt(sx * sx + sz * sz)) * 8.0));
  d = d < -100 ? -100 : Math.min(d, 80);
  for (let xo = -12; xo <= 12; xo++) for (let zo = -12; zo <= 12; zo++) {
    const tx = cx + xo, tz = cz + zo;
    if (tx * tx + tz * tz > 4096 && N(tx, tz) < fr(-0.9)) {
      const size = fr(fr(fr(Math.abs(fr(tx)) * 3439.0) + fr(Math.abs(fr(tz)) * 147.0)) % 13.0 + 9.0);
      const xd = fr(ox - xo * 2), zd = fr(oz - zo * 2);
      let nd = fr(100.0 - fr(fr(Math.sqrt(fr(fr(xd * xd) + fr(zd * zd)))) * size));
      nd = nd < -100 ? -100 : Math.min(nd, 80);
      d = Math.max(d, nd);
    }
  }
  return d;
}
