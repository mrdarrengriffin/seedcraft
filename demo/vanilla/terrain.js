// Minecraft 26.3 / 26.4 base terrain fill (NoiseBasedChunkGenerator.doFill + Aquifer.NoiseBasedAquifer), block-exact.
// This is the stage before material rules (surface blocks, bedrock, deepslate, ore veins), carvers, features and
// structures. Output per block: 0 air, 1 default block (stone), 2 default fluid (water), 3 lava.
//
//   import { createGenerator } from './terrain.js';
//   const gen = createGenerator(seed, loader);        // loader.json("minecraft/worldgen/...json") → object
//   const { blocks } = gen.fillChunk(cx, cz);          // Uint8Array, index = ((y - minY) * 16 + (z & 15)) * 16 + (x & 15)
//   gen.router.continents.sample(x, y, z)             // NoiseRouter functions (point path, uncached)
//
// Optional per-chunk context fields (e.g. fillChunk(cx, cz, { beardifier })) are passed to density functions
// as SamplerContext user fields: beardifier / blendAlpha / blendOffset samplers, {sampleVolume, sampleValue}.

import { createDensityContext, SamplerContext, makeVolume } from './density.js';
import { detectWorldgenVersion, useWorldgenVersion } from './version.js';

export const AIR = 0, SOLID = 1, WATER = 2, LAVA = 3;
const WAY_BELOW_MIN_Y = -32512;

// dimensionType: a dimension_type id. The chunk spans its min_y/height, the noise fill the intersection with the noise
// settings' range (NoiseSettings.clampToHeightAccessor). Nether/End: chunk y 0..255, noise y 0..127 (genDepth 128).
export function createGenerator(seed, loader, { settings: settingsId = 'minecraft:overworld', dimensionType = null } = {}) {
  const [ns, path] = settingsId.split(':');
  const settings = loader.json(`${ns}/worldgen/noise_settings/${path}.json`);
  const version = detectWorldgenVersion(loader);   // '26.3' | '26.4': code-side behaviour (Mth tables, terrain pass, biome table)
  useWorldgenVersion(version);
  const dc = createDensityContext(BigInt(seed), loader, { legacyRandom: !!settings.legacy_random_source });
  // dimensionType: an id (read from dimension_type/*.json) or {min_y, height} (the browser's data pack only has worldgen/**)
  const dt = !dimensionType ? null : typeof dimensionType === 'string' ? loader.json(`${dimensionType.split(':')[0]}/dimension_type/${dimensionType.split(':')[1]}.json`) : dimensionType;
  const seaLevel = settings.sea_level;
  const minY = dt ? dt.min_y : settings.noise.min_y, height = dt ? dt.height : settings.noise.height;
  const noiseMinY = Math.max(settings.noise.min_y, minY);
  const noiseHeight = Math.min(settings.noise.min_y + settings.noise.height, minY + height) - noiseMinY;
  const genDepth = settings.noise.height;   // ChunkGenerator.getGenDepth (vertical anchors, carvers)
  const router = {};
  for (const [k, fn] of Object.entries(settings.noise_router)) {
    const s = dc.getSampler(fn);
    router[k] = { sampler: s, sample: (x, y, z) => s.sampleValue(new SamplerContext(), x, y, z) };
  }
  const finalDensity = dc.getSampler(settings.noise_router.final_density);
  const aq = settings.aquifers;
  const aquiferSamplers = aq && {
    barrier: dc.getSampler(aq.barrier), floodedness: dc.getSampler(aq.fluid_level_floodedness), spread: dc.getSampler(aq.fluid_level_spread),
    lava: dc.getSampler(aq.lava), exclusion: dc.getSampler(aq.exclusion), surfaceLevel: dc.getSampler(aq.surface_level),
  };
  const aquiferRandom = dc.posRandom.fromHashOf('minecraft:aquifer').forkPositional();
  const blockName = b => (typeof b === 'string' ? b : b.Name);
  const fluidType = blockName(settings.default_fluid) === 'minecraft:lava' ? LAVA : blockName(settings.default_fluid) === 'minecraft:air' ? AIR : WATER;
  // NoiseBasedChunkGenerator.createFluidPicker
  const lavaStatus = { level: -54, type: LAVA }, seaStatus = { level: seaLevel, type: fluidType };
  const lavaBelow = Math.min(-54, seaLevel);
  const picker = y => (y < lavaBelow ? lavaStatus : seaStatus);

  const pool = new Map();   // buffer pool shared by sequential fillChunk calls (contexts are closed unless kept)
  // fields: SamplerContext user fields (beardifier, …). keepContext: return the chunk's caching SamplerContext
  // (the game reuses NoiseChunk.cachingSamplers() for material rules / carvers) instead of recycling its buffers.
  // yMin / yMax (block y, preview only: demo/exact.js terrainPreview): the noise only between them (cell-aligned), solid
  // below, air above. Exact chunks never pass them.
  function fillChunk(cx, cz, fields = {}, { keepContext = false, yMin = null, yMax = null } = {}) {
    const cy = settings.noise.size_vertical * 4;
    const lo = yMin == null ? noiseMinY : Math.max(noiseMinY, noiseMinY + Math.floor((yMin - noiseMinY) / cy) * cy);
    const hi = yMax == null ? noiseMinY + noiseHeight : Math.min(noiseMinY + noiseHeight, noiseMinY + Math.ceil((yMax - noiseMinY) / cy) * cy);
    if (lo > noiseMinY || hi < noiseMinY + noiseHeight) return fillPart(cx, cz, fields, keepContext, lo, hi);
    const vol = makeVolume(16, noiseHeight, 16, cx * 16, noiseMinY, cz * 16), yOff = noiseMinY - minY;
    const ctx = new SamplerContext({ caches: true, fields, pool: keepContext ? new Map() : pool });
    const aquifer = aquiferSamplers ? new NoiseBasedAquifer(ctx, aquiferSamplers, aquiferRandom, vol, picker) : new DisabledAquifer(picker);
    const density = new Float32Array(vol.size);
    finalDensity.sampleVolume(ctx, density, vol);
    const blocks = new Uint8Array(16 * height * 16);   // the whole chunk; outside the noise range stays air
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) for (let y = noiseHeight - 1; y >= 0; y--) {
      const d = density[y + (x + z * 16) * noiseHeight], by = noiseMinY + y;
      let s;
      if (d > 0) s = -1;   // solid (what computeSubstance returns for positive density)
      else if (aquifer) s = aquifer.computeSubstance(vol.minX + x, by, vol.minZ + z, d);
      else s = statusAt(picker(by), by);
      blocks[((y + yOff) * 16 + z) * 16 + x] = s === -1 ? SOLID : s;
    }
    if (!keepContext) ctx.close();
    return {
      blocks, density, minY, height, aquifer: keepContext ? aquifer : null, ctx: keepContext ? ctx : null,
      // 26.4 has no default block: SOLID is decided by the material rules (their root rule ends in a block rule)
      palette: ['minecraft:air', settings.default_block ? blockName(settings.default_block) : 'minecraft:stone', blockName(settings.default_fluid), 'minecraft:lava'],
    };
  }

  function fillPart(cx, cz, fields, keepContext, lo, hi) {
    const nh = Math.max(1, hi - lo), vol = makeVolume(16, nh, 16, cx * 16, lo, cz * 16), yOff = lo - minY;
    const ctx = new SamplerContext({ caches: true, fields, pool: keepContext ? new Map() : pool });
    const aquifer = aquiferSamplers ? new NoiseBasedAquifer(ctx, aquiferSamplers, aquiferRandom, vol, picker) : new DisabledAquifer(picker);
    const density = new Float32Array(vol.size);
    finalDensity.sampleVolume(ctx, density, vol);
    const blocks = new Uint8Array(16 * height * 16);
    blocks.fill(SOLID, (noiseMinY - minY) * 256, yOff * 256);   // below the part: solid
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) for (let y = nh - 1; y >= 0; y--) {
      const d = density[y + (x + z * 16) * nh], by = lo + y;
      const s = d > 0 ? -1 : aquifer ? aquifer.computeSubstance(vol.minX + x, by, vol.minZ + z, d) : statusAt(picker(by), by);
      blocks[((y + yOff) * 16 + z) * 16 + x] = s === -1 ? SOLID : s;
    }
    if (!keepContext) ctx.close();
    return {
      blocks, density, minY, height, aquifer: keepContext ? aquifer : null, ctx: keepContext ? ctx : null,
      palette: ['minecraft:air', blockName(settings.default_block), blockName(settings.default_fluid), 'minecraft:lava'],
    };
  }

  // NoiseBasedChunkGenerator.iterateNoiseColumn — height of the first block matching `test` from the top.
  function baseColumn(x, z) {
    const vol = makeVolume(1, noiseHeight, 1, x, noiseMinY, z);
    const ctx = new SamplerContext({ caches: true });
    const aquifer = aquiferSamplers ? new NoiseBasedAquifer(ctx, aquiferSamplers, aquiferRandom, vol, picker) : null;
    const density = new Float32Array(vol.size);
    finalDensity.sampleVolume(ctx, density, vol);
    const col = new Uint8Array(height), yOff = noiseMinY - minY;
    for (let y = noiseHeight - 1; y >= 0; y--) {
      const by = noiseMinY + y;
      const s = aquifer ? aquifer.computeSubstance(x, by, z, density[y]) : density[y] > 0 ? -1 : statusAt(picker(by), by);
      col[y + yOff] = s === -1 ? SOLID : s;
    }
    return col;
  }

  return { seed, version, settings, dimensionType: dt, density: dc, router, finalDensity, fillChunk, baseColumn, minY, height, seaLevel, genDepth, noiseMinY, noiseHeight };
}

const statusAt = (st, y) => (y < st.level ? st.type : AIR);
// Aquifer.createDisabled (nether, end): solid above 0 density, else the fluid picker's fluid at y
class DisabledAquifer {
  constructor(picker) { this.picker = picker; this.shouldScheduleFluidUpdate = false; }
  computeSubstance(x, y, z, density) { return density > 0 ? -1 : statusAt(this.picker(y), y); }
}
const statusEq = (a, b) => a.level === b.level && a.type === b.type;
const gridY = y => Math.floor(y / 12);
const similarity = (d1, d2) => 1.0 - (d2 - d1) / 25.0;
const FLOWING_UPDATE_SIMILARITY = similarity(100, 144);
const SURFACE_OFFSETS = [[0, 0], [-2, -1], [-1, -1], [0, -1], [1, -1], [-3, 0], [-2, 0], [-1, 0], [1, 0], [-2, 1], [-1, 1], [0, 1], [1, 1]];
const clampD = (v, a, b) => (v < a ? a : Math.min(v, b));
const lerpD = (t, a, b) => a + t * (b - a);

class NoiseBasedAquifer {
  constructor(ctx, s, random, vol, picker) {
    this.ctx = ctx; this.s = s; this.random = random; this.picker = picker;
    this.surfaceCache = new Map();
    this.minGridX = (vol.minX - 5) >> 4;
    const maxGridX = ((vol.minX + vol.sizeX - 1 - 5) >> 4) + 1;
    this.gridSizeX = maxGridX - this.minGridX + 1;
    this.minGridY = gridY(vol.minY + 1) - 1;
    const maxGridY = gridY(vol.minY + vol.sizeY - 1 + 1) + 1;
    const gridSizeY = maxGridY - this.minGridY + 1;
    this.minGridZ = (vol.minZ - 5) >> 4;
    const maxGridZ = ((vol.minZ + vol.sizeZ - 1 - 5) >> 4) + 1;
    this.gridSizeZ = maxGridZ - this.minGridZ + 1;
    const total = this.gridSizeX * gridSizeY * this.gridSizeZ;
    this.status = new Array(total).fill(null);
    this.locSet = new Uint8Array(total);
    this.locX = new Int32Array(total); this.locY = new Int32Array(total); this.locZ = new Int32Array(total);
    const maxSurface = this.maxSurfaceLevel(this.minGridX << 4, this.minGridZ << 4, (maxGridX << 4) + 9, (maxGridZ << 4) + 9) + 8;
    this.skipAboveY = (gridY(maxSurface + 12) + 1) * 12 + 11 - 1;
    this.shouldScheduleFluidUpdate = false;
  }
  surfaceLevel(x, z) {
    const qx = x >> 2 << 2, qz = z >> 2 << 2, key = (qx >> 2) * 67108864 + (qz >> 2);
    let v = this.surfaceCache.get(key);
    if (v === undefined) { v = Math.floor(this.s.surfaceLevel.sampleValue(this.ctx, qx, 0, qz)); this.surfaceCache.set(key, v); }
    return v;
  }
  maxSurfaceLevel(minX, minZ, maxX, maxZ) {
    const q0x = minX >> 2, q1x = maxX >> 2, q0z = minZ >> 2, q1z = maxZ >> 2;
    const vol = makeVolume(q1x - q0x + 1, 1, q1z - q0z + 1, q0x << 2, 0, q0z << 2, 4, 1, 4);
    const buf = this.ctx.acquire(vol.size);
    this.s.surfaceLevel.sampleVolume(this.ctx, buf, vol);
    let max = -2147483648;
    for (let z = 0; z < vol.sizeZ; z++) for (let x = 0; x < vol.sizeX; x++) {
      const lv = Math.floor(buf[x + z * vol.sizeX]);
      this.surfaceCache.set((q0x + x) * 67108864 + (q0z + z), lv);
      if (lv > max) max = lv;
    }
    this.ctx.release(buf);
    return max;
  }
  index(gx, gy, gz) { return ((gy - this.minGridY) * this.gridSizeZ + (gz - this.minGridZ)) * this.gridSizeX + (gx - this.minGridX); }

  // → -1 (solid: use default block) or AIR / WATER / LAVA
  computeSubstance(x, y, z, density) {
    if (density > 0) { this.shouldScheduleFluidUpdate = false; return -1; }
    const global = this.picker(y);
    if (y > this.skipAboveY) { this.shouldScheduleFluidUpdate = false; return statusAt(global, y); }
    if (statusAt(global, y) === LAVA) { this.shouldScheduleFluidUpdate = false; return LAVA; }
    const ax = (x - 5) >> 4, ay = gridY(y + 1), az = (z - 5) >> 4;
    let d1 = 2147483647, d2 = d1, d3 = d1, d4 = d1, i1 = 0, i2 = 0, i3 = 0, i4 = 0;
    const gsx = this.gridSizeX, gsz = this.gridSizeZ, i0 = ((ay - this.minGridY) * gsz + (az - this.minGridZ)) * gsx + (ax - this.minGridX);
    for (let x1 = 0; x1 <= 1; x1++) for (let y1 = -1; y1 <= 1; y1++) for (let z1 = 0; z1 <= 1; z1++) {
      const gx = ax + x1, gy = ay + y1, gz = az + z1, i = i0 + (y1 * gsz + z1) * gsx + x1;
      if (!this.locSet[i]) {
        const r = this.random.at(gx, gy, gz);
        this.locX[i] = (gx << 4) + r.nextIntBound(10);
        this.locY[i] = gy * 12 + r.nextIntBound(9);
        this.locZ[i] = (gz << 4) + r.nextIntBound(10);
        this.locSet[i] = 1;
      }
      const dx = this.locX[i] - x, dy = this.locY[i] - y, dz = this.locZ[i] - z;
      const nd = dx * dx + dy * dy + dz * dz;
      if (d1 >= nd) { i4 = i3; i3 = i2; i2 = i1; i1 = i; d4 = d3; d3 = d2; d2 = d1; d1 = nd; }
      else if (d2 >= nd) { i4 = i3; i3 = i2; i2 = i; d4 = d3; d3 = d2; d2 = nd; }
      else if (d3 >= nd) { i4 = i3; i3 = i; d4 = d3; d3 = nd; }
      else if (d4 >= nd) { i4 = i; d4 = nd; }
    }
    const st1 = this.getStatus(i1);
    const sim12 = similarity(d1, d2);
    const fluid = statusAt(st1, y);
    if (sim12 <= 0) {
      this.shouldScheduleFluidUpdate = sim12 >= FLOWING_UPDATE_SIMILARITY ? !statusEq(st1, this.getStatus(i2)) : false;
      return fluid;
    }
    if (fluid === WATER && statusAt(this.picker(y - 1), y - 1) === LAVA) { this.shouldScheduleFluidUpdate = true; return fluid; }
    const barrier = { v: NaN };
    const st2 = this.getStatus(i2);
    if (density + sim12 * this.pressure(x, y, z, barrier, st1, st2) > 0) { this.shouldScheduleFluidUpdate = false; return -1; }
    const st3 = this.getStatus(i3);
    const sim13 = similarity(d1, d3);
    if (sim13 > 0 && density + sim12 * sim13 * this.pressure(x, y, z, barrier, st1, st3) > 0) { this.shouldScheduleFluidUpdate = false; return -1; }
    const sim23 = similarity(d2, d3);
    if (sim23 > 0 && density + sim12 * sim23 * this.pressure(x, y, z, barrier, st2, st3) > 0) { this.shouldScheduleFluidUpdate = false; return -1; }
    const flow12 = !statusEq(st1, st2), flow23 = sim23 >= FLOWING_UPDATE_SIMILARITY && !statusEq(st2, st3), flow13 = sim13 >= FLOWING_UPDATE_SIMILARITY && !statusEq(st1, st3);
    this.shouldScheduleFluidUpdate = flow12 || flow23 || flow13 ||
      (sim13 >= FLOWING_UPDATE_SIMILARITY && similarity(d1, d4) >= FLOWING_UPDATE_SIMILARITY && !statusEq(st1, this.getStatus(i4)));
    return fluid;
  }
  pressure(x, y, z, barrier, s1, s2) {
    const t1 = statusAt(s1, y), t2 = statusAt(s2, y);
    if ((t1 === LAVA && t2 === WATER) || (t1 === WATER && t2 === LAVA)) return 2.0;
    const diff = Math.abs(s1.level - s2.level);
    if (diff === 0) return 0.0;
    const avg = 0.5 * (s1.level + s2.level);
    const above = y + 0.5 - avg;
    const toMiddle = diff / 2.0 - Math.abs(above);
    let gradient;
    if (above > 0.0) { const c = 0.0 + toMiddle; gradient = c > 0.0 ? c / 1.5 : c / 2.5; }
    else { const c = 3.0 + toMiddle; gradient = c > 0.0 ? c / 3.0 : c / 10.0; }
    let noise;
    if (!(gradient < -2.0) && !(gradient > 2.0)) {
      if (Number.isNaN(barrier.v)) barrier.v = this.s.barrier.sampleValue(this.ctx, x, y, z);
      noise = barrier.v;
    } else noise = 0.0;
    return 2.0 * (noise + gradient);
  }
  getStatus(i) {
    let st = this.status[i];
    if (st === null) st = this.status[i] = this.computeFluid(this.locX[i], this.locY[i], this.locZ[i]);
    return st;
  }
  computeFluid(x, y, z) {
    const global = this.picker(y);
    let lowest = 2147483647;
    const top = y + 12, bottom = y - 12;
    let centerUnderFluid = false;
    for (const [ox, oz] of SURFACE_OFFSETS) {
      const sx = x + (ox << 4), sz = z + (oz << 4);
      const surface = this.surfaceLevel(sx, sz), adjusted = surface + 8;
      const start = ox === 0 && oz === 0;
      if (start && bottom > adjusted) return global;
      const pokes = top > adjusted;
      if (pokes || start) {
        const atSurface = this.picker(adjusted);
        if (statusAt(atSurface, adjusted) !== AIR) {
          if (start) centerUnderFluid = true;
          if (pokes) return atSurface;
        }
      }
      lowest = Math.min(lowest, surface);
    }
    const level = this.computeSurfaceLevel(x, y, z, global, lowest, centerUnderFluid);
    return { level, type: this.computeFluidType(x, y, z, global, level) };
  }
  computeSurfaceLevel(x, y, z, global, lowest, centerUnderFluid) {
    let partially, fully;
    if (this.s.exclusion.sampleValue(this.ctx, x, y, z) > 0.0) { partially = -1.0; fully = -1.0; }
    else {
      const below = lowest + 8 - y;
      // Mth.clampedMap(below, 0, 64, 1, 0)
      let factor = 0.0;
      if (centerUnderFluid) { const t = (below - 0.0) / (64.0 - 0.0); factor = t < 0 ? 1.0 : t > 1 ? 0.0 : lerpD(t, 1.0, 0.0); }
      const n = clampD(this.s.floodedness.sampleValue(this.ctx, x, y, z), -1.0, 1.0);
      const tf = (factor - 1.0) / (0.0 - 1.0);   // Mth.map(factor, 1, 0, ...)
      const fullyT = lerpD(tf, -0.3, 0.8), partT = lerpD(tf, -0.8, 0.4);
      partially = n - partT; fully = n - fullyT;
    }
    if (fully > 0.0) return global.level;
    if (partially > 0.0) return this.randomizedLevel(x, y, z, lowest);
    return WAY_BELOW_MIN_Y;
  }
  randomizedLevel(x, y, z, lowest) {
    const cx = Math.floor(x / 16), cy = Math.floor(y / 40), cz = Math.floor(z / 16);
    const mid = cy * 40 + 20;
    const spread = Math.fround(this.s.spread.sampleValue(this.ctx, cx, cy, cz) * 10);
    const q = Math.floor(spread / 3) * 3;
    return Math.min(lowest, mid + q);
  }
  computeFluidType(x, y, z, global, level) {
    let type = global.type;
    if (level <= -10 && level !== WAY_BELOW_MIN_Y && global.type !== LAVA) {
      const v = this.s.lava.sampleValue(this.ctx, Math.floor(x / 64), Math.floor(y / 40), Math.floor(z / 64));
      if (Math.abs(v) > 0.3) type = LAVA;
    }
    return type;
  }
}
