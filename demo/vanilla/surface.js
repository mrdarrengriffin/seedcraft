// Minecraft 26.3 material rules (MaterialSystem.buildSurface + material_rule / material_condition JSON), block-exact.
// Runs after the noise fill: bedrock, ore veins, surface blocks, deepslate gradient, badlands bands, eroded-badlands
// pillars, frozen-ocean icebergs. Also exposes topMaterial() for the carver grass fix-up.
//
//   import { createSurfaceSystem, STATES } from './surface.js';
//   const ss = createSurfaceSystem(gen, biomeSource, loader);
//   const chunk = ss.newChunk(cx, cz);   // noise fill (keepContext) → ProtoChunk-like { blocks: Uint16Array of STATES ids, hm, … }
//   ss.buildSurface(chunk);              // in place
//   STATES.names[chunk.blocks[((y - minY) * 16 + z) * 16 + x]]  → "minecraft:grass_block[snowy=false]"
//
// Everything that can repeat is per block/column and positional (PositionalRandomFactory.at), so evaluation order only
// matters through (a) the live WORLD_SURFACE_WG heightmap (gradients, eroded-badlands / iceberg columns change it as
// the x→z column loop proceeds) and (b) the chunk's density cache cells (ore-vein prefill before the preliminary
// surface volume, both on the fill's SamplerContext), which are reproduced in the game's order.

import { makeVolume } from './density.js';
import { Legacy } from './random.js';
import { defaultState } from './block-defaults.js';
import { resPath } from './ids.js';

const fr = Math.fround;
const INT_MIN = -2147483648, INT_MAX = 2147483647, WAY_BELOW_MIN_Y = -32512;

// ---------------------------------------------------------------- block state registry (shared by all stages)
// One registry per thread; with share(sab) every worker that attaches the same SharedArrayBuffer gives a state the same id
// (the first worker to meet a name appends it there, the others read it back), so blocks made in one worker mean the same in
// another (the page's proto-chunk store hands chunk records between workers). Ids below the local length are always valid.
const SH_CAP = 1 << 16, SH_HDR = 3;   // shared layout: Int32 [lock, count, bytes used, end offset of entry 0..CAP-1], then UTF-8 names
let shared = null;
const shEnc = new TextEncoder(), shDec = new TextDecoder();
export const STATES = {
  names: [], ids: new Map(), air: [], fluid: [], water: [],
  id(name) {
    if (name === 'minecraft:grass' || name === 'grass') name = 'minecraft:short_grass';   // its name before 1.20.3
    if (!name.includes('[')) name = defaultState(name.includes(':') ? name : 'minecraft:' + name);
    let i = this.ids.get(name);
    if (i === undefined) i = shared ? this.sharedId(name) : this.add(name);
    return i;
  },
  add(name) {
    const i = this.names.length; this.names.push(name); this.ids.set(name, i);
    const base = name.replace(/\[.*/, '');
    this.air.push(base === 'minecraft:air' || base === 'minecraft:cave_air' || base === 'minecraft:void_air');
    const water = base === 'minecraft:water' || base === 'minecraft:bubble_column' || name.includes('waterlogged=true');
    this.water.push(base === 'minecraft:water');
    this.fluid.push(water || base === 'minecraft:lava');
    return i;
  },
  /** Attach the shared registry (a SharedArrayBuffer from sharedRegistry(); every thread's local registry must agree on the
   *  names it already has, which module initialisation registers in the same order everywhere). false if they don't. */
  share(sab) {
    const i32 = new Int32Array(sab, 0, SH_HDR + SH_CAP), u8 = new Uint8Array(sab, 4 * (SH_HDR + SH_CAP));
    const sh = {i32, u8};
    lock(sh);
    try {
      const count = Atomics.load(i32, 1);
      for (let i = 0; i < Math.min(count, this.names.length); i++) if (readName(sh, i) !== this.names[i]) return false;
      for (let i = count; i < this.names.length; i++) if (!append(sh, this.names[i])) return false;
      shared = sh;
      this.sync();
      return true;
    } finally { unlock(sh); }
  },
  /** Read the names other threads added (a record from another worker may hold their ids). */
  sync() {
    if (!shared) return;
    const n = Atomics.load(shared.i32, 1);
    while (this.names.length < n) this.add(readName(shared, this.names.length));
  },
  sharedId(name) {
    lock(shared);
    try {
      this.sync();
      const i = this.ids.get(name);
      if (i !== undefined) return i;
      if (!append(shared, name)) throw new Error('block state registry full');
      return this.add(name);
    } finally { unlock(shared); }
  },
};
/** A SharedArrayBuffer for STATES.share (main thread: one for every worker). */
export const sharedRegistry = () => new SharedArrayBuffer(4 * (SH_HDR + SH_CAP) + (4 << 20));
function lock(sh) { while (Atomics.compareExchange(sh.i32, 0, 0, 1) !== 0) { try { Atomics.wait(sh.i32, 0, 1, 1); } catch { /* main thread: spin */ } } }
function unlock(sh) { Atomics.store(sh.i32, 0, 0); Atomics.notify(sh.i32, 0); }
function readName(sh, i) { const a = i ? sh.i32[SH_HDR + i - 1] : 0, b = sh.i32[SH_HDR + i]; return shDec.decode(sh.u8.slice(a, b)); }
function append(sh, name) {   // under the lock
  const n = Atomics.load(sh.i32, 1), at = sh.i32[2], b = shEnc.encode(name);
  if (n >= SH_CAP || at + b.length > sh.u8.length) return false;
  sh.u8.set(b, at); sh.i32[SH_HDR + n] = at + b.length; sh.i32[2] = at + b.length;
  Atomics.store(sh.i32, 1, n + 1);   // published after its bytes
  return true;
}
export const AIR_ID = STATES.id('minecraft:air');            // 0
export const STONE_ID = STATES.id('minecraft:stone');        // 1
export const WATER_ID = STATES.id('minecraft:water');        // 2
export const LAVA_ID = STATES.id('minecraft:lava');          // 3
// a block state as JSON: "name[k=v]", or {id, properties} as the game writes it, or the older {Name, Properties}
const stateOf = s => { if (typeof s === 'string') return STATES.id(s); const n = s.Name ?? s.id, P = s.Properties ?? s.properties; return STATES.id(n + (P ? '[' + Object.keys(P).sort().map(k => k + '=' + P[k]).join(',') + ']' : '')); };

// ---------------------------------------------------------------- SimplexNoise (2D) + legacy-seeded biome temperature noises
const GRAD = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
const F2 = 0.5 * (Math.sqrt(3.0) - 1.0), G2 = (3.0 - Math.sqrt(3.0)) / 6.0;
export class SimplexNoise {
  constructor(random, discardOffset = false) {
    const s = discardOffset ? 0.0 : 256.0;
    this.ox = random.nextDouble() * s; this.oy = random.nextDouble() * s; this.oz = random.nextDouble() * s;
    const p = this.p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 0; i < 256; i++) { const o = random.nextIntBound(256 - i), t = p[i]; p[i] = p[o + i]; p[o + i] = t; }
  }
  corner(i, x, y) { let t = 0.5 - x * x - y * y; if (t < 0.0) return 0.0; t *= t; const g = GRAD[i]; return t * t * (g[0] * x + g[1] * y); }
  get2(_x, _y) {
    const p = this.p, xin = _x + this.ox, yin = _y + this.oy, s = (xin + yin) * F2;
    const i = Math.floor(xin + s), j = Math.floor(yin + s), t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1.0 + 2.0 * G2, y2 = y0 - 1.0 + 2.0 * G2;
    const ii = i & 255, jj = j & 255;
    const g0 = p[(ii + p[jj]) & 255] % 12, g1 = p[(ii + i1 + p[(jj + j1) & 255]) & 255] % 12, g2 = p[(ii + 1 + p[(jj + 1) & 255]) & 255] % 12;
    return fr(70.0 * (this.corner(g0, x0, y0) + this.corner(g1, x1, y1) + this.corner(g2, x2, y2)));
  }
}
const TEMPERATURE_NOISE = new SimplexNoise(Legacy.fromSeed(1234n), true);
const BIOME_INFO_NOISE = new SimplexNoise(Legacy.fromSeed(2345n), true);
const FROZEN = (() => {
  const r = Legacy.fromSeed(3456n);
  const layers = [[new SimplexNoise(r, true), 1.0, fr(0.14285715)], [new SimplexNoise(r, true), 0.5, fr(0.2857143)], [new SimplexNoise(r, true), 0.25, fr(0.5714286)]];
  return { get2(x, y) { let v = 0; for (const [n, f, a] of layers) v = fr(v + fr(a * n.get2(x * f, y * f))); return v; } };
})();

// Biome.getTemperature / coldEnoughToSnow / shouldMeltFrozenOceanIcebergSlightly
export function biomeClimate(json) {
  const base = fr(json.temperature), frozen = json.temperature_modifier === 'frozen';
  return {
    base, frozen,
    temperature(x, y, z, seaLevel) {
      let t = base;
      if (frozen) {
        const large = fr(FROZEN.get2(x * 0.05, z * 0.05) * fr(7.0)), edge = BIOME_INFO_NOISE.get2(x * 0.2, z * 0.2);
        if (large + edge < 0.3 && BIOME_INFO_NOISE.get2(x * 0.09, z * 0.09) < 0.8) t = fr(0.2);
      }
      const snowLevel = seaLevel + 17;
      if (y > snowLevel) {
        const v = fr(TEMPERATURE_NOISE.get2(fr(x / 8.0), fr(z / 8.0)) * 8.0);
        return fr(t - fr(fr(fr(fr(v + y) - snowLevel) * fr(0.05)) / 40.0));
      }
      return t;
    },
  };
}

const tryJson = (loader, p) => { try { return loader.json(p); } catch { return null; } };
// ---------------------------------------------------------------- the material system
export function createSurfaceSystem(gen, biomeSource, loader) {
  const dc = gen.density, posRandom = dc.posRandom, seaLevel = gen.seaLevel, minY = gen.minY, height = gen.height, maxY = minY + height - 1;
  const settings = gen.settings;
  const defaultBlock = stateOf(settings.default_block ?? 'minecraft:stone');   // 26.4: no default block (rules decide)
  const noise = id => dc.noise(id);
  const surfaceNoise = noise('minecraft:surface'), surfaceSecondary = noise('minecraft:surface_secondary'), clayOffset = noise('minecraft:clay_bands_offset');
  const badPillar = noise('minecraft:badlands_pillar'), badRoof = noise('minecraft:badlands_pillar_roof'), badSurface = noise('minecraft:badlands_surface');
  const iceberg = noise('minecraft:iceberg_pillar'), icebergRoof = noise('minecraft:iceberg_pillar_roof'), icebergSurface = noise('minecraft:iceberg_surface');
  const randomFactories = new Map();
  const randomFactory = name => { let f = randomFactories.get(name); if (!f) randomFactories.set(name, f = posRandom.fromHashOf(name).forkPositional()); return f; };
  const prelim = dc.getSampler(settings.noise_router.chunk_surface_level);
  const clayBands = generateBands(posRandom.fromHashOf('minecraft:clay_bands'));
  const PACKED_ICE = STATES.id('minecraft:packed_ice'), SNOW_BLOCK = STATES.id('minecraft:snow_block'), GRASS = STATES.id('minecraft:grass_block'),
    MYCELIUM = STATES.id('minecraft:mycelium'), DIRT = STATES.id('minecraft:dirt');
  const B = name => biomeSource.ids.get(name);
  const UNCARVABLE = new Set((tryJson(loader, 'minecraft/tags/block/uncarvable.json')?.values ?? ['minecraft:bedrock']).map(n => STATES.id(n)));
  const climates = biomeSource.names.map(n => biomeClimate(loader.json(resPath(n, 'worldgen/biome'))));
  // WorldGenerationContext: max(level min y, generator min y), min(level height, generator gen depth)
  const anchorMinY = Math.max(minY, settings.noise.min_y), anchorHeight = Math.min(height, gen.genDepth ?? height);
  const resolveAnchor = a => a.absolute !== undefined ? a.absolute : a.above_bottom !== undefined ? anchorMinY + a.above_bottom
    : a.below_top !== undefined ? anchorHeight - 1 + anchorMinY - a.below_top : seaLevel + a.above_sea_level;

  function getSurfaceDepth(x, z) {
    return Math.trunc(surfaceNoise.get(x, 0.0, z) * 2.75 + 3.0 + posRandom.at(x, 0, z).nextDouble() * 0.25);
  }
  function getBand(x, y, z) {
    const off = Math.round(fr(clayOffset.get(x, 0.0, z) * 4.0));
    return clayBands[(y + off + 192) % 192];
  }

  // ---- MaterialRuleContext (one per buildSurface / topMaterial call; rules compiled against it)
  function makeContext() {
    const C = {
      uXZ: 0, uY: 0, blockX: 0, blockY: 0, blockZ: 0, gradX: 0, gradZ: 0, surfaceDepth: 0, waterHeight: 0, stoneAbove: 0, stoneBelow: 0,
      secU: -1, secondary: 0, minSurfU: -1, minSurface: 0, biomeU: -1, biome: -1,
      sctx: null, vol: null, prelimVol: null, prelimBuf: null, biomeGetter: null, prefills: [], zoom: null,
      begin(sctx, vol, biomeGetter) {
        this.sctx = sctx; this.vol = vol; this.biomeGetter = biomeGetter; this.prelimBuf = null;
        this.prelimVol = makeVolume(vol.sizeX, 1, vol.sizeZ, vol.minX, 0, vol.minZ);
        for (const p of this.prefills) p();
      },
      updateXZ(x, z, gx, gz) { this.uXZ++; this.uY++; this.blockX = x; this.blockZ = z; this.gradX = gx; this.gradZ = gz; this.surfaceDepth = getSurfaceDepth(x, z); },
      updateY(above, below, water, y) { this.uY++; this.blockY = y; this.waterHeight = water; this.stoneBelow = below; this.stoneAbove = above; },
      getSecondary() { if (this.secU !== this.uXZ) { this.secU = this.uXZ; this.secondary = surfaceSecondary.get(this.blockX, 0.0, this.blockZ); } return this.secondary; },
      getBiome() { if (this.biomeU !== this.uY) { this.biomeU = this.uY; this.biome = this.biomeGetter(this.blockX, this.blockY, this.blockZ); } return this.biome; },
      getMinSurfaceLevel() {
        if (this.minSurfU !== this.uXZ) {
          this.minSurfU = this.uXZ;
          const i = volIndex(this.prelimVol, this.blockX, 0, this.blockZ);
          let v;
          if (i !== -1) {
            if (!this.prelimBuf) { this.prelimBuf = new Float32Array(this.prelimVol.size); prelim.sampleVolume(this.sctx, this.prelimBuf, this.prelimVol); }
            v = this.prelimBuf[i];
          } else v = prelim.sampleValue(this.sctx, this.blockX, 0, this.blockZ);
          this.minSurface = Math.floor(v) + this.surfaceDepth - 8;
        }
        return this.minSurface;
      },
    };
    return C;
  }

  // ---- rule / condition compiler (JSON → closures over a context)
  const ruleJson = id => loader.json(resPath(id, 'worldgen/material_rule'));
  const condJson = id => loader.json(resPath(id, 'worldgen/material_condition'));
  function compileCond(j, C) {
    if (typeof j === 'string') return compileCond(condJson(j), C);
    switch (j.type.replace('minecraft:', '')) {
      case 'biome': {
        const set = new Uint8Array(biomeSource.names.length);
        for (const b of [].concat(j.biome_is)) { const id = B(b); if (id !== undefined) set[id] = 1; }
        const words = biomeSource.biomeWords(set);
        // C.zoom (stored-biome chunk pass): skip the zoom when no reachable quart column holds a biome of the set
        // (per block column; a column found excluded stays excluded, loaded chunk biomes never change)
        let u = -1, ex = false;
        return () => {
          if (C.biomeU === C.uY) return set[C.biome] === 1;
          if (u !== C.uXZ) { u = C.uXZ; ex = C.zoom !== null && C.zoom.excludes(C.blockX, C.blockZ, words); }
          return ex ? false : set[C.getBiome()] === 1;
        };
      }
      case 'noise_threshold': {
        const n = noise(j.noise), lo = j.min_threshold, hi = j.max_threshold, is3d = !!j.is_3d;
        let u = -1, v = 0;
        return is3d
          ? () => { if (u !== C.uY) { u = C.uY; v = n.get(C.blockX, C.blockY, C.blockZ); } return v >= lo && v <= hi; }
          : () => { if (u !== C.uXZ) { u = C.uXZ; v = n.get(C.blockX, 0.0, C.blockZ); } return v >= lo && v <= hi; };
      }
      case 'vertical_gradient': {
        const t = resolveAnchor(j.true_at_and_below), f = resolveAnchor(j.false_at_and_above), rf = randomFactory(j.random_name);
        return () => {
          const y = C.blockY;
          if (y <= t) return true;
          if (y >= f) return false;
          const prob = 1.0 + ((y - t) / (f - t)) * (0.0 - 1.0);
          return rf.at(C.blockX, y, C.blockZ).nextFloat() < prob;
        };
      }
      case 'y_above': {
        const a = resolveAnchor(j.anchor), m = j.surface_depth_multiplier, add = j.add_stone_depth;
        return () => C.blockY + (add ? C.stoneAbove : 0) >= a + C.surfaceDepth * m;
      }
      case 'water': {
        const off = j.offset, m = j.surface_depth_multiplier, add = j.add_stone_depth;
        return () => C.waterHeight === INT_MIN || C.blockY + (add ? C.stoneAbove : 0) >= C.waterHeight + off + C.surfaceDepth * m;
      }
      case 'temperature': return () => climates[C.getBiome()].temperature(C.blockX, C.blockY, C.blockZ, seaLevel) < fr(0.15);
      case 'steep': return () => C.gradX <= -4 || C.gradZ >= 4;
      case 'not': { const c = compileCond(j.invert, C); return () => !c(); }
      case 'hole': return () => C.surfaceDepth <= 0;
      case 'above_preliminary_surface': return () => C.blockY >= C.getMinSurfaceLevel();
      case 'stone_depth': {
        const ceiling = j.surface_type === 'ceiling', off = j.offset, addSD = j.add_surface_depth, range = j.secondary_depth_range;
        return () => {
          const sd = ceiling ? C.stoneBelow : C.stoneAbove;
          const sec = range === 0 ? 0 : Math.trunc(0.0 + ((C.getSecondary() - -1.0) / (1.0 - -1.0)) * (range - 0.0));
          return sd <= 1 + off + (addSD ? C.surfaceDepth : 0) + sec;
        };
      }
      default: throw new Error('material condition ' + j.type);
    }
  }
  function densityGetter(fnJson, doPrefill, C) {
    const s = dc.getSampler(fnJson);
    if (!doPrefill) return () => s.sampleValue(C.sctx, C.blockX, C.blockY, C.blockZ);
    let buf = null;
    C.prefills.push(() => { buf = new Float32Array(C.vol.size); s.sampleVolume(C.sctx, buf, C.vol); });
    return () => { const i = volIndex(C.vol, C.blockX, C.blockY, C.blockZ); return i === -1 ? s.sampleValue(C.sctx, C.blockX, C.blockY, C.blockZ) : buf[i]; };
  }
  // Runs of 2+ consecutive `condition(biome …)` rules in a sequence become one biome switch: the block's biome is looked
  // up once and only the rules whose set contains it run, in sequence order (each skipped one would have returned -1;
  // biome conditions are pure, so the result is the same).
  const resolvedRule = j => (typeof j === 'string' ? ruleJson(j) : j);
  const biomeCondSet = j => {
    j = resolvedRule(j);
    if (j.type.replace('minecraft:', '') !== 'condition') return null;
    const c = typeof j.if_true === 'string' ? condJson(j.if_true) : j.if_true;
    if (c.type.replace('minecraft:', '') !== 'biome') return null;
    const set = new Uint8Array(biomeSource.names.length);
    for (const b of [].concat(c.biome_is)) { const id = B(b); if (id !== undefined) set[id] = 1; }
    return set;
  };
  function biomeSwitches(seq, C) {
    const out = [];
    for (let i = 0; i < seq.length;) {
      let k = i;
      while (k < seq.length && biomeCondSet(seq[k])) k++;
      if (k - i < 2) { out.push(compileRule(seq[i], C)); i++; continue; }
      const sets = seq.slice(i, k).map(biomeCondSet), rules = seq.slice(i, k).map(r => compileRule(resolvedRule(r).then_run, C));
      const union = new Uint8Array(biomeSource.names.length);
      for (const st of sets) for (let b = 0; b < st.length; b++) union[b] |= st[b];
      const words = biomeSource.biomeWords(union);
      const lists = Array.from(union, (_, b) => Int32Array.from(sets.map((st, q) => (st[b] ? q : -1)).filter(q => q >= 0)));
      let u = -1, ex = false;
      out.push((x, y, z) => {
        if (C.biomeU !== C.uY) {
          if (u !== C.uXZ) { u = C.uXZ; ex = C.zoom !== null && C.zoom.excludes(C.blockX, C.blockZ, words); }
          if (ex) return -1;
        }
        const l = lists[C.getBiome()];
        for (let q = 0; q < l.length; q++) { const s = rules[l[q]](x, y, z); if (s !== -1) return s; }
        return -1;
      });
      i = k;
    }
    return out;
  }
  function compileRule(j, C) {
    if (typeof j === 'string') return compileRule(ruleJson(j), C);
    switch (j.type.replace('minecraft:', '')) {
      case 'block': { const s = stateOf(j.result_state); return () => s; }
      case 'bandlands': return (x, y, z) => getBand(x, y, z);
      case 'sequence': {
        if (j.sequence.length === 1) return compileRule(j.sequence[0], C);
        const rs = biomeSwitches(j.sequence, C), n = rs.length;
        if (n === 1) return rs[0];
        return (x, y, z) => { for (let i = 0; i < n; i++) { const s = rs[i](x, y, z); if (s !== -1) return s; } return -1; };
      }
      case 'condition': { const c = compileCond(j.if_true, C), r = compileRule(j.then_run, C); return (x, y, z) => (c() ? r(x, y, z) : -1); }
      case 'ore_vein': {
        const density = densityGetter(j.density, true, C), richness = densityGetter(j.richness, true, C), gap = densityGetter(j.filler_gap, false, C);
        const rf = randomFactory('minecraft:ore'), ore = stateOf(j.ore_block), raw = stateOf(j.raw_ore_block), filler = stateOf(j.filler_block), rawChance = fr(j.raw_ore_chance);
        return (x, y, z) => {
          const d = density();
          if (d <= 0) return -1;
          const r = rf.at(x, y, z);
          if (r.nextFloat() > d) return -1;
          const rich = richness();
          if (r.nextFloat() < rich && gap() < 0) return r.nextFloat() < rawChance ? raw : ore;
          return filler;
        };
      }
      default: throw new Error('material rule ' + j.type);
    }
  }
  const rootRule = settings.material_rule;
  const mainC = makeContext(), mainRule = compileRule(rootRule, mainC);
  const topC = makeContext(), topRule = compileRule(rootRule, topC);

  // ---- chunk model
  // newChunk: noise fill with the chunk's caching context and aquifer kept (later stages reuse them like NoiseChunk).
  function newChunk(cx, cz, fields = {}, part = {}) {   // part: {yMin, yMax} (a preview: terrain.js fillChunk)
    const fill = gen.fillChunk(cx, cz, fields, { keepContext: true, ...part });
    const map = fill.palette.map(n => STATES.id(n));
    const blocks = new Uint16Array(fill.blocks.length);
    for (let i = 0; i < blocks.length; i++) blocks[i] = map[fill.blocks[i]];
    const chunk = { cx, cz, minY, height, blocks, hm: new Int32Array(256), ctx: fill.ctx, aquifer: fill.aquifer, fill, postProcess: [] };
    for (let i = 0; i < 256; i++) primeColumn(chunk, i & 15, i >> 4);
    return chunk;
  }
  return { newChunk, buildSurface, buildTerrain264, topMaterial, getSurfaceDepth, climates, mainRule, defaultBlock, STATES };

  // 26.4 ChunkTerrainBuilder.fillChunk: one pass over the noise columns (NoiseChunk.prepareColumn) that places fluids,
  // runs the material rules on solid blocks and applies the carving mask (built beforehand) in the same loop.
  //  * column tops / surface gradients come from the noise column (top non-air block), not a live heightmap;
  //  * the rule context's prefill volume is the chunk up to the highest noise block (not rounded to a section);
  //  * a carved block whose rule result isn't #uncarvable takes the aquifer substance (air: not placed); the first solid
  //    block below carved surface blocks is re-evaluated as a surface block when its rule gives dirt (was topMaterial);
  //  * eroded-badlands pillars extend the noise column before its rules; frozen-ocean icebergs skip carved blocks.
  function buildTerrain264(chunk, carving = null) {
    const { cx, cz, blocks } = chunk, minBX = cx << 4, minBZ = cz << 4, codes = chunk.fill.blocks;
    const nMin = gen.noiseMinY, nH = gen.noiseHeight, yOff = nMin - minY;
    const code = (x, iy, z) => codes[((iy + yOff) * 16 + z) * 16 + x];   // 0 air, 1 solid, 2 default fluid, 3 lava
    const FLUID = [AIR_ID, -1, WATER_ID, LAVA_ID];
    // NoiseChunk.columnMaxYs: the top non-air index of every noise column
    const colMax = new Int32Array(256);
    let maxIdx = -1;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      let t = -1;
      for (let iy = nH - 1; iy >= 0; iy--) if (code(x, iy, z) !== 0) { t = iy; break; }
      colMax[x + z * 16] = t; if (t > maxIdx) maxIdx = t;
    }
    blocks.fill(AIR_ID); chunk.hm.fill(minY);   // the game fills an empty chunk
    const top = Math.max(maxIdx + 1, 1);   // NoiseChunk.volumeWithBlocks: noise min y .. the highest noise block
    const vol = makeVolume(16, top, 16, minBX, nMin, minBZ);
    const C = mainC, zoom = biomeSource.chunkZoom(cx, cz);
    C.zoom = zoom;
    C.begin(chunk.ctx, vol, zoom.idAt);
    const ERODED = B('minecraft:eroded_badlands'), FROZEN_OCEAN = B('minecraft:frozen_ocean'), DEEP_FROZEN = B('minecraft:deep_frozen_ocean');
    const col = new Int8Array(nH), aquifer = chunk.aquifer;
    const cm = (x, z) => colMax[x + z * 16];
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      const bx = minBX + x, bz = minBZ + z;
      let topIdx = cm(x, z);
      for (let iy = 0; iy < nH; iy++) col[iy] = code(x, iy, z);
      const initialHeight = nMin + topIdx + 1;
      const surfaceBiome = zoom.idAt(bx, initialHeight, bz);
      if (surfaceBiome === ERODED) topIdx = erodedBadlands264(col, topIdx, bx, bz);
      const carved = carving && carving.colAny[z + (x << 4)] ? y => carving.isCarved(x, z, y) : null;
      // fillColumn
      C.updateXZ(bx, bz, cm(Math.min(x + 1, 15), z) - cm(Math.max(x - 1, 0), z), cm(x, Math.min(z + 1, 15)) - cm(x, Math.max(z - 1, 0)));
      let solidAbove = 0, fluidHeight = INT_MIN, nextCeiling = INT_MAX, carvedTop = false;
      for (let iy = topIdx; iy >= 0; iy--) {
        const by = nMin + iy, inRange = by >= minY && by <= maxY, isCarved = carved !== null && carved(by), c = col[iy];
        if (c === 0) { solidAbove = 0; fluidHeight = INT_MIN; carvedTop &&= isCarved; }
        else if (c !== 1) {
          if (fluidHeight === INT_MIN) fluidHeight = by + 1;
          if (inRange) setBlock(chunk, x, by, z, FLUID[c]);
          carvedTop &&= isCarved;
        } else {
          if (iy <= nextCeiling) {   // NoiseColumn.getCeilingBelowIndex
            nextCeiling = WAY_BELOW_MIN_Y;
            for (let p = iy - 1; p >= 0; p--) if (col[p] !== 1) { nextCeiling = p + 1; break; }
          }
          solidAbove++;
          if (!inRange) continue;
          const below = iy - nextCeiling + 1;
          C.updateY(solidAbove, below, fluidHeight, by);
          let s = mainRule(bx, by, bz);
          if (isCarved && (s === -1 || !UNCARVABLE.has(s))) {
            const sub = aquifer.computeSubstance(bx, by, bz, 0.0);
            if (sub === 0) { carvedTop ||= solidAbove === 1; continue; }
            if (sub !== -1) { carvedTop ||= solidAbove === 1; setBlock(chunk, x, by, z, FLUID[sub]); continue; }
          }
          if (carvedTop) {
            if (s === DIRT) { C.updateY(1, below, fluidHeight, by); s = mainRule(bx, by, bz); }
            carvedTop = false;
          }
          if (s !== -1) setBlock(chunk, x, by, z, s);
        }
      }
      if (surfaceBiome === FROZEN_OCEAN || surfaceBiome === DEEP_FROZEN)
        frozenOcean(chunk, C.getMinSurfaceLevel(), surfaceBiome, x, z, bx, bz, initialHeight, carved ?? undefined);
    }
  }
  // SurfaceExtensions.extendErodedBadlands on the noise column (codes, 1 = solid); returns the new top index
  function erodedBadlands264(col, topIdx, bx, bz) {
    const nMin = gen.noiseMinY, nH = col.length;
    const buffer = Math.min(Math.abs(badSurface.get(bx, 0.0, bz) * 8.25), fr(badPillar.get(bx * 0.2, 0.0, bz * 0.2) * 15.0));
    if (buffer <= 0.0) return topIdx;
    const floor = Math.abs(badRoof.get(bx * 0.75, 0.0, bz * 0.75) * 1.5);
    const startY = Math.min(Math.floor(64.0 + Math.min(buffer * buffer * 2.5, Math.ceil(floor * 50.0) + 24.0)), nMin + nH - 1);
    if (nMin + topIdx + 1 > startY) return topIdx;
    const at = y => (y - nMin >= 0 && y - nMin < nH ? col[y - nMin] : 0);
    for (let y = startY; y >= nMin; y--) {
      const c = at(y);
      if (c === 1) break;
      if (c === 2) return topIdx;   // water
    }
    for (let y = startY; y >= nMin && at(y) === 0; y--) { col[y - nMin] = 1; topIdx = Math.max(topIdx, y - nMin); }
    return topIdx;
  }

  function buildSurface(chunk, { floor = minY } = {}) {   // floor: rules stop there (a preview); exact chunks: the world's bottom
    const { cx, cz, blocks } = chunk, minBX = cx << 4, minBZ = cz << 4;
    let top = -1;
    for (let s = (height >> 4) - 1; s >= 0 && top < 0; s--) { const o = s * 4096; for (let i = 0; i < 4096; i++) if (!STATES.air[blocks[o + i]]) { top = s; break; } }
    const maxBlockY = (top < 0 ? (minY >> 4) - 1 : (minY >> 4) + top) * 16 + 15;
    const vol = makeVolume(16, Math.max(maxBlockY - minY + 1, 1), 16, minBX, minY, minBZ);
    const C = mainC, zoom = biomeSource.chunkZoom(cx, cz);
    C.zoom = zoom;
    C.begin(chunk.ctx, vol, zoom.idAt);
    const ERODED = B('minecraft:eroded_badlands'), FROZEN_OCEAN = B('minecraft:frozen_ocean'), DEEP_FROZEN = B('minecraft:deep_frozen_ocean');
    const get = (x, y, z) => blocks[((y - minY) * 16 + z) * 16 + x];
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      const bx = minBX + x, bz = minBZ + z;
      const startingHeight = chunk.hm[z * 16 + x];     // getHeight + 1 = first available
      const surfaceBiome = zoom.idAt(bx, startingHeight, bz);
      if (surfaceBiome === ERODED) erodedBadlands(chunk, x, z, bx, bz, startingHeight);
      const h = chunk.hm[z * 16 + x];
      C.updateXZ(bx, bz, gradX(chunk, x, z), gradZ(chunk, x, z));
      let stoneAbove = 0, waterHeight = INT_MIN, nextCeiling = INT_MAX;
      for (let y = h; y >= floor; y--) {
        const old = y > maxY ? AIR_ID : get(x, y, z);
        if (STATES.air[old]) { stoneAbove = 0; waterHeight = INT_MIN; }
        else if (STATES.fluid[old]) { if (waterHeight === INT_MIN) waterHeight = y + 1; }
        else {
          if (nextCeiling >= y) {
            nextCeiling = WAY_BELOW_MIN_Y;
            for (let ly = y - 1; ly >= minY - 1; ly--) {
              const s = ly < minY ? AIR_ID : get(x, ly, z);   // below the world: void air
              if (STATES.air[s] || STATES.fluid[s]) { nextCeiling = ly + 1; break; }
            }
          }
          stoneAbove++;
          C.updateY(stoneAbove, y - nextCeiling + 1, waterHeight, y);
          if (y >= minY && y <= maxY) {
            const s = mainRule(bx, y, bz);
            if (s !== -1) setBlock(chunk, x, y, z, s);
          }
        }
      }
      if (surfaceBiome === FROZEN_OCEAN || surfaceBiome === DEEP_FROZEN) frozenOcean(chunk, C.getMinSurfaceLevel(), surfaceBiome, x, z, bx, bz, startingHeight);
    }
  }

  function erodedBadlands(chunk, x, z, bx, bz, h) {
    const buffer = Math.min(Math.abs(badSurface.get(bx, 0.0, bz) * 8.25), fr(badPillar.get(bx * 0.2, 0.0, bz * 0.2) * 15.0));
    if (buffer <= 0.0) return;
    const floor = Math.abs(badRoof.get(bx * 0.75, 0.0, bz * 0.75) * 1.5);
    const startY = Math.floor(64.0 + Math.min(buffer * buffer * 2.5, Math.ceil(floor * 50.0) + 24.0));
    if (h > startY) return;
    for (let y = startY; y >= minY; y--) {
      const s = getBlock(chunk, x, y, z);
      if (s === defaultBlock) break;
      if (STATES.water[s]) return;
    }
    for (let y = startY; y >= minY && STATES.air[getBlock(chunk, x, y, z)]; y--) setBlock(chunk, x, y, z, defaultBlock);
  }

  function frozenOcean(chunk, minSurface, biome, x, z, bx, bz, h, carved = () => false) {
    const ice = Math.min(Math.abs(icebergSurface.get(bx, 0.0, bz) * 8.25), fr(iceberg.get(bx * 1.28, 0.0, bz * 1.28) * 15.0));
    if (ice <= 1.8) return;
    const roof = Math.abs(icebergRoof.get(bx * 1.17, 0.0, bz * 1.17) * 1.5);
    let top = Math.min(ice * ice * 1.2, Math.ceil(roof * 40.0) + 14.0);
    if (climates[biome].temperature(bx, seaLevel, bz, seaLevel) > fr(0.1)) top -= 2.0;
    if (top <= 2.0) return;
    const bottom = seaLevel - top - 7.0;
    top += seaLevel;
    const r = posRandom.at(bx, 0, bz);
    const maxSnow = 2 + r.nextIntBound(4), minSnowH = seaLevel + 18 + r.nextIntBound(10);
    let snow = 0;
    const topI = Math.trunc(top), botI = Math.trunc(bottom);
    for (let y = Math.max(h, topI + 1); y >= minSurface; y--) {
      const s = getBlock(chunk, x, y, z);
      if ((STATES.air[s] && y < topI && r.nextDouble() > 0.01) || (STATES.water[s] && y > botI && y < seaLevel && r.nextDouble() > 0.15)) {
        if (snow <= maxSnow && y > minSnowH) { if (!carved(y)) setBlock(chunk, x, y, z, SNOW_BLOCK); snow++; }
        else if (!carved(y)) setBlock(chunk, x, y, z, PACKED_ICE);
      }
    }
  }

  // MaterialSystem.topMaterial (carver grass fix-up): fresh context over a 1×1×1 volume at pos, point-path zoomed biomes.
  function topMaterial(chunk, x, y, z, underFluid) {
    const bx = (chunk.cx << 4) + x, bz = (chunk.cz << 4) + z;
    const C = topC;
    C.begin(chunk.ctx, makeVolume(1, 1, 1, bx, y, bz), (X, Y, Z) => biomeSource.biomeIdAtUncached(X, Y, Z));
    C.updateXZ(bx, bz, gradX(chunk, x, z), gradZ(chunk, x, z));
    C.updateY(1, 1, underFluid ? y + 1 : INT_MIN, y);
    return topRule(bx, y, bz);
  }

  function gradX(chunk, x, z) { return chunk.hm[z * 16 + Math.min(x + 1, 15)] - chunk.hm[z * 16 + Math.max(x - 1, 0)]; }
  function gradZ(chunk, x, z) { return chunk.hm[Math.min(z + 1, 15) * 16 + x] - chunk.hm[Math.max(z - 1, 0) * 16 + x]; }
}

// ---------------------------------------------------------------- chunk helpers (ProtoChunk get/set + WORLD_SURFACE_WG)
export function getBlock(chunk, x, y, z) {
  if (y < chunk.minY || y >= chunk.minY + chunk.height) return AIR_ID;
  return chunk.blocks[((y - chunk.minY) * 16 + z) * 16 + x];
}
// ProtoChunk.setBlockState + Heightmap.update (WORLD_SURFACE_WG: not air). hm holds firstAvailable (top non-air + 1).
export function setBlock(chunk, x, y, z, s) {
  const minY = chunk.minY;
  if (y < minY || y >= minY + chunk.height) return;
  const i = ((y - minY) * 16 + z) * 16 + x;
  // setting air into an all-air section is a no-op (a section holding the replaced block isn't all air: no scan then)
  if (STATES.air[s] && STATES.air[chunk.blocks[i]] && sectionEmpty(chunk, (y - minY) >> 4)) return;
  chunk.blocks[i] = s;
  const hi = z * 16 + x, first = chunk.hm[hi];
  if (y <= first - 2) return;
  if (!STATES.air[s]) { if (y >= first) chunk.hm[hi] = y + 1; }
  else if (first - 1 === y) {
    for (let yy = y - 1; yy >= minY; yy--) if (!STATES.air[chunk.blocks[((yy - minY) * 16 + z) * 16 + x]]) { chunk.hm[hi] = yy + 1; return; }
    chunk.hm[hi] = minY;
  }
}
function sectionEmpty(chunk, s) {
  // the last non-air block found in the section, if it is still there, settles it (carvers ask again and again in the same
  // sections; the scan below otherwise starts from the section's first block every time)
  const o = s * 4096, b = chunk.blocks, seen = chunk.secNonAir ??= new Int32Array(chunk.height >> 4).fill(-1), k = seen[s];
  if (k >= 0 && !STATES.air[b[k]]) return false;
  for (let i = 0; i < 4096; i++) if (!STATES.air[b[o + i]]) { seen[s] = o + i; return false; }
  return true;
}
export function primeColumn(chunk, x, z) {
  const { minY, height, blocks } = chunk;
  for (let y = minY + height - 1; y >= minY; y--) if (!STATES.air[blocks[((y - minY) * 16 + z) * 16 + x]]) { chunk.hm[z * 16 + x] = y + 1; return; }
  chunk.hm[z * 16 + x] = minY;
}
function volIndex(v, x, y, z) {
  const ix = x - v.minX, iy = y - v.minY, iz = z - v.minZ;
  if (ix < 0 || iy < 0 || iz < 0 || ix >= v.sizeX || iy >= v.sizeY || iz >= v.sizeZ) return -1;
  return iy + (ix + iz * v.sizeX) * v.sizeY;
}

function generateBands(r) {
  const T = STATES.id('minecraft:terracotta'), O = STATES.id('minecraft:orange_terracotta'), Y = STATES.id('minecraft:yellow_terracotta'),
    BR = STATES.id('minecraft:brown_terracotta'), R = STATES.id('minecraft:red_terracotta'), W = STATES.id('minecraft:white_terracotta'),
    LG = STATES.id('minecraft:light_gray_terracotta');
  const bands = new Uint16Array(192).fill(T);
  for (let i = 0; i < 192; i++) { i += r.nextIntBound(5) + 1; if (i < 192) bands[i] = O; }
  const make = (base, s) => {
    const count = r.nextIntBound(15 - 6 + 1) + 6;
    for (let i = 0; i < count; i++) {
      const w = base + r.nextIntBound(3), start = r.nextIntBound(192);
      for (let p = 0; start + p < 192 && p < w; p++) bands[start + p] = s;
    }
  };
  make(1, Y); make(2, BR); make(1, R);
  const whites = r.nextIntBound(15 - 9 + 1) + 9;
  for (let i = 0, start = 0; i < whites && start < 192; start += r.nextIntBound(16) + 4) {
    bands[start] = W;
    if (start - 1 > 0 && r.nextBoolean()) bands[start - 1] = LG;
    if (start + 1 < 192 && r.nextBoolean()) bands[start + 1] = LG;
    i++;
  }
  return bands;
}
