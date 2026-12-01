// Basic feature types: ores, simple blocks, selectors/sequences/overlays, block columns, disks, snow & freeze.
// Each factory: (K, json) → place(L, r, x, y, z) → boolean.

import { intProvider, stateProvider, blockPredicate, ruleTest } from './providers.js';
import { compilePlaced } from './placement.js';
import { HM } from './world.js';
import { stateFromJson, DIRS, UP, dirByName } from './blocks.js';

const fr = Math.fround;
const SIN = new Float32Array(65536);
for (let i = 0; i < 65536; i++) SIN[i] = Math.sin(i / 10430.378350470453);
export const msin = v => SIN[Math.trunc(v * 10430.378350470453) & 65535];
export const mcos = v => SIN[Math.trunc(v * 10430.378350470453 + 16384.0) & 65535];
const PI_F = fr(Math.PI);

export const FEATURES = {};

// ---------------------------------------------------------------- ores
function oreTargets(K, j) { return j.targets.map(t => ({ test: ruleTest(K, t.target), state: stateFromJson(t.state) })); }
function shouldSkipAirCheck(r, d) { return d <= 0 ? true : d >= 1 ? false : r.nextFloat() >= d; }
function isAdjacentToAir(K, get, x, y, z) {
  for (let d = 0; d < 6; d++) if (K.B.isAir(get(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]))) return true;
  return false;
}
FEATURES.ore = (K, j) => {
  const targets = oreTargets(K, j), size = j.size, discard = fr(j.discard_chance_on_air_exposure);
  const canPlace = (L, s, r, t, x, y, z) => t.test(s, x, y, z, r) && (shouldSkipAirCheck(r, discard) || !isAdjacentToAir(K, L.getBlock, x, y, z));
  return (L, r, ox, oy, oz) => {
    const dir = fr(r.nextFloat() * PI_F);
    const spreadXY = fr(size / 8.0);
    const maxR = Math.ceil(fr(fr(fr(fr(size / 16.0) * 2.0) + 1.0) / 2.0));
    const x0 = ox + Math.sin(dir) * spreadXY, x1 = ox - Math.sin(dir) * spreadXY;
    const z0 = oz + Math.cos(dir) * spreadXY, z1 = oz - Math.cos(dir) * spreadXY;
    const y0 = oy + r.nextIntBound(3) - 2, y1 = oy + r.nextIntBound(3) - 2;
    const cs = Math.ceil(spreadXY);
    const xS = ox - cs - maxR, yS = oy - 2 - maxR, zS = oz - cs - maxR;
    const sXZ = 2 * (cs + maxR), sY = 2 * (2 + maxR);
    for (let xp = xS; xp <= xS + sXZ; xp++) for (let zp = zS; zp <= zS + sXZ; zp++) {
      if (yS <= L.getHeight(HM.OCEAN_FLOOR_WG, xp, zp)) return doPlace(L, r, x0, x1, z0, z1, y0, y1, xS, yS, zS, sXZ, sY);
    }
    return false;
  };
  function doPlace(L, r, x0, x1, z0, z1, y0, y1, xS, yS, zS, sXZ, sY) {
    let placed = 0;
    const tested = new Uint8Array((sXZ + 1) * (sY + 1) * (sXZ + 1) + sXZ * sY * sXZ + 64);
    const data = new Float64Array(size * 4);
    for (let i = 0; i < size; i++) {
      const step = fr(i / size);
      const xx = x0 + step * (x1 - x0), yy = y0 + step * (y1 - y0), zz = z0 + step * (z1 - z0);
      const ss = r.nextDouble() * size / 16.0;
      const rr = (fr(msin(fr(PI_F * step)) + 1.0) * ss + 1.0) / 2.0;
      data[i * 4] = xx; data[i * 4 + 1] = yy; data[i * 4 + 2] = zz; data[i * 4 + 3] = rr;
    }
    for (let a = 0; a < size - 1; a++) {
      if (data[a * 4 + 3] <= 0.0) continue;
      for (let b = a + 1; b < size; b++) {
        if (data[b * 4 + 3] <= 0.0) continue;
        const dx = data[a * 4] - data[b * 4], dy = data[a * 4 + 1] - data[b * 4 + 1], dz = data[a * 4 + 2] - data[b * 4 + 2], dr = data[a * 4 + 3] - data[b * 4 + 3];
        if (dr * dr > dx * dx + dy * dy + dz * dz) { if (dr > 0.0) data[b * 4 + 3] = -1.0; else data[a * 4 + 3] = -1.0; }
      }
    }
    for (let i = 0; i < size; i++) {
      const rr = data[i * 4 + 3];
      if (rr < 0.0) continue;
      const xx = data[i * 4], yy = data[i * 4 + 1], zz = data[i * 4 + 2];
      const xMin = Math.max(Math.floor(xx - rr), xS), yMin = Math.max(Math.floor(yy - rr), yS), zMin = Math.max(Math.floor(zz - rr), zS);
      const xMax = Math.max(Math.floor(xx + rr), xMin), yMax = Math.max(Math.floor(yy + rr), yMin), zMax = Math.max(Math.floor(zz + rr), zMin);
      for (let x = xMin; x <= xMax; x++) {
        const xd = (x + 0.5 - xx) / rr;
        if (!(xd * xd < 1.0)) continue;
        for (let y = yMin; y <= yMax; y++) {
          const yd = (y + 0.5 - yy) / rr;
          if (!(xd * xd + yd * yd < 1.0)) continue;
          for (let z = zMin; z <= zMax; z++) {
            const zd = (z + 0.5 - zz) / rr;
            if (!(xd * xd + yd * yd + zd * zd < 1.0) || L.isOutsideBuildHeight(y)) continue;
            const bi = x - xS + (y - yS) * sXZ + (z - zS) * sXZ * sY;
            if (tested[bi]) continue;
            tested[bi] = 1;
            if (!L.canWrite(x, y, z)) continue;
            const s = L.getBlock(x, y, z);
            for (const t of targets) {
              if (canPlace(L, s, r, t, x, y, z)) { L.setBlockRaw(x, y, z, t.state); placed++; break; }
            }
          }
        }
      }
    }
    return placed > 0;
  }
};
FEATURES.scattered_ore = (K, j) => {
  const targets = oreTargets(K, j), size = j.size, discard = fr(j.discard_chance_on_air_exposure);
  const axis = (r, m) => Math.round(fr(fr(r.nextFloat() - r.nextFloat()) * m));
  return (L, r, ox, oy, oz) => {
    const n = r.nextIntBound(size + 1);
    for (let i = 0; i < n; i++) {
      const m = Math.min(i, 7);
      const x = ox + axis(r, m), y = oy + axis(r, m), z = oz + axis(r, m);
      const s = L.getBlock(x, y, z);
      for (const t of targets) {
        if (t.test(s, x, y, z, r) && (shouldSkipAirCheck(r, discard) || !isAdjacentToAir(K, L.getBlock, x, y, z))) { L.setBlock(x, y, z, t.state, 2); break; }
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- simple block
FEATURES.simple_block = (K, j) => {
  const { B } = K;
  const prov = stateProvider(K, j.to_place);
  return (L, r, x, y, z) => {
    const s = prov.opt(r, L, x, y, z);
    if (s === -1) return false;
    if (!K.canSurvive(L, s, x, y, z)) return false;
    const cls = K.blockClass(s);
    if (cls.includes('DoublePlantBlock')) {
      const above = L.getBlock(x, y + 1, z);
      if (!B.isAir(above) && (B.fluid(s) !== B.fluid(above) || B.fluidAmount(s) !== B.fluidAmount(above) || !B.replaceable(above))) return false;
      K.placeDoublePlant(L, s, x, y, z, 2);
    } else if (cls.includes('MossyCarpetBlock')) {
      K.placeMossyCarpet(L, x, y, z, L.random(), 2);
    } else L.setBlock(x, y, z, s, 2);
    return true;
  };
};

// ---------------------------------------------------------------- selectors / composition
FEATURES.random_selector = (K, j) => {
  const fs = j.features.map(w => ({ p: fr(w.chance), f: compilePlaced(K, w.feature) })), def = compilePlaced(K, j.default);
  return (L, r, x, y, z) => { for (const w of fs) if (r.nextFloat() < w.p) return w.f.place(L, r, x, y, z); return def.place(L, r, x, y, z); };
};
FEATURES.simple_random_selector = (K, j) => {
  const fs = placedList(K, j.features);
  return (L, r, x, y, z) => fs[r.nextIntBound(fs.length)].place(L, r, x, y, z);
};
FEATURES.random_boolean_selector = (K, j) => {
  const a = compilePlaced(K, j.feature_true), b = compilePlaced(K, j.feature_false);
  return (L, r, x, y, z) => (r.nextBoolean() ? a : b).place(L, r, x, y, z);
};
FEATURES.weighted_random_selector = (K, j) => {
  const fs = j.features.map(e => ({ w: e.weight, f: compilePlaced(K, e.data) })), total = fs.reduce((s, e) => s + e.w, 0);
  return (L, r, x, y, z) => {
    if (total === 0) return false;
    let s = r.nextIntBound(total);
    for (const e of fs) { s -= e.w; if (s < 0) return e.f.place(L, r, x, y, z); }
    return false;
  };
};
FEATURES.sequence = (K, j) => {
  const fs = placedList(K, j.features);
  return (L, r, x, y, z) => { for (const f of fs) if (!f.place(L, r, x, y, z)) return false; return true; };
};
FEATURES.overlay = (K, j) => {
  const fs = placedList(K, j.features);
  return (L, r, x, y, z) => { let any = false; for (const f of fs) any = f.place(L, r, x, y, z) || any; return any; };
};
FEATURES.no_op = () => () => true;
function placedList(K, v) {
  if (typeof v === 'string' && v.startsWith('#')) throw new Error('placed feature tag ' + v);
  return [].concat(v).map(p => compilePlaced(K, p));
}

// ---------------------------------------------------------------- block column
FEATURES.block_column = (K, j) => {
  const layers = j.layers.map(l => ({ h: intProvider(l.height), p: stateProvider(K, l.provider) }));
  const d = DIRS[dirByName(j.direction)], allowed = blockPredicate(K, j.allowed_placement), tip = j.prioritize_tip;
  return (L, r, x, y, z) => {
    const n = layers.length, hs = new Array(n);
    let total = 0;
    for (let i = 0; i < n; i++) { hs[i] = layers[i].h(r); total += hs[i]; }
    if (total === 0) return false;
    let nx = x + d[0], ny = y + d[1], nz = z + d[2];
    for (let i = 0; i < total; i++) {
      if (!allowed(L, nx, ny, nz)) {
        let rem = total - i;
        const step = tip ? 1 : -1;
        for (let k = tip ? 0 : n - 1; k !== (tip ? n : -1) && rem > 0; k += step) { const t = Math.min(hs[k], rem); rem -= t; hs[k] -= t; }
        break;
      }
      nx += d[0]; ny += d[1]; nz += d[2];
    }
    let px = x, py = y, pz = z;
    for (let i = 0; i < n; i++) for (let k = 0; k < hs[i]; k++) {
      L.setBlock(px, py, pz, layers[i].p.get(r, L, px, py, pz), 2);
      px += d[0]; py += d[1]; pz += d[2];
    }
    return true;
  };
};

// ---------------------------------------------------------------- disk
FEATURES.disk = (K, j) => {
  const prov = stateProvider(K, j.state_provider), target = blockPredicate(K, j.target), radius = intProvider(j.radius), half = j.half_height;
  return (L, r, ox, oy, oz) => {
    let any = false;
    const top = oy + half, bottom = oy - half - 1, rr = radius(r);
    // BlockPos.betweenClosed iterates x fastest, then y, then z
    for (let z = oz - rr; z <= oz + rr; z++) for (let x = ox - rr; x <= ox + rr; x++) {
      const xd = x - ox, zd = z - oz;
      if (xd * xd + zd * zd > rr * rr) continue;
      let above = false;
      for (let y = top; y > bottom; y--) {
        if (target(L, x, y, z)) {
          const s = prov.opt(r, L, x, y, z);
          if (s !== -1) {
            L.setBlock(x, y, z, s, 2);
            if (!above) K.markAboveForPostProcessing(L, x, y, z);
            any = true; above = true;
          }
        } else above = false;
      }
    }
    return any;
  };
};

// ---------------------------------------------------------------- freeze_top_layer (SnowAndFreezeFeature)
FEATURES.freeze_top_layer = (K) => {
  const { B } = K;
  const ICE = B.state('minecraft:ice'), SNOW = B.state('minecraft:snow');
  return (L, r, ox, oy, oz) => {
    for (let dx = 0; dx < 16; dx++) for (let dz = 0; dz < 16; dz++) {
      const x = ox + dx, z = oz + dz, y = L.getHeight(HM.MOTION_BLOCKING, x, z);
      const biome = L.biomeId(x, y, z);
      if (K.shouldFreeze(L, biome, x, y - 1, z)) L.setBlock(x, y - 1, z, ICE, 2);
      if (K.shouldSnow(L, biome, x, y, z)) {
        L.setBlock(x, y, z, SNOW, 2);
        const below = L.getBlock(x, y - 1, z);
        if (B.hasProp(below, 'snowy')) L.setBlock(x, y - 1, z, B.with(below, 'snowy', 'true'), 2);
      }
    }
    return true;
  };
};


// ---------------------------------------------------------------- block pile (village hay / melon / ice piles)
FEATURES.block_pile = (K, j) => {
  const { B } = K;
  const prov = stateProvider(K, j.state_provider);
  const mayPlaceOn = (L, x, y, z, r) => { const b = L.getBlock(x, y - 1, z); return B.is(b, 'dirt_path') ? r.nextBoolean() : B.sturdy(b, UP, 0); };
  const tryPlace = (L, x, y, z, r) => { if (B.isAir(L.getBlock(x, y, z)) && mayPlaceOn(L, x, y, z, r)) L.setBlock(x, y, z, prov.get(r, L, x, y, z), 260); };
  return (L, r, ox, oy, oz) => {
    if (oy < L.minY + 5) return false;
    const xr = 2 + r.nextIntBound(2), zr = 2 + r.nextIntBound(2);
    for (let z = oz - zr; z <= oz + zr; z++) for (let y = oy; y <= oy + 1; y++) for (let x = ox - xr; x <= ox + xr; x++) {
      const xd = ox - x, zd = oz - z;
      if (xd * xd + zd * zd <= fr(fr(r.nextFloat() * 10.0) - fr(r.nextFloat() * 6.0))) tryPlace(L, x, y, z, r);
      else if (r.nextFloat() < 0.031) tryPlace(L, x, y, z, r);
    }
    return true;
  };
};
