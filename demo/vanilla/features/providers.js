// Value providers, height providers, block-state providers, block predicates and rule tests (JSON → closures).
// Runtime arguments: r = random source, L = level accessor (world.js region), (x, y, z) = block position.

import { STATES } from '../surface.js';
import { NormalNoise } from '../noise.js';
import { Legacy } from '../random.js';
import { Normal as LegacyNormal } from '../legacy/noise.js';
import { stateFromJson, DIRS, dirByName } from './blocks.js';
import { HM } from './world.js';
import { resPath } from '../ids.js';

const fr = Math.fround;
const T = j => j.type.replace('minecraft:', '');

export const MIN_Y = -64, GEN_HEIGHT = 384;
// WorldGenerationContext (min gen y, gen depth, sea level) the anchors resolve against: per dimension (K.gen); overworld default
export const OVERWORLD_GEN = { minY: MIN_Y, height: GEN_HEIGHT, seaLevel: 63 };
export function anchor(a, G = OVERWORLD_GEN) {
  return a.absolute !== undefined ? a.absolute : a.above_bottom !== undefined ? G.minY + a.above_bottom
    : a.below_top !== undefined ? G.height - 1 + G.minY - a.below_top : G.seaLevel + a.relative_to_sea_level;
}

// WeightedList.getRandomOrThrow: nextInt(totalWeight) → cumulative scan
export function weightedList(entries, mapData) {
  const items = entries.map(e => ({ w: e.weight, v: mapData(e.data) }));
  const total = items.reduce((s, e) => s + e.w, 0);
  return r => { let s = r.nextIntBound(total); for (const e of items) { s -= e.w; if (s < 0) return e.v; } return items[items.length - 1].v; };
}

export function intProvider(j) {
  if (typeof j === 'number') return () => j;
  if (!j.type) j = { type: 'uniform', ...j };   // UniformInt.MAP_CODEC (untyped) e.g. cherry branch_start_offset_from_top
  switch (T(j)) {
    case 'constant': return () => j.value;
    case 'uniform': { const a = j.min_inclusive, n = j.max_inclusive - a + 1; return r => r.nextIntBound(n) + a; }
    case 'biased_to_bottom': { const a = j.min_inclusive, n = j.max_inclusive - a + 1; return r => a + r.nextIntBound(r.nextIntBound(n) + 1); }
    case 'very_biased_to_bottom': { const a = j.min_inclusive, n = j.max_inclusive - a + 1; return r => a + r.nextIntBound(r.nextIntBound(r.nextIntBound(n) + 1) + 1); }
    case 'clamped': { const s = intProvider(j.source), a = j.min_inclusive, b = j.max_inclusive; return r => Math.min(Math.max(s(r), a), b); }
    case 'clamped_normal': {
      const mean = fr(j.mean), dev = fr(j.deviation), a = j.min_inclusive, b = j.max_inclusive;
      return r => { const v = fr(mean + fr(fr(r.nextGaussian()) * dev)); return Math.trunc(Math.min(Math.max(v, a), b)); };
    }
    case 'weighted_list': { const w = weightedList(j.distribution, intProvider); return r => w(r)(r); }
    case 'trapezoid': {
      const min = j.min, max = j.max, plateau = j.plateau ?? 0;
      if (plateau === 0 && max === -min) return r => r.nextIntBound(max + 1) - r.nextIntBound(max + 1);
      const range = max - min;
      if (plateau === range) return r => r.nextIntBound(range + 1) + min;
      const ps = Math.trunc((range - plateau) / 2), pe = range - ps;
      return r => { const a = r.nextIntBound(pe + 1); return min + a + r.nextIntBound(ps + 1); };
    }
    default: throw new Error('int provider ' + j.type);
  }
}
intProvider.min = j => typeof j === 'number' ? j : j.value ?? j.min_inclusive ?? j.min;
intProvider.max = j => typeof j === 'number' ? j : j.value ?? j.max_inclusive ?? j.max;

export function floatProvider(j) {
  if (typeof j === 'number') { const c = fr(j); return () => c; }
  switch (T(j)) {
    case 'constant': { const c = fr(j.value); return () => c; }
    case 'uniform': { const a = fr(j.min_inclusive), d = fr(fr(j.max_exclusive) - a); return r => fr(fr(r.nextFloat() * d) + a); }
    case 'clamped_normal': {
      const mean = fr(j.mean), dev = fr(j.deviation), a = fr(j.min), b = fr(j.max);
      return r => Math.min(Math.max(fr(mean + fr(fr(r.nextGaussian()) * dev)), a), b);
    }
    case 'trapezoid': {
      const min = fr(j.min), max = fr(j.max), plateau = fr(j.plateau), range = fr(max - min);
      const ps = fr(fr(range - plateau) / 2), pe = fr(range - ps);
      return r => { const a = fr(r.nextFloat() * pe), b = fr(r.nextFloat() * ps); return fr(fr(min + a) + b); };
    }
    default: throw new Error('float provider ' + j.type);
  }
}

export function heightProvider(j, G = OVERWORLD_GEN) {
  const A = a => anchor(a, G);
  if (j.absolute !== undefined || j.above_bottom !== undefined || j.below_top !== undefined || j.relative_to_sea_level !== undefined) { const v = A(j); return () => v; }
  switch (T(j)) {
    case 'constant': { const v = A(j.value); return () => v; }
    case 'uniform': { const a = A(j.min_inclusive), b = A(j.max_inclusive); return r => (a > b ? a : r.nextIntBound(b - a + 1) + a); }
    case 'trapezoid': {
      const a = A(j.min_inclusive), b = A(j.max_inclusive), plateau = j.plateau ?? 0;
      return r => {
        if (a > b) return a;
        const range = b - a;
        if (plateau >= range) return r.nextIntBound(range + 1) + a;
        const ps = Math.trunc((range - plateau) / 2), pe = range - ps;
        const x = r.nextIntBound(pe + 1);
        return a + x + r.nextIntBound(ps + 1);
      };
    }
    case 'biased_to_bottom': {
      const a = A(j.min_inclusive), b = A(j.max_inclusive), inner = j.inner ?? 1;
      return r => { if (b - a - inner + 1 <= 0) return a; const lim = r.nextIntBound(b - a - inner + 1); return r.nextIntBound(lim + inner) + a; };
    }
    case 'very_biased_to_bottom': {
      const a = A(j.min_inclusive), b = A(j.max_inclusive), inner = j.inner ?? 1;
      const nextInt = (r, lo, hi) => (lo >= hi ? lo : r.nextIntBound(hi - lo + 1) + lo);
      return r => {
        if (b - a - inner + 1 <= 0) return a;
        const up = nextInt(r, a + inner, b), bu = nextInt(r, a, up - 1);
        return nextInt(r, a, bu - 1 + inner);
      };
    }
    case 'weighted_list': { const w = weightedList(j.distribution, d => heightProvider(d, G)); return r => w(r)(r); }
    default: throw new Error('height provider ' + j.type);
  }
}

// ---- holder sets (blocks / fluids / biomes): "#tag", "id", or [ids]
export function blockSetTest(B, v) {
  if (typeof v === 'string' && v.startsWith('#')) return B.tag(v.slice(1));
  const names = new Set([].concat(v).map(n => n.includes(':') ? n : 'minecraft:' + n));
  const memo = [];
  return id => { const b = B.base(id); let r = memo[b]; if (r === undefined) memo[b] = r = names.has(B.blockNames[b]); return r; };
}
// B.fluid codes: 0 none, 1 water source, 2 flowing water, 3 lava source, 4 flowing lava. 26.4 has one fluid per liquid
// (`water` matches flowing water too) with source/level properties; `state` ({source: "true"|"false"}) narrows it.
function fluidSetTest(B, loader, v, v264 = false, state = null) {
  let names;
  if (typeof v === 'string' && v.startsWith('#')) names = loader.json(resPath(v, 'tags/fluid')).values;
  else names = [].concat(v);
  const s = new Set(names.map(n => n.replace('minecraft:', '')));
  const codes = [0, s.has('water') ? 1 : 0, s.has('flowing_water') || (v264 && s.has('water')) ? 1 : 0, s.has('lava') ? 1 : 0, s.has('flowing_lava') || (v264 && s.has('lava')) ? 1 : 0];
  if (state && Object.keys(state).some(k => k !== 'source')) throw new Error('matching_fluids state ' + JSON.stringify(state));
  const src = state?.source === undefined ? null : String(state.source) === 'true';
  return id => { const c = B.fluid(id); return codes[c] === 1 && (src === null || (c === 1 || c === 3) === src); };
}

// ---- block state providers. Returns { get(r, L, x, y, z) → id, opt(r, L, x, y, z) → id | -1 }
export function stateProvider(K, j) {
  const { B, loader } = K;
  if (typeof j === 'string') {
    // registry reference (block_state_provider/<id>.json) or a block state string
    const id = j.includes(':') ? j : 'minecraft:' + j;
    let ref = null;
    try { ref = loader.json(resPath(id, 'worldgen/block_state_provider')); } catch { ref = null; }
    if (ref) return K.memo('bsp:' + id, () => stateProvider(K, ref));
    const s = stateFromJson(id);
    return { get: () => s, opt: () => s, simple: s };
  }
  if (j.Name || j.id && !j.type) {
    const s = stateFromJson(j.Name ? j : { Name: j.id, Properties: j.properties });
    return { get: () => s, opt: () => s, simple: s };
  }
  const t = T(j);
  const states = arr => arr.map(x => typeof x === 'string' ? stateFromJson(x) : stateFromJson(x.Name ? x : { Name: x.id, Properties: x.properties }));
  const plain = get => ({ get, opt: get });
  switch (t) {
    case 'simple': case 'simple_state_provider': return stateProvider(K, j.state);
    case 'weighted_state_provider': case 'weighted': {
      const w = weightedList(j.entries ?? j.distribution, d => states([d])[0]);
      return plain(r => w(r));
    }
    case 'noise_threshold': case 'noise_threshold_provider': {
      const n = noiseFor(j, K), scale = fr(j.scale), thr = fr(j.threshold), hc = fr(j.high_chance), def = states([j.default_state])[0];
      const low = states(j.low_states), high = states(j.high_states);
      return plain((r, L, x, y, z) => {
        const v = n.get(x * scale, y * scale, z * scale);
        if (v < thr) return low[r.nextIntBound(low.length)];
        return r.nextFloat() < hc ? high[r.nextIntBound(high.length)] : def;
      });
    }
    case 'noise_provider': case 'noise': {
      const n = noiseFor(j, K), scale = fr(j.scale), st = states(j.states), lg = !!K.legacy;
      return plain((r, L, x, y, z) => pickByNoise(st, n.get(x * scale, y * scale, z * scale), lg));
    }
    case 'dual_noise_provider': case 'dual_noise': {
      const n = noiseFor(j, K), scale = fr(j.scale), st = states(j.states), lg = !!K.legacy;
      const slow = noiseFor({ noise: j.slow_noise, seed: j.seed }, K), slowScale = fr(j.slow_scale);
      const [vmin, vmax] = Array.isArray(j.variety) ? j.variety : [j.variety.min_inclusive, j.variety.max_inclusive];
      const slowAt = (x, y, z) => slow.get(x * slowScale, y * slowScale, z * slowScale);
      return plain((r, L, x, y, z) => {
        const vn = slowAt(x, y, z);
        const lv = Math.trunc(clampedMap(vn, -1.0, 1.0, vmin, vmax + 1));
        const poss = [];
        for (let i = 0; i < lv; i++) poss.push(pickByNoise(st, slowAt(x + i * 54545, y, z + i * 34234), lg));
        return pickByNoise(poss, n.get(x * scale, y * scale, z * scale), lg);
      });
    }
    case 'randomized_int_state_provider': case 'randomized_int': {
      const src = stateProvider(K, j.source), prop = j.property, vals = intProvider(j.values);
      return plain((r, L, x, y, z) => { const s = src.get(r, L, x, y, z); return B.hasProp(s, prop) ? B.with(s, prop, vals(r)) : s; });
    }
    case 'rotated_block_provider': case 'rotated': {
      const src = stateProvider(K, j.state), fixed = j.direction ? dirByName(j.direction) : -1;
      return plain((r, L, x, y, z) => {
        const d = fixed >= 0 ? fixed : r.nextIntBound(6);
        let s = src.get(r, L, x, y, z);
        const axis = d < 2 ? 'y' : d < 4 ? 'z' : 'x';
        s = B.with(s, 'axis', axis); s = B.with(s, 'facing', ['down', 'up', 'north', 'south', 'west', 'east'][d]);
        return s;
      });
    }
    case 'rule_based_state_provider': case 'rule_based': {
      const fb = j.fallback ? stateProvider(K, j.fallback) : null;
      const rules = j.rules.map(x => [blockPredicate(K, x.if_true), stateProvider(K, x.then)]);
      const opt = (r, L, x, y, z) => {
        for (const [p, s] of rules) if (p(L, x, y, z)) { const v = s.opt(r, L, x, y, z); if (v !== -1) return v; }
        return fb ? fb.opt(r, L, x, y, z) : -1;
      };
      return { opt, get: (r, L, x, y, z) => { const v = opt(r, L, x, y, z); return v !== -1 ? v : L.getBlock(x, y, z); } };
    }
    case 'random_block': {
      // HolderSet.getRandomElement: tag/list element at nextInt(size) (tag order = tag file order)
      const list = typeof j.blocks === 'string' && j.blocks.startsWith('#') ? [...B.tagSet(j.blocks.slice(1))] : [].concat(j.blocks);
      const ids = list.map(n => STATES.id(n.includes(':') ? n : 'minecraft:' + n));
      const opt = r => (ids.length ? ids[r.nextIntBound(ids.length)] : -1);
      return { opt, get: (r, L, x, y, z) => { const v = opt(r); return v !== -1 ? v : L.getBlock(x, y, z); } };
    }
    case 'copy_properties': {
      const src = stateProvider(K, j.source);
      return plain((r, L, x, y, z) => {
        let s = src.get(r, L, x, y, z);
        const p = B.props(L.getBlock(x, y, z));
        for (const k in p) s = B.with(s, k, p[k]);
        return s;
      });
    }
    default: throw new Error('block state provider ' + j.type);
  }
}
// before 26.3 the noise providers sample a double NormalNoise and pick in doubles (legacy/noise.js)
function noiseFor(j, K) { return K?.legacy ? new LegacyNormal(Legacy.fromSeed(BigInt(j.seed)), j.noise) : new NormalNoise(j.noise).create(Legacy.fromSeed(BigInt(j.seed))); }
function pickByNoise(st, v, legacy = false) {
  if (legacy) { const p = Math.min(Math.max((1.0 + v) / 2.0, 0.0), 0.9999); return st[Math.trunc(p * st.length)]; }
  const p = Math.min(Math.max(fr(fr(1.0 + v) / 2.0), 0.0), fr(0.9999));
  return st[Math.trunc(fr(p * st.length))];
}
export function clampedMap(v, fromMin, fromMax, toMin, toMax) {
  const t = Math.min(Math.max((v - fromMin) / (fromMax - fromMin), 0), 1);
  return toMin + t * (toMax - toMin);
}

// ---- block predicates → (L, x, y, z) => bool
export function blockPredicate(K, j) {
  const { B, loader } = K;
  const t = T(j);
  const off = j.offset ?? [0, 0, 0];
  const [ox, oy, oz] = off;
  const stateTest = f => (L, x, y, z) => f(L.getBlock(x + ox, y + oy, z + oz));
  switch (t) {
    case 'true': return () => true;
    case 'not': { const p = blockPredicate(K, j.predicate); return (L, x, y, z) => !p(L, x, y, z); }
    case 'all_of': { const ps = j.predicates.map(p => blockPredicate(K, p)); return (L, x, y, z) => { for (const p of ps) if (!p(L, x, y, z)) return false; return true; }; }
    case 'any_of': { const ps = j.predicates.map(p => blockPredicate(K, p)); return (L, x, y, z) => { for (const p of ps) if (p(L, x, y, z)) return true; return false; }; }
    case 'matching_blocks': return stateTest(blockSetTest(B, j.blocks));
    case 'matching_block_tag': return stateTest(B.tag(j.tag));
    case 'matching_fluids': return stateTest(fluidSetTest(B, loader, j.fluids, K.v264, j.state));
    case 'below_heightmap': { const t = HM[j.heightmap]; return (L, x, y, z) => y < L.getHeight(t, x, z); }   // 26.4; no offset field
    case 'solid': return stateTest(id => B.solid(id));
    case 'replaceable': return stateTest(id => B.replaceable(id));
    case 'has_sturdy_face': { const d = dirByName(j.direction); return stateTest(id => B.sturdy(id, d, 0)); }
    case 'would_survive': {
      const s = stateFromJson(j.state);
      return (L, x, y, z) => K.canSurvive(L, s, x + ox, y + oy, z + oz);
    }
    case 'inside_world_bounds': return (L, x, y, z) => !L.isOutsideBuildHeight(y + oy);
    case 'unobstructed': return () => true;   // no entities during worldgen
    case 'matching_biomes': {
      const set = new Set([].concat(j.biomes));
      return (L, x, y, z) => set.has(L.biomeName(x, y, z));
    }
    case 'height_range': { const a = anchor(j.min_inclusive, K.gen), b = anchor(j.max_inclusive, K.gen); return (L, x, y) => y >= a && y <= b; }
    case 'volume_match': {
      const [x0, y0, z0] = j.min, [x1, y1, z1] = j.max, p = blockPredicate(K, j.match);
      return (L, x, y, z) => {
        for (let dx = x0; dx <= x1; dx++) for (let dz = z0; dz <= z1; dz++) for (let dy = y0; dy <= y1; dy++) if (!p(L, x + dx, y + dy, z + dz)) return false;
        return true;
      };
    }
    default: throw new Error('block predicate ' + j.type);
  }
}

// ---- RuleTest (ore targets, processors) → (state, x, y, z, r) => bool
export function ruleTest(K, j) {
  const { B } = K;
  switch (j.predicate_type.replace('minecraft:', '')) {
    case 'always_true': return () => true;
    case 'tag_match': { const f = B.tag(j.tag); return s => f(s); }
    case 'block_match': { const f = blockSetTest(B, j.block); return s => f(s); }
    case 'blockstate_match': { const st = stateFromJson(j.block_state); return s => s === st; }
    case 'random_block_match': { const f = blockSetTest(B, j.block), p = fr(j.probability); return (s, x, y, z, r) => f(s) && r.nextFloat() < p; }
    case 'random_blockstate_match': { const st = stateFromJson(j.block_state), p = fr(j.probability); return (s, x, y, z, r) => s === st && r.nextFloat() < p; }
    case 'height_match': { const a = j.min_inclusive, b = j.max_inclusive; return (s, x, y) => a <= y && y <= b; }
    case 'not': { const f = ruleTest(K, j.rule); return (s, x, y, z, r) => !f(s, x, y, z, r); }
    case 'all_of': { const fs = j.rules.map(x => ruleTest(K, x)); return (s, x, y, z, r) => { for (const f of fs) if (!f(s, x, y, z, r)) return false; return true; }; }
    case 'any_of': { const fs = j.rules.map(x => ruleTest(K, x)); return (s, x, y, z, r) => { for (const f of fs) if (f(s, x, y, z, r)) return true; return false; }; }
    default: throw new Error('rule test ' + j.predicate_type);
  }
}
export { DIRS };
