// Vegetation features: vegetation patches (moss, clay pools, pale moss), root systems (azalea), vines, bamboo, block blobs
// (mossy cobblestone rocks), huge mushrooms, fallen trees.

import { intProvider, stateProvider, blockPredicate, blockSetTest } from './providers.js';
import { PosSet } from './javaset.js';
import { DIRS, DOWN, UP, NORTH, SOUTH, WEST, EAST, HORIZONTAL, OPPOSITE } from './blocks.js';
import { HM } from './world.js';
import { decoratorContext, treeDecorator } from './trees.js';

const fr = Math.fround;
export const FEATURES = {};

// ---------------------------------------------------------------- vegetation patches
function vegetationPatch(K, j, waterlogged) {
  const { B } = K;
  const repl = blockSetTest(B, j.replaceable), ground = stateProvider(K, j.ground_state), veg = K.compilePlaced(j.vegetation_feature);
  const inwards = j.surface === 'ceiling' ? UP : DOWN, outwards = OPPOSITE[inwards];
  const depth = intProvider(j.depth), extraBottom = fr(j.extra_bottom_block_chance), vrange = j.vertical_range, vegChance = fr(j.vegetation_chance);
  const xzR = intProvider(j.xz_radius), edgeChance = fr(j.extra_edge_column_chance);
  const WATER = B.state('minecraft:water');
  const dy = d => DIRS[d][1];
  function placeGround(L, r, x, y, z, n) {
    for (let i = 0; i < n; i++) {
      const s = ground.get(r, L, x, y, z), below = L.getBlock(x, y, z);
      if (B.base(s) !== B.base(below)) {
        if (!repl(below)) return i !== 0;
        L.setBlock(x, y, z, s, 2);
        y += dy(inwards);
      }
    }
    return true;
  }
  function groundPatch(L, r, ox, oy, oz, xr, zr) {
    const surface = new PosSet();
    for (let dx = -xr; dx <= xr; dx++) {
      const xe = dx === -xr || dx === xr;
      for (let dz = -zr; dz <= zr; dz++) {
        const ze = dz === -zr || dz === zr, edge = xe || ze, corner = xe && ze, edgeNC = edge && !corner;
        if (corner || (edgeNC && (edgeChance === 0 || r.nextFloat() > edgeChance))) continue;
        const x = ox + dx, z = oz + dz;
        let y = oy;
        for (let o = 0; B.isAir(L.getBlock(x, y, z)) && o < vrange; o++) y += dy(inwards);
        for (let o = 0; !B.isAir(L.getBlock(x, y, z)) && o < vrange; o++) y += dy(outwards);
        const by = y + dy(inwards);
        if (B.isAir(L.getBlock(x, y, z)) && B.sturdy(L.getBlock(x, by, z), outwards, 0)) {
          const d = depth(r) + (extraBottom > 0 && r.nextFloat() < extraBottom ? 1 : 0);
          if (placeGround(L, r, x, by, z, d)) surface.add(x, by, z);
        }
      }
    }
    if (!waterlogged) return surface;
    const water = new PosSet();
    for (const [x, y, z] of surface) {
      const exposed = [NORTH, EAST, SOUTH, WEST, DOWN].some(d => !B.sturdy(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]), OPPOSITE[d], 0));
      if (!exposed) water.add(x, y, z);
    }
    for (const [x, y, z] of water) L.setBlock(x, y, z, WATER, 2);
    return water;
  }
  const placeVeg = (L, r, x, y, z) => {
    if (!waterlogged) return veg.place(L, r, x + DIRS[outwards][0], y + dy(outwards), z + DIRS[outwards][2]);
    const py = y - 1;   // placementPos.below() then relative(outwards)
    if (veg.place(L, r, x, py + dy(outwards), z)) {
      const s = L.getBlock(x, y, z);
      if (B.hasProp(s, 'waterlogged') && B.prop(s, 'waterlogged') === 'false') L.setBlock(x, y, z, B.with(s, 'waterlogged', 'true'), 2);
      return true;
    }
    return false;
  };
  return (L, r, ox, oy, oz) => {
    const xr = xzR(r) + 1, zr = xzR(r) + 1;
    const surface = groundPatch(L, r, ox, oy, oz, xr, zr);
    for (const [x, y, z] of surface) if (vegChance > 0 && r.nextFloat() < vegChance) placeVeg(L, r, x, y, z);
    return !surface.empty;
  };
}
FEATURES.vegetation_patch = (K, j) => vegetationPatch(K, j, false);
FEATURES.waterlogged_vegetation_patch = (K, j) => vegetationPatch(K, j, true);

// ---------------------------------------------------------------- root system (rooted azalea)
FEATURES.root_system = (K, j) => {
  const { B } = K;
  const tree = K.compilePlaced(j.feature), space = j.required_vertical_space_for_tree, ltd = j.level_test_distance, mld = j.max_level_deviation;
  const rootR = j.root_radius, rootRepl = blockSetTest(B, j.root_replaceable), rootP = stateProvider(K, j.root_state_provider), attempts = j.root_placement_attempts;
  const colMax = j.root_column_max_height, hrR = j.hanging_root_radius, hrSpan = j.hanging_roots_vertical_span, hrP = stateProvider(K, j.hanging_root_state_provider);
  const hrAttempts = j.hanging_root_placement_attempts, water = j.allowed_vertical_water_for_tree, allowed = blockPredicate(K, j.allowed_tree_position);
  const D2 = [SOUTH, WEST, NORTH, EAST];   // Direction.from2DDataValue
  const spaceForTree = (L, x, y, z) => {
    for (let i = 1; i <= space; i++) {
      const s = L.getBlock(x, y + i, z);
      if (!B.isAir(s) && !(i + 1 <= water && B.isWaterFluid(s))) return false;
    }
    if (ltd > 0) for (let i = 0; i < 4; i++) {
      const cx = x + DIRS[D2[i]][0] * ltd, cz = z + DIRS[D2[i]][2] * ltd;
      if (B.isAir(L.getBlock(cx, y - mld, cz)) || !B.isAir(L.getBlock(cx, y + mld, cz))) return false;
    }
    return true;
  };
  return (L, r, ox, oy, oz) => {
    if (!B.isAir(L.getBlock(ox, oy, oz))) return true && false;
    let placed = false;
    let wy = oy;
    for (let y = 0; y < colMax; y++) {
      wy++;
      if (L.getHeight(HM.WORLD_SURFACE, ox, oz) < wy) break;
      if (allowed(L, ox, wy, oz) && spaceForTree(L, ox, wy, oz)) {
        const below = L.getBlock(ox, wy - 1, oz);
        if (B.isLavaFluid(below) || !B.solid(below)) break;
        if (tree.place(L, r, ox, wy, oz)) {
          for (let yy = oy; yy < oy + y; yy++) {
            for (let i = 0; i < attempts; i++) {
              const x = ox + r.nextIntBound(rootR) - r.nextIntBound(rootR), z = oz + r.nextIntBound(rootR) - r.nextIntBound(rootR);
              if (rootRepl(L.getBlock(x, yy, z))) L.setBlock(x, yy, z, rootP.get(r, L, x, yy, z), 2);
            }
          }
          placed = true;
          break;
        }
      }
    }
    if (placed) {
      for (let i = 0; i < hrAttempts; i++) {
        const x = ox + r.nextIntBound(hrR) - r.nextIntBound(hrR), y = oy + r.nextIntBound(hrSpan) - r.nextIntBound(hrSpan), z = oz + r.nextIntBound(hrR) - r.nextIntBound(hrR);
        if (!B.isAir(L.getBlock(x, y, z))) continue;
        const s = hrP.get(r, L, x, y, z);
        if (K.canSurvive(L, s, x, y, z) && B.sturdy(L.getBlock(x, y + 1, z), DOWN, 0)) L.setBlock(x, y, z, s, 2);
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- vines
FEATURES.vines = (K) => {
  const { B } = K;
  const VINE = B.state('minecraft:vine'), FACE = ['down', 'up', 'north', 'south', 'west', 'east'];
  return (L, r, x, y, z) => {
    if (!B.isAir(L.getBlock(x, y, z))) return false;
    for (let d = 1; d < 6; d++) {
      const n = L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
      if (B.sturdy(n, OPPOSITE[d], 0) || B.collisionFull(n, OPPOSITE[d])) { L.setBlock(x, y, z, B.with(VINE, FACE[d], 'true'), 2); return true; }
    }
    return false;
  };
};

// ---------------------------------------------------------------- bamboo
FEATURES.bamboo = (K, j) => {
  const { B } = K;
  const p = fr(j.probability);
  const BAMBOO = B.state('minecraft:bamboo');
  const TRUNK = B.with(B.with(B.with(BAMBOO, 'age', 1), 'leaves', 'none'), 'stage', 0);
  const FINAL_LARGE = B.with(B.with(TRUNK, 'leaves', 'large'), 'stage', 1), TOP_LARGE = B.with(TRUNK, 'leaves', 'large'), TOP_SMALL = B.with(TRUNK, 'leaves', 'small');
  const podzolRepl = B.tag('minecraft:beneath_bamboo_podzol_replaceable'), PODZOL = B.state('minecraft:podzol');
  return (L, r, ox, oy, oz) => {
    if (!B.isAir(L.getBlock(ox, oy, oz))) return false;
    if (K.canSurvive(L, BAMBOO, ox, oy, oz)) {
      const h = r.nextIntBound(12) + 5;
      if (r.nextFloat() < p) {
        const rr = r.nextIntBound(4) + 1;
        for (let x = ox - rr; x <= ox + rr; x++) for (let z = oz - rr; z <= oz + rr; z++) {
          const xd = x - ox, zd = z - oz;
          if (xd * xd + zd * zd <= rr * rr) {
            const y = L.getHeight(HM.WORLD_SURFACE, x, z) - 1;
            if (podzolRepl(L.getBlock(x, y, z))) L.setBlock(x, y, z, PODZOL, 2);
          }
        }
      }
      let y = oy;
      for (let i = 0; i < h && B.isAir(L.getBlock(ox, y, oz)); i++) { L.setBlock(ox, y, oz, TRUNK, 2); y++; }
      if (y - oy >= 3) { L.setBlock(ox, y, oz, FINAL_LARGE, 2); L.setBlock(ox, y - 1, oz, TOP_LARGE, 2); L.setBlock(ox, y - 2, oz, TOP_SMALL, 2); }
    }
    return true;
  };
};

// ---------------------------------------------------------------- block blob (forest rock)
FEATURES.block_blob = (K, j) => {
  const { B } = K;
  const st = stateProvider(K, j.state).get(), canOn = blockPredicate(K, j.can_place_on);
  return (L, r, x, y, z) => {
    while (y > L.minY + 3 && !canOn(L, x, y - 1, z)) y--;
    if (y <= L.minY + 3) return false;
    for (let c = 0; c < 3; c++) {
      const xr = r.nextIntBound(2), yr = r.nextIntBound(2), zr = r.nextIntBound(2);
      const tr = fr(fr((xr + yr + zr) * fr(0.333)) + 0.5);
      for (let zz = z - zr; zz <= z + zr; zz++) for (let yy = y - yr; yy <= y + yr; yy++) for (let xx = x - xr; xx <= x + xr; xx++) {
        const d = (xx - x) ** 2 + (yy - y) ** 2 + (zz - z) ** 2;
        if (d <= fr(tr * tr)) L.setBlock(xx, yy, zz, st, 3);
      }
      x += -1 + r.nextIntBound(2); y += -r.nextIntBound(2); z += -1 + r.nextIntBound(2);
    }
    return true;
  };
};

// ---------------------------------------------------------------- huge mushrooms
function hugeMushroom(K, j, red) {
  const { B } = K;
  const cap = stateProvider(K, j.cap_provider), stem = stateProvider(K, j.stem_provider), fr_ = j.foliage_radius ?? 2, canOn = blockPredicate(K, j.can_place_on);
  const replMush = B.tag('minecraft:replaceable_by_mushrooms'), leaves = B.tag('minecraft:leaves');
  const put = (L, x, y, z, s) => { const c = L.getBlock(x, y, z); if (B.isAir(c) || replMush(c)) L.setBlock(x, y, z, s, 3); };
  const radiusFor = yo => (red ? 0 : yo <= 3 ? 0 : fr_);   // getTreeRadiusForHeight(-1, -1, r, yo)
  const set4 = (s, w, e, n, so) => B.with(B.with(B.with(B.with(s, 'west', w), 'east', e), 'north', n), 'south', so);
  return (L, r, ox, oy, oz) => {
    let h = r.nextIntBound(3) + 4;
    if (r.nextIntBound(12) === 0) h *= 2;
    if (!(oy >= L.minY + 1 && oy + h + 1 <= L.maxY - 1)) return false;
    if (!canOn(L, ox, oy - 1, oz)) return false;
    for (let dy = 0; dy <= h; dy++) {
      const rr = radiusFor(dy);
      for (let dx = -rr; dx <= rr; dx++) for (let dz = -rr; dz <= rr; dz++) {
        const s = L.getBlock(ox + dx, oy + dy, oz + dz);
        if (!B.isAir(s) && !leaves(s)) return false;
      }
    }
    if (red) {
      for (let dy = h - 3; dy <= h; dy++) {
        const rad = dy < h ? fr_ : fr_ - 1, c = fr_ - 2;
        for (let dx = -rad; dx <= rad; dx++) for (let dz = -rad; dz <= rad; dz++) {
          const xe = dx === -rad || dx === rad, ze = dz === -rad || dz === rad;
          if (dy >= h || xe !== ze) {
            let s = cap.get(r, L, ox, oy, oz);
            if (B.hasProp(s, 'up')) s = B.with(set4(s, dx < -c, dx > c, dz < -c, dz > c), 'up', dy >= h - 1);
            put(L, ox + dx, oy + dy, oz + dz, s);
          }
        }
      }
    } else {
      for (let dx = -fr_; dx <= fr_; dx++) for (let dz = -fr_; dz <= fr_; dz++) {
        const minX = dx === -fr_, maxX = dx === fr_, minZ = dz === -fr_, maxZ = dz === fr_, xe = minX || maxX, ze = minZ || maxZ;
        if (xe && ze) continue;
        let s = cap.get(r, L, ox, oy, oz);
        if (B.hasProp(s, 'west')) s = set4(s, minX || (ze && dx === 1 - fr_), maxX || (ze && dx === fr_ - 1), minZ || (xe && dz === 1 - fr_), maxZ || (xe && dz === fr_ - 1));
        put(L, ox + dx, oy + h, oz + dz, s);
      }
    }
    for (let dy = 0; dy < h; dy++) put(L, ox, oy + dy, oz, stem.get(r, L, ox, oy, oz));
    return true;
  };
}
FEATURES.huge_red_mushroom = (K, j) => hugeMushroom(K, j, true);
FEATURES.huge_brown_mushroom = (K, j) => hugeMushroom(K, j, false);

// ---------------------------------------------------------------- fallen tree
FEATURES.fallen_tree = (K, j) => {
  const { B } = K;
  const trunk = stateProvider(K, j.trunk_provider), len = intProvider(j.log_length);
  const T_ = { B, K };
  const stumpDec = (j.stump_decorators ?? []).map(d => treeDecorator(T_, d)), logDec = (j.log_decorators ?? []).map(d => treeDecorator(T_, d));
  const repl = B.tag('minecraft:replaceable_by_trees');
  const valid = (L, x, y, z) => { const s = L.getBlock(x, y, z); return B.isAir(s) || repl(s); };
  const overSolid = (L, x, y, z) => B.sturdy(L.getBlock(x, y - 1, z), UP, 0);
  const AXIS = d => (d === NORTH || d === SOUTH ? 'z' : 'x');
  const placeLog = (L, r, x, y, z, axis) => {
    let s = trunk.get(r, L, x, y, z);
    if (axis) s = B.with(s, 'axis', axis);
    L.setBlock(x, y, z, s, 3);
    K.markAboveForPostProcessing(L, x, y, z);
  };
  const decorate = (L, r, logs, decs) => {
    if (!decs.length) return;
    const set = new PosSet(); for (const [x, y, z] of logs) set.add(x, y, z);
    const ctx = decoratorContext(K, L, (x, y, z, s) => L.setBlock(x, y, z, s, 19), r, set, new PosSet(), new PosSet());
    for (const d of decs) d(ctx);
  };
  return (L, r, ox, oy, oz) => {
    placeLog(L, r, ox, oy, oz, null);
    decorate(L, r, [[ox, oy, oz]], stumpDec);
    const d = HORIZONTAL[r.nextIntBound(4)];
    const n = len(r) - 2;
    const off = 2 + r.nextIntBound(2);
    let x = ox + DIRS[d][0] * off, y = oy, z = oz + DIRS[d][2] * off;
    y++;
    for (let i = 0; i < 6; i++) { if (valid(L, x, y, z) && overSolid(L, x, y, z)) break; y--; }
    // canPlaceEntireFallenLog
    let gap = 0, ok = true, cx = x, cz = z;
    for (let i = 0; i < n; i++) {
      if (!valid(L, cx, y, cz)) { ok = false; break; }
      if (!overSolid(L, cx, y, cz)) { if (++gap > 2) { ok = false; break; } } else gap = 0;
      cx += DIRS[d][0]; cz += DIRS[d][2];
    }
    if (ok) {
      const logs = [];
      for (let i = 0; i < n; i++) { placeLog(L, r, x, y, z, AXIS(d)); logs.push([x, y, z]); x += DIRS[d][0]; z += DIRS[d][2]; }
      // HashSet iteration order of the placed logs
      const set = new PosSet(); for (const [a, b, c] of logs) set.add(a, b, c);
      decorate(L, r, set.toArray(), logDec);
    }
    return true;
  };
};
