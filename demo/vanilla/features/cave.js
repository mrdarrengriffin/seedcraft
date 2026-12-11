// Cave features: multiface growth (glow lichen, sculk vein) with the MultifaceSpreader, underwater magma, sculk patches
// (SculkSpreader in world-generation mode), and (further below) dripstone/speleothems, geodes, vegetation patches, root systems.

import { intProvider, floatProvider, stateProvider, blockPredicate, blockSetTest } from './providers.js';
import { DIRS, DOWN, UP, NORTH, SOUTH, WEST, EAST, HORIZONTAL, OPPOSITE } from './blocks.js';
import { columnScan } from './dripstone.js';

const fr = Math.fround;
const FACE = ['down', 'up', 'north', 'south', 'west', 'east'];
export const FEATURES = {};

// shuffle a copy (Util.shuffle)
export function shuffled(list, r) {
  const a = [...list];
  for (let i = a.length; i > 1; i--) { const s = r.nextIntBound(i); const t = a[i - 1]; a[i - 1] = a[s]; a[s] = t; }
  return a;
}
const ALL_DIRS = [0, 1, 2, 3, 4, 5];

// ---------------------------------------------------------------- multiface blocks / spreader
export function multiface(K) {
  if (K._multiface) return K._multiface;
  const { B } = K;
  const hasFace = (s, d) => B.prop(s, FACE[d]) === 'true';
  const anyFace = s => FACE.some(f => B.prop(s, f) === 'true');
  const canAttach = (L, x, y, z, d) => { const n = L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]); return B.sturdy(n, OPPOSITE[d], 0) || B.collisionFull(n, OPPOSITE[d]); };
  const isValidForPlacement = (blockBase, L, old, x, y, z, d) => (!(B.base(old) === B.base(blockBase)) || !hasFace(old, d)) && canAttach(L, x, y, z, d);
  const stateForPlacement = (blockBase, L, old, x, y, z, d) => {
    if (!isValidForPlacement(blockBase, L, old, x, y, z, d)) return -1;
    let s;
    if (B.base(old) === B.base(blockBase)) s = old;
    else if (B.isWaterSource(old)) s = B.with(blockBase, 'waterlogged', 'true');
    else s = blockBase;
    return B.with(s, FACE[d], 'true');
  };
  const SCULK = B.state('minecraft:sculk'), CATALYST = 'minecraft:sculk_catalyst';
  const fire = B.tag('minecraft:fire');
  // config: { block, canReplace(L, src, px,py,pz, face, existing), types: [0 same pos,1 same plane,2 wrap], otherValid(s) }
  function makeSpreader(block, kind, types) {
    const sculk = kind === 'sculk';
    const stateCanBeReplaced = (L, sx, sy, sz, px, py, pz, face, ex) => {
      if (!sculk) return B.isAir(ex) || B.base(ex) === B.base(block) || (B.is(ex, 'water') && B.isWaterSource(ex));
      const ag = L.getBlock(px + DIRS[face][0], py + DIRS[face][1], pz + DIRS[face][2]);
      if (B.is(ag, 'sculk') || B.is(ag, 'sculk_catalyst') || B.is(ag, 'moving_piston')) return false;
      if (Math.abs(sx - px) + Math.abs(sy - py) + Math.abs(sz - pz) === 2) {
        const o = OPPOSITE[face], nx = sx + DIRS[o][0], ny = sy + DIRS[o][1], nz = sz + DIRS[o][2];
        if (B.sturdy(L.getBlock(nx, ny, nz), face, 0)) return false;
      }
      const f = B.fluid(ex);
      if (f !== 0 && f !== 1) return false;   // only still water (Fluids.WATER) may be spread into
      if (fire(ex)) return false;
      return B.replaceable(ex) || B.isAir(ex) || B.base(ex) === B.base(block) || (B.is(ex, 'water') && B.isWaterSource(ex));
    };
    const canSpreadInto = (L, sx, sy, sz, px, py, pz, face) => {
      const ex = L.getBlock(px, py, pz);
      return stateCanBeReplaced(L, sx, sy, sz, px, py, pz, face, ex) && isValidForPlacement(block, L, ex, px, py, pz, face);
    };
    const otherValid = s => sculk && !B.is(s, 'sculk_vein');
    const spreadPos = (type, x, y, z, sd, ff) => {
      if (type === 0) return [x, y, z, sd];
      if (type === 1) return [x + DIRS[sd][0], y + DIRS[sd][1], z + DIRS[sd][2], ff];
      return [x + DIRS[sd][0] + DIRS[ff][0], y + DIRS[sd][1] + DIRS[ff][1], z + DIRS[sd][2] + DIRS[ff][2], OPPOSITE[sd]];
    };
    const axis = d => d >> 1;
    function getSpread(L, s, x, y, z, from, sd) {
      if (axis(sd) === axis(from)) return null;
      if (!(otherValid(s) || (hasFace(s, from) && !hasFace(s, sd)))) return null;
      for (const t of types) {
        const p = spreadPos(t, x, y, z, sd, from);
        if (canSpreadInto(L, x, y, z, p[0], p[1], p[2], p[3])) return p;
      }
      return null;
    }
    function placeAt(L, p, post) {
      const old = L.getBlock(p[0], p[1], p[2]);
      const ns = stateForPlacement(block, L, old, p[0], p[1], p[2], p[3]);
      if (ns === -1) return false;
      if (post) L.markPost(p[0], p[1], p[2]);
      return L.setBlock(p[0], p[1], p[2], ns, 2);
    }
    const spreadDir = (L, s, x, y, z, from, sd, post) => { const p = getSpread(L, s, x, y, z, from, sd); return p && placeAt(L, p, post) ? p : null; };
    return {
      fromFaceTowardRandom(L, s, x, y, z, from, r, post) {
        for (const sd of shuffled(ALL_DIRS, r)) { const p = spreadDir(L, s, x, y, z, from, sd, post); if (p) return p; }
        return null;
      },
      spreadAll(L, s, x, y, z, post) {
        let n = 0;
        for (const from of ALL_DIRS) {
          if (!(otherValid(s) || hasFace(s, from))) continue;
          for (const sd of ALL_DIRS) if (spreadDir(L, s, x, y, z, from, sd, post)) n++;
        }
        return n;
      },
    };
  }
  return (K._multiface = { hasFace, anyFace, canAttach, stateForPlacement, makeSpreader, SCULK });
}

FEATURES.multiface_growth = (K, j) => {
  const { B } = K;
  const M = multiface(K);
  const block = B.state(j.block), range = j.search_range ?? 10, floor = !!j.can_place_on_floor, ceil = !!j.can_place_on_ceiling, wall = !!j.can_place_on_wall;
  const chance = fr(j.chance_of_spreading ?? 0.5), on = blockSetTest(B, j.can_be_placed_on);
  const valid = [...(ceil ? [UP] : []), ...(floor ? [DOWN] : []), ...(wall ? HORIZONTAL : [])];
  const spreader = M.makeSpreader(block, B.is(block, 'sculk_vein') ? 'sculk' : 'default', [0, 1, 2]);
  const airOrWater = s => B.isAir(s) || B.is(s, 'water');
  const tryPlace = (L, x, y, z, old, r, dirs) => {
    for (const d of dirs) {
      if (!on(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]))) continue;
      const ns = M.stateForPlacement(block, L, old, x, y, z, d);
      if (ns === -1) return false;
      L.setBlock(x, y, z, ns, 3);
      L.markPost(x, y, z);
      if (r.nextFloat() < chance) spreader.fromFaceTowardRandom(L, ns, x, y, z, d, r, true);
      return true;
    }
    return false;
  };
  return (L, r, ox, oy, oz) => {
    const o = L.getBlock(ox, oy, oz);
    if (!airOrWater(o)) return false;
    const dirs = shuffled(valid, r);
    if (tryPlace(L, ox, oy, oz, o, r, dirs)) return true;
    for (const sd of dirs) {
      const pd = shuffled(valid.filter(d => d !== OPPOSITE[sd]), r);
      let x = ox, y = oy, z = oz;
      for (let i = 0; i < range; i++) {
        x = ox + DIRS[sd][0]; y = oy + DIRS[sd][1]; z = oz + DIRS[sd][2];   // setWithOffset(origin, dir): always one step from origin
        const s = L.getBlock(x, y, z);
        if (!airOrWater(s) && B.base(s) !== B.base(block)) break;
        if (tryPlace(L, x, y, z, s, r, pd)) return true;
      }
    }
    return false;
  };
};

// ---------------------------------------------------------------- underwater magma
FEATURES.underwater_magma = (K, j) => {
  const { B } = K;
  const range = j.floor_search_range, rad = j.placement_radius_around_floor, p = fr(j.placement_probability_per_valid_position);
  const MAGMA = B.state('minecraft:magma_block');
  const isWater = s => B.is(s, 'water');
  const visible = (L, x, y, z, d) => !B.occlusionFull(L.getBlock(x, y, z), d);
  return (L, r, ox, oy, oz) => {
    const col = columnScan(L, ox, oy, oz, range, isWater, t => !isWater(t));
    const floor = col ? col.floor : null;
    if (floor === null) return false;
    let n = 0;
    for (let z = oz - rad; z <= oz + rad; z++) for (let y = floor - rad; y <= floor + rad; y++) for (let x = ox - rad; x <= ox + rad; x++) {
      if (!(r.nextFloat() < p)) continue;
      const s = L.getBlock(x, y, z);
      if (isWater(s) || B.isAir(s) || visible(L, x, y - 1, z, UP)) continue;
      let ok = true;
      for (const d of HORIZONTAL) if (visible(L, x + DIRS[d][0], y, z + DIRS[d][2], OPPOSITE[d])) { ok = false; break; }
      if (ok) { L.setBlock(x, y, z, MAGMA, 2); n++; }
    }
    return n > 0;
  };
};

// ---------------------------------------------------------------- sculk patch (SculkSpreader, world generation settings)
FEATURES.sculk_patch = (K, j) => {
  const { B } = K;
  const M = multiface(K);
  const VEIN = B.state('minecraft:sculk_vein'), SCULK = B.state('minecraft:sculk');
  const SENSOR = B.state('minecraft:sculk_sensor'), SHRIEKER = B.with(B.state('minecraft:sculk_shrieker'), 'can_summon', 'true');
  const veinSpreader = M.makeSpreader(VEIN, 'sculk', [0, 1, 2]), sameSpace = M.makeSpreader(VEIN, 'sculk', [0]);
  const replaceWG = B.tag('minecraft:sculk_replaceable_world_gen'), replaceAny = B.tag('minecraft:sculk_replaceable'), inhibitors = B.tag('minecraft:sculk_growth_inhibitors');
  const chargeCount = j.charge_count, amount = j.amount_per_charge, attempts = j.spread_attempts, growth = j.growth_rounds, spreadR = j.spread_rounds;
  const legacyExtras = j.catalyst_chance !== undefined, catalystChance = Math.fround(j.catalyst_chance ?? 0), extraGrowths = intProvider(j.extra_rare_growths ?? 0);
  const CATALYST = B.state('minecraft:sculk_catalyst');
  const GROWTH_COST = 50, NO_GROWTH = 1, DECAY = 5, ADD_DECAY = 10;
  const NEIGH = [];
  for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if ((x === 0 || y === 0 || z === 0) && !(x === 0 && y === 0 && z === 0)) NEIGH.push([x, y, z]);
  const kindOf = s => (B.is(s, 'sculk') ? 1 : B.is(s, 'sculk_vein') ? 2 : 0);   // 0 = DEFAULT behaviour
  const facesOf = s => ALL_DIRS.filter(d => M.hasFace(s, d));
  const fullCollision = (L, x, y, z) => B.fullCollision(L.getBlock(x, y, z));

  function veinDischarge(L, s, x, y, z) {
    if (!B.is(s, 'sculk_vein')) return;
    for (const d of ALL_DIRS) if (M.hasFace(s, d) && B.is(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]), 'sculk')) s = B.with(s, FACE[d], 'false');
    if (!M.anyFace(s)) s = B.fluid(L.getBlock(x, y, z)) === 0 ? 0 : B.state('minecraft:water');
    L.setBlock(x, y, z, s, 3);
  }
  function regrow(L, x, y, z, existing, faces) {
    let s = VEIN, any = false;
    for (const f of faces) if (M.canAttach(L, x, y, z, f)) { s = B.with(s, FACE[f], 'true'); any = true; }
    if (!any) return false;
    if (B.fluid(existing) !== 0) s = B.with(s, 'waterlogged', 'true');
    L.setBlock(x, y, z, s, 3);
    return true;
  }
  function attemptSpreadVein(L, kind, x, y, z, s, facings) {
    if (kind === 0) {
      if (facings === null) return sameSpace.spreadAll(L, L.getBlock(x, y, z), x, y, z, true) > 0;
      if (facings.length) return !B.isAir(s) && !B.isWaterSource(s) ? false : regrow(L, x, y, z, s, facings);
    }
    return veinSpreader.spreadAll(L, s, x, y, z, true) > 0;
  }
  function canPlaceGrowth(L, x, y, z) {
    const a = L.getBlock(x, y + 1, z);
    if (!(B.isAir(a) || (B.is(a, 'water') && B.isWaterSource(a)))) return false;
    let n = 0;
    for (let zz = z - 4; zz <= z + 4; zz++) for (let yy = y; yy <= y + 2; yy++) for (let xx = x - 4; xx <= x + 4; xx++) if (inhibitors(L.getBlock(xx, yy, zz)) && ++n > 2) return false;
    return true;
  }
  function useCharge(L, kind, c, ox, oy, oz, r, spreadVeins) {
    if (kind === 1) {
      const charge = c.charge;
      if (charge !== 0 && r.nextIntBound(DECAY) === 0) {
        const dx = c.x - ox, dy = c.y - oy, dz = c.z - oz, d2 = dx * dx + dy * dy + dz * dz;
        const close = d2 < NO_GROWTH * NO_GROWTH;
        if (!close && canPlaceGrowth(L, c.x, c.y, c.z)) {
          if (r.nextIntBound(GROWTH_COST) < charge) {
            let gs = r.nextIntBound(11) === 0 ? SHRIEKER : SENSOR;
            if (B.hasProp(gs, 'waterlogged') && B.fluid(L.getBlock(c.x, c.y + 1, c.z)) !== 0) gs = B.with(gs, 'waterlogged', 'true');
            L.setBlock(c.x, c.y + 1, c.z, gs, 3);
          }
          return Math.max(0, charge - GROWTH_COST);
        }
        if (r.nextIntBound(ADD_DECAY) !== 0) return charge;
        if (close) return charge - 1;
        const od = fr(Math.sqrt(d2)) - NO_GROWTH;   // (float)Math.sqrt(distSqr) - noGrowthRadius
        const outer = fr(fr(od) * fr(od)), maxReach = (24 - NO_GROWTH) * (24 - NO_GROWTH);
        const factor = Math.min(1.0, fr(outer / maxReach));
        return charge - Math.max(1, Math.trunc(fr(fr(charge * factor) * 0.5)));
      }
      return charge;
    }
    if (kind === 2) {
      if (spreadVeins && attemptPlaceSculk(L, c.x, c.y, c.z, r)) return c.charge - 1;
      return r.nextIntBound(DECAY) === 0 ? Math.floor(fr(c.charge * 0.5)) : c.charge;
    }
    return c.decayDelay > 0 ? c.charge : 0;
  }
  function attemptPlaceSculk(L, x, y, z, r) {
    const s = L.getBlock(x, y, z);
    for (const d of shuffled(ALL_DIRS, r)) {
      if (!M.hasFace(s, d)) continue;
      const sx = x + DIRS[d][0], sy = y + DIRS[d][1], sz = z + DIRS[d][2];
      if (!replaceWG(L.getBlock(sx, sy, sz))) continue;
      L.setBlock(sx, sy, sz, SCULK, 3);
      veinSpreader.spreadAll(L, SCULK, sx, sy, sz, true);
      const skip = OPPOSITE[d];
      for (const v of ALL_DIRS) {
        if (v === skip) continue;
        const vx = sx + DIRS[v][0], vy = sy + DIRS[v][1], vz = sz + DIRS[v][2], vs = L.getBlock(vx, vy, vz);
        if (B.is(vs, 'sculk_vein')) veinDischarge(L, vs, vx, vy, vz);
      }
      return true;
    }
    return false;
  }
  const substrate = (L, s, x, y, z) => B.is(s, 'sculk_vein') && ALL_DIRS.some(d => M.hasFace(s, d) && replaceAny(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2])));
  function unobstructed(L, x, y, z, d) { const tx = x + DIRS[d][0], ty = y + DIRS[d][1], tz = z + DIRS[d][2]; return !B.sturdy(L.getBlock(tx, ty, tz), OPPOSITE[d], 0); }
  function movementOk(L, x, y, z, nx, ny, nz) {
    const dx = nx - x, dy = ny - y, dz = nz - z;
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1) return true;
    const DX = dx < 0 ? WEST : EAST, DY = dy < 0 ? DOWN : UP, DZ = dz < 0 ? NORTH : SOUTH;
    if (dx === 0) return unobstructed(L, x, y, z, DY) || unobstructed(L, x, y, z, DZ);
    return dy === 0 ? unobstructed(L, x, y, z, DX) || unobstructed(L, x, y, z, DZ) : unobstructed(L, x, y, z, DX) || unobstructed(L, x, y, z, DY);
  }
  function validMove(L, x, y, z, r, ox, oz) {
    let px = x, py = y, pz = z;
    for (const [a, b, c] of shuffled(NEIGH, r)) {
      const nx = x + a, ny = y + b, nz = z + c;
      if (!K.legacy && (ox - nx) ** 2 + (oz - nz) ** 2 > 144) continue;   // (before 26.3: no such limit, see updateCursor)
      const t = L.getBlock(nx, ny, nz);
      if (kindOf(t) !== 0 && movementOk(L, x, y, z, nx, ny, nz)) { px = nx; py = ny; pz = nz; if (substrate(L, t, nx, ny, nz)) break; }
    }
    return px === x && py === y && pz === z ? null : [px, py, pz];
  }
  function updateCursor(L, c, ox, oy, oz, r, spreadVeins) {
    if (c.charge <= 0) return;
    if (c.updateDelay > 0) { c.updateDelay--; return; }
    let s = L.getBlock(c.x, c.y, c.z), kind = kindOf(s);
    if (spreadVeins && attemptSpreadVein(L, kind, c.x, c.y, c.z, s, c.facings)) {
      if (kind !== 1) { s = L.getBlock(c.x, c.y, c.z); kind = kindOf(s); }
    }
    c.charge = useCharge(L, kind, c, ox, oy, oz, r, spreadVeins);
    if (c.charge <= 0) { if (kind === 2) veinDischarge(L, s, c.x, c.y, c.z); return; }
    const t = validMove(L, c.x, c.y, c.z, r, ox, oz);
    if (K.legacy) {   // before 26.3: no move keeps the cursor where it is; a move 15 or more blocks out (horizontally) ends it
      if (t) {
        if (kind === 2) veinDischarge(L, s, c.x, c.y, c.z);
        [c.x, c.y, c.z] = t;
        const dx = c.x - ox, dz = c.z - oz;
        if (!(dx * dx + dz * dz < 225)) { c.charge = 0; return; }
        s = L.getBlock(c.x, c.y, c.z);
      }
    } else if (t) { if (kind === 2) veinDischarge(L, s, c.x, c.y, c.z); [c.x, c.y, c.z] = t; s = L.getBlock(c.x, c.y, c.z); }
    else { if (kind === 2) veinDischarge(L, s, c.x, c.y, c.z); c.charge = 0; return; }
    const nk = kindOf(s);
    if (nk !== 0) c.facings = facesOf(s);   // MultifaceBlock.availableFaces (empty for sculk)
    c.decayDelay = kind === 0 ? Math.max(c.decayDelay - 1, 0) : 1;
    c.updateDelay = 1;
  }
  const canSpreadFrom = (L, x, y, z) => {
    const s = L.getBlock(x, y, z);
    if (kindOf(s) !== 0) return true;
    if (!B.isAir(s) && !(B.is(s, 'water') && B.isWaterSource(s))) return false;
    return ALL_DIRS.some(d => fullCollision(L, x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]));
  };
  return (L, r, ox, oy, oz) => {
    if (!canSpreadFrom(L, ox, oy, oz)) return false;
    for (let round = 0; round < spreadR + growth; round++) {
      let cursors = [];
      for (let i = 0; i < chargeCount; i++) {
        let ch = amount;
        while (ch > 0) { const cc = Math.min(ch, 1000); if (cursors.length < 32) cursors.push({ x: ox, y: oy, z: oz, charge: cc, decayDelay: 1, updateDelay: 0, facings: null }); ch -= cc; }
      }
      const spreadVeins = round < spreadR;
      for (let a = 0; a < attempts; a++) {
        if (!cursors.length) continue;
        const processed = [], merge = new Map();
        for (const c of cursors) {
          if (Math.max(Math.abs(c.x - ox), Math.abs(c.y - oy), Math.abs(c.z - oz)) > 1024) continue;
          updateCursor(L, c, ox, oy, oz, r, spreadVeins);
          if (c.charge <= 0) continue;
          const k = c.x + ',' + c.y + ',' + c.z, ex = merge.get(k);
          if (!ex) { merge.set(k, c); processed.push(c); }
          else { processed.push(c); if (c.charge < ex.charge) merge.set(k, c); }
        }
        cursors = processed;
      }
    }
    if (legacyExtras) {   // before 26.3 the patch placed its catalyst and rare shriekers itself (26.3: the next features of a sequence)
      if (r.nextFloat() <= catalystChance && B.fullCollision(L.getBlock(ox, oy - 1, oz))) L.setBlock(ox, oy, oz, CATALYST, 3);
      const extra = extraGrowths(r);
      for (let i = 0; i < extra; i++) {
        const x = ox + r.nextIntBound(5) - 2, z = oz + r.nextIntBound(5) - 2;
        if (B.isAir(L.getBlock(x, oy, z)) && B.sturdy(L.getBlock(x, oy - 1, z), UP, 0)) L.setBlock(x, oy, z, SHRIEKER, 3);
      }
    }
    return true;
  };
};
