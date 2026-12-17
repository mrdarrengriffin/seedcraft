// The carvers of the 1.18 – 26.2 world generator (NoiseBasedChunkGenerator.applyCarvers + carver/*): `configured_carver` data,
// and every block carved at once as the tunnels are traced (26.3 marks a mask first and fills it afterwards: ../carvers.js).
//
//   const cv = createLegacyCarvers(gen, biomeSource, surface, loader);
//   cv.carve(chunk);   // after legacy/surface.js buildSurface
//
// Per source chunk within ±8 chunks and carver index i: WorldgenRandom(Legacy).setLargeFeatureSeed(seed + i, sx, sz),
// nextFloat() <= probability; the carver list comes from the source chunk's biome at quart (x >> 2, 0, z >> 2) on the point
// path. A carved block: below lava_level, lava; otherwise the aquifer's substance at density 0 (none: left alone), if the
// block is in the carver's `replaceable` tag. Each block is carved once (CarvingMask). Grass or mycelium carved in an
// ellipsoid's column turns the dirt left below into the surface rules' top material (SurfaceSystem.topMaterial).

import { Legacy } from '../random.js';
import { msin, mcos } from '../version.js';
import { STATES, setBlock, getBlock } from '../surface.js';

const fr = Math.fround;
const PI_F = fr(Math.PI), TWO_PI_F = fr(Math.PI * 2), HALF_PI_F = fr(Math.PI / 2);

function floatProvider(j) {
  if (typeof j === 'number') { const c = fr(j); return () => c; }
  switch (j.type.replace('minecraft:', '')) {
    case 'constant': { const c = fr(j.value); return () => c; }
    case 'uniform': { const a = fr(j.min_inclusive ?? j.value?.min_inclusive), b = fr(j.max_exclusive ?? j.value?.max_exclusive), d = fr(b - a); return r => fr(fr(r.nextFloat() * d) + a); }
    case 'trapezoid': {
      const v = j.value ?? j, min = fr(v.min), max = fr(v.max), plateau = fr(v.plateau), range = fr(max - min);
      const ps = fr(fr(range - plateau) / 2), pe = fr(range - ps);
      return r => { const a = fr(r.nextFloat() * pe), b = fr(r.nextFloat() * ps); return fr(fr(min + a) + b); };
    }
    default: throw new Error('float provider ' + j.type);
  }
}

/** The blocks of a block tag (nested tags followed), as a Set of block names. */
export function blockTag(loader, id) {
  const out = new Set(), seen = new Set();
  const visit = t => {
    if (seen.has(t)) return; seen.add(t);
    const [ns, p] = t.replace(/^#/, '').split(':');
    let j = null;
    for (const dir of ['block', 'blocks']) { try { j = loader.json(`${ns}/tags/${dir}/${p}.json`); break; } catch { /* next */ } }
    for (const v of j?.values ?? []) { const s = typeof v === 'string' ? v : v.id; if (s.startsWith('#')) visit(s.slice(1)); else out.add(s); }
  };
  visit(id.replace(/^#/, ''));
  return out;
}

export function createLegacyCarvers(gen, biomeSource, surface, loader) {
  const minY = Math.max(gen.minY, gen.noiseMinY ?? gen.minY), genDepth = Math.min(gen.height, gen.genDepth ?? gen.height), seed = BigInt.asIntN(64, BigInt(gen.seed));
  const anchor = a => a.absolute !== undefined ? a.absolute : a.above_bottom !== undefined ? minY + a.above_bottom : genDepth - 1 + minY - a.below_top;
  function heightProvider(j) {
    switch (j.type.replace('minecraft:', '')) {
      case 'uniform': { const a = anchor(j.min_inclusive), b = anchor(j.max_inclusive); return r => (a > b ? a : r.nextIntBound(b - a + 1) + a); }
      case 'constant': { const v = anchor(j.value); return () => v; }
      default: throw new Error('height provider ' + j.type);
    }
  }
  const tags = new Map();
  const replaceable = t => { let s = tags.get(t); if (!s) { const names = blockTag(loader, t); s = new Uint8Array(0); tags.set(t, s = { names, ids: new Map() }); } return s; };
  const defs = new Map();
  function carverDef(id) {
    let c = defs.get(id);
    if (c) return c;
    const j = loader.json(`minecraft/worldgen/configured_carver/${id.replace(/^minecraft:/, '')}.json`), t = j.type.replace('minecraft:', ''), k = j.config;
    const base = { t, prob: fr(k.probability), y: heightProvider(k.y), lava: anchor(k.lava_level), repl: replaceable(k.replaceable) };
    if (t === 'cave' || t === 'nether_cave') c = { ...base, yScale: floatProvider(k.yScale), hMul: floatProvider(k.horizontal_radius_multiplier),
      vMul: floatProvider(k.vertical_radius_multiplier), floor: floatProvider(k.floor_level) };
    else if (t === 'canyon') {
      const s = k.shape;
      c = { ...base, vRot: floatProvider(k.vertical_rotation), yScale: floatProvider(k.yScale), distance: floatProvider(s.distance_factor),
        thickness: floatProvider(s.thickness), smooth: s.width_smoothness, hFactor: floatProvider(s.horizontal_radius_factor),
        vDefault: fr(s.vertical_radius_default_factor), vCenter: fr(s.vertical_radius_center_factor) };
    } else throw new Error('carver type ' + t + ' not ported');
    defs.set(id, c);
    return c;
  }
  const biomeCarvers = biomeSource.names.map(n => {
    let b = null; try { b = loader.json(`minecraft/worldgen/biome/${n.slice(10)}.json`); } catch { return []; }
    const cs = b.carvers;   // 1.18 – 1.21.x: {air: [...]}; later a list
    const list = Array.isArray(cs) || typeof cs === 'string' ? [].concat(cs) : [].concat(cs?.air ?? []);
    return list.map(carverDef);
  });
  const srcBiome = new Map();
  function sourceCarvers(sx, sz) {
    const k = sx * 4194304 + sz;
    let b = srcBiome.get(k);
    if (b === undefined) { b = biomeSource.getNoiseBiomeId(sx << 2, 0, sz << 2); if (srcBiome.size > 200000) srcBiome.clear(); srcBiome.set(k, b); }
    return biomeCarvers[b];
  }
  const scales = [];
  function largeFeatureRandom(index, sx, sz) {
    let s = scales[index];
    if (!s) { const r = Legacy.fromSeed(seed + BigInt(index)); s = scales[index] = [r.nextLong(), r.nextLong(), BigInt.asIntN(64, seed + BigInt(index))]; }
    return Legacy.fromSeed(BigInt.asIntN(64, (BigInt(sx) * s[0]) ^ (BigInt(sz) * s[1]) ^ s[2]));
  }
  const GRASS = STATES.id('minecraft:grass_block'), MYCELIUM = STATES.id('minecraft:mycelium'), DIRT = STATES.id('minecraft:dirt');
  const LAVA = STATES.id('minecraft:lava'), CAVE_AIR = STATES.id('minecraft:cave_air');
  const canReplace = (c, s) => { let v = c.repl.ids.get(s); if (v === undefined) c.repl.ids.set(s, v = c.repl.names.has(STATES.names[s].replace(/\[.*/, ''))); return v; };
  const maxCarveY = minY + genDepth - 1 - 7;

  function carve(chunk) {
    const { cx, cz } = chunk, midX = (cx << 4) + 8, midZ = (cz << 4) + 8, minBX = cx << 4, minBZ = cz << 4;
    const aquifer = chunk.aquifer, mask = new Uint8Array(16 * 16 * genDepth);
    let carved = false;
    function carveBlock(c, x, wy, z, grass) {
      const old = getBlock(chunk, x, wy, z);
      if (c.t === 'nether_cave') {   // NetherWorldCarver.carveBlock: lava up to 31 above the bottom, cave air above; no aquifer
        if (!canReplace(c, old)) return;
        setBlock(chunk, x, wy, z, wy <= minY + 31 ? LAVA : CAVE_AIR);
        carved = true;
        return;
      }
      if (old === GRASS || old === MYCELIUM) grass.v = true;
      if (!canReplace(c, old)) return;
      let s;
      if (wy <= c.lava) s = LAVA;
      else { s = aquifer.computeSubstance(minBX + x, wy, minBZ + z, 0.0); if (s === -1) return; }
      setBlock(chunk, x, wy, z, s);
      carved = true;
      if (aquifer.shouldScheduleFluidUpdate && STATES.fluid[s]) chunk.postProcess.push([minBX + x, wy, minBZ + z]);
      if (grass.v && getBlock(chunk, x, wy - 1, z) === DIRT) {
        const t = surface.topMaterial(chunk, x, wy - 1, z, STATES.fluid[s]);
        if (t !== -1) setBlock(chunk, x, wy - 1, z, t);
      }
    }
    function ellipsoid(c, x, y, z, hr, vr, skip) {
      const maxDelta = 16.0 + hr * 2.0;
      if (Math.abs(x - midX) > maxDelta || Math.abs(z - midZ) > maxDelta) return;
      const x0 = Math.max(Math.floor(x - hr) - minBX - 1, 0), x1 = Math.min(Math.floor(x + hr) - minBX, 15);
      const y0 = Math.max(Math.floor(y - vr) - 1, minY + 1), y1 = Math.min(Math.floor(y + vr) + 1, maxCarveY);
      const z0 = Math.max(Math.floor(z - hr) - minBZ - 1, 0), z1 = Math.min(Math.floor(z + hr) - minBZ, 15);
      for (let xi = x0; xi <= x1; xi++) {
        const xd = (minBX + xi + 0.5 - x) / hr;
        for (let zi = z0; zi <= z1; zi++) {
          const zd = (minBZ + zi + 0.5 - z) / hr;
          if (xd * xd + zd * zd >= 1.0) continue;
          const grass = { v: false };
          for (let wy = y1; wy > y0; wy--) {
            const yd = (wy - 0.5 - y) / vr;
            if (skip(xd, yd, zd, wy)) continue;
            const mi = ((wy - minY) * 16 + zi) * 16 + xi;
            if (mask[mi]) continue;
            mask[mi] = 1;
            carveBlock(c, xi, wy, zi, grass);
          }
        }
      }
    }
    const canReach = (x, z, step, total, thickness) => {
      const xd = x - midX, zd = z - midZ, rem = total - step, rr = fr(fr(thickness + 2) + 16);
      return xd * xd + zd * zd - rem * rem <= rr * rr;
    };
    function caveTunnel(c, tseed, x, y, z, hMul, vMul, thickness, hRot, vRot, step, dist, yScale, skip) {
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
        { const a = r.nextFloat(), b = r.nextFloat(), cc = r.nextFloat(); xRota = fr(xRota + fr(fr(fr(a - b) * cc) * 2)); }
        { const a = r.nextFloat(), b = r.nextFloat(), cc = r.nextFloat(); yRota = fr(yRota + fr(fr(fr(a - b) * cc) * 4)); }
        if (cur === split && thickness > 1) {
          const s1 = r.nextLong(), t1 = fr(fr(r.nextFloat() * 0.5) + 0.5);
          caveTunnel(c, s1, x, y, z, hMul, vMul, t1, fr(hRot - HALF_PI_F), fr(vRot / 3), cur, dist, 1.0, skip);
          const s2 = r.nextLong(), t2 = fr(fr(r.nextFloat() * 0.5) + 0.5);
          caveTunnel(c, s2, x, y, z, hMul, vMul, t2, fr(hRot + HALF_PI_F), fr(vRot / 3), cur, dist, 1.0, skip);
          return;
        }
        if (r.nextIntBound(4) !== 0) {
          if (!canReach(x, z, cur, dist, thickness)) return;
          ellipsoid(c, x, y, z, hr * hMul, vr * vMul, skip);
        }
      }
    }
    function carveCave(c, r, sx, sz) {
      const nether = c.t === 'nether_cave', maxDistance = 112;
      const caves = r.nextIntBound(r.nextIntBound(r.nextIntBound(nether ? 10 : 15) + 1) + 1);
      for (let i = 0; i < caves; i++) {
        const x = (sx << 4) + r.nextIntBound(16), y = c.y(r), z = (sz << 4) + r.nextIntBound(16);
        const hMul = c.hMul(r), vMul = c.vMul(r), floor = c.floor(r);
        const skip = (xd, yd, zd) => (yd <= floor ? true : xd * xd + yd * yd + zd * zd >= 1.0);
        let tunnels = 1;
        if (r.nextIntBound(4) === 0) {
          const yScale = c.yScale(r), thickness = fr(1 + fr(r.nextFloat() * 6));
          const hr = 1.5 + fr(msin(HALF_PI_F) * thickness);
          ellipsoid(c, x + 1.0, y, z, hr, hr * yScale, skip);
          tunnels += r.nextIntBound(4);
        }
        for (let t = 0; t < tunnels; t++) {
          const hRot = fr(r.nextFloat() * TWO_PI_F), vRot = fr(fr(r.nextFloat() - 0.5) / 4);
          let thickness = fr(fr(r.nextFloat() * 2) + r.nextFloat());
          if (nether) thickness = fr(thickness * 2);   // NetherWorldCarver.getThickness: no weird-thickness bias
          else if (r.nextIntBound(10) === 0) thickness = fr(thickness * fr(fr(fr(r.nextFloat() * r.nextFloat()) * 3) + 1));
          const dist = maxDistance - r.nextIntBound(maxDistance / 4);
          caveTunnel(c, r.nextLong(), x, y, z, hMul, vMul, thickness, hRot, vRot, 0, dist, nether ? 5.0 : 1.0, skip);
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
        {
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
          ellipsoid(c, X, Y, Z, hr, vr, skip);
        }
      }
    }
    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) {
      const sx = cx + dx, sz = cz + dz, list = sourceCarvers(sx, sz);
      for (let i = 0; i < list.length; i++) {
        const c = list[i], r = largeFeatureRandom(i, sx, sz);
        if (!(r.nextFloat() <= c.prob)) continue;
        if (c.t === 'canyon') carveCanyon(c, r, sx, sz); else carveCave(c, r, sx, sz);
      }
    }
    return carved;
  }
  return { carve };
}
