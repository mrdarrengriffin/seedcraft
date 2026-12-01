// Nether feature types (26.3): random_neighbor_spread (glowstone, weeping-vine wart), single_block_pillar +
// projected_random_patchy_square (basalt pillars), stepped_column_cluster (basalt columns), netherrack_replace_blobs,
// delta_feature, huge_fungus. Each factory: (K, json) → place(L, r, x, y, z) → boolean.

import { intProvider, stateProvider, blockPredicate, blockSetTest } from './providers.js';
import { compilePlaced } from './placement.js';
import { stateFromJson, DIRS, dirByName } from './blocks.js';

export const FEATURES = {};
const nextIntBetween = (r, a, b) => (a >= b ? a : r.nextIntBound(b - a + 1) + a);   // Mth.nextInt
const manhattan = (ax, ay, az, bx, by, bz) => Math.abs(ax - bx) + Math.abs(ay - by) + Math.abs(az - bz);

// BlockPos.manhattanOrdered (withinBoxByManhattanDistance: maxDepth = rx + ry + rz): visit(x, y, z) → true stops.
export function manhattanOrdered(ox, oy, oz, rx, ry, rz, maxDepth, visit) {
  for (let depth = 0; depth <= maxDepth; depth++) {
    const mx = Math.min(rx, depth);
    for (let x = -mx; x <= mx; x++) {
      const my = Math.min(ry, depth - Math.abs(x));
      for (let y = -my; y <= my; y++) {
        const z = depth - Math.abs(x) - Math.abs(y);
        if (z > rz) continue;
        if (visit(ox + x, oy + y, oz + z)) return;
        if (z !== 0 && visit(ox + x, oy + y, oz - z)) return;
      }
    }
  }
}

// ---------------------------------------------------------------- RandomNeighborSpreadFeature
FEATURES.random_neighbor_spread = (K, j) => {
  const { B } = K;
  const block = stateProvider(K, j.block), accepted = blockSetTest(B, j.accepted_neighbors), canReplace = blockPredicate(K, j.can_replace);
  const attempts = intProvider(j.attempts), xz = intProvider(j.xz_offset), yo = intProvider(j.y_offset);
  return (L, r, ox, oy, oz) => {
    L.setBlock(ox, oy, oz, block.get(r, L, ox, oy, oz), 2);
    const n = attempts(r);
    for (let i = 0; i < n; i++) {
      const x = ox + xz(r), y = oy + yo(r), z = oz + xz(r);
      if (!canReplace(L, x, y, z)) continue;
      let neighbours = 0;
      for (let d = 0; d < 6; d++) {
        if (accepted(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]))) neighbours++;
        if (neighbours > 1) break;
      }
      if (neighbours === 1) L.setBlock(x, y, z, block.get(r, L, x, y, z), 2);
    }
    return true;
  };
};

// ---------------------------------------------------------------- SingleBlockPillarFeature
FEATURES.single_block_pillar = (K, j) => {
  const block = stateProvider(K, j.block), canReplace = j.can_replace ? blockPredicate(K, j.can_replace) : () => true;
  const d = DIRS[dirByName(j.direction)], chance = Math.fround(j.chance_to_continue ?? 1.0);
  const cap = j.cap_feature ? compilePlaced(K, j.cap_feature) : null;
  return (L, r, ox, oy, oz) => {
    let x = ox, y = oy, z = oz;
    while (canReplace(L, x, y, z) && r.nextFloat() < chance && !L.isOutsideBuildHeight(y)) {
      L.setBlock(x, y, z, block.get(r, L, x, y, z), 2);
      x += d[0]; y += d[1]; z += d[2];
    }
    x -= d[0]; y -= d[1]; z -= d[2];
    if (cap) cap.place(L, r, x, y, z, false);
    return true;
  };
};

// ---------------------------------------------------------------- ProjectedRandomPatchySquare
FEATURES.projected_random_patchy_square = (K, j) => {
  const block = stateProvider(K, j.block), through = blockPredicate(K, j.project_through), size = intProvider(j.size), maxH = j.max_projection_height;
  return (L, r, ox, oy, oz) => {
    const s = size(r), bound = s * s + 1;
    for (let dx = -s; dx <= s; dx++) for (let dz = -s; dz <= s; dz++) {
      const p = Math.abs(dx) * Math.abs(dz);
      if (r.nextIntBound(bound) < bound - p) {
        const x = ox + dx, z = oz + dz;
        let y = oy, drop = maxH;
        while (through(L, x, y - 1, z)) { y--; if (--drop <= 0) break; }
        const st = block.opt(r, L, x, y, z);
        if (st !== -1) L.setBlock(x, y, z, st, 2);
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- SteppedColumnClusterFeature (basalt columns)
FEATURES.stepped_column_cluster = (K, j) => {
  const { B } = K;
  const block = stateProvider(K, j.block), cont = blockPredicate(K, j.continue_through), canReplace = blockPredicate(K, j.can_replace);
  const cannot = blockSetTest(B, j.cannot_place_on), clusterReach = intProvider(j.cluster_reach), columnCount = intProvider(j.column_count);
  const columnReach = intProvider(j.column_reach), height = intProvider(j.height);
  const canPlaceAt = (L, x, y, z) => { if (!canReplace(L, x, y, z)) return false; const b = L.getBlock(x, y - 1, z); return !B.isAir(b) && !cannot(b); };
  function findSurface(L, x, y, z, limit) {
    while (y > L.minY + 1 && limit > 0) { limit--; if (canPlaceAt(L, x, y, z)) return y; y--; }
    return null;
  }
  function findAir(L, x, y, z, limit) {
    while (y <= L.maxY - 1 && limit > 0) {
      limit--;
      const b = L.getBlock(x, y, z);
      if (cannot(b)) return null;
      if (B.isAir(b)) return y;
      y++;
    }
    return null;
  }
  function placeColumn(L, r, ox, oy, oz, colHeight, reach) {
    let any = false;
    for (let z = oz - reach; z <= oz + reach; z++) for (let x = ox - reach; x <= ox + reach; x++) {   // betweenClosed (y fixed)
      const step = Math.abs(x - ox) + Math.abs(z - oz);
      const cy = canReplace(L, x, oy, z) ? findSurface(L, x, oy, z, step) : findAir(L, x, oy, z, step);
      if (cy === null) continue;
      let left = colHeight - (step >> 1), y = cy;
      while (left >= 0) {
        if (canReplace(L, x, y, z)) { L.setBlock(x, y, z, block.get(r, L, x, y, z), 3); y++; any = true; }
        else { if (!cont(L, x, y, z)) break; y++; }
        left--;
      }
    }
    return any;
  }
  return (L, r, ox, oy, oz) => {
    if (!canPlaceAt(L, ox, oy, oz)) return false;
    const h = height(r), reach = Math.min(h, clusterReach(r)), count = columnCount(r);
    let placed = false;
    const w = 2 * reach + 1;
    for (let i = 0; i < count; i++) {   // BlockPos.randomBetweenClosed: x, y (height 1), z
      const x = ox - reach + r.nextIntBound(w), y = oy + r.nextIntBound(1), z = oz - reach + r.nextIntBound(w);
      const left = h - manhattan(x, y, z, ox, oy, oz);
      if (left >= 0) placed = placeColumn(L, r, x, y, z, left, columnReach(r)) || placed;
    }
    return placed;
  };
};

// ---------------------------------------------------------------- ReplaceBlobsFeature (netherrack_replace_blobs)
FEATURES.netherrack_replace_blobs = (K, j) => {
  const { B } = K;
  const target = stateFromJson(j.target), targetBase = B.base(target), state = stateFromJson(j.state), radius = intProvider(j.radius);
  return (L, r, ox, oy, oz) => {
    let y = Math.min(Math.max(oy, L.minY + 1), L.maxY - 1);
    let found = false;
    while (y > L.minY + 1) { if (B.base(L.getBlock(ox, y, oz)) === targetBase) { found = true; break; } y--; }
    if (!found) return false;
    const rx = radius(r), ry = radius(r), rz = radius(r), max = Math.max(rx, Math.max(ry, rz));
    let any = false;
    manhattanOrdered(ox, y, oz, rx, ry, rz, rx + ry + rz, (x, yy, z) => {
      if (manhattan(x, yy, z, ox, y, oz) > max) return true;
      if (B.base(L.getBlock(x, yy, z)) === targetBase) { L.setBlock(x, yy, z, state, 3); any = true; }
      return false;
    });
    return any;
  };
};

// ---------------------------------------------------------------- DeltaFeature
FEATURES.delta_feature = (K, j) => {
  const { B } = K;
  const contents = stateFromJson(j.contents), rim = stateFromJson(j.rim), size = intProvider(j.size), rimSize = intProvider(j.rim_size);
  const contentsBase = B.base(contents);
  const CANNOT = new Set(['bedrock', 'nether_bricks', 'nether_brick_fence', 'nether_brick_stairs', 'nether_wart', 'chest', 'spawner'].map(n => B.base(B.state('minecraft:' + n))));
  const isClear = (L, x, y, z) => {
    const b = B.base(L.getBlock(x, y, z));
    if (b === contentsBase || CANNOT.has(b)) return false;
    for (let d = 0; d < 6; d++) {
      const air = B.isAir(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]));
      if ((air && d !== 1) || (!air && d === 1)) return false;
    }
    return true;
  };
  return (L, r, ox, oy, oz) => {
    let any = false;
    const spawnRim = r.nextDouble() < 0.9;
    const rx = spawnRim ? rimSize(r) : 0, rz = spawnRim ? rimSize(r) : 0;
    const hasRim = spawnRim && rx !== 0 && rz !== 0;
    const sx = size(r), sz = size(r), lim = Math.max(sx, sz);
    manhattanOrdered(ox, oy, oz, sx, 0, sz, sx + sz, (x, y, z) => {
      if (manhattan(x, y, z, ox, oy, oz) > lim) return true;
      if (isClear(L, x, y, z)) {
        if (hasRim) { any = true; L.setBlock(x, y, z, rim, 3); }
        if (isClear(L, x + rx, y, z + rz)) { any = true; L.setBlock(x + rx, y, z + rz, contents, 3); }
      }
      return false;
    });
    return any;
  };
};

// ---------------------------------------------------------------- HugeFungusFeature
FEATURES.huge_fungus = (K, j) => {
  const { B } = K;
  const base = B.base(stateFromJson(j.valid_base_block)), stem = stateFromJson(j.stem_state), hat = stateFromJson(j.hat_state), decor = stateFromJson(j.decor_state);
  const hatBase = B.base(hat), replaceable = blockPredicate(K, j.replaceable_blocks), planted = !!j.planted;
  const placeVines = B.blockName(hat) === 'minecraft:nether_wart_block';
  const AIR = B.state('minecraft:air'), VINES_PLANT = B.state('minecraft:weeping_vines_plant'), VINES = B.state('minecraft:weeping_vines');
  const fr = Math.fround, P01 = fr(0.1), P15 = 0.15;
  const isReplaceable = (L, x, y, z, plants) => B.replaceable(L.getBlock(x, y, z)) || (plants && replaceable(L, x, y, z));
  function vinesColumn(L, r, x, y, z, total) {
    for (let h = 0; h <= total; h++) {
      if (B.isAir(L.getBlock(x, y, z))) {
        if (h === total || !B.isAir(L.getBlock(x, y - 1, z))) { L.setBlock(x, y, z, B.with(VINES, 'age', nextIntBetween(r, 23, 25)), 2); break; }
        L.setBlock(x, y, z, VINES_PLANT, 2);
      }
      y--;
    }
  }
  function tryVines(L, r, x, y, z) {
    if (!B.isAir(L.getBlock(x, y - 1, z))) return;
    let h = nextIntBetween(r, 1, 5);
    if (r.nextIntBound(7) === 0) h *= 2;
    vinesColumn(L, r, x, y - 1, z, h);
  }
  function hatBlock(L, r, x, y, z, pDecor, pHat, pVines) {
    if (r.nextFloat() < pDecor) L.setBlock(x, y, z, decor, 3);
    else if (r.nextFloat() < pHat) { L.setBlock(x, y, z, hat, 3); if (r.nextFloat() < pVines) tryVines(L, r, x, y, z); }
  }
  function hatDrop(L, r, x, y, z) {
    if (B.base(L.getBlock(x, y - 1, z)) === hatBase) L.setBlock(x, y, z, hat, 3);
    else if (r.nextFloat() < P15) { L.setBlock(x, y, z, hat, 3); if (placeVines && r.nextIntBound(11) === 0) tryVines(L, r, x, y, z); }
  }
  return (L, r, ox, oy, oz) => {
    if (B.base(L.getBlock(ox, oy - 1, oz)) !== base) return false;
    let total = nextIntBetween(r, 4, 13);
    if (r.nextIntBound(12) === 0) total *= 2;
    if (!planted && oy + total + 1 >= K.genDepth) return false;
    const huge = !planted && r.nextFloat() < fr(0.06);
    L.setBlock(ox, oy, oz, AIR, 260);
    // stem
    const sr = huge ? 1 : 0;
    for (let dx = -sr; dx <= sr; dx++) for (let dz = -sr; dz <= sr; dz++) {
      const corner = huge && Math.abs(dx) === sr && Math.abs(dz) === sr;
      for (let dy = 0; dy < total; dy++) {
        const x = ox + dx, y = oy + dy, z = oz + dz;
        if (!isReplaceable(L, x, y, z, true)) continue;
        if (corner) { if (r.nextFloat() < P01) L.setBlock(x, y, z, stem, 3); }
        else L.setBlock(x, y, z, stem, 3);
      }
    }
    // hat
    const hatHeight = Math.min(r.nextIntBound(1 + Math.trunc(total / 3)) + 5, total), start = total - hatHeight;
    for (let dy = start; dy <= total; dy++) {
      let rad = dy < total - r.nextIntBound(3) ? 2 : 1;
      if (hatHeight > 8 && dy < start + 4) rad = 3;
      if (huge) rad++;
      for (let dx = -rad; dx <= rad; dx++) for (let dz = -rad; dz <= rad; dz++) {
        const ex = dx === -rad || dx === rad, ez = dz === -rad || dz === rad;
        const inside = !ex && !ez && dy !== total, corner = ex && ez, bottom = dy < start + 3;
        const x = ox + dx, y = oy + dy, z = oz + dz;
        if (!isReplaceable(L, x, y, z, false)) continue;
        if (bottom) { if (!inside) hatDrop(L, r, x, y, z); }
        else if (inside) hatBlock(L, r, x, y, z, P01, fr(0.2), placeVines ? P01 : 0);
        else if (corner) hatBlock(L, r, x, y, z, fr(0.01), fr(0.7), placeVines ? fr(0.083) : 0);
        else hatBlock(L, r, x, y, z, fr(5.0e-4), fr(0.98), placeVines ? fr(0.07) : 0);
      }
    }
    return true;
  };
};
