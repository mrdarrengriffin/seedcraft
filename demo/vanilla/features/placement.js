// Placed features: placement modifiers, FeaturePlacer (depth-first modifier chain) and FeatureSorter (global per-step
// feature order, which determines the feature seeds).

import { intProvider, heightProvider, blockPredicate } from './providers.js';
import { HM } from './world.js';
import { SimplexNoise } from '../surface.js';
import { Legacy } from '../random.js';
import { dirByName, DIRS } from './blocks.js';
import { resPath } from '../ids.js';

const fr = Math.fround;
const T = j => j.type.replace('minecraft:', '');
const BIOME_INFO_NOISE = new SimplexNoise(Legacy.fromSeed(2345n), true);

// modifier(ctx, r, x, y, z, out) where out(x, y, z) receives positions; ctx = { L, topId }
export function compileModifier(K, j) {
  const { B } = K;
  switch (T(j)) {
    case 'count': { const c = intProvider(j.count); return (ctx, r, x, y, z, out) => { const n = c(r); for (let i = 0; i < n; i++) out(x, y, z); }; }
    case 'in_square': return (ctx, r, x, y, z, out) => { const nx = r.nextIntBound(16) + x; const nz = r.nextIntBound(16) + z; out(nx, y, nz); };
    case 'height_range': { const h = heightProvider(j.height, K.gen); return (ctx, r, x, y, z, out) => out(x, h(r), z); };
    case 'heightmap': {
      const t = HM[j.heightmap];
      return (ctx, r, x, y, z, out) => { const h = ctx.L.getHeight(t, x, z); if (h > ctx.L.minY) out(x, h, z); };
    }
    case 'biome': return (ctx, r, x, y, z, out) => { if (K.biomeHasFeature(ctx.L.biomeId(x, y, z), ctx.topId)) out(x, y, z); };
    case 'rarity_filter': { const p = fr(1.0 / j.chance); return (ctx, r, x, y, z, out) => { if (r.nextFloat() < p) out(x, y, z); }; }
    case 'random_chance': { const p = fr(j.chance); return (ctx, r, x, y, z, out) => { if (r.nextFloat() < p) out(x, y, z); }; }
    case 'block_predicate_filter': { const p = blockPredicate(K, j.predicate); return (ctx, r, x, y, z, out) => { if (p(ctx.L, x, y, z)) out(x, y, z); }; }
    case 'surface_water_depth_filter': {
      const m = j.max_water_depth;
      return (ctx, r, x, y, z, out) => { if (ctx.L.getHeight(HM.WORLD_SURFACE, x, z) - ctx.L.getHeight(HM.OCEAN_FLOOR, x, z) <= m) out(x, y, z); };
    }
    case 'surface_relative_threshold_filter': {
      const t = HM[j.heightmap], a = j.min_inclusive ?? -2147483648, b = j.max_inclusive ?? 2147483647;
      return (ctx, r, x, y, z, out) => { const s = ctx.L.getHeight(t, x, z); if (s + a <= y && y <= s + b) out(x, y, z); };
    }
    case 'environment_scan': {
      const d = DIRS[dirByName(j.direction_of_search)][1], target = blockPredicate(K, j.target_condition);
      const allowed = j.allowed_search_condition ? blockPredicate(K, j.allowed_search_condition) : () => true, max = j.max_steps;
      return (ctx, r, x, y, z, out) => {
        const L = ctx.L;
        if (!allowed(L, x, y, z)) return;
        for (let i = 0; i < max; i++) {
          if (target(L, x, y, z)) { out(x, y, z); return; }
          y += d;
          if (L.isOutsideBuildHeight(y)) return;
          if (!allowed(L, x, y, z)) break;
        }
        if (target(L, x, y, z)) out(x, y, z);
      };
    }
    case 'count_on_every_layer': {
      const c = intProvider(j.count);
      const air = B.isAir;
      const isEmpty = id => air(id) || B.is(id, 'water') || B.is(id, 'lava');
      const bedrock = id => B.is(id, 'bedrock');
      function findY(L, x, y0, z, layer) {
        let cur = L.getBlock(x, y0, z), n = 0;
        for (let y = y0; y >= L.minY + 1; y--) {
          const below = L.getBlock(x, y - 1, z);
          if (!isEmpty(below) && isEmpty(cur) && !bedrock(below)) { if (n === layer) return y; n++; }
          cur = below;
        }
        return 2147483647;
      }
      return (ctx, r, x, y, z, out) => {
        let layer = 0, found;
        do {
          found = false;
          for (let i = 0; i < c(r); i++) {
            const nx = r.nextIntBound(16) + x, nz = r.nextIntBound(16) + z;
            const yy = findY(ctx.L, nx, ctx.L.getHeight(HM.MOTION_BLOCKING, nx, nz), nz, layer);
            if (yy !== 2147483647) { out(nx, yy, nz); found = true; }
          }
          layer++;
        } while (found);
      };
    }
    case 'noise_based_count': {
      const ratio = j.noise_to_count_ratio, f = j.noise_factor, o = j.noise_offset ?? 0;
      return (ctx, r, x, y, z, out) => {
        const n = BIOME_INFO_NOISE.get2(x / f, z / f);
        const cnt = Math.ceil((n + o) * ratio) | 0;
        for (let i = 0; i < cnt; i++) out(x, y, z);
      };
    }
    case 'noise_threshold_count': {
      const lvl = j.noise_level, below = j.below_noise, above = j.above_noise;
      return (ctx, r, x, y, z, out) => {
        const n = BIOME_INFO_NOISE.get2(x / 200.0, z / 200.0), cnt = n < lvl ? below : above;
        for (let i = 0; i < cnt; i++) out(x, y, z);
      };
    }
    case 'offset': {
      const ox = intProvider(j.x ?? 0), oy = intProvider(j.y ?? 0), oz = intProvider(j.z ?? 0);
      return (ctx, r, x, y, z, out) => { const a = ox(r), b = oy(r), c = oz(r); out(x + a, y + b, z + c); };
    }
    case 'randomly_selected': {
      const ms = j.placements.map(p => compileModifier(K, p));
      return (ctx, r, x, y, z, out) => ms[r.nextIntBound(ms.length)](ctx, r, x, y, z, out);
    }
    case 'fixed_placement': {
      const ps = j.positions;
      return (ctx, r, x, y, z, out) => { for (const [px, py, pz] of ps) if ((px >> 4) === (x >> 4) && (pz >> 4) === (z >> 4)) out(px, py, pz); };
    }
    case 'cuboid': {
      // 26.4 spans 0..size-1 (26.3: 0..size inclusive; the data's sizes grew by one to match)
      const xz = intProvider(j.xz_size), ys = intProvider(j.y_size), edges = j.include_edges ?? true, interior = j.include_interior ?? true, k = K.v264 ? 1 : 0;
      return (ctx, r, ox, oy, oz, out) => {
        const h = ys(r) - k, w = xz(r) - k, l = xz(r) - k;
        for (let x = 0; x <= w; x++) for (let y = 0; y <= h; y++) for (let z = 0; z <= l; z++) {
          const xe = x === 0 || x === w, ye = y === 0 || y === h, ze = z === 0 || z === l;
          if ((edges || !xe || !ye) && (edges || !ze || !ye) && (edges || !xe || !ze) && (interior || xe || ye || ze)) out(x + ox, y + oy, z + oz);
        }
      };
    }
    default: throw new Error('placement modifier ' + j.type);
  }
}

// PlacedFeature → { id, place(L, r, x, y, z, biomeCheck) }
export function compilePlaced(K, j) {
  if (typeof j === 'string') {
    const id = j.includes(':') ? j : 'minecraft:' + j;
    return K.memo('pf:' + id, () => {
      const p = compilePlacedJson(K, K.loader.json(resPath(id, 'worldgen/placed_feature')), id);
      return p;
    });
  }
  return compilePlacedJson(K, j, null);
}
function compilePlacedJson(K, j, id) {
  const mods = j.placement.map(m => compileModifier(K, m));
  const p = { id, feature: null, place: null, typeName: null };
  // feature compiled lazily (allows recursive references)
  const feat = () => p.feature ?? (p.feature = K.compileFeature(j.feature));
  const n = mods.length;
  p.place = (L, r, x, y, z, biomeCheck = false) => {
    const f = feat();
    if (n === 0) return f(L, r, x, y, z);
    const ctx = { L, topId: biomeCheck ? id : null };
    let placed = false;
    const step = (i, px, py, pz) => {
      const outs = [];
      mods[i](ctx, r, px, py, pz, (a, b, c) => { outs.push(a, b, c); });
      if (i + 1 < n) for (let k = 0; k < outs.length; k += 3) step(i + 1, outs[k], outs[k + 1], outs[k + 2]);
      else for (let k = 0; k < outs.length; k += 3) {
        const ok = f(L, r, outs[k], outs[k + 1], outs[k + 2]);
        if (ok && K.onPlaced && id) K.onPlaced(id, outs[k], outs[k + 1], outs[k + 2], r);   // reporting only (the explorer's finds)
        placed = ok || placed;
      }
    };
    step(0, x, y, z);
    return placed;
  };
  return p;
}

// FeatureSorter.buildFeaturesPerStep over the biome source's possible biomes (in parameter-list first-appearance order).
// Returns steps[stepIndex] = [placed feature id, …] (index = position in the list).
export function sortFeatures(biomeFeatureLists) {
  const index = new Map();
  let next = 0;
  const cmp = (a, b) => a.step - b.step || a.idx - b.idx;
  const nodes = new Map();   // key "step:idx" → node
  const node = (idx, step, f) => { const k = step * 100000 + idx; let n = nodes.get(k); if (!n) nodes.set(k, n = { idx, step, f, edges: [] }); return n; };
  let maxStep = 0;
  for (const steps of biomeFeatureLists) {
    const list = [];
    maxStep = Math.max(maxStep, steps.length);
    steps.forEach((fs, step) => {
      for (const f of fs) {
        if (!index.has(f)) index.set(f, next++);
        list.push(node(index.get(f), step, f));
      }
    });
    for (let i = 0; i < list.length - 1; i++) { const e = list[i].edges; if (!e.includes(list[i + 1])) e.push(list[i + 1]); }
  }
  for (const n of nodes.values()) n.edges.sort(cmp);
  const all = [...nodes.values()].sort(cmp);
  const discovered = new Set(), visiting = new Set(), sorted = [];
  const dfs = n => {
    if (discovered.has(n)) return false;
    if (visiting.has(n)) return true;
    visiting.add(n);
    for (const m of n.edges) if (dfs(m)) return true;
    visiting.delete(n); discovered.add(n); sorted.push(n);
    return false;
  };
  for (const n of all) if (!discovered.has(n) && dfs(n)) throw new Error('feature order cycle');
  sorted.reverse();
  const out = [];
  for (let s = 0; s < maxStep; s++) out.push(sorted.filter(n => n.step === s).map(n => n.f));
  return out;
}
