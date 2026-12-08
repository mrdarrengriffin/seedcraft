// Minecraft 26.3 density functions (levelgen/densityfunction/**), ported for float-exact parity.
//
// Pipeline (mirrors DensityFunctionCompiler):
//   parse(json) → node tree (registry references stay as {t:'ref'} nodes)
//   optimize: inline references, de-duplicate `cache` nodes by (structural) input → prepared caches with ids,
//             then SLICE_UNIFORM_AXES (wrap sub-trees that ignore an axis in slice(axis, 0))
//   compile → sampler objects with two evaluation paths, exactly like the Java samplers:
//             sampleVolume(ctx, out: Float32Array, vol)   (bulk; used by chunk fill)
//             sampleValue(ctx, x, y, z) → float          (point; used by aquifers, surface probing, biomes)
//   The two paths round differently (see noise.js), so callers must use the same path the game uses.
//
// Exports:
//   createDensityContext(seed, loader)  → { compile(fnOrId) → sampler, noise(id), ... }  (RandomState equivalent)
//   SamplerContext                      → per-chunk context: caches (optional), buffer pool, user fields (beardifier)
//   makeVolume (re-export)
// A loader is { json(path) → object } where path is e.g. "minecraft/worldgen/density_function/overworld/continents.json".

import { Xoroshiro, Legacy } from './random.js';
import { SimplexNoise } from './structures/climate.js';
import { NormalNoise, createLegacyNetherNoise, createBlendedFbmSet, makeVolume, volumeEquals, lerp as flerp, lerp3 as flerp3 } from './noise.js';
export { makeVolume };
import { mcos } from './version.js';

const fr = Math.fround;
const AX = 1, AY = 2, AZ = 4;
const AXIS_BIT = { x: AX, y: AY, z: AZ };

export function idPath(id, kind) {
  const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id];
  return `${ns}/worldgen/${kind}/${p}.json`;
}
const normId = id => id.includes(':') ? id : 'minecraft:' + id;

// ------------------------------------------------------------------ SamplerContext
export class SamplerContext {
  constructor({ caches = false, fields = {}, pool = new Map(), cornerGrid = false } = {}) {
    this.cells = caches ? [] : null;
    // cornerGrid (not the game's behaviour; for previews such as LOD heights): interpolated functions sampled only at their
    // cell corners return the input there directly — the same values a 1-wide column volume on the corners gets.
    this.cornerGrid = cornerGrid;
    this.fields = fields;   // { beardifier: sampler, blendAlpha: sampler, blendOffset: sampler, blender: {...} }
    this.pool = pool;       // size → Float32Array[] (may be shared between sequential contexts)
  }
  // Return cache buffers to the pool (the context must not be used afterwards).
  close() {
    if (this.cells) for (const c of this.cells) if (c.buffer) { this.release(c.buffer); c.buffer = null; c.volume = null; }
  }
  acquire(size) {
    const list = this.pool.get(size);
    return list && list.length ? list.pop() : new Float32Array(size);
  }
  release(buf) {
    let list = this.pool.get(buf.length);
    if (!list) this.pool.set(buf.length, list = []);
    list.push(buf);
  }
  cell(id) {
    const c = this.cells;
    while (c.length <= id) c.push({ volume: null, buffer: null, kx: 0, ky: 0, kz: 0, value: NaN });
    return c[id];
  }
  sampleVolumeCached(id, input, out, vol) {
    if (!this.cells) { input.sampleVolume(this, out, vol); return; }
    const cell = this.cell(id);
    if (cell.buffer === null || !volumeEquals(vol, cell.volume)) {
      if (cell.buffer) this.release(cell.buffer);
      cell.volume = vol;
      cell.buffer = this.acquire(vol.size);
      input.sampleVolume(this, cell.buffer, vol);
    }
    out.set(cell.buffer);
  }
  sampleValueCached(id, input, x, y, z) {
    if (!this.cells) return input.sampleValue(this, x, y, z);
    const cell = this.cell(id);
    if (cell.kx === x && cell.ky === y && cell.kz === z && !Number.isNaN(cell.value)) return cell.value;
    if (cell.buffer !== null) {
      const i = indexOfBlock(cell.volume, x, y, z);
      if (i !== -1) return cell.buffer[i];
    }
    const v = input.sampleValue(this, x, y, z);
    cell.kx = x; cell.ky = y; cell.kz = z; cell.value = v;
    return v;
  }
}
const EMPTY_UNCACHED = new SamplerContext();
export { EMPTY_UNCACHED };

const floorMod = (a, b) => ((a % b) + b) % b;
const floorDiv = (a, b) => Math.floor(a / b);
function indexOfBlock(v, x, y, z) {
  const rx = x - v.minX, ry = y - v.minY, rz = z - v.minZ;
  if (v.stepX === 1 && v.stepY === 1 && v.stepZ === 1) {
    if (rx >= 0 && ry >= 0 && rz >= 0 && rx < v.sizeX && ry < v.sizeY && rz < v.sizeZ) return ry + (rx + rz * v.sizeX) * v.sizeY;
  } else if (rx >= 0 && ry >= 0 && rz >= 0 && rx < v.sizeX * v.stepX && ry < v.sizeY * v.stepY && rz < v.sizeZ * v.stepZ
    && floorMod(rx, v.stepX) === 0 && floorMod(ry, v.stepY) === 0 && floorMod(rz, v.stepZ) === 0) {
    return floorDiv(ry, v.stepY) + (floorDiv(rx, v.stepX) + floorDiv(rz, v.stepZ) * v.sizeX) * v.sizeY;
  }
  return -1;
}
const idx = (v, x, y, z) => y + (x + z * v.sizeX) * v.sizeY;

// ------------------------------------------------------------------ parsing
const UNARY = new Set(['abs', 'square', 'cube', 'sqrt', 'half_negative', 'quarter_negative', 'reciprocal', 'negate', 'squeeze', 'log', 'sign']);
const BINARY = new Set(['add', 'sub', 'mul', 'div', 'min', 'max']);
const ROUND = new Set(['floor', 'round', 'ceil', 'truncate']);

/** Every density function type this port implements (26.3 and 26.4); data of other versions may use more. */
export const SUPPORTED_DF_TYPES = new Set([...UNARY, ...BINARY, ...ROUND, 'constant', 'noise', 'shift_a', 'shift_b', 'shift', 'old_blended_noise', 'gradient', 'pow', 'spline', 'lerp', 'clamp', 'range_choice', 'interval_select', 'cache', 'blend_density', 'blend_alpha', 'blend_offset', 'beardifier', 'interpolated', 'upscale', 'slice', 'find_top_surface', 'distance_to_point', 'end_outer_islands']);
function parse(j) {
  if (typeof j === 'number') return { t: 'constant', value: fr(j) };
  if (typeof j === 'string') return { t: 'ref', id: normId(j) };
  const type = j.type.replace(/^minecraft:/, '');
  const P = parse;
  if (UNARY.has(type)) return { t: 'unary', op: type, input: P(j.input) };
  if (BINARY.has(type)) return { t: 'binary', op: type, left: P(j.left), right: P(j.right) };
  if (ROUND.has(type)) return { t: 'round', op: type, input: P(j.input), multiple: P(j.multiple ?? 1) };
  switch (type) {
    case 'constant': return { t: 'constant', value: fr(j.value) };
    case 'noise': return { t: 'noise', noise: normId(j.noise), xz: +j.xz_scale, y: +j.y_scale, sx: P(j.shift_x ?? 0), sy: P(j.shift_y ?? 0), sz: P(j.shift_z ?? 0) };
    case 'shift_a': case 'shift_b': case 'shift': return { t: type, noise: normId(j.noise) };
    case 'old_blended_noise': return { t: 'blended', params: j };
    case 'gradient': return { t: 'gradient', axis: j.axis, tiling: j.tiling ?? 'clamp_to_edge', from: j.from_coordinate | 0, to: j.to_coordinate | 0, fromV: fr(j.from_value), toV: fr(j.to_value) };
    case 'pow': return { t: 'pow', base: P(j.base), exponent: P(j.exponent) };
    case 'spline': return { t: 'spline', spline: parseSpline(j.spline) };
    case 'lerp': return { t: 'lerp', alpha: P(j.alpha), first: P(j.first), second: P(j.second) };
    case 'clamp': return { t: 'clamp', input: P(j.input), min: fr(j.min), max: fr(j.max) };
    case 'range_choice': return { t: 'range_choice', input: P(j.input), min: fr(j.min_inclusive), max: fr(j.max_exclusive), inR: P(j.when_in_range), outR: P(j.when_out_of_range) };
    case 'interval_select': return { t: 'interval_select', input: P(j.input), thresholds: j.thresholds.map(fr), fns: j.functions.map(P) };
    case 'cache': return { t: 'cache', input: P(j.input) };
    case 'blend_density': return { t: 'blend_density', input: P(j.input) };
    case 'blend_alpha': case 'blend_offset': case 'beardifier': return { t: type };
    case 'interpolated': return { t: 'interpolated', input: P(j.input), cxz: j.cell_size_xz | 0, cy: j.cell_size_y | 0 };
    case 'upscale': {   // 26.4
      const A = a => ({ mode: a.mode.replace(/^minecraft:/, ''), cell: a.cell_size | 0 });
      return { t: 'upscale', input: P(j.input), ax: A(j.x), ay: A(j.y), az: A(j.z) };
    }
    case 'slice': return { t: 'slice', axis: j.axis, coord: j.coordinate | 0, input: P(j.input) };
    case 'find_top_surface': return { t: 'find_top_surface', density: P(j.density), upper: P(j.upper_bound), lower: j.lower_bound | 0, cell: j.cell_height | 0 };
    case 'distance_to_point': return { t: 'distance_to_point', point: j.point, metric: j.metric };
    case 'end_outer_islands': return { t: 'end_islands' };
    default: throw new Error('unsupported density function type ' + j.type);
  }
}
function parseSpline(s) {
  if (typeof s === 'number') return { k: fr(s) };
  return {
    coord: parse(s.coordinate),
    locations: Float32Array.from(s.points.map(p => p.location)),
    values: s.points.map(p => parseSpline(p.value)),
    derivatives: Float32Array.from(s.points.map(p => p.derivative)),
  };
}

// Structural identity (Java record equality) — used to de-duplicate caches and spline coordinates.
function keyOf(n) {
  if (n._key !== undefined) return n._key;
  let k;
  switch (n.t) {
    case 'constant': k = 'c' + n.value; break;
    case 'ref': k = 'r(' + n.id + ')'; break;
    case 'prepared': k = 'P' + n.id; break;
    case 'spline': k = 'spline(' + splineKey(n.spline) + ')'; break;
    case 'blended': k = 'blended' + JSON.stringify(n.params); break;
    default: {
      const parts = [];
      for (const [f, v] of Object.entries(n)) {
        if (f === 't' || f[0] === '_') continue;
        if (v && typeof v === 'object' && v.t) parts.push(f + '=' + keyOf(v));
        else if (Array.isArray(v) && v.length && v[0] && v[0].t) parts.push(f + '=[' + v.map(keyOf).join(',') + ']');
        else parts.push(f + '=' + JSON.stringify(v));
      }
      k = n.t + '(' + parts.join(';') + ')';
    }
  }
  return (n._key = k);
}
function splineKey(s) {
  return s.k !== undefined ? 'k' + s.k : '{' + keyOf(s.coord) + '|' + Array.from(s.locations) + '|' + s.values.map(splineKey).join(',') + '|' + Array.from(s.derivatives) + '}';
}

// ------------------------------------------------------------------ the RandomState-equivalent
export function createDensityContext(seed, loader, { legacyRandom = false } = {}) {
  const posRandom = (legacyRandom ? Legacy.fromSeed(seed) : Xoroshiro.fromSeed(seed)).forkPositional();
  const fnRegistry = new Map();   // id → parsed node
  const noiseInstances = new Map();
  const preparedCaches = new Map();   // structural key of cache input → prepared node
  const samplerMemo = new Map();      // key of root fn → sampler
  const blendedMemo = new Map();
  let nextCacheId = 0;

  function resolveRef(id) {
    let n = fnRegistry.get(id);
    if (!n) { n = parse(loader.json(idPath(id, 'density_function'))); fnRegistry.set(id, n); }
    return n;
  }
  function noise(id) {
    id = normId(id);
    let n = noiseInstances.get(id);
    if (!n) {
      // RandomState: the nether biome noises use createForLegacyNetherBiome(new LegacyRandomSource(seed + 0 / + 1))
      if (id === 'minecraft:nether/temperature' || id === 'minecraft:nether/vegetation')
        n = createLegacyNetherNoise(loader.json(idPath(id, 'noise')), Legacy.fromSeed(BigInt.asIntN(64, BigInt(seed) + (id === 'minecraft:nether/temperature' ? 0n : 1n))));
      else n = new NormalNoise(loader.json(idPath(id, 'noise'))).create(posRandom.fromHashOf(id));
      noiseInstances.set(id, n);
    }
    return n;
  }
  let endNoise = null;   // EndIslandFunction: SimplexNoise(new LegacyRandomSource(seed) after 17292 draws, no offset)
  function endIslandNoise() {
    if (!endNoise) { const r = Legacy.fromSeed(BigInt.asIntN(64, BigInt(seed))); r.consumeCount(17292); endNoise = new SimplexNoise(r, true); }
    return endNoise;
  }
  function createRandom(name) {
    return legacyRandom && name === 'minecraft:terrain' ? Legacy.fromSeed(seed) : posRandom.fromHashOf(name);
  }

  // ---- domain axes
  function axes(n) {
    if (n._axes !== undefined) return n._axes;
    let a;
    switch (n.t) {
      case 'constant': a = 0; break;
      case 'ref': a = axes(resolveRef(n.id)); break;
      case 'noise': a = 7; if (n.y === 0) a &= ~AY; if (n.xz === 0) a &= ~(AX | AZ); a |= axes(n.sx) | axes(n.sy) | axes(n.sz); break;
      case 'shift_a': case 'shift_b': a = 5; break;
      case 'shift': a = 7; break;
      case 'blended': a = 7; break;
      case 'gradient': a = AXIS_BIT[n.axis]; break;
      case 'unary': case 'cache': case 'blend_density': case 'interpolated': case 'upscale': case 'clamp': a = axes(n.input); break;
      case 'prepared': a = n.axes; break;
      case 'binary': a = axes(n.left) | axes(n.right); break;
      case 'round': a = axes(n.input) | axes(n.multiple); break;
      case 'pow': a = axes(n.base) | axes(n.exponent); break;
      case 'lerp': a = axes(n.alpha) | axes(n.first) | axes(n.second); break;
      case 'range_choice': a = axes(n.input) | axes(n.inR) | axes(n.outR); break;
      case 'interval_select': a = n.fns.reduce((s, f) => s | axes(f), axes(n.input)); break;
      case 'blend_alpha': case 'blend_offset': a = 5; break;
      case 'beardifier': case 'distance_to_point': a = 7; break;
      case 'end_islands': a = 5; break;
      case 'slice': a = axes(n.input) & ~AXIS_BIT[n.axis]; break;
      case 'find_top_surface': a = (axes(n.density) | axes(n.upper)) & ~AY; break;
      case 'spline': { let s = 0; forEachCoord(n.spline, c => { s |= axes(c); }); a = s; break; }
      default: throw new Error('axes: ' + n.t);
    }
    return (n._axes = a);
  }
  function forEachCoord(s, f) { if (s.k === undefined) { f(s.coord); s.values.forEach(v => forEachCoord(v, f)); } }
  function mapSpline(s, f) {
    if (s.k !== undefined) return s;
    const c = f(s.coord), vals = s.values.map(v => mapSpline(v, f));
    if (c === s.coord && vals.every((v, i) => v === s.values[i])) return s;
    return { coord: c, locations: s.locations, values: vals, derivatives: s.derivatives };
  }

  // ---- rewriteChildren(n, rule) — returns n itself when nothing changed (Java identity semantics)
  function rewriteChildren(n, rule) {
    const R = rule;
    const upd = (fields) => {
      let changed = false; const o = { t: n.t };
      for (const [f, v] of Object.entries(n)) { if (f[0] !== '_' && f !== 't') o[f] = v; }
      for (const f of fields) { const nv = R(n[f]); if (nv !== n[f]) { o[f] = nv; changed = true; } }
      return changed ? o : n;
    };
    switch (n.t) {
      case 'constant': case 'blended': case 'gradient': case 'blend_alpha': case 'blend_offset': case 'beardifier':
      case 'distance_to_point': case 'end_islands': case 'prepared': return n;
      case 'shift_a': case 'shift_b': case 'shift': return { t: n.t, noise: n.noise };  // Java returns a new instance
      case 'ref': { const v = resolveRef(n.id); const nv = R(v); return nv === v ? n : nv; }
      case 'noise': return upd(['sx', 'sy', 'sz']);
      case 'unary': case 'cache': case 'blend_density': case 'interpolated': case 'upscale': case 'clamp': case 'slice': return upd(['input']);
      case 'binary': return upd(['left', 'right']);
      case 'round': return upd(['input', 'multiple']);
      case 'pow': return upd(['base', 'exponent']);
      case 'lerp': return upd(['alpha', 'first', 'second']);
      case 'range_choice': return upd(['input', 'inR', 'outR']);
      case 'find_top_surface': return upd(['density', 'upper']);
      case 'interval_select': {
        const input = R(n.input); let ch = input !== n.input;
        const fns = n.fns.map(f => { const nf = R(f); if (nf !== f) ch = true; return nf; });
        return ch ? { t: n.t, input, thresholds: n.thresholds, fns } : n;
      }
      case 'spline': { const s = mapSpline(n.spline, c => R(c)); return s === n.spline ? n : { t: 'spline', spline: s }; }
      default: throw new Error('rewriteChildren: ' + n.t);
    }
  }

  // ---- optimizer rules
  const inline = n => (n.t === 'ref' ? resolveRef(n.id) : n);
  function ruleInlineCache(n) {
    n = inline(n);
    return n.t === 'cache' ? reuseOrPrepareCache(n) : rewriteChildren(n, ruleInlineCache);
  }
  function sliceRule(parentAxes) {
    const rule = n => {
      if (n.t === 'constant' || n.t === 'gradient') return n;
      const a = axes(n);
      if (parentAxes === a) return rewriteChildren(n, rule);
      let nf = rewriteChildren(n, sliceRule(a));
      const removed = parentAxes & ~a;
      let existing = 0;
      for (let f = nf; f.t === 'slice'; f = f.input) existing |= AXIS_BIT[f.axis];
      const filtered = removed & ~existing;
      if (filtered & AX) nf = { t: 'slice', axis: 'x', coord: 0, input: nf };
      if (filtered & AZ) nf = { t: 'slice', axis: 'z', coord: 0, input: nf };
      if (filtered & AY) nf = { t: 'slice', axis: 'y', coord: 0, input: nf };
      return nf;
    };
    return rule;
  }
  const slice7 = sliceRule(7);
  const optimize = n => slice7(ruleInlineCache(n));
  function reuseOrPrepareCache(cache) {
    const k = keyOf(cache.input);
    let p = preparedCaches.get(k);
    if (!p) {
      const id = nextCacheId++;
      const input = optimize(cache.input);
      p = { t: 'prepared', id, axes: axes(input), sampler: null };
      preparedCaches.set(k, p);
      p.sampler = new CachingSampler(id, compile(input));
    }
    return p;
  }

  // ---- compile
  const isConst = n => n.t === 'constant';
  // Every pointwise sampler is wrapped in a FusedSampler: its volume path runs the whole pointwise sub-tree (and the
  // interpolated leaves under it) as one generated loop; its point path is the original sampler's.
  function compile(n) { return fuse(compile0(n)); }
  function compile0(n) {
    const C = compile;
    switch (n.t) {
      case 'constant': return new ConstSampler(n.value);
      case 'prepared': return n.sampler;
      case 'ref': return C(resolveRef(n.id));
      case 'noise': {
        const nz = noise(n.noise);
        const zero = f => f.t === 'constant' && f.value === 0 && 1 / f.value > 0;
        if (zero(n.sx) && zero(n.sy) && zero(n.sz)) return new NoiseSampler(nz, n.xz, n.y);
        const sx = C(n.sx), sz = C(n.sz);
        if (zero(n.sy)) return new ShiftedXzSampler(sx, sz, nz, n.xz, n.y);
        return new ShiftedXyzSampler(sx, C(n.sy), sz, nz, n.xz, n.y);
      }
      case 'shift_a': return new ConstMulSampler(new NoiseSampler(noise(n.noise), 0.25, 0.0), 4);
      case 'shift': return new ConstMulSampler(new NoiseSampler(noise(n.noise), 0.25, 0.25), 4);
      case 'shift_b': return new ShiftBSampler(noise(n.noise));
      case 'blended': {
        const k = JSON.stringify(n.params);
        let set = blendedMemo.get(k);
        if (!set) blendedMemo.set(k, set = createBlendedFbmSet(n.params, createRandom('minecraft:terrain')));
        const choice = new ClampSampler(new ConstAddSampler(new NoiseSampler(set.main, set.mainXzMul, set.mainYMul), 0.5), 0, 1);
        return new LerpSampler(choice, new NoiseSampler(set.minLimit, set.xzMul, set.yMul), new NoiseSampler(set.maxLimit, set.xzMul, set.yMul));
      }
      case 'gradient': return new GradientSampler(n);
      case 'unary': return new UnarySampler(n.op, C(n.input));
      case 'binary': {
        const L = n.left, R = n.right, op = n.op;
        if (op === 'add') return isConst(L) ? new ConstAddSampler(C(R), L.value) : isConst(R) ? new ConstAddSampler(C(L), R.value) : new BinSampler('add', C(L), C(R));
        if (op === 'sub') return isConst(L) ? new ConstSubSampler(L.value, C(R)) : isConst(R) ? new ConstAddSampler(C(L), -R.value) : new BinSampler('sub', C(L), C(R));
        if (op === 'mul') return isConst(L) ? new ConstMulSampler(C(R), L.value) : isConst(R) ? new ConstMulSampler(C(L), R.value) : new BinSampler('mul', C(L), C(R));
        if (op === 'div') return isConst(L) ? new ConstDivSampler(L.value, C(R)) : isConst(R) ? new ConstMulSampler(C(L), fr(1 / R.value)) : new BinSampler('div', C(L), C(R));
        // min/max: the game drops a side whose range can't intersect (logs a warning); none do in vanilla data.
        if (op === 'min') return isConst(L) ? new ConstMinMaxSampler(C(R), L.value, false) : isConst(R) ? new ConstMinMaxSampler(C(L), R.value, false) : new BinSampler('min', C(L), C(R));
        if (op === 'max') return isConst(L) ? new ConstMinMaxSampler(C(R), L.value, true) : isConst(R) ? new ConstMinMaxSampler(C(L), R.value, true) : new BinSampler('max', C(L), C(R));
        throw new Error(op);
      }
      case 'round': {
        if (isConst(n.multiple) && n.multiple.value === 1) return new RoundSampler(n.op, C(n.input), null);
        return new RoundSampler(n.op, C(n.input), C(n.multiple));
      }
      case 'pow': {
        if (isConst(n.base) || !isConst(n.exponent)) return new PowSampler(C(n.base), C(n.exponent));
        const e = n.exponent.value, ae = Math.abs(e), base = C(n.base);
        let special;
        if (ae === 0.5) special = new UnarySampler('sqrt', base);
        else if (ae === 1) special = base;
        else if (ae === 2) special = new UnarySampler('square', base);
        else if (ae === 3) special = new UnarySampler('cube', base);
        else return new PowSampler(base, new ConstSampler(e));
        return e >= 0 ? special : new UnarySampler('reciprocal', special);
      }
      case 'lerp': return new LerpSampler(C(n.alpha), isConst(n.first) ? n.first.value : C(n.first), isConst(n.second) ? n.second.value : C(n.second));
      case 'clamp': return new ClampSampler(C(n.input), n.min, n.max);
      case 'range_choice': return new RangeChoiceSampler(C(n.input), n.min, n.max, isConst(n.inR) && isConst(n.outR) ? n.inR.value : C(n.inR), isConst(n.inR) && isConst(n.outR) ? n.outR.value : C(n.outR));
      case 'interval_select': return new IntervalSelectSampler(C(n.input), n.thresholds, n.fns.map(C));
      case 'cache': throw new Error('cache must be prepared before compiling');
      case 'blend_density': return new BlendDensitySampler(C(n.input));
      case 'blend_alpha': return new ContextBoundSampler('blendAlpha', new ConstSampler(1));
      case 'blend_offset': return new ContextBoundSampler('blendOffset', new ConstSampler(0));
      case 'beardifier': return new ContextBoundSampler('beardifier', new ConstSampler(0));
      case 'interpolated': return new InterpolatedSampler(C(n.input), n.cxz, n.cy);
      case 'upscale': return new UpscaleSampler(C(n.input), n.ax, n.ay, n.az);
      case 'slice': {
        const inner = n.input;
        if (inner.t === 'slice' && ((n.axis === 'x' && inner.axis === 'z') || (n.axis === 'z' && inner.axis === 'x'))) {
          const x = n.axis === 'x' ? n.coord : inner.coord, z = n.axis === 'x' ? inner.coord : n.coord;
          return new SliceXzSampler(C(inner.input), x, z);
        }
        const s = C(inner);
        return n.axis === 'x' ? new SliceXSampler(s, n.coord) : n.axis === 'y' ? new SliceYSampler(s, n.coord) : new SliceZSampler(s, n.coord);
      }
      case 'find_top_surface': return new SliceYSampler(new FindTopSurfaceSampler(C(n.density), C(n.upper), n.lower, n.cell), 0);
      case 'spline': return new SplineSampler(n.spline, compile);
      case 'distance_to_point': return new DistanceSampler(n.point, n.metric);
      case 'end_islands': return new EndIslandSampler(endIslandNoise());
      default: throw new Error('compile: ' + n.t);
    }
  }

  // getSampler(function): optimize + compile, memoized per function
  function getSampler(fn) {
    const node = typeof fn === 'string' ? { t: 'ref', id: normId(fn) } : fn.t ? fn : parse(fn);
    const k = keyOf(node);
    let s = samplerMemo.get(k);
    if (!s) { s = compile(optimize(node)); samplerMemo.set(k, s); }
    return s;
  }

  return { seed, posRandom, getSampler, parse, noise, createRandom, resolveRef, optimize };
}

// ------------------------------------------------------------------ samplers
class ConstSampler {
  constructor(v) { this.v = v; }
  sampleVolume(ctx, out) { out.fill(this.v); }
  sampleValue() { return this.v; }
}
class CachingSampler {
  constructor(id, input) { this.id = id; this.input = input; }
  sampleVolume(ctx, out, vol) { ctx.sampleVolumeCached(this.id, this.input, out, vol); }
  sampleValue(ctx, x, y, z) { return ctx.sampleValueCached(this.id, this.input, x, y, z); }
}
class ContextBoundSampler {
  constructor(key, fallback) { this.key = key; this.fallback = fallback; }
  sampleVolume(ctx, out, vol) { (ctx.fields[this.key] ?? this.fallback).sampleVolume(ctx, out, vol); }
  sampleValue(ctx, x, y, z) { return (ctx.fields[this.key] ?? this.fallback).sampleValue(ctx, x, y, z); }
}
class BlendDensitySampler {   // blending (old-chunk borders) is not ported: pass-through unless ctx.fields.blender is set
  constructor(input) { this.input = input; }
  sampleVolume(ctx, out, vol) {
    this.input.sampleVolume(ctx, out, vol);
    const b = ctx.fields.blender;
    if (b) { let i = 0; for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++, i++) out[i] = b.blendDensity(vol.minX + x * vol.stepX, vol.minY + y * vol.stepY, vol.minZ + z * vol.stepZ, out[i]); }
  }
  sampleValue(ctx, x, y, z) { const v = this.input.sampleValue(ctx, x, y, z); const b = ctx.fields.blender; return b ? b.blendDensity(x, y, z, v) : v; }
}

class NoiseSampler {
  constructor(noise, xz, y) { this.noise = noise; this.xz = xz; this.y = y; }
  sampleVolume(ctx, out, vol) { out.fill(0); this.noise.addToVolume(out, vol, this.xz, this.y, 1); }
  sampleValue(ctx, x, y, z) { return this.noise.get(x * this.xz, y * this.y, z * this.xz); }
}
class ShiftedXzSampler {
  constructor(sx, sz, noise, xz, y) { this.sx = sx; this.sz = sz; this.noise = noise; this.xz = xz; this.y = y; }
  sampleVolume(ctx, out, vol) {
    this.sx.sampleVolume(ctx, out, vol);
    const zb = ctx.acquire(vol.size);
    this.sz.sampleVolume(ctx, zb, vol);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) {
      const bz = (vol.minZ + z * vol.stepZ) * this.xz;
      for (let x = 0; x < vol.sizeX; x++) {
        const bx = (vol.minX + x * vol.stepX) * this.xz;
        for (let y = 0; y < vol.sizeY; y++, i++) out[i] = this.noise.get(bx + out[i], (vol.minY + y * vol.stepY) * this.y, bz + zb[i]);
      }
    }
    ctx.release(zb);
  }
  sampleValue(ctx, x, y, z) {
    const nx = x * this.xz + this.sx.sampleValue(ctx, x, y, z);
    const ny = y * this.y;
    const nz = z * this.xz + this.sz.sampleValue(ctx, x, y, z);
    return this.noise.get(nx, ny, nz);
  }
}
class ShiftedXyzSampler {
  constructor(sx, sy, sz, noise, xz, y) { this.sx = sx; this.sy = sy; this.sz = sz; this.noise = noise; this.xz = xz; this.y = y; }
  sampleVolume(ctx, out, vol) {
    this.sx.sampleVolume(ctx, out, vol);
    const yb = ctx.acquire(vol.size), zb = ctx.acquire(vol.size);
    this.sy.sampleVolume(ctx, yb, vol);
    this.sz.sampleVolume(ctx, zb, vol);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) {
      const bz = (vol.minZ + z * vol.stepZ) * this.xz;
      for (let x = 0; x < vol.sizeX; x++) {
        const bx = (vol.minX + x * vol.stepX) * this.xz;
        for (let y = 0; y < vol.sizeY; y++, i++) out[i] = this.noise.get(bx + out[i], (vol.minY + y * vol.stepY) * this.y + yb[i], bz + zb[i]);
      }
    }
    ctx.release(yb); ctx.release(zb);
  }
  sampleValue(ctx, x, y, z) {
    const nx = x * this.xz + this.sx.sampleValue(ctx, x, y, z);
    const ny = y * this.y + this.sy.sampleValue(ctx, x, y, z);
    const nz = z * this.xz + this.sz.sampleValue(ctx, x, y, z);
    return this.noise.get(nx, ny, nz);
  }
}
class ShiftBSampler {
  constructor(noise) { this.noise = noise; }
  sampleVolume(ctx, out, vol) {
    const tv = makeVolume(vol.sizeZ, vol.sizeX, 1, vol.minZ, vol.minX, 0, vol.stepZ, vol.stepX, 1);
    const tb = ctx.acquire(tv.size);
    tb.fill(0);
    this.noise.addToVolume(tb, tv, 0.25, 0.25, 4);
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) {
      const v = tb[idx(tv, z, x, 0)], o = idx(vol, x, 0, z);
      out.fill(v, o, o + vol.sizeY);
    }
    ctx.release(tb);
  }
  sampleValue(ctx, x, y, z) { return fr(this.noise.get(z * 0.25, x * 0.25, 0) * 4); }
}

class GradientSampler {
  constructor(n) {
    this.axis = n.axis; this.tiling = n.tiling; this.from = n.from; this.fromV = n.fromV;
    this.range = n.to - n.from;
    this.factor = fr(fr(n.toV - n.fromV) / this.range);
    this.min = Math.min(n.from, n.to); this.max = Math.max(n.from, n.to);
  }
  compute(c) {
    if (this.tiling === 'clamp_to_edge') {
      const rel = Math.min(Math.max(c, this.min), this.max) - this.from;
      return fr(this.fromV + fr(rel * this.factor));
    }
    const rel = c - this.from;
    if (this.tiling === 'repeat') return fr(this.fromV + fr(floorMod(rel, this.range) * this.factor));
    const tile = Math.floor(rel / this.range), local = rel - tile * this.range;
    return (tile & 1) === 0 ? fr(this.fromV + fr(local * this.factor)) : fr(this.fromV + fr((this.range - local) * this.factor));
  }
  sampleVolume(ctx, out, vol) {
    if (this.axis === 'x') {
      for (let x = 0; x < vol.sizeX; x++) { const v = this.compute(vol.minX + x * vol.stepX); for (let z = 0; z < vol.sizeZ; z++) { const o = idx(vol, x, 0, z); out.fill(v, o, o + vol.sizeY); } }
    } else if (this.axis === 'y') {
      for (let y = 0; y < vol.sizeY; y++) { const v = this.compute(vol.minY + y * vol.stepY); for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) out[idx(vol, x, y, z)] = v; }
    } else {
      for (let z = 0; z < vol.sizeZ; z++) { const v = this.compute(vol.minZ + z * vol.stepZ); const o = idx(vol, 0, 0, z); out.fill(v, o, o + vol.sizeX * vol.sizeY); }
    }
  }
  sampleValue(ctx, x, y, z) { return this.compute(this.axis === 'x' ? x : this.axis === 'y' ? y : z); }
}

function mthClamp(v, mn, mx) { return v < mn ? mn : Math.min(v, mx); }
const cube = v => fr(fr(v * v) * v);
const UNARY_FN = {
  abs: Math.abs,
  square: v => fr(v * v),
  cube,
  sqrt: v => fr(Math.sqrt(v)),
  half_negative: v => (v > 0 ? v : fr(v * 0.5)),
  quarter_negative: v => (v > 0 ? v : fr(v * 0.25)),
  reciprocal: v => fr(1 / v),
  negate: v => -v,
  squeeze: v => { const c = mthClamp(v, -1, 1); return fr(fr(c / 2) - fr(cube(c) / 24)); },
  log: v => fr(Math.log(v)),
  sign: Math.sign,
};
class UnarySampler {
  constructor(op, input) { this.op = op; this.f = UNARY_FN[op]; this.input = input; }
  sampleVolume(ctx, out, vol) { this.input.sampleVolume(ctx, out, vol); const f = this.f; for (let i = 0; i < out.length; i++) out[i] = f(out[i]); }
  sampleValue(ctx, x, y, z) { return this.f(this.input.sampleValue(ctx, x, y, z)); }
}
class ConstAddSampler {
  constructor(input, c) { this.input = input; this.c = c; }
  sampleVolume(ctx, out, vol) { this.input.sampleVolume(ctx, out, vol); const c = this.c; for (let i = 0; i < out.length; i++) out[i] += c; }
  sampleValue(ctx, x, y, z) { return fr(this.input.sampleValue(ctx, x, y, z) + this.c); }
}
class ConstSubSampler {
  constructor(c, input) { this.input = input; this.c = c; }
  sampleVolume(ctx, out, vol) { this.input.sampleVolume(ctx, out, vol); const c = this.c; for (let i = 0; i < out.length; i++) out[i] = c - out[i]; }
  sampleValue(ctx, x, y, z) { return fr(this.c - this.input.sampleValue(ctx, x, y, z)); }
}
class ConstMulSampler {
  constructor(input, c) { this.input = input; this.c = c; }
  sampleVolume(ctx, out, vol) { this.input.sampleVolume(ctx, out, vol); const c = this.c; for (let i = 0; i < out.length; i++) out[i] *= c; }
  sampleValue(ctx, x, y, z) { return fr(this.input.sampleValue(ctx, x, y, z) * this.c); }
}
class ConstDivSampler {
  constructor(c, input) { this.input = input; this.c = c; }
  sampleVolume(ctx, out, vol) { this.input.sampleVolume(ctx, out, vol); const c = this.c; for (let i = 0; i < out.length; i++) out[i] = c / out[i]; }
  sampleValue(ctx, x, y, z) { return fr(this.c / this.input.sampleValue(ctx, x, y, z)); }
}
class ConstMinMaxSampler {
  constructor(input, c, isMax) { this.input = input; this.c = c; this.isMax = isMax; }
  sampleVolume(ctx, out, vol) {
    this.input.sampleVolume(ctx, out, vol);
    const c = this.c;
    if (this.isMax) { for (let i = 0; i < out.length; i++) if (c > out[i]) out[i] = c; }
    else { for (let i = 0; i < out.length; i++) if (c < out[i]) out[i] = c; }
  }
  sampleValue(ctx, x, y, z) { const v = this.input.sampleValue(ctx, x, y, z); return this.isMax ? Math.max(v, this.c) : Math.min(v, this.c); }
}
class BinSampler {
  constructor(op, left, right) { this.op = op; this.left = left; this.right = right; }
  sampleVolume(ctx, out, vol) {
    this.left.sampleVolume(ctx, out, vol);
    const rb = ctx.acquire(vol.size);
    this.right.sampleVolume(ctx, rb, vol);
    const n = out.length;
    switch (this.op) {
      case 'add': for (let i = 0; i < n; i++) out[i] += rb[i]; break;
      case 'sub': for (let i = 0; i < n; i++) out[i] += -rb[i]; break;
      case 'mul': for (let i = 0; i < n; i++) out[i] *= rb[i]; break;
      case 'div': for (let i = 0; i < n; i++) out[i] /= rb[i]; break;
      case 'min': for (let i = 0; i < n; i++) if (rb[i] < out[i]) out[i] = rb[i]; break;
      case 'max': for (let i = 0; i < n; i++) if (rb[i] > out[i]) out[i] = rb[i]; break;
    }
    ctx.release(rb);
  }
  sampleValue(ctx, x, y, z) {
    const l = this.left.sampleValue(ctx, x, y, z);
    switch (this.op) {
      case 'add': return fr(l + this.right.sampleValue(ctx, x, y, z));
      case 'sub': return fr(l - this.right.sampleValue(ctx, x, y, z));
      case 'mul': return l === 0 ? 0 : fr(l * this.right.sampleValue(ctx, x, y, z));
      case 'div': return l === 0 ? 0 : fr(l / this.right.sampleValue(ctx, x, y, z));
      case 'min': return Math.min(l, this.right.sampleValue(ctx, x, y, z));
      case 'max': return Math.max(l, this.right.sampleValue(ctx, x, y, z));
    }
  }
}
function roundToInteger(v, op) {
  switch (op) {
    case 'floor': return fr(Math.floor(v));
    case 'ceil': return fr(Math.ceil(v));
    case 'round': return fr(Math.min(2147483647, Math.max(-2147483648, Math.floor(v + 0.5))));
    case 'truncate': return v > 0 ? fr(Math.floor(v)) : fr(Math.ceil(v));
  }
}
class RoundSampler {
  constructor(op, input, multiple) { this.op = op; this.input = input; this.multiple = multiple; }
  apply(v, m) { return m === 0 ? v : fr(roundToInteger(fr(v / m), this.op) * m); }
  sampleVolume(ctx, out, vol) {
    this.input.sampleVolume(ctx, out, vol);
    if (!this.multiple) { for (let i = 0; i < out.length; i++) out[i] = roundToInteger(out[i], this.op); return; }
    const mb = ctx.acquire(vol.size); this.multiple.sampleVolume(ctx, mb, vol);
    for (let i = 0; i < out.length; i++) out[i] = this.apply(out[i], mb[i]);
    ctx.release(mb);
  }
  sampleValue(ctx, x, y, z) {
    const v = this.input.sampleValue(ctx, x, y, z);
    return this.multiple ? this.apply(v, this.multiple.sampleValue(ctx, x, y, z)) : roundToInteger(v, this.op);
  }
}
class PowSampler {  // general form; the game special-cases constant exponents ±0.5/1/2/3 to sqrt/identity/square/cube (+reciprocal)
  constructor(base, exponent) { this.base = base; this.exponent = exponent; }
  sampleVolume(ctx, out, vol) {
    this.base.sampleVolume(ctx, out, vol);
    const eb = ctx.acquire(vol.size); this.exponent.sampleVolume(ctx, eb, vol);
    for (let i = 0; i < out.length; i++) out[i] = Math.pow(out[i], eb[i]);
    ctx.release(eb);
  }
  sampleValue(ctx, x, y, z) { return fr(Math.pow(this.base.sampleValue(ctx, x, y, z), this.exponent.sampleValue(ctx, x, y, z))); }
}
// EndIslandFunction (end_outer_islands): (getHeightValue(noise, blockX / 8, blockZ / 8) - 8) / 128, constant in y. Java int
// division (truncation) and float maths; height values memoised per 8×8 section.
class EndIslandSampler {
  constructor(noise) { this.noise = noise; this.memo = new Map(); this.island = new Map(); }
  isIsland(cx, cz) {   // islandNoise.get(chunkX, chunkZ) < -0.9F (memoised per chunk)
    const k = cx * 4294967296 + cz;
    let v = this.island.get(k);
    if (v === undefined) { if (this.island.size > 262144) this.island.clear(); v = this.noise.get2(cx, cz) < fr(-0.9); this.island.set(k, v); }
    return v;
  }
  height(sx, sz) {
    const k = sx * 4294967296 + sz;
    let v = this.memo.get(k);
    if (v !== undefined) return v;
    const cx = Math.trunc(sx / 2), cz = Math.trunc(sz / 2), subX = sx % 2, subZ = sz % 2;
    let doffs = -100.0;
    for (let xo = -12; xo <= 12; xo++) for (let zo = -12; zo <= 12; zo++) {
      const tx = cx + xo, tz = cz + zo;
      if (tx * tx + tz * tz > 4096 && this.isIsland(tx, tz)) {
        const size = fr(fr(fr(fr(Math.abs(tx)) * 3439.0) + fr(fr(Math.abs(tz)) * 147.0)) % 13.0) + 9.0;
        const xd = fr(subX - xo * 2), zd = fr(subZ - zo * 2);
        let nd = fr(100.0 - fr(fr(Math.sqrt(fr(fr(xd * xd) + fr(zd * zd)))) * fr(size)));
        nd = nd < -100.0 ? -100.0 : Math.min(nd, 80.0);
        doffs = Math.max(doffs, nd);
      }
    }
    if (this.memo.size > 262144) this.memo.clear();
    this.memo.set(k, doffs);
    return doffs;
  }
  sampleValue(ctx, x, y, z) { return fr(fr(this.height(Math.trunc(x / 8), Math.trunc(z / 8)) - 8.0) / 128.0); }
  sampleVolume(ctx, out, vol) {
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) {
      const v = this.sampleValue(ctx, vol.minX + x * vol.stepX, 0, vol.minZ + z * vol.stepZ), o = (x + z * vol.sizeX) * vol.sizeY;
      out.fill(v, o, o + vol.sizeY);
    }
  }
}
class DistanceSampler {
  constructor(p, metric) { this.p = p; this.metric = metric; }
  value(x, y, z) {
    const dx = fr(this.p[0] - x), dy = fr(this.p[1] - y), dz = fr(this.p[2] - z);
    switch (this.metric) {
      case 'euclidean': return fr(Math.sqrt(fr(fr(fr(dx * dx) + fr(dy * dy)) + fr(dz * dz))));
      case 'euclidean_squared': return fr(fr(fr(dx * dx) + fr(dy * dy)) + fr(dz * dz));
      case 'manhattan': return fr(fr(Math.abs(dx) + Math.abs(dy)) + Math.abs(dz));
      default: return Math.max(Math.max(Math.abs(dx), Math.abs(dy)), Math.abs(dz));
    }
  }
  sampleVolume(ctx, out, vol) { let i = 0; for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++) out[i++] = this.value(vol.minX + x * vol.stepX, vol.minY + y * vol.stepY, vol.minZ + z * vol.stepZ); }
  sampleValue(ctx, x, y, z) { return this.value(x, y, z); }
}
class LerpSampler {  // first/second may be constants (numbers) → ConstFirst/ConstSecond samplers
  constructor(alpha, first, second) { this.alpha = alpha; this.first = first; this.second = second; }
  sampleVolume(ctx, out, vol) {
    this.alpha.sampleVolume(ctx, out, vol);
    const F = this.first, S = this.second;
    const fb = typeof F === 'number' ? null : ctx.acquire(vol.size), sb = typeof S === 'number' ? null : ctx.acquire(vol.size);
    if (fb) F.sampleVolume(ctx, fb, vol);
    if (sb) S.sampleVolume(ctx, sb, vol);
    for (let i = 0; i < out.length; i++) {
      const a = out[i], f = fb ? fb[i] : F, s = sb ? sb[i] : S;
      out[i] = a === 0 ? f : a === 1 ? s : flerp(a, f, s);
    }
    if (fb) ctx.release(fb);
    if (sb) ctx.release(sb);
  }
  sampleValue(ctx, x, y, z) {
    const a = this.alpha.sampleValue(ctx, x, y, z), F = this.first, S = this.second;
    const f = () => (typeof F === 'number' ? F : F.sampleValue(ctx, x, y, z)), s = () => (typeof S === 'number' ? S : S.sampleValue(ctx, x, y, z));
    if (a === 0) return f();
    if (a === 1) return s();
    return flerp(a, f(), s());
  }
}
class ClampSampler {
  constructor(input, min, max) { this.input = input; this.min = min; this.max = max; }
  sampleVolume(ctx, out, vol) { this.input.sampleVolume(ctx, out, vol); const a = this.min, b = this.max; for (let i = 0; i < out.length; i++) out[i] = mthClamp(out[i], a, b); }
  sampleValue(ctx, x, y, z) { return mthClamp(this.input.sampleValue(ctx, x, y, z), this.min, this.max); }
}
class RangeChoiceSampler {  // inR/outR numbers → ConstSampler variant
  constructor(input, min, max, inR, outR) { this.input = input; this.min = min; this.max = max; this.inR = inR; this.outR = outR; }
  sampleVolume(ctx, out, vol) {
    const mn = this.min, mx = this.max;
    if (typeof this.inR === 'number') {
      this.input.sampleVolume(ctx, out, vol);
      const a = this.inR, b = this.outR;
      for (let i = 0; i < out.length; i++) { const v = out[i]; out[i] = v >= mn && v < mx ? a : b; }
      return;
    }
    this.inR.sampleVolume(ctx, out, vol);
    const ib = ctx.acquire(vol.size); this.input.sampleVolume(ctx, ib, vol);
    const ob = ctx.acquire(vol.size); this.outR.sampleVolume(ctx, ob, vol);
    for (let i = 0; i < out.length; i++) { const v = ib[i]; if (!(v >= mn) || !(v < mx)) out[i] = ob[i]; }
    ctx.release(ib); ctx.release(ob);
  }
  sampleValue(ctx, x, y, z) {
    const v = this.input.sampleValue(ctx, x, y, z), inside = v >= this.min && v < this.max;
    if (typeof this.inR === 'number') return inside ? this.inR : this.outR;
    return inside ? this.inR.sampleValue(ctx, x, y, z) : this.outR.sampleValue(ctx, x, y, z);
  }
}
class IntervalSelectSampler {
  constructor(input, thresholds, samplers) { this.input = input; this.t = Float32Array.from(thresholds); this.s = samplers; }
  select(v) { for (let i = 0; i < this.t.length; i++) if (v < this.t[i]) return i; return this.s.length - 1; }
  sampleVolume(ctx, out, vol) {
    this.input.sampleVolume(ctx, out, vol);
    if (this.t.length === 1) {   // SingleThresholdSampler
      const lo = ctx.acquire(vol.size), hi = ctx.acquire(vol.size), th = this.t[0];
      this.s[0].sampleVolume(ctx, lo, vol); this.s[this.s.length - 1].sampleVolume(ctx, hi, vol);
      for (let i = 0; i < out.length; i++) out[i] = out[i] < th ? lo[i] : hi[i];
      ctx.release(lo); ctx.release(hi);
      return;
    }
    const bufs = this.s.map(s => { const b = ctx.acquire(vol.size); s.sampleVolume(ctx, b, vol); return b; });
    for (let i = 0; i < out.length; i++) out[i] = bufs[this.select(out[i])][i];
    bufs.forEach(b => ctx.release(b));
  }
  sampleValue(ctx, x, y, z) {
    const v = this.input.sampleValue(ctx, x, y, z);
    if (this.t.length === 1) return (v < this.t[0] ? this.s[0] : this.s[this.s.length - 1]).sampleValue(ctx, x, y, z);
    return this.s[this.select(v)].sampleValue(ctx, x, y, z);
  }
}

class InterpolatedSampler {
  constructor(input, cxz, cy) { this.input = input; this.cxz = cxz; this.cy = cy; this.ixz = fr(1 / cxz); this.iy = fr(1 / cy); }
  sampleVolume(ctx, out, vol) {
    const cxz = this.cxz, cy = this.cy;
    if (ctx.cornerGrid && (vol.sizeX === 1 || vol.stepX % cxz === 0) && (vol.sizeY === 1 || vol.stepY % cy === 0) && (vol.sizeZ === 1 || vol.stepZ % cxz === 0)
      && floorMod(vol.minX, cxz) === 0 && floorMod(vol.minY, cy) === 0 && floorMod(vol.minZ, cxz) === 0) { this.input.sampleVolume(ctx, out, vol); return; }
    if ((vol.stepX === cxz || vol.sizeX === 1) && (vol.stepY === cy || vol.sizeY === 1) && (vol.stepZ === cxz || vol.sizeZ === 1)
      && floorMod(vol.minX, cxz) === 0 && floorMod(vol.minY, cy) === 0 && floorMod(vol.minZ, cxz) === 0) {
      this.input.sampleVolume(ctx, out, vol);
    } else if (vol.stepX === 1 && vol.stepY === 1 && vol.stepZ === 1) {
      this.sampleWithBlockStep(ctx, out, vol);
    } else {
      const bv = makeVolume(vol.sizeX * vol.stepX, vol.sizeY * vol.stepY, vol.sizeZ * vol.stepZ, vol.minX, vol.minY, vol.minZ);
      const bb = ctx.acquire(bv.size);
      this.sampleWithBlockStep(ctx, bb, bv);
      for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++)
        out[idx(vol, x, y, z)] = bb[idx(bv, x * vol.stepX, y * vol.stepY, z * vol.stepZ)];
      ctx.release(bb);
    }
  }
  sampleWithBlockStep(ctx, out, vol) {
    const cxz = this.cxz, cy = this.cy;
    const maxX = vol.minX + vol.sizeX - 1, maxY = vol.minY + vol.sizeY - 1, maxZ = vol.minZ + vol.sizeZ - 1;
    const minCX = floorDiv(vol.minX, cxz), minCY = floorDiv(vol.minY, cy), minCZ = floorDiv(vol.minZ, cxz);
    const cntX = floorDiv(maxX, cxz) - minCX + 1, cntY = floorDiv(maxY, cy) - minCY + 1, cntZ = floorDiv(maxZ, cxz) - minCZ + 1;
    const cv = makeVolume(floorMod(maxX, cxz) === 0 ? cntX : cntX + 1, floorMod(maxY, cy) === 0 ? cntY : cntY + 1, floorMod(maxZ, cxz) === 0 ? cntZ : cntZ + 1,
      minCX * cxz, minCY * cy, minCZ * cxz, cxz, cy, cxz);
    const cb = ctx.acquire(cv.size);
    this.input.sampleVolume(ctx, cb, cv);
    for (let cz = 0; cz < cntZ; cz++) {
      const ncz = Math.min(cz + 1, cv.sizeZ - 1);
      for (let cx = 0; cx < cntX; cx++) {
        const ncx = Math.min(cx + 1, cv.sizeX - 1);
        let v000 = cb[idx(cv, cx, 0, cz)], v100 = cb[idx(cv, ncx, 0, cz)], v001 = cb[idx(cv, cx, 0, ncz)], v101 = cb[idx(cv, ncx, 0, ncz)];
        for (let cyi = 0; cyi < cntY; cyi++) {
          const ncy = Math.min(cyi + 1, cv.sizeY - 1);
          const v010 = cb[idx(cv, cx, ncy, cz)], v110 = cb[idx(cv, ncx, ncy, cz)], v011 = cb[idx(cv, cx, ncy, ncz)], v111 = cb[idx(cv, ncx, ncy, ncz)];
          this.fillCell(out, vol, cv.minX + cx * cxz, cv.minY + cyi * cy, cv.minZ + cz * cxz, v000, v100, v010, v110, v001, v101, v011, v111);
          v000 = v010; v100 = v110; v001 = v011; v101 = v111;
        }
      }
    }
    ctx.release(cb);
  }
  fillCell(out, vol, bx, by, bz, v000, v100, v010, v110, v001, v101, v011, v111) {
    const ox = bx - vol.minX, oy = by - vol.minY, oz = bz - vol.minZ;
    const x0 = Math.max(0, -ox), y0 = Math.max(0, -oy), z0 = Math.max(0, -oz);
    const x1 = Math.min(this.cxz, vol.sizeX - ox) - 1, y1 = Math.min(this.cy, vol.sizeY - oy) - 1, z1 = Math.min(this.cxz, vol.sizeZ - oz) - 1;
    const ixz = this.ixz, iy = this.iy;
    for (let z = z0; z <= z1; z++) {
      const az = fr(z * ixz);
      const v00 = flerp(az, v000, v001), v01 = flerp(az, v010, v011), v10 = flerp(az, v100, v101), v11 = flerp(az, v110, v111);
      for (let x = x0; x <= x1; x++) {
        const ax = fr(x * ixz);
        const a = flerp(ax, v00, v10), b = flerp(ax, v01, v11);
        const step = fr(fr(b - a) * iy);
        let value = fr(a + fr(step * y0));
        let o = idx(vol, ox + x, oy + y0, oz + z);
        for (let y = y0; y <= y1; y++) { out[o++] = value; value = fr(value + step); }
      }
    }
  }
  sampleValue(ctx, x, y, z) {
    const cxz = this.cxz, cy = this.cy;
    const xi = floorMod(x, cxz), yi = floorMod(y, cy), zi = floorMod(z, cxz);
    if (xi === 0 && yi === 0 && zi === 0) return this.input.sampleValue(ctx, x, y, z);
    const v = makeVolume(2, 2, 2, x - xi, y - yi, z - zi, cxz, cy, cxz);
    const b = ctx.acquire(8);
    this.input.sampleVolume(ctx, b, v);
    const r = flerp3(fr(xi / cxz), fr(yi / cy), fr(zi / cxz), b[0], b[2], b[1], b[3], b[4], b[6], b[5], b[7]);
    ctx.release(b);
    return r;
  }
}

// ---- 26.4 `upscale` (UpscaleFunction + Upscaler / PolymorphicUpscaler): sample the input on a coarser grid per axis
// (cell_size) and fill the blocks between with nearest / linear / cosine / cubic / cubic-B-spline weights. Volumes
// are planned per axis like UpscaleFunction.Axis.planUpsample: aligned axes pass through, the others sample their
// cell grid (plus the samples before/after a cell that the mode needs), then cells are filled x → z → y in float
// (linear y and the z-linear-with-nearest-y case accumulate `v0 + step * i` with step = (v1 - v0) * (1 / cell)).
// The point path samples one cell's samples as a volume and weights them x → z → y with the coefficient tables.
const UPSCALE_MODES = {   // [samplesBefore, samplesAfter, exactValueOnVertex]
  nearest_neighbor: [0, 0, true], interpolate_linear: [0, 1, true], interpolate_cosine: [0, 1, true],
  interpolate_cubic: [1, 2, true], b_spline_cubic: [1, 2, false],
};
const sq = a => fr(a * a);   // Mth.square; Mth.cube = cube (above)
function upscaleCoefficients(mode, a) {   // Upscaler.Coefficients.compute(mode, alpha)
  switch (mode) {
    case 'nearest_neighbor': return [1];
    case 'interpolate_linear': return [fr(1 - a), a];
    case 'interpolate_cosine': { const s = fr(fr(-fr(mcos(fr(fr(Math.PI) * a)) - 1)) / 2); return [fr(1 - s), s]; }
    case 'interpolate_cubic': return [
      fr(fr(fr(fr(-0.5) * cube(a)) + sq(a)) - fr(fr(0.5) * a)),
      fr(fr(fr(fr(1.5) * cube(a)) - fr(fr(2.5) * sq(a))) + 1),
      fr(fr(fr(fr(-1.5) * cube(a)) + fr(2 * sq(a))) + fr(fr(0.5) * a)),
      fr(fr(fr(0.5) * cube(a)) - fr(fr(0.5) * sq(a))),
    ];
    case 'b_spline_cubic': return [
      fr(cube(fr(1 - a)) / 6),
      fr(fr(fr(fr(3 * cube(a)) - fr(6 * sq(a))) + 4) / 6),
      fr(fr(fr(fr(fr(-3 * cube(a)) + fr(3 * sq(a))) + fr(3 * a)) + 1) / 6),
      fr(cube(a) / 6),
    ];
    default: throw new Error('upscale mode ' + mode);
  }
}
const coeffTable = (cell, mode) => Array.from({ length: cell }, (_, i) => upscaleCoefficients(mode, fr(fr(i) / cell)));
// Coefficients.multiply: c1*s[i] + c2*s[i+stride] (+ …), each product and sum rounded to float
function cmul(c, s, i, stride) {
  if (c.length === 1) return s[i];
  let v = fr(c[0] * s[i]);
  for (let k = 1; k < c.length; k++) v = fr(v + fr(c[k] * s[i + k * stride]));
  return v;
}
const isMultipleOf = (a, b) => a % b === 0;
// UpscaleFunction.Axis.planUpsample → null (not plannable) | {mode, aligned, count, min, step, cells, minOut, cell}
function planAxis(ax, outMin, outSize, outStep) {
  const [before, after, exact] = UPSCALE_MODES[ax.mode], cell = ax.cell;
  if (outSize === 1) outStep = cell;
  const outMax = outMin + (outSize - 1) * outStep;
  const minAligned = isMultipleOf(outMin, cell), maxAligned = isMultipleOf(outMax, cell);
  if (isMultipleOf(outStep, cell) && minAligned && exact)
    return { mode: 'nearest_neighbor', aligned: true, count: outSize, min: outMin, step: outStep, cells: outSize, minOut: 0, cell: 1 };
  if (!isMultipleOf(cell, outStep)) return null;
  const minCell = floorDiv(outMin, cell), maxCell = floorDiv(outMax, cell);
  const minSample = minCell - before, maxSample = maxCell + Math.max(after - (exact && maxAligned ? 1 : 0), 0);
  const rel = minCell * cell - outMin;
  let minOut, cellOut;
  if (outStep !== 1 && outSize !== 1) {
    if (!isMultipleOf(rel, outStep)) return null;
    minOut = Math.trunc(rel / outStep); cellOut = Math.trunc(cell / outStep);
  } else { minOut = rel; cellOut = cell; }
  return { mode: ax.mode, aligned: false, count: maxSample - minSample + 1, min: minSample * cell, step: cell, cells: maxCell - minCell + 1, minOut, cell: cellOut };
}
const upscalerCache = new Map();
// PolymorphicUpscaler for (modes, cell sizes)
function getUpscaler(mx, my, mz, cx, cy, cz) {
  const k = mx + ',' + my + ',' + mz + ',' + cx + ',' + cy + ',' + cz;
  let u = upscalerCache.get(k);
  if (!u) {
    const nx = UPSCALE_MODES[mx][0] + 1 + UPSCALE_MODES[mx][1], ny = UPSCALE_MODES[my][0] + 1 + UPSCALE_MODES[my][1], nz = UPSCALE_MODES[mz][0] + 1 + UPSCALE_MODES[mz][1];
    u = { mx, my, mz, nx, ny, nz, sY: 1, sZ: ny, sX: nz * ny, cx, cy, cz, cyInv: fr(1 / cy), czInv: fr(1 / cz),
      tx: coeffTable(cx, mx), ty: coeffTable(cy, my), tz: coeffTable(cz, mz) };
    // linear on all three axes (every 26.4 overworld upscale): the cell fill below, unrolled (same operations, same order)
    if (mx === 'interpolate_linear' && my === 'interpolate_linear' && mz === 'interpolate_linear') {
      u.lin = true;
      u.tx0 = Float64Array.from(u.tx, c => c[0]); u.tx1 = Float64Array.from(u.tx, c => c[1]);
      u.tz0 = Float64Array.from(u.tz, c => c[0]); u.tz1 = Float64Array.from(u.tz, c => c[1]);
    }
    upscalerCache.set(k, u);
  }
  return u;
}
// PolymorphicUpscaler.doUpscale into `out` (our volume layout) from the cell buffer
function doUpscale(u, px, py, pz, out, vol, cb, cv) {
  const samples = new Float32Array(u.nx * u.ny * u.nz), scX = new Float32Array(u.sX), scZ = new Float32Array(u.sZ);
  for (let cz = 0; cz < pz.cells; cz++) {
    const oz = pz.minOut + cz * u.cz;
    for (let cx = 0; cx < px.cells; cx++) {
      const ox = px.minOut + cx * u.cx;
      for (let sx = 0; sx < u.nx; sx++) {
        const X = Math.min(cx + sx, cv.sizeX - 1);
        for (let sz = 0; sz < u.nz; sz++) {
          const Z = Math.min(cz + sz, cv.sizeZ - 1);
          for (let sy = 0; sy < u.ny; sy++) samples[sx * u.sX + sy + sz * u.sZ] = cb[idx(cv, X, Math.min(sy, cv.sizeY - 1), Z)];
        }
      }
      if (u.lin) upscaleFillCellLinear(u, out, vol, ox, py.minOut, oz, samples); else upscaleFillCell(u, out, vol, ox, py.minOut, oz, samples, scX, scZ);
      for (let cy = 1; cy < py.cells; cy++) {
        const oy = py.minOut + cy * u.cy, last = u.ny - 1, Y = Math.min(cy + last, cv.sizeY - 1);
        for (let sx = 0; sx < u.nx; sx++) {
          const X = Math.min(cx + sx, cv.sizeX - 1);
          for (let sz = 0; sz < u.nz; sz++) {
            const Z = Math.min(cz + sz, cv.sizeZ - 1), col = sx * u.sX + sz * u.sZ;
            for (let sy = 1; sy < u.ny; sy++) samples[col + sy - 1] = samples[col + sy];
            samples[col + last] = cb[idx(cv, X, Y, Z)];
          }
        }
        if (u.lin) upscaleFillCellLinear(u, out, vol, ox, oy, oz, samples); else upscaleFillCell(u, out, vol, ox, oy, oz, samples, scX, scZ);
      }
    }
  }
}
// upscaleFillCell for linear x, y and z (2 x 2 x 2 samples at sx * 4 + sz * 2 + sy): the same float operations in the same order
// (cmul → fr(fr(c0 * a) + fr(c1 * b)); y: fr(v0 + fr(step * y))), with the samples and coefficients in locals
function upscaleFillCellLinear(u, out, vol, ox, oy, oz, s) {
  const x0 = u.cx === 1 ? 0 : Math.max(0, -ox), y0 = u.cy === 1 ? 0 : Math.max(0, -oy), z0 = u.cz === 1 ? 0 : Math.max(0, -oz);
  const x1 = u.cx === 1 ? 0 : Math.min(u.cx, vol.sizeX - ox) - 1, y1 = u.cy === 1 ? 0 : Math.min(u.cy, vol.sizeY - oy) - 1, z1 = u.cz === 1 ? 0 : Math.min(u.cz, vol.sizeZ - oz) - 1;
  const strideX = vol.sizeY, strideZ = vol.sizeX * vol.sizeY, cyInv = u.cyInv, tx0 = u.tx0, tx1 = u.tx1, tz0 = u.tz0, tz1 = u.tz1;
  const s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3], s4 = s[4], s5 = s[5], s6 = s[6], s7 = s[7];
  let o = idx(vol, ox + x0, oy + y0, oz + z0);
  for (let x = x0; x <= x1; x++) {
    const a = tx0[x], b = tx1[x];
    const e0 = fr(fr(a * s0) + fr(b * s4)), e1 = fr(fr(a * s1) + fr(b * s5)), e2 = fr(fr(a * s2) + fr(b * s6)), e3 = fr(fr(a * s3) + fr(b * s7));
    let oo = o;
    for (let z = z0; z <= z1; z++) {
      const c = tz0[z], d = tz1[z];
      const v0 = fr(fr(c * e0) + fr(d * e2)), v1 = fr(fr(c * e1) + fr(d * e3)), step = fr(fr(v1 - v0) * cyInv);
      let p = oo;
      for (let y = y0; y <= y1; y++) out[p++] = fr(v0 + fr(step * y));
      oo += strideZ;
    }
    o += strideX;
  }
}
function upscaleFillCell(u, out, vol, ox, oy, oz, samples, scX, scZ) {
  const x0 = u.cx === 1 ? 0 : Math.max(0, -ox), y0 = u.cy === 1 ? 0 : Math.max(0, -oy), z0 = u.cz === 1 ? 0 : Math.max(0, -oz);
  const x1 = u.cx === 1 ? 0 : Math.min(u.cx, vol.sizeX - ox) - 1, y1 = u.cy === 1 ? 0 : Math.min(u.cy, vol.sizeY - oy) - 1, z1 = u.cz === 1 ? 0 : Math.min(u.cz, vol.sizeZ - oz) - 1;
  const strideX = vol.sizeY, strideZ = vol.sizeX * vol.sizeY;
  let o = idx(vol, ox + x0, oy + y0, oz + z0);
  for (let x = x0; x <= x1; x++) {
    const c = u.tx[x];
    for (let i = 0; i < u.sX; i++) scX[i] = cmul(c, samples, i, u.sX);
    // fillCellZy
    let oo = o;
    if (u.mz === 'interpolate_linear' && u.my === 'nearest_neighbor') {
      const v0 = scX[0], step = fr(fr(scX[1] - v0) * u.czInv);
      for (let z = z0; z <= z1; z++) { scZ[0] = fr(v0 + fr(step * z)); upscaleFillY(u, out, scZ, y0, y1, oo); oo += strideZ; }
    } else {
      for (let z = z0; z <= z1; z++) {
        const cz = u.tz[z];
        for (let i = 0; i < u.sZ; i++) scZ[i] = cmul(cz, scX, i, u.sZ);
        upscaleFillY(u, out, scZ, y0, y1, oo); oo += strideZ;
      }
    }
    o += strideX;
  }
}
function upscaleFillY(u, out, s, y0, y1, o) {
  if (u.my === 'nearest_neighbor') { const v = s[0]; for (let y = y0; y <= y1; y++) out[o++] = v; }
  else if (u.my === 'interpolate_linear') {
    const v0 = s[0], step = fr(fr(s[u.sY] - v0) * u.cyInv);
    for (let y = y0; y <= y1; y++) out[o++] = fr(v0 + fr(step * y));
  } else for (let y = y0; y <= y1; y++) out[o++] = cmul(u.ty[y], s, 0, u.sY);
}
class UpscaleSampler {
  constructor(input, ax, ay, az) {
    this.input = input; this.ax = ax; this.ay = ay; this.az = az;
    this.nearest = ax.mode === 'nearest_neighbor' && ay.mode === 'nearest_neighbor' && az.mode === 'nearest_neighbor';
    this.value = getUpscaler(ax.mode, ay.mode, az.mode, ax.cell, ay.cell, az.cell);
  }
  sampleVolume(ctx, out, vol) {
    const { ax, ay, az } = this;
    // LOD previews: a volume on the cell grid reads the input directly (same values as the game's cell samples)
    if (ctx.cornerGrid && (vol.sizeX === 1 || vol.stepX % ax.cell === 0) && (vol.sizeY === 1 || vol.stepY % ay.cell === 0) && (vol.sizeZ === 1 || vol.stepZ % az.cell === 0)
      && floorMod(vol.minX, ax.cell) === 0 && floorMod(vol.minY, ay.cell) === 0 && floorMod(vol.minZ, az.cell) === 0) { this.input.sampleVolume(ctx, out, vol); return; }
    if (this.nearest) { this.sampleNearest(ctx, out, vol); return; }
    const px = planAxis(ax, vol.minX, vol.sizeX, vol.stepX), py = planAxis(ay, vol.minY, vol.sizeY, vol.stepY), pz = planAxis(az, vol.minZ, vol.sizeZ, vol.stepZ);
    if (px && py && pz) { this.sampleAndUpscale(ctx, out, vol, px, py, pz); return; }
    // fallback: every block, then pick the volume's points
    const bv = makeVolume((vol.sizeX - 1) * vol.stepX + 1, (vol.sizeY - 1) * vol.stepY + 1, (vol.sizeZ - 1) * vol.stepZ + 1, vol.minX, vol.minY, vol.minZ);
    const bb = ctx.acquire(bv.size);
    this.sampleAndUpscale(ctx, bb, bv, planAxis(ax, bv.minX, bv.sizeX, 1), planAxis(ay, bv.minY, bv.sizeY, 1), planAxis(az, bv.minZ, bv.sizeZ, 1));
    for (let x = 0; x < vol.sizeX; x++) for (let z = 0; z < vol.sizeZ; z++) for (let y = 0; y < vol.sizeY; y++)
      out[idx(vol, x, y, z)] = bb[idx(bv, x * vol.stepX, y * vol.stepY, z * vol.stepZ)];
    ctx.release(bb);
  }
  sampleAndUpscale(ctx, out, vol, px, py, pz) {
    if (px.aligned && py.aligned && pz.aligned) { this.input.sampleVolume(ctx, out, vol); return; }
    const cv = makeVolume(px.count, py.count, pz.count, px.min, py.min, pz.min, px.step, py.step, pz.step);
    const cb = ctx.acquire(cv.size);
    this.input.sampleVolume(ctx, cb, cv);
    doUpscale(getUpscaler(px.mode, py.mode, pz.mode, px.cell, py.cell, pz.cell), px, py, pz, out, vol, cb, cv);
    ctx.release(cb);
  }
  // NearestNeighborSampler
  sampleNearest(ctx, out, vol) {
    const cx = this.ax.cell, cy = this.ay.cell, cz = this.az.cell;
    if ((vol.sizeX === 1 || isMultipleOf(vol.stepX, cx)) && (vol.sizeY === 1 || isMultipleOf(vol.stepY, cy)) && (vol.sizeZ === 1 || isMultipleOf(vol.stepZ, cz))
      && floorMod(vol.minX, cx) === 0 && floorMod(vol.minY, cy) === 0 && floorMod(vol.minZ, cz) === 0) { this.input.sampleVolume(ctx, out, vol); return; }
    const mx = floorDiv(vol.minX, cx), my = floorDiv(vol.minY, cy), mz = floorDiv(vol.minZ, cz);
    const cv = makeVolume(floorDiv(vol.minX + (vol.sizeX - 1) * vol.stepX, cx) - mx + 1, floorDiv(vol.minY + (vol.sizeY - 1) * vol.stepY, cy) - my + 1,
      floorDiv(vol.minZ + (vol.sizeZ - 1) * vol.stepZ, cz) - mz + 1, mx * cx, my * cy, mz * cz, cx, cy, cz);
    const cb = ctx.acquire(cv.size);
    this.input.sampleVolume(ctx, cb, cv);
    for (let x = 0; x < vol.sizeX; x++) {
      const X = floorDiv(vol.minX + x * vol.stepX, cx) - mx;
      for (let z = 0; z < vol.sizeZ; z++) {
        const Z = floorDiv(vol.minZ + z * vol.stepZ, cz) - mz;
        for (let y = 0; y < vol.sizeY; y++) out[idx(vol, x, y, z)] = cb[idx(cv, X, floorDiv(vol.minY + y * vol.stepY, cy) - my, Z)];
      }
    }
    ctx.release(cb);
  }
  sampleValue(ctx, x, y, z) {
    const { ax, ay, az } = this;
    if (this.nearest) return this.input.sampleValue(ctx, floorDiv(x, ax.cell) * ax.cell, floorDiv(y, ay.cell) * ay.cell, floorDiv(z, az.cell) * az.cell);
    const xi = floorMod(x, ax.cell), yi = floorMod(y, ay.cell), zi = floorMod(z, az.cell);
    const mX = UPSCALE_MODES[ax.mode], mY = UPSCALE_MODES[ay.mode], mZ = UPSCALE_MODES[az.mode];
    if (xi === 0 && mX[2] && yi === 0 && mY[2] && zi === 0 && mZ[2]) return this.input.sampleValue(ctx, x, y, z);
    const u = this.value;
    const v = makeVolume(u.nx, u.ny, u.nz, x - xi - mX[0] * ax.cell, y - yi - mY[0] * ay.cell, z - zi - mZ[0] * az.cell, ax.cell, ay.cell, az.cell);
    const b = ctx.acquire(v.size);
    this.input.sampleVolume(ctx, b, v);
    // Upscaler.upscaleValue over the samples in the game's buffer order (x, then z, then y innermost)
    const s = new Float32Array(v.size);
    for (let X = 0; X < u.nx; X++) for (let Z = 0; Z < u.nz; Z++) for (let Y = 0; Y < u.ny; Y++) s[X * u.sX + Z * u.sZ + Y] = b[idx(v, X, Y, Z)];
    ctx.release(b);
    const sxv = new Float32Array(u.sX), szv = new Float32Array(u.sZ);
    for (let i = 0; i < u.sX; i++) sxv[i] = cmul(u.tx[xi], s, i, u.sX);
    for (let i = 0; i < u.sZ; i++) szv[i] = cmul(u.tz[zi], sxv, i, u.sZ);
    return cmul(u.ty[yi], szv, 0, u.sY);
  }
}

class SliceXSampler {
  constructor(input, x) { this.input = input; this.x = x; }
  sampleVolume(ctx, out, vol) {
    if (vol.sizeX === 1 && vol.minX === this.x) { this.input.sampleVolume(ctx, out, vol); return; }
    const iv = makeVolume(1, vol.sizeY, vol.sizeZ, this.x, vol.minY, vol.minZ, vol.stepX, vol.stepY, vol.stepZ);
    const ib = ctx.acquire(iv.size); this.input.sampleVolume(ctx, ib, iv);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++) out[i++] = ib[idx(iv, 0, y, z)];
    ctx.release(ib);
  }
  sampleValue(ctx, x, y, z) { return this.input.sampleValue(ctx, this.x, y, z); }
}
class SliceZSampler {
  constructor(input, z) { this.input = input; this.z = z; }
  sampleVolume(ctx, out, vol) {
    if (vol.sizeZ === 1 && vol.minZ === this.z) { this.input.sampleVolume(ctx, out, vol); return; }
    const iv = makeVolume(vol.sizeX, vol.sizeY, 1, vol.minX, vol.minY, this.z, vol.stepX, vol.stepY, vol.stepZ);
    const ib = ctx.acquire(iv.size); this.input.sampleVolume(ctx, ib, iv);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) for (let y = 0; y < vol.sizeY; y++) out[i++] = ib[idx(iv, x, y, 0)];
    ctx.release(ib);
  }
  sampleValue(ctx, x, y, z) { return this.input.sampleValue(ctx, x, y, this.z); }
}
class SliceXzSampler {
  constructor(input, x, z) { this.input = input; this.x = x; this.z = z; }
  sampleVolume(ctx, out, vol) {
    if (vol.sizeX === 1 && vol.sizeZ === 1 && vol.minX === this.x && vol.minZ === this.z) { this.input.sampleVolume(ctx, out, vol); return; }
    const iv = makeVolume(1, vol.sizeY, 1, this.x, vol.minY, this.z, vol.stepX, vol.stepY, vol.stepZ);
    const ib = ctx.acquire(iv.size); this.input.sampleVolume(ctx, ib, iv);
    const sy = vol.sizeY, cols = vol.sizeX * vol.sizeZ;
    for (let c = 0; c < cols; c++) out.set(ib.length === sy ? ib : ib.subarray(0, sy), c * sy);
    ctx.release(ib);
  }
  sampleValue(ctx, x, y, z) { return this.input.sampleValue(ctx, this.x, y, this.z); }
}
class SliceYSampler {
  constructor(input, y) { this.input = input; this.y = y; }
  sampleVolume(ctx, out, vol) {
    if (vol.sizeY === 1 && vol.minY === this.y) { this.input.sampleVolume(ctx, out, vol); return; }
    const iv = makeVolume(vol.sizeX, 1, vol.sizeZ, vol.minX, this.y, vol.minZ, vol.stepX, vol.stepY, vol.stepZ);
    const ib = ctx.acquire(iv.size); this.input.sampleVolume(ctx, ib, iv);
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) { const o = idx(vol, x, 0, z); out.fill(ib[x + z * vol.sizeX], o, o + vol.sizeY); }
    ctx.release(ib);
  }
  sampleValue(ctx, x, y, z) { return this.input.sampleValue(ctx, x, this.y, z); }
}

class FindTopSurfaceSampler {
  constructor(density, upper, lower, cell) { this.density = density; this.upper = upper; this.lower = lower; this.cell = cell; }
  find(ctx, x, z, upper) {
    const top = Math.floor(fr(upper / this.cell)) * this.cell;
    if (top <= this.lower) return this.lower;
    for (let y = top; y >= this.lower; y -= this.cell) if (this.density.sampleValue(ctx, x, y, z) > 0) return y;
    return this.lower;
  }
  sampleVolume(ctx, out, vol) {
    if (vol.sizeY !== 1) throw new Error('find_top_surface: sizeY must be 1');
    this.upper.sampleVolume(ctx, out, vol);
    let i = 0;
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++, i++) out[i] = this.find(ctx, vol.minX + x * vol.stepX, vol.minZ + z * vol.stepZ, out[i]);
  }
  sampleValue(ctx, x, y, z) { return this.find(ctx, x, z, this.upper.sampleValue(ctx, x, y, z)); }
}

// Cubic spline (util/CubicSpline), float arithmetic.
class SplineSampler {
  constructor(spline, compile) {
    const coords = new Map();   // structural key → {index, sampler}
    const conv = s => {
      if (s.k !== undefined) return s;
      const k = keyOf(s.coord);
      let c = coords.get(k);
      if (!c) { c = { index: coords.size, sampler: compile(s.coord) }; coords.set(k, c); }
      return { ci: c.index, locations: s.locations, values: s.values.map(conv), derivatives: s.derivatives };
    };
    this.root = conv(spline);
    this.samplers = [...coords.values()].sort((a, b) => a.index - b.index).map(c => c.sampler);
    this.n = this.samplers.length;
  }
  // input: function(ci) → coordinate value
  static sample(s, input) {
    if (s.k !== undefined) return s.k;
    const loc = s.locations, x = input(s.ci), last = loc.length - 1;
    // Mth.binarySearch(0, n, i -> x < loc[i]) - 1
    let from = 0, len = loc.length;
    while (len > 0) { const half = len >> 1, mid = from + half; if (x < loc[mid]) len = half; else { from = mid + 1; len -= half + 1; } }
    const start = from - 1;
    if (start < 0) return linearExtend(x, loc, SplineSampler.sample(s.values[0], input), s.derivatives, 0);
    if (start === last) return linearExtend(x, loc, SplineSampler.sample(s.values[last], input), s.derivatives, last);
    const x1 = loc[start], x2 = loc[start + 1], dx = fr(x2 - x1);
    const t = fr(fr(x - x1) / dx);
    const y1 = SplineSampler.sample(s.values[start], input), y2 = SplineSampler.sample(s.values[start + 1], input);
    const d1 = s.derivatives[start], d2 = s.derivatives[start + 1], dy = fr(y2 - y1);
    const a = fr(fr(d1 * dx) - dy), b = fr(fr(-d2 * dx) + dy);
    return fr(flerp(t, y1, y2) + fr(fr(t * fr(1 - t)) * flerp(t, a, b)));
  }
  sampleVolume(ctx, out, vol) {
    const bufs = new Array(this.n).fill(null);
    let i = 0;
    const input = ci => {
      let b = bufs[ci];
      if (!b) { b = bufs[ci] = ctx.acquire(vol.size); this.samplers[ci].sampleVolume(ctx, b, vol); }
      return b[i];
    };
    for (; i < out.length; i++) out[i] = SplineSampler.sample(this.root, input);
    bufs.forEach(b => b && ctx.release(b));
  }
  sampleValue(ctx, x, y, z) {
    const cache = new Float64Array(this.n).fill(NaN);
    return SplineSampler.sample(this.root, ci => {
      let v = cache[ci];
      if (Number.isNaN(v)) cache[ci] = v = this.samplers[ci].sampleValue(ctx, x, y, z);
      return v;
    });
  }
}
function linearExtend(x, loc, value, der, i) {
  const d = der[i];
  return d === 0 ? value : fr(value + fr(d * fr(x - loc[i])));
}

// ------------------------------------------------------------------ fused volume evaluation
// The bulk path of a pointwise sub-tree (unary / binary / const ops / clamp / range_choice / lerp / interval_select /
// round) as one generated loop instead of one pass per node over the whole volume. Bit-exact with the per-node path:
//  * every node's result is Math.fround-ed exactly where the per-node path stores it into a Float32Array;
//  * the non-pointwise leaves (noises, caches, splines, slices, …) are sampled in the same order as the recursive
//    per-node evaluation (so cache cells see the same volumes in the same order); pointwise nodes touch no state;
//  * interpolated leaves (on a block-step volume) are not filled into buffers: their corners are sampled in leaf order,
//    then the loop walks the cells like InterpolatedSampler.fillCell (z-lerp → x-lerp → y accumulation, per leaf)
//    and evaluates the expression in place.
// Falls back to the per-node path when code generation is unavailable (e.g. a CSP without 'unsafe-eval').
let CODEGEN = true;
try { new Function('return 1')(); } catch { CODEGEN = false; }
function isPointwise(s) {
  return s instanceof UnarySampler || s instanceof ConstAddSampler || s instanceof ConstSubSampler || s instanceof ConstMulSampler
    || s instanceof ConstDivSampler || s instanceof ConstMinMaxSampler || s instanceof BinSampler || s instanceof ClampSampler
    || s instanceof RangeChoiceSampler || s instanceof LerpSampler || s instanceof IntervalSelectSampler
    || (s instanceof RoundSampler && !s.multiple);
}
function fuse(s) { return CODEGEN && isPointwise(s) ? new FusedSampler(s) : s; }
const unwrap = s => (s instanceof FusedSampler ? s.orig : s);

class FusedSampler {
  constructor(orig) { this.orig = orig; this.plan = null; }
  sampleValue(ctx, x, y, z) { return this.orig.sampleValue(ctx, x, y, z); }
  sampleVolume(ctx, out, vol) {
    const P = this.plan ??= buildPlan(this.orig);
    const leaves = P.leaves, nL = leaves.length;
    // interpolated leaves (one shared cell grid) on a block-step volume → cell-fused loop. (Volumes on the cell grid
    // itself have step = cell size and take the flat path, where InterpolatedSampler passes them to its input.)
    const cell = P.cellFn !== null && vol.stepX === 1 && vol.stepY === 1 && vol.stepZ === 1 && !P.passThrough(vol);
    const bufs = new Array(nL);
    let outUsed = false;
    if (cell) {
      const cxz = P.cxz, cy = P.cy;
      const maxX = vol.minX + vol.sizeX - 1, maxY = vol.minY + vol.sizeY - 1, maxZ = vol.minZ + vol.sizeZ - 1;
      const minCX = floorDiv(vol.minX, cxz), minCY = floorDiv(vol.minY, cy), minCZ = floorDiv(vol.minZ, cxz);
      const cntX = floorDiv(maxX, cxz) - minCX + 1, cntY = floorDiv(maxY, cy) - minCY + 1, cntZ = floorDiv(maxZ, cxz) - minCZ + 1;
      const cv = makeVolume(floorMod(maxX, cxz) === 0 ? cntX : cntX + 1, floorMod(maxY, cy) === 0 ? cntY : cntY + 1, floorMod(maxZ, cxz) === 0 ? cntZ : cntZ + 1,
        minCX * cxz, minCY * cy, minCZ * cxz, cxz, cy, cxz);
      for (let k = 0; k < nL; k++) {
        const L = leaves[k];
        if (P.isInterp[k]) { const b = bufs[k] = ctx.acquire(cv.size); L.input.sampleVolume(ctx, b, cv); }
        else if (!outUsed) { outUsed = true; bufs[k] = out; L.sampleVolume(ctx, out, vol); }
        else { const b = bufs[k] = ctx.acquire(vol.size); L.sampleVolume(ctx, b, vol); }
      }
      P.cellFn(out, bufs, P.K, vol, cv, cntX, cntY, cntZ, cxz, cy, P.ixz, P.iy);
    } else {
      for (let k = 0; k < nL; k++) {
        const L = leaves[k];
        if (!outUsed) { outUsed = true; bufs[k] = out; L.sampleVolume(ctx, out, vol); }
        else { const b = bufs[k] = ctx.acquire(vol.size); L.sampleVolume(ctx, b, vol); }
      }
      P.flatFn(out, bufs, P.K, vol.size);
    }
    for (let k = 0; k < nL; k++) if (bufs[k] !== out) ctx.release(bufs[k]);
  }
}

function buildPlan(root) {
  const leaves = [], K = [], body = [];
  let nt = 0;
  const kc = v => { K.push(v); return 'K' + (K.length - 1); };
  const emit = code => { const t = 't' + nt++; body.push(`const ${t} = ${code};`); return t; };
  const leaf = s => { leaves.push(s); return `@${leaves.length - 1}@`; };   // placeholder, resolved per loop flavour
  const val = x => (typeof x === 'number' ? kc(x) : walk(x));
  function walk(s0) {
    const s = unwrap(s0);
    if (!isPointwise(s)) return s instanceof ConstSampler ? kc(s.v) : emit(leaf(s));
    if (s instanceof UnarySampler) {
      const a = walk(s.input);
      switch (s.op) {
        case 'abs': return emit(`Math.abs(${a})`);
        case 'square': return emit(`fr(${a} * ${a})`);
        case 'cube': return emit(`fr(fr(${a} * ${a}) * ${a})`);
        case 'sqrt': return emit(`fr(Math.sqrt(${a}))`);
        case 'half_negative': return emit(`(${a} > 0 ? ${a} : fr(${a} * 0.5))`);
        case 'quarter_negative': return emit(`(${a} > 0 ? ${a} : fr(${a} * 0.25))`);
        case 'reciprocal': return emit(`fr(1 / ${a})`);
        case 'negate': return emit(`-${a}`);
        case 'squeeze': { const c = emit(`(${a} < -1 ? -1 : Math.min(${a}, 1))`); return emit(`fr(fr(${c} / 2) - fr(fr(fr(${c} * ${c}) * ${c}) / 24))`); }
        case 'log': return emit(`fr(Math.log(${a}))`);
        case 'sign': return emit(`Math.sign(${a})`);
        default: throw new Error('fuse: unary ' + s.op);
      }
    }
    if (s instanceof ConstAddSampler) { const a = walk(s.input); return emit(`fr(${a} + ${kc(s.c)})`); }
    if (s instanceof ConstSubSampler) { const a = walk(s.input); return emit(`fr(${kc(s.c)} - ${a})`); }
    if (s instanceof ConstMulSampler) { const a = walk(s.input); return emit(`fr(${a} * ${kc(s.c)})`); }
    if (s instanceof ConstDivSampler) { const a = walk(s.input); return emit(`fr(${kc(s.c)} / ${a})`); }
    if (s instanceof ConstMinMaxSampler) { const a = walk(s.input), c = kc(s.c); return emit(s.isMax ? `(${c} > ${a} ? ${c} : ${a})` : `(${c} < ${a} ? ${c} : ${a})`); }
    if (s instanceof BinSampler) {
      const l = walk(s.left), r = walk(s.right);
      switch (s.op) {
        case 'add': return emit(`fr(${l} + ${r})`);
        case 'sub': return emit(`fr(${l} + -${r})`);
        case 'mul': return emit(`fr(${l} * ${r})`);
        case 'div': return emit(`fr(${l} / ${r})`);
        case 'min': return emit(`(${r} < ${l} ? ${r} : ${l})`);
        case 'max': return emit(`(${r} > ${l} ? ${r} : ${l})`);
      }
    }
    if (s instanceof ClampSampler) { const a = walk(s.input), mn = kc(s.min); return emit(`(${a} < ${mn} ? ${mn} : Math.min(${a}, ${kc(s.max)}))`); }
    if (s instanceof RangeChoiceSampler) {
      const mn = kc(s.min), mx = kc(s.max);
      if (typeof s.inR === 'number') { const v = walk(s.input); return emit(`(${v} >= ${mn} && ${v} < ${mx} ? ${kc(s.inR)} : ${kc(s.outR)})`); }
      const a = walk(s.inR), v = walk(s.input), b = walk(s.outR);   // per-node order: inR, input, outR
      return emit(`(${v} >= ${mn} && ${v} < ${mx} ? ${a} : ${b})`);
    }
    if (s instanceof LerpSampler) {
      const a = walk(s.alpha), f = val(s.first), g = val(s.second);
      return emit(`(${a} === 0 ? ${f} : ${a} === 1 ? ${g} : fr(${f} + fr(${a} * fr(${g} - ${f}))))`);
    }
    if (s instanceof IntervalSelectSampler) {
      const v = walk(s.input);
      if (s.t.length === 1) { const lo = walk(s.s[0]), hi = walk(s.s[s.s.length - 1]); return emit(`(${v} < ${kc(s.t[0])} ? ${lo} : ${hi})`); }
      const fs = s.s.map(walk);
      let e = fs[fs.length - 1];
      for (let i = s.t.length - 1; i >= 0; i--) e = `(${v} < ${kc(s.t[i])} ? ${fs[i]} : ${e})`;
      return emit(e);
    }
    if (s instanceof RoundSampler) {
      const a = walk(s.input);
      switch (s.op) {
        case 'floor': return emit(`fr(Math.floor(${a}))`);
        case 'ceil': return emit(`fr(Math.ceil(${a}))`);
        case 'round': return emit(`fr(Math.min(2147483647, Math.max(-2147483648, Math.floor(${a} + 0.5))))`);
        case 'truncate': return emit(`(${a} > 0 ? fr(Math.floor(${a})) : fr(Math.ceil(${a})))`);
      }
    }
    throw new Error('fuse: ' + s.constructor.name);
  }
  const res = walk(root);
  const isInterp = leaves.map(l => l instanceof InterpolatedSampler);
  const interps = leaves.filter((l, k) => isInterp[k]);
  const sameGrid = interps.length > 0 && interps.every(l => l.cxz === interps[0].cxz && l.cy === interps[0].cy);
  const kDecl = K.map((_, i) => `const K${i} = K[${i}];`).join(' ');
  const lDecl = leaves.map((_, k) => `const L${k} = L[${k}];`).join(' ');
  // flat loop: every leaf is a buffer over the volume
  const flatBody = body.join('\n').replace(/@(\d+)@/g, (_, k) => `L${k}[i]`);
  const flatFn = new Function('fr', `return function fusedFlat(out, L, K, n) {\n${kDecl}\n${lDecl}\nfor (let i = 0; i < n; i++) {\n${flatBody}\nout[i] = ${res};\n}\n};`)(fr);
  let cellFn = null;
  if (sameGrid) {
    const J = leaves.map((_, k) => k).filter(k => isInterp[k]);
    const per = f => J.map(f).join('\n');
    const cellBody = body.join('\n').replace(/@(\d+)@/g, (_, k) => (isInterp[k] ? `w${k}` : `L${k}[o]`));
    const lerp = (a, p0, p1) => `fr(${p0} + fr(${a} * fr(${p1} - ${p0})))`;
    const src = `return function fusedCells(out, L, K, vol, cv, cntX, cntY, cntZ, cxz, cy, ixz, iy) {
${kDecl}
${lDecl}
const sizeX = vol.sizeX, sizeY = vol.sizeY, sizeZ = vol.sizeZ, cvx = cv.sizeX, cvy = cv.sizeY, cvz = cv.sizeZ;
const bx0 = cv.minX - vol.minX, by0 = cv.minY - vol.minY, bz0 = cv.minZ - vol.minZ;
for (let cz = 0; cz < cntZ; cz++) {
  const ncz = Math.min(cz + 1, cvz - 1);
  for (let cx = 0; cx < cntX; cx++) {
    const ncx = Math.min(cx + 1, cvx - 1);
    const i00 = (cx + cz * cvx) * cvy, i10 = (ncx + cz * cvx) * cvy, i01 = (cx + ncz * cvx) * cvy, i11 = (ncx + ncz * cvx) * cvy;
${per(k => `    let c${k}_000 = L${k}[i00], c${k}_100 = L${k}[i10], c${k}_001 = L${k}[i01], c${k}_101 = L${k}[i11];`)}
    for (let cyi = 0; cyi < cntY; cyi++) {
      const ncy = Math.min(cyi + 1, cvy - 1);
${per(k => `      const c${k}_010 = L${k}[i00 + ncy], c${k}_110 = L${k}[i10 + ncy], c${k}_011 = L${k}[i01 + ncy], c${k}_111 = L${k}[i11 + ncy];`)}
      const ox = bx0 + cx * cxz, oy = by0 + cyi * cy, oz = bz0 + cz * cxz;
      const x0 = Math.max(0, -ox), y0 = Math.max(0, -oy), z0 = Math.max(0, -oz);
      const x1 = Math.min(cxz, sizeX - ox) - 1, y1 = Math.min(cy, sizeY - oy) - 1, z1 = Math.min(cxz, sizeZ - oz) - 1;
      for (let z = z0; z <= z1; z++) {
        const az = fr(z * ixz);
${per(k => `        const v${k}_00 = ${lerp('az', `c${k}_000`, `c${k}_001`)}, v${k}_01 = ${lerp('az', `c${k}_010`, `c${k}_011`)}, v${k}_10 = ${lerp('az', `c${k}_100`, `c${k}_101`)}, v${k}_11 = ${lerp('az', `c${k}_110`, `c${k}_111`)};`)}
        for (let x = x0; x <= x1; x++) {
          const ax = fr(x * ixz);
${per(k => `          const a${k} = ${lerp('ax', `v${k}_00`, `v${k}_10`)}, b${k} = ${lerp('ax', `v${k}_01`, `v${k}_11`)}, s${k} = fr(fr(b${k} - a${k}) * iy);\n          let w${k} = fr(a${k} + fr(s${k} * y0));`)}
          let o = (oy + y0) + ((ox + x) + (oz + z) * sizeX) * sizeY;
          for (let y = y0; y <= y1; y++, o++) {
${cellBody}
            out[o] = ${res};
${per(k => `            w${k} = fr(w${k} + s${k});`)}
          }
        }
      }
${per(k => `      c${k}_000 = c${k}_010; c${k}_100 = c${k}_110; c${k}_001 = c${k}_011; c${k}_101 = c${k}_111;`)}
    }
  }
}
};`;
    cellFn = new Function('fr', src)(fr);
  }
  const i0 = interps[0];
  return {
    leaves, K, isInterp, flatFn, cellFn, cxz: i0?.cxz, cy: i0?.cy, ixz: i0?.ixz, iy: i0?.iy,
    // InterpolatedSampler.sampleVolume's first branch: a volume on the cell grid goes straight to the input
    passThrough: v => (v.stepX === i0.cxz || v.sizeX === 1) && (v.stepY === i0.cy || v.sizeY === 1) && (v.stepZ === i0.cxz || v.sizeZ === 1)
      && floorMod(v.minX, i0.cxz) === 0 && floorMod(v.minY, i0.cy) === 0 && floorMod(v.minZ, i0.cxz) === 0,
  };
}

// ------------------------------------------------------------------ batched point path (2D map)
/** A spline (SplineSampler) as generated code, run over n points: (coords: Float64Array per coordinate, out, n). One small
 *  function per spline node (a shared sub-spline once), with the same arithmetic as SplineSampler.sample in the same order:
 *  the binary search unrolled into its comparisons, the constant parts (dx, d·dx) worked out here exactly as sample() does.
 *  null where code can't be generated. */
function compileSplineMany(s) {
  if (!CODEGEN) return null;
  const num = v => (Object.is(v, -0) ? '-0' : String(v));
  const names = new Map(), defs = [], args = s.samplers.map((_, ci) => 'c' + ci).join(', ');
  function fn(node) {   // the name of the function computing node (null for a constant)
    if (node.k !== undefined) return null;
    let name = names.get(node);
    if (name) return name;
    name = 'f' + names.size; names.set(node, name);
    const loc = node.locations, last = loc.length - 1, x = 'c' + node.ci, der = node.derivatives, lines = [];
    const val = child => { const f = fn(child); return f ? `${f}(${args})` : num(child.k); };
    const branch = start => {
      if (start < 0 || start === last) {
        const i = start < 0 ? 0 : last, d = der[i];
        lines.push(d === 0 ? `return ${val(node.values[i])};` : `return fr(${val(node.values[i])} + fr(${num(d)} * fr(${x} - ${num(loc[i])})));`);
        return;
      }
      const x1 = loc[start], dx = fr(loc[start + 1] - x1), c1 = fr(der[start] * dx), c2 = fr(-der[start + 1] * dx);
      lines.push(`{ const y1 = ${val(node.values[start])}, y2 = ${val(node.values[start + 1])}, t = fr(fr(${x} - ${num(x1)}) / ${num(dx)}), dy = fr(y2 - y1), a = fr(${num(c1)} - dy), b = fr(${num(c2)} + dy);`
        + ` return fr(fr(y1 + fr(t * fr(y2 - y1))) + fr(fr(t * fr(1 - t)) * fr(a + fr(t * fr(b - a))))); }`);
    };
    // Mth.binarySearch(0, n, i -> x < loc[i]) - 1, unrolled
    const search = (from, len) => {
      if (len <= 0) { branch(from - 1); return; }
      const half = len >> 1, mid = from + half;
      lines.push(`if (${x} < ${num(loc[mid])}) {`); search(from, half); lines.push('} else {'); search(mid + 1, len - half - 1); lines.push('}');
    };
    search(0, loc.length);
    defs.push(`function ${name}(${args}) {\n${lines.join('\n')}\n}`);
    return name;
  }
  const root = fn(s.root);
  if (!root) return null;
  const head = s.samplers.map((_, ci) => `const C${ci} = coords[${ci}];`).join(' ');
  const loop = `for (let p = 0; p < n; p++) out[p] = ${root}(${s.samplers.map((_, ci) => `C${ci}[p]`).join(', ')});`;
  try { return new Function('fr', `${defs.join('\n')}\nreturn (coords, out, n) => { ${head} ${loop} };`)(fr); }
  catch (e) { console.warn('spline codegen', e); return null; }
}
/** Work out ahead, in one batch per noise, the noise values the point path (sampleValue) of `samplers` will ask for at the n
 *  points (X, Y, Z: Float64Array block coordinates), and leave them with their noises (NoiseStack.remember). The point path
 *  then runs as before, one point at a time after noise.js setMemoPoint(i); each noise call whose coordinates match the
 *  ones worked out here exactly takes the value from the batch (bit-identical: NoiseStack.getMany), any other is computed
 *  as usual. So the result never depends on this prediction being complete; it only decides how much time it saves.
 *  Follows the shapes of the climate functions (slices, caches, shifted noises, shift_a / shift_b); other samplers are
 *  left to the point path. Returns {stacks: the noises to forget() afterwards, values: each sampler's sampleValue at every
 *  point (Float64Array), where its whole tree was one of those shapes, else null}. */
export function prepareMany(samplers, X, Y, Z, n) {
  const stacks = new Set(), cache = new Map(), ys = new Map();
  const yOf = c => { let a = ys.get(c); if (!a) { a = new Float64Array(n).fill(c); ys.set(c, a); } return a; };
  const batch = (noise, xs, yy, zs) => {
    if (typeof noise.getMany !== 'function') return null;
    const vs = noise.getMany(xs, yy, zs, n, new Float64Array(n));
    noise.remember(xs, yy, zs, vs); stacks.add(noise);
    return vs;
  };
  function many(s, Yc) {   // Yc: the y coordinates (slices replace them); the sampler's sampleValue at every point, or null
    if (s instanceof FusedSampler) return many(s.orig, Yc);
    if (s instanceof SliceYSampler) return many(s.input, yOf(s.y));
    if (s instanceof CachingSampler) {
      let e = cache.get(s.id);
      if (!e || e.Y !== Yc) { e = { Y: Yc, v: many(s.input, Yc) }; cache.set(s.id, e); }
      return e.v;
    }
    // pointwise samplers: their sampleValue arithmetic, point by point over their inputs' values (every input is a pure
    // function of the position, so working out a branch sampleValue would skip changes nothing)
    const un = (input, f) => { const v = many(input, Yc); if (!v) return null; const out = new Float64Array(n); for (let p = 0; p < n; p++) out[p] = f(v[p]); return out; };
    if (s instanceof ConstMulSampler) { const c = s.c; return un(s.input, v => fr(v * c)); }
    if (s instanceof ConstAddSampler) { const c = s.c; return un(s.input, v => fr(v + c)); }
    if (s instanceof ConstSubSampler) { const c = s.c; return un(s.input, v => fr(c - v)); }
    if (s instanceof ConstDivSampler) { const c = s.c; return un(s.input, v => fr(c / v)); }
    if (s instanceof ConstMinMaxSampler) { const c = s.c; return un(s.input, s.isMax ? v => Math.max(v, c) : v => Math.min(v, c)); }
    if (s instanceof UnarySampler) return un(s.input, s.f);
    if (s instanceof ClampSampler) { const a = s.min, b = s.max; return un(s.input, v => mthClamp(v, a, b)); }
    if (s instanceof ConstSampler) return new Float64Array(n).fill(s.v);
    if (s instanceof ContextBoundSampler) return many(s.fallback, Yc);   // no context fields on the map (no blending)
    if (s instanceof GradientSampler) {
      const A = s.axis === 'x' ? X : s.axis === 'y' ? Yc : Z, out = new Float64Array(n);
      for (let p = 0; p < n; p++) out[p] = s.compute(A[p]);
      return out;
    }
    if (s instanceof BinSampler) {
      const l = many(s.left, Yc), r = l && many(s.right, Yc); if (!r) return null;
      const out = new Float64Array(n);
      switch (s.op) {
        case 'add': for (let p = 0; p < n; p++) out[p] = fr(l[p] + r[p]); break;
        case 'sub': for (let p = 0; p < n; p++) out[p] = fr(l[p] - r[p]); break;
        case 'mul': for (let p = 0; p < n; p++) out[p] = l[p] === 0 ? 0 : fr(l[p] * r[p]); break;
        case 'div': for (let p = 0; p < n; p++) out[p] = l[p] === 0 ? 0 : fr(l[p] / r[p]); break;
        case 'min': for (let p = 0; p < n; p++) out[p] = Math.min(l[p], r[p]); break;
        case 'max': for (let p = 0; p < n; p++) out[p] = Math.max(l[p], r[p]); break;
        default: return null;
      }
      return out;
    }
    if (s instanceof LerpSampler) {
      const a = many(s.alpha, Yc); if (!a) return null;
      const F = typeof s.first === 'number' ? null : many(s.first, Yc), S2 = typeof s.second === 'number' ? null : many(s.second, Yc);
      if ((typeof s.first !== 'number' && !F) || (typeof s.second !== 'number' && !S2)) return null;
      const out = new Float64Array(n);
      for (let p = 0; p < n; p++) {
        const f = F ? F[p] : s.first, g = S2 ? S2[p] : s.second, t = a[p];
        out[p] = t === 0 ? f : t === 1 ? g : flerp(t, f, g);
      }
      return out;
    }
    if (s instanceof SplineSampler) {
      const coords = s.samplers.map(c => many(c, Yc)); if (coords.some(c => !c)) return null;
      const out = new Float64Array(n);
      const fast = s._many === undefined ? (s._many = compileSplineMany(s)) : s._many;
      if (fast) { fast(coords, out, n); return out; }
      let p = 0; const input = ci => coords[ci][p];
      for (; p < n; p++) out[p] = SplineSampler.sample(s.root, input);
      return out;
    }
    if (s instanceof NoiseSampler) {
      const xs = new Float64Array(n), yy = new Float64Array(n), zs = new Float64Array(n);
      for (let p = 0; p < n; p++) { xs[p] = X[p] * s.xz; yy[p] = Yc[p] * s.y; zs[p] = Z[p] * s.xz; }
      return batch(s.noise, xs, yy, zs);
    }
    if (s instanceof ShiftBSampler) {
      const xs = new Float64Array(n), yy = new Float64Array(n), zs = new Float64Array(n);
      for (let p = 0; p < n; p++) { xs[p] = Z[p] * 0.25; yy[p] = X[p] * 0.25; zs[p] = 0; }
      const v = batch(s.noise, xs, yy, zs); if (!v) return null;
      const out = new Float64Array(n); for (let p = 0; p < n; p++) out[p] = fr(v[p] * 4); return out;
    }
    if (s instanceof ShiftedXzSampler) {
      const sx = many(s.sx, Yc), sz = many(s.sz, Yc); if (!sx || !sz) return null;
      const xs = new Float64Array(n), yy = new Float64Array(n), zs = new Float64Array(n);
      for (let p = 0; p < n; p++) { xs[p] = X[p] * s.xz + sx[p]; yy[p] = Yc[p] * s.y; zs[p] = Z[p] * s.xz + sz[p]; }
      return batch(s.noise, xs, yy, zs);
    }
    return null;
  }
  const values = samplers.map(s => many(s, Y));
  return { stacks: [...stacks], values };
}
