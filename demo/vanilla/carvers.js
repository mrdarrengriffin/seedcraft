// Minecraft 26.3 carvers (NoiseBasedChunkGenerator.generateCarvers + carver/*), block-exact.
//
//   import { createCarvers } from './carvers.js';
//   const cv = createCarvers(gen, biomeSource, surfaceSystem, loader);
//   cv.carve(chunk);     // chunk from surfaceSystem.newChunk + buildSurface; modifies blocks/heightmap in place
//
// 26.x behaviour (differs from 1.18–1.21):
//  * Source chunks within ±8 chunks (17×17) are considered (WorldCarver.getRange() is still 4; tunnels run up to 112 blocks).
//  * The carver list comes from the biome at the source chunk's min corner, quart (x>>2, 0, z>>2) — block y 0 — via the
//    *uncached point* resolver (not the stored chunk biomes).
//  * Per source chunk and carver index i: WorldgenRandom(Legacy).setLargeFeatureSeed(worldSeed + i, srcX, srcZ);
//    isStartChunk = nextFloat() <= probability; then carve() with the same random. Tunnels get their own
//    SingleThreadedRandomSource(nextLong()).
//  * Carvers only mark a CarvingMask (y from minY+1 to maxY-7); afterwards every marked block (column by column, x then
//    z, each run top→bottom) that isn't #uncarvable (bedrock) becomes aquifer.computeSubstance(x, y, z, density 0)
//    (null = barrier, left alone). Air carved out of grass/mycelium exposes dirt below → MaterialSystem.topMaterial.
//  * Cave config: count (int provider), y (height provider), thickness, weird_thickness_bias, *_radius_multiplier,
//    floor_level; no lava level / replaceable tag / debug settings any more.

import { Legacy } from './random.js';
import { msin, mcos } from './version.js';
import { STATES, setBlock, getBlock, AIR_ID, WATER_ID, LAVA_ID } from './surface.js';

const fr = Math.fround;
const PI_F = fr(Math.PI), TWO_PI_F = fr(Math.PI * 2), HALF_PI_F = fr(Math.PI / 2);

// ---- value providers
function floatProvider(j) {
  if (typeof j === 'number') { const c = fr(j); return () => c; }
  switch (j.type.replace('minecraft:', '')) {
    case 'constant': { const c = fr(j.value); return () => c; }
    case 'uniform': { const a = fr(j.min_inclusive), b = fr(j.max_exclusive), d = fr(b - a); return r => fr(fr(r.nextFloat() * d) + a); }
    case 'trapezoid': {
      const min = fr(j.min), max = fr(j.max), plateau = fr(j.plateau), range = fr(max - min);
      const ps = fr(fr(range - plateau) / 2), pe = fr(range - ps);
      return r => { const a = fr(r.nextFloat() * pe), b = fr(r.nextFloat() * ps); return fr(fr(min + a) + b); };
    }
    default: throw new Error('float provider ' + j.type);
  }
}
function intProvider(j) {
  if (typeof j === 'number') return () => j;
  switch (j.type.replace('minecraft:', '')) {
    case 'constant': return () => j.value;
    case 'uniform': return r => r.nextIntBound(j.max_inclusive - j.min_inclusive + 1) + j.min_inclusive;
    case 'biased_to_bottom': return r => j.min_inclusive + r.nextIntBound(r.nextIntBound(j.max_inclusive - j.min_inclusive + 1) + 1);
    case 'very_biased_to_bottom': return r => j.min_inclusive + r.nextIntBound(r.nextIntBound(r.nextIntBound(j.max_inclusive - j.min_inclusive + 1) + 1) + 1);
    default: throw new Error('int provider ' + j.type);
  }
}

export function createCarvers(gen, biomeSource, surface, loader) {
  // WorldGenerationContext: min gen y = max(chunk min y, generator min y), gen depth = min(chunk height, generator depth)
  const minY = Math.max(gen.minY, gen.noiseMinY ?? gen.minY), genDepth = Math.min(gen.height, gen.genDepth ?? gen.height), seed = BigInt.asIntN(64, BigInt(gen.seed));
  const anchor = a => a.absolute !== undefined ? a.absolute : a.above_bottom !== undefined ? minY + a.above_bottom : genDepth - 1 + minY - a.below_top;
  function heightProvider(j) {
    switch (j.type.replace('minecraft:', '')) {
      case 'uniform': { const a = anchor(j.min_inclusive), b = anchor(j.max_inclusive); return r => (a > b ? a : r.nextIntBound(b - a + 1) + a); }
      case 'constant': { const v = anchor(j.value); return () => v; }
      default: throw new Error('height provider ' + j.type);
    }
  }
  const carverDefs = new Map();
  function carverDef(id) {
    let c = carverDefs.get(id);
    if (c) return c;
    const j = loader.json(`minecraft/worldgen/carver/${id.replace(/^minecraft:/, '')}.json`), t = j.type.replace('minecraft:', '');
    if (t === 'cave') c = { t, prob: fr(j.probability), y: heightProvider(j.y), count: intProvider(j.count), thickness: floatProvider(j.thickness),
      weird: !!j.weird_thickness_bias, room: floatProvider(j.room_vertical_radius_multiplier), hMul: floatProvider(j.horizontal_radius_multiplier),
      vMul: floatProvider(j.vertical_radius_multiplier), startV: floatProvider(j.start_vertical_radius_multiplier ?? 1.0), floor: floatProvider(j.floor_level) };
    else if (t === 'canyon') {
      const s = j.shape;
      c = { t, prob: fr(j.probability), y: heightProvider(j.y), vRot: floatProvider(j.vertical_rotation), distance: floatProvider(s.distance_factor),
        thickness: floatProvider(s.thickness), smooth: s.width_smoothness, hFactor: floatProvider(s.horizontal_radius_factor),
        vDefault: fr(s.vertical_radius_default_factor), vCenter: fr(s.vertical_radius_center_factor), yScale: floatProvider(s.y_scale) };
    } else throw new Error('carver type ' + t + ' not ported');
    carverDefs.set(id, c);
    return c;
  }
  const biomeCarvers = biomeSource.names.map(n => {
    const b = loader.json(`minecraft/worldgen/biome/${n.slice(10)}.json`);
    return [].concat(b.carvers ?? []).map(carverDef);
  });
  // carver biome per source chunk (point path at quart y 0), memoised
  const srcBiome = new Map();
  function sourceCarvers(sx, sz) {
    const k = sx * 4194304 + sz;
    let b = srcBiome.get(k);
    if (b === undefined) { b = biomeSource.getNoiseBiomeId(sx << 2, 0, sz << 2); if (srcBiome.size > 200000) srcBiome.clear(); srcBiome.set(k, b); }
    return biomeCarvers[b];
  }
  // setLargeFeatureSeed scale pairs depend only on seed + index
  const scales = [];
  function largeFeatureRandom(index, sx, sz) {
    let s = scales[index];
    if (!s) { const r = Legacy.fromSeed(seed + BigInt(index)); s = scales[index] = [r.nextLong(), r.nextLong(), BigInt.asIntN(64, seed + BigInt(index))]; }
    return Legacy.fromSeed(BigInt.asIntN(64, (BigInt(sx) * s[0]) ^ (BigInt(sz) * s[1]) ^ s[2]));
  }

  const maskMinY = minY + 1, maskMaxY = minY + genDepth - 1 - 7, maskH = maskMaxY - maskMinY + 1;

  // 26.3: carve(chunk) after the material rules — mask, then applyMask (aquifer substance + grass fix-up)
  function carve(chunk) {
    const m = buildMask(chunk.cx, chunk.cz);
    if (m.any) applyMask(chunk, m.mask, m.colAny);
    return m.any;
  }
  // The CarvingMask of chunk (cx, cz): every source chunk within ±8 and its biome's carvers. 26.4 builds it before the
  // terrain pass, which applies it column by column (surface.js buildTerrain264). → { any, colAny, mask, isCarved }
  function buildMask(cx, cz) {
    const mask = new Uint8Array(256 * maskH), colAny = new Uint8Array(256);
    let any = false;
    const midX = (cx << 4) + 8, midZ = (cz << 4) + 8, minBX = cx << 4, minBZ = cz << 4;
    // WorldCarver.carveEllipsoid → mask
    function ellipsoid(x, y, z, hr, vr, skip) {
      const maxDelta = 16.0 + hr * 2.0;
      if (Math.abs(x - midX) > maxDelta || Math.abs(z - midZ) > maxDelta) return;
      const x0 = Math.max(Math.floor(x - hr) - minBX - 1, 0), x1 = Math.min(Math.floor(x + hr) - minBX, 15);
      const y0 = Math.max(Math.floor(y - vr) - 1, maskMinY), y1 = Math.min(Math.floor(y + vr) + 1, maskMaxY);
      const z0 = Math.max(Math.floor(z - hr) - minBZ - 1, 0), z1 = Math.min(Math.floor(z + hr) - minBZ, 15);
      for (let xi = x0; xi <= x1; xi++) {
        const xd = (minBX + xi + 0.5 - x) / hr;
        for (let zi = z0; zi <= z1; zi++) {
          const zd = (minBZ + zi + 0.5 - z) / hr;
          if (xd * xd + zd * zd >= 1.0) continue;
          const base = (zi + (xi << 4)) * maskH - maskMinY;
          for (let wy = y1; wy > y0; wy--) {
            const yd = (wy - 0.5 - y) / vr;
            if (!skip(xd, yd, zd, wy)) { mask[base + wy] = 1; any = true; colAny[zi + (xi << 4)] = 1; }
          }
        }
      }
    }
    const canReach = (x, z, step, total, thickness) => {
      const xd = x - midX, zd = z - midZ, rem = total - step, rr = fr(fr(thickness + 2) + 16);
      return xd * xd + zd * zd - rem * rem <= rr * rr;
    };

    function caveTunnel(tseed, x, y, z, hMul, vMul, thickness, hRot, vRot, step, dist, yScale, skip) {
      const r = Legacy.fromSeed(tseed);
      const split = r.nextIntBound(Math.trunc(dist / 2)) + Math.trunc(dist / 4);
      const steep = r.nextIntBound(6) === 0;
      let yRota = 0, xRota = 0;
      for (let cur = step; cur < dist; cur++) {
        const hr = 1.5 + fr(msin(fr(fr(PI_F * cur) / dist)) * thickness), vr = hr * yScale;
        const cosX = mcos(vRot);
        x += fr(mcos(hRot) * cosX); y += msin(vRot); z += fr(msin(hRot) * cosX);
        vRot = fr(vRot * (steep ? fr(0.92) : fr(0.7)));
        vRot = fr(vRot + fr(xRota * fr(0.1)));
        hRot = fr(hRot + fr(yRota * fr(0.1)));
        xRota = fr(xRota * fr(0.9)); yRota = fr(yRota * 0.75);
        { const a = r.nextFloat(), b = r.nextFloat(), c = r.nextFloat(); xRota = fr(xRota + fr(fr(fr(a - b) * c) * 2)); }
        { const a = r.nextFloat(), b = r.nextFloat(), c = r.nextFloat(); yRota = fr(yRota + fr(fr(fr(a - b) * c) * 4)); }
        if (cur === split && thickness > 1) {
          const s1 = r.nextLong(), t1 = fr(fr(r.nextFloat() * 0.5) + 0.5);
          caveTunnel(s1, x, y, z, hMul, vMul, t1, fr(hRot - HALF_PI_F), fr(vRot / 3), cur, dist, 1.0, skip);
          const s2 = r.nextLong(), t2 = fr(fr(r.nextFloat() * 0.5) + 0.5);
          caveTunnel(s2, x, y, z, hMul, vMul, t2, fr(hRot + HALF_PI_F), fr(vRot / 3), cur, dist, 1.0, skip);
          return;
        }
        if (r.nextIntBound(4) !== 0) {
          if (!canReach(x, z, cur, dist, thickness)) return;
          ellipsoid(x, y, z, hr * hMul, vr * vMul, skip);
        }
      }
    }
    function carveCave(c, r, sx, sz) {
      const maxDistance = 112, caves = c.count(r);
      for (let i = 0; i < caves; i++) {
        const x = (sx << 4) + r.nextIntBound(16), y = c.y(r), z = (sz << 4) + r.nextIntBound(16);
        const hMul = c.hMul(r), vMul = c.vMul(r), startV = c.startV(r), floor = c.floor(r);
        const skip = (xd, yd, zd) => (yd <= floor ? true : xd * xd + yd * yd + zd * zd >= 1.0);
        let tunnels = 1;
        if (r.nextIntBound(4) === 0) {
          const yScale = c.room(r), thickness = fr(1 + fr(r.nextFloat() * 6));
          const hr = 1.5 + fr(msin(HALF_PI_F) * thickness);
          ellipsoid(x + 1.0, y, z, hr, hr * yScale, skip);
          tunnels += r.nextIntBound(4);
        }
        for (let t = 0; t < tunnels; t++) {
          const hRot = fr(r.nextFloat() * TWO_PI_F), vRot = fr(fr(r.nextFloat() - 0.5) / 4);
          let thickness = c.thickness(r);
          if (c.weird && r.nextIntBound(10) === 0) thickness = fr(thickness * fr(fr(fr(r.nextFloat() * r.nextFloat()) * 3) + 1));
          const dist = maxDistance - r.nextIntBound(maxDistance / 4);
          caveTunnel(r.nextLong(), x, y, z, hMul, vMul, thickness, hRot, vRot, 0, dist, startV, skip);
        }
      }
    }
    function carveCanyon(c, r, sx, sz) {
      const x = (sx << 4) + r.nextIntBound(16), y = c.y(r), z = (sz << 4) + r.nextIntBound(16);
      const hRot0 = fr(r.nextFloat() * TWO_PI_F), vRot0 = c.vRot(r), yScale = c.yScale(r), thickness = c.thickness(r);
      const dist = Math.trunc(fr(112 * c.distance(r)));
      const tr = Legacy.fromSeed(r.nextLong());
      const wf = new Float32Array(genDepth);
      let w = 1;
      for (let i = 0; i < genDepth; i++) {
        if (i === 0 || tr.nextIntBound(c.smooth) === 0) w = fr(1 + fr(tr.nextFloat() * tr.nextFloat()));
        wf[i] = fr(w * w);
      }
      const skip = (xd, yd, zd, wy) => (xd * xd + zd * zd) * wf[wy - minY - 1] + yd * yd / 6.0 >= 1.0;
      let X = x, Y = y, Z = z, hRot = hRot0, vRot = vRot0, yRota = 0, xRota = 0;
      for (let cur = 0; cur < dist; cur++) {
        let hr = 1.5 + fr(msin(fr(fr(cur * PI_F) / dist)) * thickness), vr = hr * yScale;
        hr *= c.hFactor(tr);
        { // updateVerticalRadius
          const vm = fr(1 - fr(Math.abs(fr(0.5 - fr(cur / dist))) * 2));
          const factor = fr(c.vDefault + fr(c.vCenter * vm));
          vr = factor * vr * fr(fr(tr.nextFloat() * fr(0.25)) + fr(0.75));
        }
        const xc = mcos(vRot), xs = msin(vRot);
        X += fr(mcos(hRot) * xc); Y += xs; Z += fr(msin(hRot) * xc);
        vRot = fr(vRot * fr(0.7));
        vRot = fr(vRot + fr(xRota * fr(0.05)));
        hRot = fr(hRot + fr(yRota * fr(0.05)));
        xRota = fr(xRota * fr(0.8)); yRota = fr(yRota * 0.5);
        { const a = tr.nextFloat(), b = tr.nextFloat(), cc = tr.nextFloat(); xRota = fr(xRota + fr(fr(fr(a - b) * cc) * 2)); }
        { const a = tr.nextFloat(), b = tr.nextFloat(), cc = tr.nextFloat(); yRota = fr(yRota + fr(fr(fr(a - b) * cc) * 4)); }
        if (tr.nextIntBound(4) !== 0) {
          if (!canReach(X, Z, cur, dist, thickness)) return;
          ellipsoid(X, Y, Z, hr, vr, skip);
        }
      }
    }

    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) {
      const sx = cx + dx, sz = cz + dz, list = sourceCarvers(sx, sz);
      for (let i = 0; i < list.length; i++) {
        const c = list[i], r = largeFeatureRandom(i, sx, sz);
        if (!(r.nextFloat() <= c.prob)) continue;
        if (c.t === 'cave') carveCave(c, r, sx, sz); else carveCanyon(c, r, sx, sz);
      }
    }
    const isCarved = (x, z, y) => { const i = y - maskMinY; return i >= 0 && i < maskH && mask[(z + (x << 4)) * maskH + i] === 1; };
    return { any, mask, colAny, isCarved };
  }

  const BEDROCK = STATES.id('minecraft:bedrock'), GRASS = STATES.id('minecraft:grass_block'), MYCELIUM = STATES.id('minecraft:mycelium'), DIRT = STATES.id('minecraft:dirt');
  const SUBST = [AIR_ID, -1, WATER_ID, LAVA_ID];
  // NoiseBasedChunkGenerator.applyCarvingMask (CarvingMask.visit: bit order, runs split per column)
  function applyMask(chunk, mask, colAny) {
    const aquifer = chunk.aquifer, minBX = chunk.cx << 4, minBZ = chunk.cz << 4;
    for (let col = 0; col < 256; col++) {
      if (!colAny[col]) continue;
      const x = col >> 4, z = col & 15, base = col * maskH;
      let j = 0;
      while (j < maskH) {
        if (!mask[base + j]) { j++; continue; }
        let k = j; while (k + 1 < maskH && mask[base + k + 1]) k++;
        visitColumn(chunk, aquifer, x, z, minBX + x, minBZ + z, j + maskMinY, k + maskMinY);
        j = k + 1;
      }
    }
  }
  function visitColumn(chunk, aquifer, x, z, wx, wz, bottom, top) {
    let hasGrass = false;
    for (let y = top; y >= bottom; y--) {
      const old = getBlock(chunk, x, y, z);
      if (old === BEDROCK) continue;
      if (old === GRASS || old === MYCELIUM) hasGrass = true;
      const code = aquifer.computeSubstance(wx, y, wz, 0.0);
      const s = code === -1 ? -1 : SUBST[code];
      if (s === -1) continue;
      setBlock(chunk, x, y, z, s);
      if (hasGrass && getBlock(chunk, x, y - 1, z) === DIRT) {
        const t = surface.topMaterial(chunk, x, y - 1, z, STATES.fluid[s]);
        if (t !== -1) setBlock(chunk, x, y - 1, z, t);
      }
    }
  }

  return { carve, buildMask };
}
