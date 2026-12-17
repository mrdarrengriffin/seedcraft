// The surface of the 1.18 – 26.2 world generator: SurfaceSystem.buildSurface with the noise settings' `surface_rule`
// (SurfaceRules), the eroded-badlands and frozen-ocean extensions, and topMaterial for the carvers' grass fix-up. Doubles
// throughout; the rules only replace blocks that are still the default block (stone), so ore-vein blocks keep their state.
//
//   const ss = createLegacySurface(gen, biomeSource, loader);   // gen: legacy/terrain.js
//   const chunk = ss.newChunk(cx, cz);   // noise fill → { blocks, hm (WORLD_SURFACE_WG first free y), aquifer, … }
//   ss.buildSurface(chunk);

import { STATES, getBlock, setBlock, primeColumn, biomeClimate } from '../surface.js';

const fr = Math.fround;
const INT_MIN = -2147483648, INT_MAX = 2147483647, WAY_BELOW_MIN_Y = -32512;
const stateOf = s => STATES.id(typeof s === 'string' ? s : s.Name + (s.Properties ? '[' + Object.keys(s.Properties).sort().map(k => k + '=' + s.Properties[k]).join(',') + ']' : ''));
const tryJson = (loader, p) => { try { return loader.json(p); } catch { return null; } };
const lerp = (a, p0, p1) => p0 + a * (p1 - p0);

export function createLegacySurface(gen, biomeSource, loader) {
  const dc = gen.density, posRandom = dc.posRandom, seaLevel = gen.seaLevel, minY = gen.minY, height = gen.height, maxY = minY + height - 1;
  const settings = gen.settings, defaultBlock = gen.DEFAULT;
  const noise = id => dc.noise(id);
  const surfaceNoise = noise('minecraft:surface'), surfaceSecondary = noise('minecraft:surface_secondary'), clayOffset = noise('minecraft:clay_bands_offset');
  const badPillar = noise('minecraft:badlands_pillar'), badRoof = noise('minecraft:badlands_pillar_roof'), badSurface = noise('minecraft:badlands_surface');
  const iceberg = noise('minecraft:iceberg_pillar'), icebergRoof = noise('minecraft:iceberg_pillar_roof'), icebergSurface = noise('minecraft:iceberg_surface');
  const randomFactories = new Map();
  const randomFactory = name => { let f = randomFactories.get(name); if (!f) randomFactories.set(name, f = posRandom.fromHashOf(name).forkPositional()); return f; };
  const clayBands = generateBands(posRandom.fromHashOf('minecraft:clay_bands'));
  const PACKED_ICE = STATES.id('minecraft:packed_ice'), SNOW_BLOCK = STATES.id('minecraft:snow_block');
  const B = name => biomeSource.ids.get(name);
  const climates = biomeSource.names.map(n => { const j = tryJson(loader, `minecraft/worldgen/biome/${n.slice(10)}.json`); return j ? biomeClimate(j) : null; });
  const anchorMinY = Math.max(minY, settings.noise.min_y), anchorHeight = Math.min(height, gen.genDepth ?? height);
  const resolveAnchor = a => a.absolute !== undefined ? a.absolute : a.above_bottom !== undefined ? anchorMinY + a.above_bottom
    : a.below_top !== undefined ? anchorHeight - 1 + anchorMinY - a.below_top : seaLevel + a.above_sea_level;

  const getSurfaceDepth = (x, z) => Math.trunc(surfaceNoise.get(x, 0.0, z) * 2.75 + 3.0 + posRandom.at(x, 0, z).nextDouble() * 0.25);
  const getBand = (x, y, z) => clayBands[(y + Math.round(clayOffset.get(x, 0.0, z) * 4.0) + 192) % 192];

  // ---- SurfaceRules.Context
  function makeContext() {
    return {
      uXZ: 0, uY: 0, blockX: 0, blockY: 0, blockZ: 0, chunk: null, surfaceDepth: 0, waterHeight: 0, stoneAbove: 0, stoneBelow: 0,
      secU: -1, secondary: 0, minSurfU: -1, minSurface: 0, biomeU: -1, biome: -1, cellOrigin: null, cell: [0, 0, 0, 0], biomeGetter: null,
      updateXZ(x, z) { this.uXZ++; this.uY++; this.blockX = x; this.blockZ = z; this.surfaceDepth = getSurfaceDepth(x, z); },
      updateY(above, below, water, y) { this.uY++; this.blockY = y; this.waterHeight = water; this.stoneBelow = below; this.stoneAbove = above; },
      getSecondary() { if (this.secU !== this.uXZ) { this.secU = this.uXZ; this.secondary = surfaceSecondary.get(this.blockX, 0.0, this.blockZ); } return this.secondary; },
      getBiome() { if (this.biomeU !== this.uY) { this.biomeU = this.uY; this.biome = this.biomeGetter(this.blockX, this.blockY, this.blockZ); } return this.biome; },
      // the preliminary surface level, interpolated between the corners of the block's 16 × 16 cell
      getMinSurfaceLevel() {
        if (this.minSurfU !== this.uXZ) {
          this.minSurfU = this.uXZ;
          const cx = this.blockX >> 4, cz = this.blockZ >> 4, key = cx + ',' + cz;
          if (this.cellOrigin !== key) {
            this.cellOrigin = key;
            const p = gen.preliminarySurfaceLevel;
            this.cell[0] = p(cx << 4, cz << 4); this.cell[1] = p((cx + 1) << 4, cz << 4);
            this.cell[2] = p(cx << 4, (cz + 1) << 4); this.cell[3] = p((cx + 1) << 4, (cz + 1) << 4);
          }
          const a1 = fr((this.blockX & 15) / 16), a2 = fr((this.blockZ & 15) / 16), c = this.cell;
          this.minSurface = ((Math.floor(lerp(a2, lerp(a1, c[0], c[1]), lerp(a1, c[2], c[3]))) | 0) + this.surfaceDepth - 8) | 0;   // Mth.floor, int sums
        }
        return this.minSurface;
      },
    };
  }

  // ---- rule / condition compiler (surface_rule JSON → closures over a context)
  function compileCond(j, C) {
    switch (j.type.replace('minecraft:', '')) {
      case 'biome': {
        const set = new Uint8Array(biomeSource.names.length);
        for (const b of [].concat(j.biome_is)) { const id = B(b); if (id !== undefined) set[id] = 1; }
        return () => set[C.getBiome()] === 1;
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
          return rf.at(C.blockX, y, C.blockZ).nextFloat() < 1.0 + ((y - t) / (f - t)) * (0.0 - 1.0);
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
      case 'steep': return () => steep(C);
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
      default: throw new Error('surface condition ' + j.type);
    }
  }
  // SurfaceRules.Context.SteepMaterialCondition: the live WORLD_SURFACE_WG heights of the neighbouring columns (clamped to the chunk)
  function steep(C) {
    const hm = C.chunk.hm, x = C.blockX & 15, z = C.blockZ & 15;
    if (hm[Math.min(z + 1, 15) * 16 + x] >= hm[Math.max(z - 1, 0) * 16 + x] + 4) return true;
    return hm[z * 16 + Math.max(x - 1, 0)] >= hm[z * 16 + Math.min(x + 1, 15)] + 4;
  }
  function compileRule(j, C) {
    switch (j.type.replace('minecraft:', '')) {
      case 'block': { const s = stateOf(j.result_state); return () => s; }
      case 'bandlands': return (x, y, z) => getBand(x, y, z);
      case 'sequence': {
        const rs = j.sequence.map(r => compileRule(r, C)), n = rs.length;
        if (n === 1) return rs[0];
        return (x, y, z) => { for (let i = 0; i < n; i++) { const s = rs[i](x, y, z); if (s !== -1) return s; } return -1; };
      }
      case 'condition': { const c = compileCond(j.if_true, C), r = compileRule(j.then_run, C); return (x, y, z) => (c() ? r(x, y, z) : -1); }
      default: throw new Error('surface rule ' + j.type);
    }
  }
  const mainC = makeContext(), mainRule = compileRule(settings.surface_rule, mainC);
  const topC = makeContext(), topRule = compileRule(settings.surface_rule, topC);

  function newChunk(cx, cz, fields = {}) {
    const fill = gen.fillChunk(cx, cz, fields);
    const chunk = { cx, cz, minY, height, blocks: fill.blocks, hm: new Int32Array(256), aquifer: fill.aquifer, fill, postProcess: fill.postProcess, legacy: true };
    for (let i = 0; i < 256; i++) primeColumn(chunk, i & 15, i >> 4);
    return chunk;
  }

  function buildSurface(chunk) {
    const { cx, cz } = chunk, minBX = cx << 4, minBZ = cz << 4;
    const C = mainC, zoom = biomeSource.chunkZoom(cx, cz);
    C.chunk = chunk; C.biomeGetter = zoom.idAt;
    const ERODED = B('minecraft:eroded_badlands'), FROZEN_OCEAN = B('minecraft:frozen_ocean'), DEEP_FROZEN = B('minecraft:deep_frozen_ocean');
    const legacyRandom = !!settings.legacy_random_source;
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
      const bx = minBX + x, bz = minBZ + z;
      const startingHeight = chunk.hm[z * 16 + x];   // getHeight + 1
      const surfaceBiome = zoom.idAt(bx, legacyRandom ? 0 : startingHeight, bz);
      if (surfaceBiome === ERODED) erodedBadlands(chunk, x, z, bx, bz, startingHeight);
      const h = chunk.hm[z * 16 + x];
      C.updateXZ(bx, bz);
      let stoneAbove = 0, waterHeight = INT_MIN, nextCeiling = INT_MAX;
      for (let y = h; y >= minY; y--) {
        const old = getBlock(chunk, x, y, z);
        if (STATES.air[old]) { stoneAbove = 0; waterHeight = INT_MIN; }
        else if (STATES.fluid[old]) { if (waterHeight === INT_MIN) waterHeight = y + 1; }
        else {
          if (nextCeiling >= y) {
            nextCeiling = WAY_BELOW_MIN_Y;
            for (let ly = y - 1; ly >= minY - 1; ly--) {
              const s = getBlock(chunk, x, ly, z);
              if (STATES.air[s] || STATES.fluid[s]) { nextCeiling = ly + 1; break; }
            }
          }
          stoneAbove++;
          C.updateY(stoneAbove, y - nextCeiling + 1, waterHeight, y);
          if (old === defaultBlock) {
            const s = mainRule(bx, y, bz);
            if (s !== -1) setBlock(chunk, x, y, z, s);
          }
        }
      }
      if (surfaceBiome === FROZEN_OCEAN || surfaceBiome === DEEP_FROZEN) frozenOcean(chunk, C.getMinSurfaceLevel(), surfaceBiome, x, z, bx, bz, startingHeight);
    }
  }

  function erodedBadlands(chunk, x, z, bx, bz, h) {
    const buffer = Math.min(Math.abs(badSurface.get(bx, 0.0, bz) * 8.25), badPillar.get(bx * 0.2, 0.0, bz * 0.2) * 15.0);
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

  function frozenOcean(chunk, minSurface, biome, x, z, bx, bz, h) {
    const ice = Math.min(Math.abs(icebergSurface.get(bx, 0.0, bz) * 8.25), iceberg.get(bx * 1.28, 0.0, bz * 1.28) * 15.0);
    if (ice <= 1.8) return;
    const roof = Math.abs(icebergRoof.get(bx * 1.17, 0.0, bz * 1.17) * 1.5);
    let top = Math.min(ice * ice * 1.2, Math.ceil(roof * 40.0) + 14.0);
    if (climates[biome].temperature(bx, seaLevel, bz, seaLevel) > fr(0.1)) top -= 2.0;
    let bottom;
    if (top > 2.0) { bottom = seaLevel - top - 7.0; top += seaLevel; } else { top = 0.0; bottom = 0.0; }
    const r = posRandom.at(bx, 0, bz);
    const maxSnow = 2 + r.nextIntBound(4), minSnowH = seaLevel + 18 + r.nextIntBound(10);
    let snow = 0;
    const topI = Math.trunc(top), botI = Math.trunc(bottom);
    for (let y = Math.max(h, topI + 1); y >= minSurface; y--) {
      const s = getBlock(chunk, x, y, z);
      if ((STATES.air[s] && y < topI && r.nextDouble() > 0.01) || (STATES.water[s] && y > botI && y < seaLevel && bottom !== 0.0 && r.nextDouble() > 0.15)) {
        if (snow <= maxSnow && y > minSnowH) { setBlock(chunk, x, y, z, SNOW_BLOCK); snow++; }
        else setBlock(chunk, x, y, z, PACKED_ICE);
      }
    }
  }

  // SurfaceSystem.topMaterial (carver grass fix-up): a fresh context, point-path zoomed biomes
  function topMaterial(chunk, x, y, z, underFluid) {
    const bx = (chunk.cx << 4) + x, bz = (chunk.cz << 4) + z, C = topC;
    C.chunk = chunk; C.biomeGetter = (X, Y, Z) => biomeSource.biomeIdAtUncached(X, Y, Z);
    C.cellOrigin = null; C.minSurfU = -1;
    C.updateXZ(bx, bz);
    C.updateY(1, 1, underFluid ? y + 1 : INT_MIN, y);
    return topRule(bx, y, bz);
  }

  return { newChunk, buildSurface, topMaterial, getSurfaceDepth, climates, defaultBlock, STATES };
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
