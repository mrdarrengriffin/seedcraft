// The noise fill of the 1.18 – 26.2 world generator (NoiseBasedChunkGenerator.doFill, NoiseChunk, Aquifer.NoiseBasedAquifer,
// OreVeinifier), in doubles. Before 26.3 the noise router holds everything (final density, the aquifer's noises, the ore vein
// noises) and ore veins are part of the fill; the surface comes from `surface_rule` (legacy/surface.js).
//
//   const gen = createLegacyGenerator(seed, loader, { settings: 'minecraft:overworld' });
//   const fill = gen.fillChunk(cx, cz);   // { blocks: Uint16Array of STATES ids, aquifer, postProcess, … }; the chunk's
//                                         // NoiseChunk stays open (gen.density.nc) for the surface and carvers
//
// The object has the shape of terrain.js createGenerator's (router samplers for the biome source, minY, height, …), so the
// biome source works on it unchanged; `legacy: true` tells the other stages apart.

import { createLegacyDensity, K_POINT, K_SINGLE, K_CHUNK } from './density.js';
import { useWorldgenVersion } from '../version.js';
import { STATES } from '../surface.js';

const WAY_BELOW_MIN_Y = -32512, INT_MIN = -2147483648;
const fr = Math.fround;

export function createLegacyGenerator(seed, loader, { settings: settingsId = 'minecraft:overworld', dimensionType = null, version = '26.2' } = {}) {
  seed = BigInt.asIntN(64, BigInt(seed));
  const [ns, p] = settingsId.split(':');
  const settings = loader.json(`${ns}/worldgen/noise_settings/${p}.json`);
  useWorldgenVersion(version);
  const dc = createLegacyDensity(seed, loader, { legacyRandom: !!settings.legacy_random_source });
  const dt = !dimensionType ? null : typeof dimensionType === 'string' ? loader.json(`${dimensionType.split(':')[0]}/dimension_type/${dimensionType.split(':')[1]}.json`) : dimensionType;
  const seaLevel = settings.sea_level;
  const minY = dt ? dt.min_y : settings.noise.min_y, height = dt ? dt.height : settings.noise.height;
  const noiseMinY = Math.max(settings.noise.min_y, minY);
  const noiseHeight = Math.min(settings.noise.min_y + settings.noise.height, minY + height) - noiseMinY;
  const genDepth = settings.noise.height;
  const cellW = settings.noise.size_horizontal * 4, cellH = settings.noise.size_vertical * 4;
  const R = settings.noise_router;
  const f = {};
  for (const k of Object.keys(R)) f[k] = dc.fn(R[k]);
  // the biome source reads the six climate functions as samplers; the climate sampler casts each value to float
  const router = {};
  for (const k of ['temperature', 'vegetation', 'continents', 'erosion', 'depth', 'ridges']) {
    const g = f[k];
    router[k] = {
      sample: (x, y, z) => g(x, y, z, K_POINT),
      sampler: {
        sampleValue: (ctx, x, y, z) => fr(g(x, y, z, K_POINT)),
        sampleVolume(ctx, out, v) {
          let i = 0;
          for (let z = 0; z < v.sizeZ; z++) for (let x = 0; x < v.sizeX; x++) for (let y = 0; y < v.sizeY; y++, i++)
            out[i] = fr(g(v.minX + x * v.stepX, v.minY + y * v.stepY, v.minZ + z * v.stepZ, K_POINT));
        },
      },
    };
  }
  const blockName = b => (typeof b === 'string' ? b : b.Name);
  const AIR = STATES.id('minecraft:air'), WATER = STATES.id('minecraft:water'), LAVA = STATES.id('minecraft:lava');
  const DEFAULT = STATES.id(blockName(settings.default_block));
  const FLUID = STATES.id(blockName(settings.default_fluid));
  // NoiseBasedChunkGenerator.createFluidPicker
  const lavaStatus = { level: -54, type: LAVA }, seaStatus = { level: seaLevel, type: FLUID };
  const lavaBelow = Math.min(-54, seaLevel);
  const picker = y => (y < lavaBelow ? lavaStatus : seaStatus);
  const aquiferRandom = dc.posRandom.fromHashOf('minecraft:aquifer').forkPositional();
  const oreRandom = dc.posRandom.fromHashOf('minecraft:ore').forkPositional();
  const interps = dc.interpolatorsOf([R.final_density, ...(settings.ore_veins_enabled ? [R.vein_toggle, R.vein_ridged] : [])]);
  const VEINS = [
    { ore: STATES.id('minecraft:copper_ore'), raw: STATES.id('minecraft:raw_copper_block'), filler: STATES.id('minecraft:granite'), minY: 0, maxY: 50 },
    { ore: STATES.id('minecraft:deepslate_iron_ore'), raw: STATES.id('minecraft:raw_iron_block'), filler: STATES.id('minecraft:tuff'), minY: -60, maxY: -8 },
  ];
  const nc = dc.nc;
  const T = { gen: null };

  // NoiseChunk.preliminarySurfaceLevel (per open chunk, at quart-quantised x/z)
  let prelimCache = new Map();
  function preliminarySurfaceLevel(x, z) {
    const qx = (x >> 2) << 2, qz = (z >> 2) << 2, key = qx * 67108864 + qz;
    let v = prelimCache.get(key);
    if (v === undefined) { v = f.preliminary_surface_level ? Math.floor(f.preliminary_surface_level(qx, 0, qz, K_SINGLE)) : initialSurface(qx, qz); prelimCache.set(key, v); }
    return v;
  }
  // before 1.21.9 the router has no preliminary_surface_level: NoiseChunk.computePreliminarySurfaceLevel walks down from the
  // top of the noise in cell-height steps to the first y where initial_density_without_jaggedness is above 0.390625 (the
  // same test find_top_surface later made data), and gives Integer.MAX_VALUE when there's none
  function initialSurface(x, z) {
    for (let y = noiseMinY + noiseHeight; y >= noiseMinY; y -= cellH) if (f.initial_density_without_jaggedness(x, y, z, K_SINGLE) > 0.390625) return y;
    return 2147483647;
  }
  /** Opens the NoiseChunk of chunk (cx, cz) (cellCountXZ 4; a single column: cellCountXZ 1 at its cell). */
  function openChunk(x0, z0, cellCountXZ, beard) {
    prelimCache = new Map();
    nc.begin(x0, z0, { noiseMinY, noiseHeight, cellW, cellH, cellCountXZ, beard, interps });
  }

  // OreVeinifier (inside the fill loop: the vein noises are interpolated step by step)
  function oreVein(x, y, z) {
    const tog = f.vein_toggle(x, y, z, K_CHUNK), v = tog > 0.0 ? VEINS[0] : VEINS[1], ridged = Math.abs(tog);
    const top = v.maxY - y, bottom = y - v.minY;
    if (bottom < 0 || top < 0) return -1;
    const edge = Math.min(top, bottom);
    const t = edge / 20.0, round = t < 0 ? -0.2 : t > 1 ? 0.0 : -0.2 + t * (0.0 - -0.2);
    if (ridged + round < fr(0.4)) return -1;
    const r = oreRandom.at(x, y, z);
    if (r.nextFloat() > fr(0.7)) return -1;
    if (f.vein_ridged(x, y, z, K_CHUNK) >= 0.0) return -1;
    const rt = (ridged - fr(0.4)) / (fr(0.6) - fr(0.4));
    const rich = rt < 0 ? fr(0.1) : rt > 1 ? fr(0.3) : fr(0.1) + rt * (fr(0.3) - fr(0.1));
    if (r.nextFloat() < rich && f.vein_gap(x, y, z, K_CHUNK) > fr(-0.3)) return r.nextFloat() < fr(0.02) ? v.raw : v.ore;
    return v.filler;
  }

  /** The noise fill of chunk (cx, cz): blocks (STATES ids, the whole chunk height), WORLD_SURFACE_WG / OCEAN_FLOOR_WG heights,
   *  the aquifer, and the positions marked for fluid post-processing. The chunk's NoiseChunk stays open. */
  function fillChunk(cx, cz, { beardifier = null } = {}) {
    const x0 = cx << 4, z0 = cz << 4;
    openChunk(x0, z0, 16 / cellW, beardifier ? (x, y, z) => beardifier.compute(x, y, z) : null);
    const aquifer = settings.aquifers_enabled ? new LegacyAquifer(cx, cz) : new DisabledAquifer();
    const blocks = new Uint16Array(16 * height * 16).fill(AIR), yOff = noiseMinY - minY;
    const postProcess = [];
    const beard = nc.beard;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const bx = x0 + x, bz = z0 + z;
      for (let iy = noiseHeight - 1; iy >= 0; iy--) {
        const by = noiseMinY + iy;
        nc.filling = true;
        let d = f.final_density(bx, by, bz, K_CHUNK);
        d += beard ? beard(bx, by, bz) : 0.0;
        nc.filling = false;
        let s = aquifer.computeSubstance(bx, by, bz, d, K_CHUNK);
        if (s === -1 && settings.ore_veins_enabled) s = oreVein(bx, by, bz);
        if (s === -1) s = DEFAULT;
        if (s === AIR) continue;
        blocks[((iy + yOff) * 16 + z) * 16 + x] = s;
        if (aquifer.shouldScheduleFluidUpdate && STATES.fluid[s]) postProcess.push([bx, by, bz]);
      }
    }
    return { blocks, aquifer, postProcess, minY, height };
  }

  // NoiseBasedChunkGenerator.iterateNoiseColumn (a one-cell NoiseChunk, no beardifier): the column as terrain.js codes
  // (0 air, 1 solid: anything else that blocks motion, ore veins too; 2 water, 3 lava), for the structure heightmaps
  function baseColumn(x, z) {
    const x0 = Math.floor(x / cellW) * cellW, z0 = Math.floor(z / cellW) * cellW;
    const saved = nc.save(), savedPrelim = prelimCache;   // the open chunk (fill → surface → carvers) is put back afterwards
    openChunk(x0, z0, 1, null);
    const aquifer = settings.aquifers_enabled ? new LegacyAquifer(x0 >> 4, z0 >> 4) : new DisabledAquifer();   // Aquifer.create: the chunk of the cell
    const col = new Uint8Array(height), yOff = noiseMinY - minY;
    for (let iy = noiseHeight - 1; iy >= 0; iy--) {
      const by = noiseMinY + iy;
      nc.filling = true;
      const d = f.final_density(x, by, z, K_CHUNK);
      nc.filling = false;
      let s = aquifer.computeSubstance(x, by, z, d, K_CHUNK);
      if (s === -1 && settings.ore_veins_enabled) s = oreVein(x, by, z);
      if (s === -1) s = DEFAULT;
      col[iy + yOff] = s === AIR ? 0 : s === LAVA ? 3 : STATES.fluid[s] ? 2 : 1;
    }
    nc.restore(saved); prelimCache = savedPrelim;
    return col;
  }

  const statusAt = (st, y) => (y < st.level ? st.type : AIR);
  class DisabledAquifer {
    constructor() { this.shouldScheduleFluidUpdate = false; }
    computeSubstance(x, y, z, density) { return density > 0.0 ? -1 : statusAt(picker(y), y); }
  }
  const statusEq = (a, b) => a.level === b.level && a.type === b.type;
  const gridY = y => Math.floor(y / 12);
  const similarity = (d1, d2) => 1.0 - (d2 - d1) / 25.0;
  const FLOWING = similarity(100, 144);
  const OFFSETS = [[0, 0], [-2, -1], [-1, -1], [0, -1], [1, -1], [-3, 0], [-2, 0], [-1, 0], [1, 0], [-2, 1], [-1, 1], [0, 1], [1, 1]];
  const lerp = (t, a, b) => a + t * (b - a);

  // Aquifer.NoiseBasedAquifer of a chunk (or of a one-cell column: x0, z0, width)
  class LegacyAquifer {
    constructor(cx, cz, x0 = cx << 4, z0 = cz << 4, w = 16) {
      this.minGridX = (x0 - 5) >> 4;
      const maxGridX = ((x0 + w - 1 - 5) >> 4) + 1;
      this.gridSizeX = maxGridX - this.minGridX + 1;
      this.minGridY = gridY(noiseMinY + 1) - 1;
      const maxGridY = gridY(noiseMinY + noiseHeight + 1) + 1;
      const gridSizeY = maxGridY - this.minGridY + 1;
      this.minGridZ = (z0 - 5) >> 4;
      const maxGridZ = ((z0 + w - 1 - 5) >> 4) + 1;
      this.gridSizeZ = maxGridZ - this.minGridZ + 1;
      const total = this.gridSizeX * gridSizeY * this.gridSizeZ;
      this.status = new Array(total).fill(null);
      this.locSet = new Uint8Array(total);
      this.locX = new Int32Array(total); this.locY = new Int32Array(total); this.locZ = new Int32Array(total);
      // NoiseChunk.maxPreliminarySurfaceLevel over the grid's blocks, every 4 blocks. Before 1.21.9 (no preliminary_surface_level
      // in the router) the aquifer samples every height: nothing is skipped
      this.skipAboveY = Infinity;
      if (f.preliminary_surface_level) {
        let max = INT_MIN;
        const bx0 = this.minGridX << 4, bz0 = this.minGridZ << 4, bx1 = (maxGridX << 4) + 9, bz1 = (maxGridZ << 4) + 9;
        for (let bz = bz0; bz <= bz1; bz += 4) for (let bx = bx0; bx <= bx1; bx += 4) max = Math.max(max, preliminarySurfaceLevel(bx, bz));
        this.skipAboveY = (gridY(max + 8 + 12) + 1) * 12 + 11 - 1;
      }
      this.shouldScheduleFluidUpdate = false;
    }
    computeSubstance(x, y, z, density, k = K_SINGLE) {
      if (density > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; }
      const global = picker(y);
      if (y > this.skipAboveY) { this.shouldScheduleFluidUpdate = false; return statusAt(global, y); }
      if (statusAt(global, y) === LAVA) { this.shouldScheduleFluidUpdate = false; return LAVA; }
      const ax = (x - 5) >> 4, ay = gridY(y + 1), az = (z - 5) >> 4;
      let d1 = 2147483647, d2 = d1, d3 = d1, d4 = d1, i1 = 0, i2 = 0, i3 = 0, i4 = 0;
      const gsx = this.gridSizeX, gsz = this.gridSizeZ;
      for (let x1 = 0; x1 <= 1; x1++) for (let y1 = -1; y1 <= 1; y1++) for (let z1 = 0; z1 <= 1; z1++) {
        const gx = ax + x1, gy = ay + y1, gz = az + z1;
        const i = ((gy - this.minGridY) * gsz + (gz - this.minGridZ)) * gsx + (gx - this.minGridX);
        if (!this.locSet[i]) {
          const r = aquiferRandom.at(gx, gy, gz);
          this.locX[i] = (gx << 4) + r.nextIntBound(10);
          this.locY[i] = gy * 12 + r.nextIntBound(9);
          this.locZ[i] = (gz << 4) + r.nextIntBound(10);
          this.locSet[i] = 1;
        }
        const dx = this.locX[i] - x, dy = this.locY[i] - y, dz = this.locZ[i] - z, nd = dx * dx + dy * dy + dz * dz;
        if (d1 >= nd) { i4 = i3; i3 = i2; i2 = i1; i1 = i; d4 = d3; d3 = d2; d2 = d1; d1 = nd; }
        else if (d2 >= nd) { i4 = i3; i3 = i2; i2 = i; d4 = d3; d3 = d2; d2 = nd; }
        else if (d3 >= nd) { i4 = i3; i3 = i; d4 = d3; d3 = nd; }
        else if (d4 >= nd) { i4 = i; d4 = nd; }
      }
      const st1 = this.getStatus(i1), sim12 = similarity(d1, d2), fluid = statusAt(st1, y);
      if (sim12 <= 0.0) {
        this.shouldScheduleFluidUpdate = sim12 >= FLOWING ? !statusEq(st1, this.getStatus(i2)) : false;
        return fluid;
      }
      if (fluid === WATER && statusAt(picker(y - 1), y - 1) === LAVA) { this.shouldScheduleFluidUpdate = true; return fluid; }
      const barrier = { v: NaN, x, y, z, k };
      const st2 = this.getStatus(i2);
      if (density + sim12 * this.pressure(barrier, st1, st2) > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; }
      const st3 = this.getStatus(i3), sim13 = similarity(d1, d3);
      if (sim13 > 0.0 && density + sim12 * sim13 * this.pressure(barrier, st1, st3) > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; }
      const sim23 = similarity(d2, d3);
      if (sim23 > 0.0 && density + sim12 * sim23 * this.pressure(barrier, st2, st3) > 0.0) { this.shouldScheduleFluidUpdate = false; return -1; }
      const f12 = !statusEq(st1, st2), f23 = sim23 >= FLOWING && !statusEq(st2, st3), f13 = sim13 >= FLOWING && !statusEq(st1, st3);
      this.shouldScheduleFluidUpdate = f12 || f23 || f13 || (sim13 >= FLOWING && similarity(d1, d4) >= FLOWING && !statusEq(st1, this.getStatus(i4)));
      return fluid;
    }
    pressure(b, s1, s2) {
      const y = b.y, t1 = statusAt(s1, y), t2 = statusAt(s2, y);
      if ((t1 === LAVA && t2 === WATER) || (t1 === WATER && t2 === LAVA)) return 2.0;
      const diff = Math.abs(s1.level - s2.level);
      if (diff === 0) return 0.0;
      const avg = 0.5 * (s1.level + s2.level), above = y + 0.5 - avg, toMiddle = diff / 2.0 - Math.abs(above);
      let g;
      if (above > 0.0) { const c = 0.0 + toMiddle; g = c > 0.0 ? c / 1.5 : c / 2.5; }
      else { const c = 3.0 + toMiddle; g = c > 0.0 ? c / 3.0 : c / 10.0; }
      let n = 0.0;
      if (!(g < -2.0) && !(g > 2.0)) { if (Number.isNaN(b.v)) b.v = f.barrier(b.x, b.y, b.z, b.k); n = b.v; }
      return 2.0 * (n + g);
    }
    getStatus(i) {
      let st = this.status[i];
      if (st === null) st = this.status[i] = this.computeFluid(this.locX[i], this.locY[i], this.locZ[i]);
      return st;
    }
    computeFluid(x, y, z) {
      const global = picker(y);
      let lowest = 2147483647, centerUnder = false;
      const top = y + 12, bottom = y - 12;
      for (const [ox, oz] of OFFSETS) {
        const sx = x + (ox << 4), sz = z + (oz << 4), surface = preliminarySurfaceLevel(sx, sz), adjusted = (surface + 8) | 0;
        const start = ox === 0 && oz === 0;
        if (start && bottom > adjusted) return global;
        const pokes = top > adjusted;
        if (pokes || start) {
          const at = picker(adjusted);
          if (statusAt(at, adjusted) !== AIR) { if (start) centerUnder = true; if (pokes) return at; }
        }
        lowest = Math.min(lowest, surface);
      }
      const level = this.surfaceLevel(x, y, z, global, lowest, centerUnder);
      return { level, type: this.fluidType(x, y, z, global, level) };
    }
    surfaceLevel(x, y, z, global, lowest, centerUnder) {
      let partially, fully;
      // OverworldBiomeBuilder.isDeepDarkRegion: erosion < -0.225F and depth > 0.9F
      if (f.erosion(x, y, z, K_SINGLE) < fr(-0.225) && f.depth(x, y, z, K_SINGLE) > fr(0.9)) { partially = -1.0; fully = -1.0; }
      else {
        const below = lowest + 8 - y;
        let factor = 0.0;
        if (centerUnder) { const t = below / 64.0; factor = t < 0.0 ? 1.0 : t > 1.0 ? 0.0 : lerp(t, 1.0, 0.0); }
        const v = f.fluid_level_floodedness(x, y, z, K_SINGLE), n = v < -1.0 ? -1.0 : Math.min(v, 1.0);
        const tf = (factor - 1.0) / (0.0 - 1.0);
        partially = n - lerp(tf, -0.8, 0.4); fully = n - lerp(tf, -0.3, 0.8);
      }
      if (fully > 0.0) return global.level;
      if (partially > 0.0) {
        const cx = Math.floor(x / 16), cy = Math.floor(y / 40), cz = Math.floor(z / 16);
        const spread = f.fluid_level_spread(cx, cy, cz, K_SINGLE) * 10.0;
        return Math.min(lowest, cy * 40 + 20 + Math.floor(spread / 3) * 3);
      }
      return WAY_BELOW_MIN_Y;
    }
    fluidType(x, y, z, global, level) {
      if (level <= -10 && level !== WAY_BELOW_MIN_Y && global.type !== LAVA) {
        const v = f.lava(Math.floor(x / 64), Math.floor(y / 40), Math.floor(z / 64), K_SINGLE);
        if (Math.abs(v) > 0.3) return LAVA;
      }
      return global.type;
    }
  }

  // final density as a sampler (the Explorer's surface heights and far view sample it at noise cell corners, where it is the
  // game's corner value: interpolation passes corners through)
  const finalDensity = {
    sampleValue: (ctx, x, y, z) => f.final_density(x, y, z, K_POINT),
    sampleVolume(ctx, out, v) {
      let i = 0;
      for (let z = 0; z < v.sizeZ; z++) for (let x = 0; x < v.sizeX; x++) for (let y = 0; y < v.sizeY; y++, i++)
        out[i] = f.final_density(v.minX + x * v.stepX, v.minY + y * v.stepY, v.minZ + z * v.stepZ, K_POINT);
    },
  };
  return T.gen = {
    legacy: true, seed, version, settings, dimensionType: dt, density: dc, router, fns: f, fillChunk, baseColumn, preliminarySurfaceLevel, finalDensity,
    minY, height, seaLevel, genDepth, noiseMinY, noiseHeight, cellW, cellH, AIR, WATER, LAVA, DEFAULT,
  };
}
