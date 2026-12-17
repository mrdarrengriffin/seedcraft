// TreeFeature with all trunk placers, foliage placers, root placers and tree decorators used by vanilla worldgen,
// plus fallen trees. Position sets are java.util.HashSet emulations (PosSet) because decorators iterate them.

import { intProvider, stateProvider, blockSetTest } from './providers.js';
import { PosSet } from './javaset.js';
import { DIRS, DOWN, UP, NORTH, SOUTH, WEST, EAST, HORIZONTAL, CLOCKWISE, OPPOSITE, dirByName } from './blocks.js';
import { HM } from './world.js';
import { mcos, msin } from './basic.js';
import { atLeast } from '../version.js';

const fr = Math.fround;
const T = j => j.type.replace('minecraft:', '');
const AXIS_OF = d => (d < 2 ? 'y' : d < 4 ? 'z' : 'x');
const FLAGS = 19;
export const FEATURES = {};

FEATURES.tree = (K, j) => {
  const { B } = K;
  const replaceableByTrees = B.tag('minecraft:replaceable_by_trees'), logsTag = B.tag('minecraft:logs'), leavesTag = B.tag('minecraft:leaves');
  const trunkP = stateProvider(K, j.trunk_provider), foliageP = stateProvider(K, j.foliage_provider), belowP = stateProvider(K, j.below_trunk_provider);
  const ignoreVines = !!j.ignore_vines;
  const T_ = {
    B, K, trunkP, foliageP, belowP,
    validTreePos: (L, x, y, z) => { const s = L.getBlock(x, y, z); return B.isAir(s) || replaceableByTrees(s); },
    isAirOrLeaves: (L, x, y, z) => { const s = L.getBlock(x, y, z); return B.isAir(s) || leavesTag(s); },
    logsTag, leavesTag,
  };
  const trunk = trunkPlacer(T_, j.trunk_placer), foliage = foliagePlacer(T_, j.foliage_placer);
  const roots = j.root_placer ? rootPlacer(T_, j.root_placer) : null;
  const size = featureSize(j.minimum_size);
  const decorators = (j.decorators ?? []).map(d => treeDecorator(T_, d));
  const VINE = B.state('minecraft:vine');

  function maxFreeHeight(L, maxH, x0, y0, z0) {
    for (let y = 0; y <= maxH + 1; y++) {
      const r = size.at(maxH, y);
      for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
        if (!trunk.isFree(L, x0 + x, y0 + y, z0 + z) || (!ignoreVines && B.is(L.getBlock(x0 + x, y0 + y, z0 + z), 'vine'))) return y - 2;
      }
    }
    return maxH;
  }

  return (L, r, ox, oy, oz) => {
    const rootSet = new PosSet(), trunks = new PosSet(), leaves = new PosSet(), decos = new PosSet();
    const rootSetter = (x, y, z, s) => { rootSet.add(x, y, z); L.setBlock(x, y, z, s, FLAGS); };
    const trunkSetter = (x, y, z, s) => { trunks.add(x, y, z); L.setBlock(x, y, z, s, FLAGS); };
    const foliageSetter = { set: (x, y, z, s) => { leaves.add(x, y, z); L.setBlock(x, y, z, s, FLAGS); }, isSet: (x, y, z) => leaves.has(x, y, z) };
    const decoSetter = (x, y, z, s) => { decos.add(x, y, z); L.setBlock(x, y, z, s, FLAGS); };

    // doPlace
    const treeHeight = trunk.height(r);
    const foliageHeight = foliage.foliageHeight(r, treeHeight);
    const trunkHeight = treeHeight - foliageHeight;
    const leafRadius = foliage.foliageRadius(r, trunkHeight);
    let tx = ox, ty = oy, tz = oz;
    if (roots) ty = oy + roots.trunkOffsetY(r);
    const minY = Math.min(oy, ty), maxY = Math.max(oy, ty) + treeHeight + 1;
    if (!(minY >= L.minY + 1 && maxY <= L.maxY)) return false;   // maxY <= level.getMaxY() + 1 (getMaxY = top block y)
    const clipped = maxFreeHeight(L, treeHeight, tx, ty, tz);
    if (!(clipped >= treeHeight || (size.minClipped !== undefined && clipped >= size.minClipped))) return false;
    if (roots && !roots.placeRoots(L, rootSetter, r, ox, oy, oz, tx, ty, tz)) return false;
    const atts = trunk.place(L, trunkSetter, r, clipped, tx, ty, tz);
    for (const a of atts) foliage.create(L, foliageSetter, r, clipped, a, foliageHeight, leafRadius);

    if (trunks.empty && leaves.empty) return false;
    if (decorators.length) {
      const ctx = decoratorContext(K, L, decoSetter, r, trunks, leaves, rootSet);
      for (const d of decorators) d(ctx);
    }
    // BoundingBox.encapsulatingPositions(roots, trunks, foliage, decorations)
    let bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
    for (const s of [rootSet, trunks, leaves, decos]) for (const [x, y, z] of s) {
      if (x < bx0) bx0 = x; if (y < by0) by0 = y; if (z < bz0) bz0 = z; if (x > bx1) bx1 = x; if (y > by1) by1 = y; if (z > bz1) bz1 = z;
    }
    if (bx0 === Infinity) return false;
    if (L.lod) return true;   // the far terrain's stand-in world (lod-trees.js) takes the blocks only: no leaf distances, no shape updates
    const box = [bx0, by0, bz0, bx1, by1, bz1];
    const shape = K.v264 ? updateLeaves264(K, L, box, trunks, decos, rootSet, leaves) : updateLeaves(K, L, box, trunks, decos, rootSet);
    K.updateShapeAtEdge(L, 3, shape, bx1 - bx0 + 1, by1 - by0 + 1, bz1 - bz0 + 1, bx0, by0, bz0);
    return true;
  };
};

// TreeFeature.updateLeaves: BFS of leaf distances from the logs inside the bounding box; returns the filled voxel shape
function updateLeaves(K, L, [x0, y0, z0, x1, y1, z1], logs, decos, rootSet) {
  const { B } = K;
  const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1;
  const shape = new Uint8Array(sx * sy * sz);
  const idx = (x, y, z) => ((x - x0) * sy + (y - y0)) * sz + (z - z0);
  const inside = (x, y, z) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
  const preventsDecay = B.tag('minecraft:prevents_nearby_leaf_decay');
  // Sets.union(decorationSet, rootPositions) iteration order (decorations first, then roots not in decorations)
  for (const [x, y, z] of decos) if (inside(x, y, z)) shape[idx(x, y, z)] = 1;
  for (const [x, y, z] of rootSet) if (!decos.has(x, y, z) && inside(x, y, z)) shape[idx(x, y, z)] = 1;
  const toCheck = [];
  for (let i = 0; i < 7; i++) toCheck.push(new PosSet());
  for (const [x, y, z] of logs) toCheck[0].add(x, y, z);
  let d = 0;
  for (;;) {
    while (d >= 7 || !toCheck[d].empty) {
      if (d >= 7) return shape;
      const [x, y, z] = toCheck[d].shift();
      if (!inside(x, y, z)) continue;
      if (d !== 0) { const s = L.getBlock(x, y, z); L.setBlock(x, y, z, B.with(s, 'distance', d), FLAGS); }
      shape[idx(x, y, z)] = 1;
      for (let k = 0; k < 6; k++) {
        const nx = x + DIRS[k][0], ny = y + DIRS[k][1], nz = z + DIRS[k][2];
        if (!inside(nx, ny, nz) || shape[idx(nx, ny, nz)]) continue;
        const ns = L.getBlock(nx, ny, nz);
        let dist = -1;
        if (preventsDecay(ns)) dist = 0; else if (B.hasProp(ns, 'distance')) dist = +B.prop(ns, 'distance');
        if (dist < 0) continue;
        const nd = Math.min(dist, d + 1);
        if (nd < 7) { toCheck[nd].add(nx, ny, nz); d = Math.min(d, nd); }
      }
    }
    d++;
  }
}

// 26.4 TreeFeature.updateLeaves: a level-by-level BFS from the logs (logs, decorations and roots fill the shape first);
// a neighbour leaf is set to the BFS distance only when its own distance isn't smaller (leaves of other trees closer to
// their logs stop the walk); afterwards every foliage position joins the shape (for updateShapeAtEdge).
function updateLeaves264(K, L, [x0, y0, z0, x1, y1, z1], logs, decos, rootSet, foliage) {
  const { B } = K;
  const sy = y1 - y0 + 1, sz = z1 - z0 + 1;
  const shape = new Uint8Array((x1 - x0 + 1) * sy * sz);
  const idx = (x, y, z) => ((x - x0) * sy + (y - y0)) * sz + (z - z0);
  const inside = (x, y, z) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
  const preventsDecay = B.tag('minecraft:prevents_nearby_leaf_decay');
  for (const set of [logs, decos, rootSet]) for (const [x, y, z] of set) shape[idx(x, y, z)] = 1;
  let cur = logs.toArray().map(p => p.slice()), next = [], d = 0;
  while (cur.length || next.length) {
    if (!cur.length) { cur = next; next = []; d++; }
    const [x, y, z] = cur.pop(), nd = d + 1;
    for (let k = 0; k < 6; k++) {
      const nx = x + DIRS[k][0], ny = y + DIRS[k][1], nz = z + DIRS[k][2];
      if (!inside(nx, ny, nz) || shape[idx(nx, ny, nz)]) continue;
      const ns = L.getBlock(nx, ny, nz);
      const dist = preventsDecay(ns) ? 0 : B.hasProp(ns, 'distance') ? +B.prop(ns, 'distance') : -1;
      if (dist < 0 || dist < nd) continue;
      L.setBlock(nx, ny, nz, B.with(ns, 'distance', nd), FLAGS);
      shape[idx(nx, ny, nz)] = 1;
      if (nd + 1 < 7) next.push([nx, ny, nz]);
    }
  }
  for (const [x, y, z] of foliage) shape[idx(x, y, z)] = 1;
  return shape;
}

// ---------------------------------------------------------------- feature size
function featureSize(j) {
  const t = T(j), minClipped = j.min_clipped_height;
  if (t === 'two_layers_feature_size') {
    const limit = j.limit ?? 1, lower = j.lower_size ?? 0, upper = j.upper_size ?? 1;
    return { at: (h, y) => (y < limit ? lower : upper), minClipped };
  }
  if (t === 'three_layers_feature_size') {
    const limit = j.limit ?? 1, ul = j.upper_limit ?? 1, lower = j.lower_size ?? 0, middle = j.middle_size ?? 1, upper = j.upper_size ?? 1;
    return { at: (h, y) => (y < limit ? lower : y >= h - ul ? upper : middle), minClipped };
  }
  throw new Error('feature size ' + j.type);
}

// ---------------------------------------------------------------- trunk placers
function trunkPlacer(T_, j) {
  const { B, trunkP, belowP } = T_;
  const base = j.base_height, ra = j.height_rand_a, rb = j.height_rand_b;
  let validTreePos = T_.validTreePos;
  const t = T(j);
  if (t === 'upwards_branching_trunk_placer') {
    const through = blockSetTest(B, j.can_grow_through);
    validTreePos = (L, x, y, z) => T_.validTreePos(L, x, y, z) || through(L.getBlock(x, y, z));
  }
  const P = {
    height: r => base + r.nextIntBound(ra + 1) + r.nextIntBound(rb + 1),
    isFree: (L, x, y, z) => validTreePos(L, x, y, z) || T_.logsTag(L.getBlock(x, y, z)),
  };
  const placeLog = (L, set, r, x, y, z, mod) => {
    if (!validTreePos(L, x, y, z)) return false;
    let s = trunkP.get(r, L, x, y, z);
    if (mod) s = mod(s);
    set(x, y, z, s);
    return true;
  };
  const placeLogIfFree = (L, set, r, x, y, z) => { if (P.isFree(L, x, y, z)) placeLog(L, set, r, x, y, z); };
  const below = (L, set, r, x, y, z) => { const s = belowP.opt(r, L, x, y, z); if (s !== -1) set(x, y, z, s); };
  const att = (x, y, z, radiusOffset, doubleTrunk, heightOffset = 0) => ({ x, y, z, radiusOffset, heightOffset, doubleTrunk });
  const axisMod = a => s => B.with(s, 'axis', a);
  const randomHorizontal = r => HORIZONTAL[r.nextIntBound(4)];

  switch (t) {
    case 'straight_trunk_placer':
      P.place = (L, set, r, h, x, y, z) => {
        below(L, set, r, x, y - 1, z);
        for (let i = 0; i < h; i++) placeLog(L, set, r, x, y + i, z);
        return [att(x, y + h, z, 0, false)];
      };
      break;
    case 'giant_trunk_placer': case 'mega_jungle_trunk_placer': {
      const giant = (L, set, r, h, x, y, z) => {
        below(L, set, r, x, y - 1, z); below(L, set, r, x + 1, y - 1, z); below(L, set, r, x, y - 1, z + 1); below(L, set, r, x + 1, y - 1, z + 1);
        for (let hh = 0; hh < h; hh++) {
          placeLogIfFree(L, set, r, x, y + hh, z);
          if (hh < h - 1) { placeLogIfFree(L, set, r, x + 1, y + hh, z); placeLogIfFree(L, set, r, x + 1, y + hh, z + 1); placeLogIfFree(L, set, r, x, y + hh, z + 1); }
        }
        return [att(x, y + h, z, 0, true)];
      };
      if (t === 'giant_trunk_placer') P.place = giant;
      else P.place = (L, set, r, h, x, y, z) => {
        const out = giant(L, set, r, h, x, y, z);
        for (let bh = h - 2 - r.nextIntBound(4); bh > (h / 2 | 0); bh -= 2 + r.nextIntBound(4)) {
          const angle = fr(r.nextFloat() * fr(Math.PI * 2));
          let bx = 0, bz = 0;
          for (let b = 0; b < 5; b++) {
            bx = Math.trunc(fr(1.5 + fr(mcos(angle) * b)));
            bz = Math.trunc(fr(1.5 + fr(msin(angle) * b)));
            placeLog(L, set, r, x + bx, y + bh - 3 + (b >> 1), z + bz);
          }
          out.push(att(x + bx, y + bh, z + bz, -2, false));
        }
        return out;
      };
      break;
    }
    case 'forking_trunk_placer':
      P.place = (L, set, r, h, x, y, z) => {
        below(L, set, r, x, y - 1, z);
        const out = [];
        const lean = randomHorizontal(r);
        const leanHeight = h - r.nextIntBound(4) - 1;
        let leanSteps = 3 - r.nextIntBound(3);
        let tx = x, tz = z, ey = null;
        for (let yo = 0; yo < h; yo++) {
          const yy = y + yo;
          if (yo >= leanHeight && leanSteps > 0) { tx += DIRS[lean][0]; tz += DIRS[lean][2]; leanSteps--; }
          if (placeLog(L, set, r, tx, yy, tz)) ey = yy + 1;
        }
        if (ey !== null) out.push(att(tx, ey, tz, 1, false));
        tx = x; tz = z;
        const branch = randomHorizontal(r);
        if (branch !== lean) {
          const branchPos = leanHeight - r.nextIntBound(2) - 1;
          let branchSteps = 1 + r.nextIntBound(3);
          ey = null;
          for (let yo = branchPos; yo < h && branchSteps > 0; branchSteps--) {
            if (yo >= 1) {
              const yy = y + yo;
              tx += DIRS[branch][0]; tz += DIRS[branch][2];
              if (placeLog(L, set, r, tx, yy, tz)) ey = yy + 1;
            }
            yo++;
          }
          if (ey !== null) out.push(att(tx, ey, tz, 0, false));
        }
        return out;
      };
      break;
    case 'dark_oak_trunk_placer':
      P.place = (L, set, r, h, x, y, z) => {
        const out = [];
        below(L, set, r, x, y - 1, z); below(L, set, r, x + 1, y - 1, z); below(L, set, r, x, y - 1, z + 1); below(L, set, r, x + 1, y - 1, z + 1);
        const lean = randomHorizontal(r);
        const leanHeight = h - r.nextIntBound(4);
        let leanSteps = 2 - r.nextIntBound(3);
        let tx = x, tz = z;
        const ey = y + h - 1;
        for (let dy = 0; dy < h; dy++) {
          if (dy >= leanHeight && leanSteps > 0) { tx += DIRS[lean][0]; tz += DIRS[lean][2]; leanSteps--; }
          const yy = y + dy;
          if (T_.isAirOrLeaves(L, tx, yy, tz)) {
            placeLog(L, set, r, tx, yy, tz); placeLog(L, set, r, tx + 1, yy, tz); placeLog(L, set, r, tx, yy, tz + 1); placeLog(L, set, r, tx + 1, yy, tz + 1);
          }
        }
        out.push(att(tx, ey, tz, 0, true));
        for (let ox = -1; ox <= 2; ox++) for (let oz = -1; oz <= 2; oz++) {
          if ((ox < 0 || ox > 1 || oz < 0 || oz > 1) && r.nextIntBound(3) <= 0) {
            const len = r.nextIntBound(3) + 2;
            for (let by = 0; by < len; by++) placeLog(L, set, r, x + ox, ey - by - 1, z + oz);
            out.push(att(x + ox, ey, z + oz, 0, false));
          }
        }
        return out;
      };
      break;
    case 'bending_trunk_placer': {
      const minLeaves = j.min_height_for_leaves ?? 1, bend = intProvider(j.bend_length);
      P.place = (L, set, r, h, x, y, z) => {
        const dir = randomHorizontal(r);
        const logH = h - 1;
        let px = x, py = y, pz = z;
        below(L, set, r, x, y - 1, z);
        const out = [];
        for (let i = 0; i <= logH; i++) {
          if (i + 1 >= logH + r.nextIntBound(2)) { px += DIRS[dir][0]; pz += DIRS[dir][2]; }
          if (T_.validTreePos(L, px, py, pz)) placeLog(L, set, r, px, py, pz);
          if (i >= minLeaves) out.push(att(px, py, pz, 0, false));
          py++;
        }
        const len = bend(r);
        for (let i = 0; i <= len; i++) {
          if (T_.validTreePos(L, px, py, pz)) placeLog(L, set, r, px, py, pz);
          out.push(att(px, py, pz, 0, false));
          px += DIRS[dir][0]; pz += DIRS[dir][2];
        }
        return out;
      };
      break;
    }
    case 'fancy_trunk_placer':
      P.place = (L, set, r, treeHeight, x, y, z) => fancyTrunk(L, set, r, treeHeight, x, y, z, placeLog, P.isFree, below, att, B);
      break;
    case 'cherry_trunk_placer': {
      const bc = intProvider(j.branch_count), bhl = intProvider(j.branch_horizontal_length);
      const so = j.branch_start_offset_from_top, eo = intProvider(j.branch_end_offset_from_top);
      const first = intProvider(so), second = intProvider({ type: 'uniform', min_inclusive: so.min_inclusive, max_inclusive: so.max_inclusive - 1 });
      P.place = (L, set, r, h, x, y, z) => {
        below(L, set, r, x, y - 1, z);
        const f1 = Math.max(0, h - 1 + first(r));
        let f2 = Math.max(0, h - 1 + second(r));
        if (f2 >= f1) f2++;
        const n = bc(r), mid = n === 3, both = n >= 2;
        const trunkH = mid ? h : both ? Math.max(f1, f2) + 1 : f1 + 1;
        for (let i = 0; i < trunkH; i++) placeLog(L, set, r, x, y + i, z);
        const out = [];
        if (mid) out.push(att(x, y + trunkH, z, 0, false));
        const dir = randomHorizontal(r);
        const side = axisMod(AXIS_OF(dir));
        const branch = (bdir, off, cont) => {
          let lx = x, ly = y + off, lz = z;
          const endOff = h - 1 + eo(r);
          const away = cont || endOff < off;
          const dist = bhl(r) + (away ? 1 : 0);
          const ex = x + DIRS[bdir][0] * dist, ey = y + endOff, ez = z + DIRS[bdir][2] * dist;
          for (let i = 0; i < (away ? 2 : 1); i++) { lx += DIRS[bdir][0]; lz += DIRS[bdir][2]; placeLog(L, set, r, lx, ly, lz, side); }
          const vdir = ey > ly ? 1 : -1;
          for (;;) {
            const dm = Math.abs(lx - ex) + Math.abs(ly - ey) + Math.abs(lz - ez);
            if (dm === 0) return att(ex, ey + 1, ez, 0, false);
            const chance = fr(Math.abs(ey - ly) / dm);
            const vert = r.nextFloat() < chance;
            if (vert) ly += vdir; else { lx += DIRS[bdir][0]; lz += DIRS[bdir][2]; }
            placeLog(L, set, r, lx, ly, lz, vert ? null : side);
          }
        };
        out.push(branch(dir, f1, f1 < trunkH - 1));
        if (both) out.push(branch(OPPOSITE[dir], f2, f2 < trunkH - 1));
        return out;
      };
      break;
    }
    case 'upwards_branching_trunk_placer': {
      const steps = intProvider(j.extra_branch_steps), p = fr(j.place_branch_per_log_probability), len = intProvider(j.extra_branch_length);
      P.place = (L, set, r, h, x, y, z) => {
        const out = [];
        for (let hp = 0; hp < h; hp++) {
          const ch = y + hp;
          if (placeLog(L, set, r, x, ch, z) && hp < h - 1 && r.nextFloat() < p) {
            const bdir = randomHorizontal(r);
            const bl = len(r);
            const bpos = Math.max(0, bl - len(r) - 1);
            let bsteps = steps(r);
            // placeBranch
            let along = ch + bpos, lx = x, lz = z, idx = bpos;
            while (idx < h && bsteps > 0) {
              if (idx >= 1) {
                const ph = ch + idx;
                lx += DIRS[bdir][0]; lz += DIRS[bdir][2];
                along = ph;
                if (placeLog(L, set, r, lx, ph, lz)) along++;
                out.push(att(lx, ph, lz, 0, false));
              }
              idx++; bsteps--;
            }
            if (along - ch > 1) { out.push(att(lx, along, lz, 0, false)); out.push(att(lx, along - 2, lz, 0, false)); }
          }
          if (hp === h - 1) out.push(att(x, ch + 1, z, 0, false));
        }
        return out;
      };
      break;
    }
    case 'poplar_trunk_placer': {
      const above = intProvider(j.trunk_height_above_branches), amount = intProvider(j.branch_amount);
      P.place = (L, set, r, h, x, y, z) => {
        below(L, set, r, x, y - 1, z);
        const upTo = h - above(r);
        for (let i = 0; i < h; i++) {
          placeLog(L, set, r, x, y + i, z);
          // Direction.allShuffled(random) filtered to horizontal
          const dirs = [0, 1, 2, 3, 4, 5];
          for (let k = 6; k > 1; k--) { const s = r.nextIntBound(k); const t2 = dirs[k - 1]; dirs[k - 1] = dirs[s]; dirs[s] = t2; }
          const hd = dirs.filter(d => d >= 2);
          if (upTo - 1 === i) {
            const n = amount(r);
            for (let k = 0; k < n; k++) { const d = hd[k]; placeLog(L, set, r, x + DIRS[d][0], y + i, z + DIRS[d][2], axisMod(AXIS_OF(d))); }
          }
        }
        return [att(x, y + upTo, z, 0, false)];
      };
      break;
    }
    default: throw new Error('trunk placer ' + j.type);
  }
  P.placeLog = placeLog;
  return P;
}

function fancyTrunk(L, set, r, treeHeight, ox, oy, oz, placeLog, isFree, below, att, B) {
  const height = treeHeight + 2;
  const trunkHeight = Math.floor(height * 0.618);
  below(L, set, r, ox, oy - 1, oz);
  const clustersPerY = Math.min(1, Math.floor(1.382 + Math.pow(1.0 * height / 13.0, 2.0)));
  const trunkTop = oy + trunkHeight;
  let relY = height - 5;
  const coords = [{ a: att(ox, oy + relY, oz, 0, false), base: trunkTop }];
  const steps = (dx, dy, dz) => Math.max(Math.abs(dx), Math.max(Math.abs(dy), Math.abs(dz)));
  const logAxis = (sx, sz, bx, bz) => { const xd = Math.abs(bx - sx), zd = Math.abs(bz - sz), m = Math.max(xd, zd); return m > 0 ? (xd === m ? 'x' : 'z') : 'y'; };
  const makeLimb = (sx, sy, sz, ex, ey, ez, doPlace) => {
    if (!doPlace && sx === ex && sy === ey && sz === ez) return true;
    const dx0 = ex - sx, dy0 = ey - sy, dz0 = ez - sz;
    const n = steps(dx0, dy0, dz0);
    const fdx = fr(dx0 / n), fdy = fr(dy0 / n), fdz = fr(dz0 / n);
    for (let i = 0; i <= n; i++) {
      const bx = sx + Math.floor(fr(0.5 + fr(i * fdx))), by = sy + Math.floor(fr(0.5 + fr(i * fdy))), bz = sz + Math.floor(fr(0.5 + fr(i * fdz)));
      if (doPlace) { const ax = logAxis(sx, sz, bx, bz); placeLog(L, set, r, bx, by, bz, s => B.with(s, 'axis', ax)); }
      else if (!isFree(L, bx, by, bz)) return false;
    }
    return true;
  };
  const treeShape = (h, y) => {
    if (y < fr(h * 0.3)) return -1.0;
    const radius = fr(h / 2.0), adj = fr(radius - y);
    let dist = fr(Math.sqrt(fr(fr(radius * radius) - fr(adj * adj))));
    if (adj === 0) dist = radius; else if (Math.abs(adj) >= radius) return 0.0;
    return fr(dist * 0.5);
  };
  for (; relY >= 0; relY--) {
    const ts = treeShape(height, relY);
    if (ts < 0) continue;
    for (let i = 0; i < clustersPerY; i++) {
      const radius = 1.0 * ts * (r.nextFloat() + 0.328);
      const angle = fr(r.nextFloat() * 2.0) * Math.PI;
      const x = radius * Math.sin(angle) + 0.5, z = radius * Math.cos(angle) + 0.5;
      const csx = ox + Math.floor(x), csy = oy + relY - 1, csz = oz + Math.floor(z);
      if (makeLimb(csx, csy, csz, csx, csy + 5, csz, false)) {
        const dx = ox - csx, dz = oz - csz;
        const bh = csy - Math.sqrt(dx * dx + dz * dz) * 0.381;
        const btop = bh > trunkTop ? trunkTop : Math.trunc(bh);
        if (makeLimb(ox, btop, oz, csx, csy, csz, false)) coords.push({ a: att(csx, csy, csz, 0, false), base: btop });
      }
    }
  }
  makeLimb(ox, oy, oz, ox, oy + trunkHeight, oz, true);
  const trim = localY => localY >= height * 0.2;
  for (const c of coords) {
    if (!(ox === c.a.x && c.base === c.a.y && oz === c.a.z) && trim(c.base - oy)) makeLimb(ox, c.base, oz, c.a.x, c.a.y, c.a.z, true);
  }
  return coords.filter(c => trim(c.base - oy)).map(c => c.a);
}

// ---------------------------------------------------------------- foliage placers
function foliagePlacer(T_, j) {
  const { B, foliageP } = T_;
  const radius = intProvider(j.radius), offset = intProvider(j.offset);
  const t = T(j);
  const F = {
    foliageHeight: () => 0,
    foliageRadius: r => radius(r),
  };
  let skip = (r, dx, y, dz, cr, dbl) => false;
  let skipSigned = (r, dx, y, dz, cr, dbl) => {
    const mdx = dbl ? Math.min(Math.abs(dx), Math.abs(dx - 1)) : Math.abs(dx), mdz = dbl ? Math.min(Math.abs(dz), Math.abs(dz - 1)) : Math.abs(dz);
    return skip(r, mdx, y, mdz, cr, dbl);
  };
  const tryPlaceLeaf = (L, fs, r, x, y, z) => {
    const cur = L.getBlock(x, y, z);
    if (B.prop(cur, 'persistent') === 'true' || !T_.validTreePos(L, x, y, z)) return false;
    let s = foliageP.get(r, L, x, y, z);
    if (B.hasProp(s, 'waterlogged')) s = B.with(s, 'waterlogged', B.isWaterSource(cur) ? 'true' : 'false');
    fs.set(x, y, z, s);
    return true;
  };
  F.tryPlaceLeaf = tryPlaceLeaf;
  const row = (L, fs, r, ox, oy, oz, cr, y, dbl) => {
    const o = dbl ? 1 : 0;
    for (let dx = -cr; dx <= cr + o; dx++) for (let dz = -cr; dz <= cr + o; dz++) {
      if (!skipSigned(r, dx, y, dz, cr, dbl)) tryPlaceLeaf(L, fs, r, ox + dx, oy + y, oz + dz);
    }
  };
  const rowWithHanging = (L, fs, r, ox, oy, oz, cr, y, dbl, hc, hec) => {
    row(L, fs, r, ox, oy, oz, cr, y, dbl);
    const o = dbl ? 1 : 0;
    const lx = ox, ly = oy - 1, lz = oz;
    for (const along of HORIZONTAL) {
      const toEdge = CLOCKWISE[along];
      const positive = toEdge === SOUTH || toEdge === EAST;
      const offEdge = positive ? cr + o : cr;
      let px = ox + DIRS[toEdge][0] * offEdge - DIRS[along][0] * cr, py = oy + y - 1, pz = oz + DIRS[toEdge][2] * offEdge - DIRS[along][2] * cr;
      for (let a = -cr; a < cr + o; a++) {
        const above = fs.isSet(px, py + 1, pz);
        if (above && ext(L, fs, r, hc, lx, ly, lz, px, py, pz)) ext(L, fs, r, hec, lx, ly, lz, px, py - 1, pz);
        px += DIRS[along][0]; pz += DIRS[along][2];
      }
    }
  };
  const ext = (L, fs, r, chance, lx, ly, lz, x, y, z) => {
    if (Math.abs(x - lx) + Math.abs(y - ly) + Math.abs(z - lz) >= 7) return false;
    return r.nextFloat() > chance ? false : tryPlaceLeaf(L, fs, r, x, y, z);
  };

  let create;
  switch (t) {
    case 'blob_foliage_placer': case 'bush_foliage_placer': case 'fancy_foliage_placer': {
      const height = j.height;
      F.foliageHeight = () => height;
      if (t === 'blob_foliage_placer') {
        skip = (r, dx, y, dz, cr) => dx === cr && dz === cr && (r.nextIntBound(2) === 0 || y === 0);
        create = (L, fs, r, th, a, fh, lr, off) => {
          const fho = fh + a.heightOffset;
          for (let yo = off; yo >= off - fho; yo--) row(L, fs, r, a.x, a.y, a.z, Math.max(lr + a.radiusOffset - 1 - ((yo / 2) | 0), 0), yo, a.doubleTrunk);
        };
      } else if (t === 'bush_foliage_placer') {
        skip = (r, dx, y, dz, cr) => dx === cr && dz === cr && r.nextIntBound(2) === 0;
        create = (L, fs, r, th, a, fh, lr, off) => {
          const fho = fh + a.heightOffset;
          for (let yo = off; yo >= off - fho; yo--) row(L, fs, r, a.x, a.y, a.z, lr + a.radiusOffset - 1 - yo, yo, a.doubleTrunk);
        };
      } else {
        skip = (r, dx, y, dz, cr) => fr(fr(fr(dx + 0.5) * fr(dx + 0.5)) + fr(fr(dz + 0.5) * fr(dz + 0.5))) > cr * cr;
        create = (L, fs, r, th, a, fh, lr, off) => {
          for (let yo = off; yo >= off - fh; yo--) row(L, fs, r, a.x, a.y, a.z, lr + (yo !== off && yo !== off - fh ? 1 : 0), yo, a.doubleTrunk);
        };
      }
      break;
    }
    case 'spruce_foliage_placer': {
      const th = intProvider(j.trunk_height);
      F.foliageHeight = (r, h) => Math.max(4, h - th(r));
      skip = (r, dx, y, dz, cr) => dx === cr && dz === cr && cr > 0;
      create = (L, fs, r, h, a, fh, lr, off) => {
        let cr = r.nextIntBound(2), maxR = 1, minR = 0;
        const fho = fh + a.heightOffset;
        for (let yo = off; yo >= -fho; yo--) {
          row(L, fs, r, a.x, a.y, a.z, cr, yo, a.doubleTrunk);
          if (cr >= maxR) { cr = minR; minR = 1; maxR = Math.min(maxR + 1, lr + a.radiusOffset); } else cr++;
        }
      };
      break;
    }
    case 'pine_foliage_placer': {
      const hp = intProvider(j.height);
      F.foliageHeight = r => hp(r);
      F.foliageRadius = (r, trunkHeight) => radius(r) + r.nextIntBound(Math.max(trunkHeight + 1, 1));
      skip = (r, dx, y, dz, cr) => dx === cr && dz === cr && cr > 0;
      create = (L, fs, r, h, a, fh, lr, off) => {
        let cr = 0;
        const fho = fh + a.heightOffset;
        for (let yo = off; yo >= off - fho; yo--) {
          row(L, fs, r, a.x, a.y, a.z, cr, yo, a.doubleTrunk);
          if (cr >= 1 && yo === off - fho + 1) cr--; else if (cr < lr + a.radiusOffset) cr++;
        }
      };
      break;
    }
    case 'mega_pine_foliage_placer': {
      const ch = intProvider(j.crown_height);
      F.foliageHeight = r => ch(r);
      skip = (r, dx, y, dz, cr) => (dx + dz >= 7 ? true : dx * dx + dz * dz > cr * cr);
      create = (L, fs, r, h, a, fh, lr, off) => {
        let prev = 0;
        const fho = fh + a.heightOffset;
        for (let yy = a.y - fho + off; yy <= a.y + off; yy++) {
          const yo = a.y - yy;
          const smooth = lr + a.radiusOffset + Math.floor(fr(fr(yo / fho) * 3.5));
          const jag = yo > 0 && smooth === prev && (yy & 1) === 0 ? smooth + 1 : smooth;
          row(L, fs, r, a.x, yy, a.z, jag, 0, a.doubleTrunk);
          prev = smooth;
        }
      };
      break;
    }
    case 'acacia_foliage_placer':
      skip = (r, dx, y, dz, cr) => (y === 0 ? (dx > 1 || dz > 1) && dx !== 0 && dz !== 0 : dx === cr && dz === cr && cr > 0);
      create = (L, fs, r, h, a, fh, lr, off) => {
        const d = a.doubleTrunk, fy = a.y + off, fho = fh + a.heightOffset;
        row(L, fs, r, a.x, fy, a.z, lr + a.radiusOffset, -1 - fho, d);
        row(L, fs, r, a.x, fy, a.z, lr - 1, -fho, d);
        row(L, fs, r, a.x, fy, a.z, lr + a.radiusOffset - 1, 0, d);
      };
      break;
    case 'dark_oak_foliage_placer':
      F.foliageHeight = () => 4;
      skip = (r, dx, y, dz, cr, dbl) => (y === -1 && !dbl ? dx === cr && dz === cr : y === 1 ? dx + dz > cr * 2 - 2 : false);
      {
        const base = skipSigned;
        skipSigned = (r, dx, y, dz, cr, dbl) => (y !== 0 || !dbl || (dx !== -cr && dx < cr) || (dz !== -cr && dz < cr) ? base(r, dx, y, dz, cr, dbl) : true);
      }
      create = (L, fs, r, h, a, fh, lr, off) => {
        const y = a.y + off, d = a.doubleTrunk;
        if (d) {
          row(L, fs, r, a.x, y, a.z, lr + 2, -1, d); row(L, fs, r, a.x, y, a.z, lr + 3, 0, d); row(L, fs, r, a.x, y, a.z, lr + 2, 1, d);
          if (r.nextBoolean()) row(L, fs, r, a.x, y, a.z, lr, 2, d);
        } else { row(L, fs, r, a.x, y, a.z, lr + 2, -1, d); row(L, fs, r, a.x, y, a.z, lr + 1, 0, d); }
      };
      break;
    case 'jungle_foliage_placer': {
      const height = j.height;
      F.foliageHeight = () => height;
      skip = (r, dx, y, dz, cr) => (dx + dz >= 7 ? true : dx * dx + dz * dz > cr * cr);
      create = (L, fs, r, h, a, fh, lr, off) => {
        const lh = (a.doubleTrunk ? fh : 1 + r.nextIntBound(2)) + a.heightOffset;
        for (let yo = off; yo >= off - lh; yo--) row(L, fs, r, a.x, a.y, a.z, lr + a.radiusOffset + 1 - yo, yo, a.doubleTrunk);
      };
      break;
    }
    case 'random_spread_foliage_placer': {
      const fhp = intProvider(j.foliage_height), tries = j.leaf_placement_attempts;
      F.foliageHeight = r => fhp(r);
      create = (L, fs, r, h, a, fh, lr, off) => {
        for (let i = 0; i < tries; i++) {
          const dx = r.nextIntBound(lr) - r.nextIntBound(lr), dy = r.nextIntBound(fh) - r.nextIntBound(fh), dz = r.nextIntBound(lr) - r.nextIntBound(lr);
          tryPlaceLeaf(L, fs, r, a.x + dx, a.y + dy, a.z + dz);
        }
      };
      break;
    }
    case 'cherry_foliage_placer': {
      const hp = intProvider(j.height), wide = fr(j.wide_bottom_layer_hole_chance), corner = fr(j.corner_hole_chance), hc = fr(j.hanging_leaves_chance), hec = fr(j.hanging_leaves_extension_chance);
      F.foliageHeight = r => hp(r);
      skip = (r, dx, y, dz, cr) => {
        if (y === -1 && (dx === cr || dz === cr) && r.nextFloat() < wide) return true;
        const isCorner = dx === cr && dz === cr;
        return cr > 2 ? isCorner || (dx + dz > cr * 2 - 2 && r.nextFloat() < corner) : isCorner && r.nextFloat() < corner;
      };
      create = (L, fs, r, h, a, fh, lr, off) => {
        const d = a.doubleTrunk, fy = a.y + off, cr = lr + a.radiusOffset - 1, fho = fh + a.heightOffset;
        row(L, fs, r, a.x, fy, a.z, cr - 2, fho - 3, d);
        row(L, fs, r, a.x, fy, a.z, cr - 1, fho - 4, d);
        for (let y = fho - 5; y >= 0; y--) row(L, fs, r, a.x, fy, a.z, cr, y, d);
        rowWithHanging(L, fs, r, a.x, fy, a.z, cr, -1, d, hc, hec);
        rowWithHanging(L, fs, r, a.x, fy, a.z, cr - 1, -2, d, hc, hec);
      };
      break;
    }
    case 'poplar_foliage_placer': {
      const hp = intProvider(j.height), side = fr(j.side_hole_chance);
      F.foliageHeight = r => hp(r);
      const partial = (fh, y) => fh - 1 === y || fh - 2 === y;
      const cornerCut = (dx, dz, cr, part, flip) => {
        const small = flip ? (dx > 0 && dz > 0) || (dz < 0 && dx < 0) : (dx > 0 && dz < 0) || (dz > 0 && dx < 0);
        return small ? cr - 1 : part ? cr + 1 : cr;
      };
      const within = (cr, adx, adz, cut, extra) => adx + adz <= cr * 2 - (cut + extra);
      const prow = (L, fs, r, ox, oy, oz, cr, y, dbl, fh, flip) => {
        const o = dbl ? 1 : 0;
        for (let dx = -cr; dx <= cr + o; dx++) for (let dz = -cr; dz <= cr + o; dz++) {
          const part = partial(fh, y), cut = cornerCut(dx, dz, cr, part, flip), adx = Math.abs(dx), adz = Math.abs(dz);
          let sk;
          if (part && (adx === cr || adz === cr)) sk = true;
          else { const extra = r.nextFloat() <= side ? 1 : 0; sk = !within(cr, adx, adz, cut, extra); }
          if (!sk) tryPlaceLeaf(L, fs, r, ox + dx, oy + y, oz + dz);
        }
      };
      create = (L, fs, r, h, a, fh, lr, off) => {
        const d = a.doubleTrunk, fy = a.y + off, cr = lr + a.radiusOffset - 1;
        const flip = r.nextBoolean();
        const fho = fh + a.heightOffset;
        prow(L, fs, r, a.x, fy, a.z, cr - 2, fho - 1, d, fho, flip);
        prow(L, fs, r, a.x, fy, a.z, cr - 1, fho - 2, d, fho, flip);
        prow(L, fs, r, a.x, fy, a.z, cr - 1, fho - 3, d, fho, flip);
        for (let y = fho - 4; y >= 1; y--) prow(L, fs, r, a.x, fy, a.z, cr, y, d, fho, flip);
        // replaceLeavesWithLog
        {
          const y = fho - 4, o = d ? 1 : 0;
          for (let dx = -cr; dx <= cr + o; dx++) for (let dz = -cr; dz <= cr + o; dz++) {
            const adz = Math.abs(dz), adx = Math.abs(dx);
            if (within(cr, adx, adz, cornerCut(dx, dz, cr, partial(fho, y), flip), 2) && ((adz === 0 && cr - adx >= 4) || (adx === 0 && cr - adz >= 4))) {
              const px = a.x + dx, py = fy + y, pz = a.z + dz;
              if (L.getBlock(px, py, pz) === foliageP.get(r, L, px, py, pz)) {
                fs.set(px, py, pz, B.with(T_.trunkP.get(r, L, px, py, pz), 'axis', adz === 0 ? 'x' : 'z'));
              }
            }
          }
        }
        prow(L, fs, r, a.x, fy, a.z, cr - 1, 0, d, fho, flip);
        prow(L, fs, r, a.x, fy, a.z, Math.min(Math.max(cr - 2, 1), 2), -1, d, fho, flip);
      };
      break;
    }
    default: throw new Error('foliage placer ' + j.type);
  }
  F.create = (L, fs, r, th, a, fh, lr) => create(L, fs, r, th, a, fh, lr, offset(r));
  return F;
}

// ---------------------------------------------------------------- root placers
function rootPlacer(T_, j) {
  const { B, K } = T_;
  if (T(j) !== 'mangrove_root_placer') throw new Error('root placer ' + j.type);
  const offY = intProvider(j.trunk_offset_y), rootP = stateProvider(K, j.root_provider);
  const above = j.above_root_placement ? { chance: fr(j.above_root_placement.above_root_placement_chance), p: stateProvider(K, j.above_root_placement.above_root_provider) } : null;
  const m = j.mangrove_root_placement;
  const through = blockSetTest(B, m.can_grow_through), muddyIn = blockSetTest(B, m.muddy_roots_in), muddyP = stateProvider(K, m.muddy_roots_provider);
  const maxW = m.max_root_width, maxL = m.max_root_length, skew = fr(m.random_skew_chance);
  const canPlace = (L, x, y, z) => T_.validTreePos(L, x, y, z) || through(L.getBlock(x, y, z));
  const waterlog = (L, x, y, z, s) => B.hasProp(s, 'waterlogged') ? B.with(s, 'waterlogged', B.isWaterFluid(L.getBlock(x, y, z)) ? 'true' : 'false') : s;
  const placeRoot = (L, set, r, x, y, z) => {
    if (muddyIn(L.getBlock(x, y, z))) { set(x, y, z, waterlog(L, x, y, z, muddyP.get(r, L, x, y, z))); return; }
    if (!canPlace(L, x, y, z)) return;
    set(x, y, z, waterlog(L, x, y, z, rootP.get(r, L, x, y, z)));
    if (above && r.nextFloat() < above.chance && B.isAir(L.getBlock(x, y + 1, z))) set(x, y + 1, z, waterlog(L, x, y + 1, z, above.p.get(r, L, x, y + 1, z)));
  };
  const potential = (r, x, y, z, d, tx, ty, tz) => {
    const w = Math.abs(x - tx) + Math.abs(y - ty) + Math.abs(z - tz);
    const below = [x, y - 1, z], next = [x + DIRS[d][0], y, z + DIRS[d][2]];
    if (w > maxW - 3 && w <= maxW) return r.nextFloat() < skew ? [below, [next[0], next[1] - 1, next[2]]] : [below];
    if (w > maxW) return [below];
    if (r.nextFloat() < skew) return [below];
    return r.nextBoolean() ? [next] : [below];
  };
  const simulate = (L, r, x, y, z, d, tx, ty, tz, list, layer) => {
    if (layer === maxL || list.length > maxL) return false;
    for (const [px, py, pz] of potential(r, x, y, z, d, tx, ty, tz)) {
      if (canPlace(L, px, py, pz)) { list.push([px, py, pz]); if (!simulate(L, r, px, py, pz, d, tx, ty, tz, list, layer + 1)) return false; }
    }
    return true;
  };
  return {
    trunkOffsetY: r => offY(r),
    placeRoots(L, set, r, ox, oy, oz, tx, ty, tz) {
      for (let y = oy; y < ty; y++) if (!canPlace(L, ox, y, oz)) return false;
      const positions = [[tx, ty - 1, tz]];
      for (const d of HORIZONTAL) {
        const px = tx + DIRS[d][0], pz = tz + DIRS[d][2], list = [];
        if (!simulate(L, r, px, ty, pz, d, tx, ty, tz, list, 0)) return false;
        positions.push(...list, [px, ty, pz]);
      }
      for (const [x, y, z] of positions) placeRoot(L, set, r, x, y, z);
      return true;
    },
  };
}

// ---------------------------------------------------------------- decorators
export function decoratorContext(K, L, setter, r, trunks, leaves, roots) {
  const byY = s => s.toArray().map((p, i) => [p, i]).sort((a, b) => a[0][1] - b[0][1] || a[1] - b[1]).map(e => e[0]);
  const { B } = K;
  return {
    L, r, B, K,
    logs: byY(trunks), leaves: byY(leaves), roots: byY(roots),
    set: setter,
    isAir: (x, y, z) => B.isAir(L.getBlock(x, y, z)),
    placeVine(x, y, z, face) { setter(x, y, z, B.with(B.state('minecraft:vine'), face, 'true')); },
  };
}
function lowestTrunkOrRoot(c) {
  if (!c.roots.length) return [...c.logs];
  if (c.logs.length && c.roots[0][1] === c.logs[0][1]) return [...c.logs, ...c.roots];
  return [...c.roots];
}
function shuffled(list, r) {
  const a = [...list];
  for (let i = a.length; i > 1; i--) { const s = r.nextIntBound(i); const t = a[i - 1]; a[i - 1] = a[s]; a[s] = t; }
  return a;
}
const FACE = { [NORTH]: 'north', [SOUTH]: 'south', [WEST]: 'west', [EAST]: 'east' };
export function treeDecorator(T_, j) {
  const { B, K } = T_;
  switch (T(j)) {
    case 'trunk_vine':
      return c => {
        for (const [x, y, z] of c.logs) {
          if (c.r.nextIntBound(3) > 0 && c.isAir(x - 1, y, z)) c.placeVine(x - 1, y, z, 'east');
          if (c.r.nextIntBound(3) > 0 && c.isAir(x + 1, y, z)) c.placeVine(x + 1, y, z, 'west');
          if (c.r.nextIntBound(3) > 0 && c.isAir(x, y, z - 1)) c.placeVine(x, y, z - 1, 'south');
          if (c.r.nextIntBound(3) > 0 && c.isAir(x, y, z + 1)) c.placeVine(x, y, z + 1, 'north');
        }
      };
    case 'leave_vine': {
      const p = fr(j.probability);
      const hang = (c, x, y, z, face) => {
        c.placeVine(x, y, z, face);
        let n = 4;
        for (let yy = y - 1; c.isAir(x, yy, z) && n > 0; n--) { c.placeVine(x, yy, z, face); yy--; }
      };
      return c => {
        for (const [x, y, z] of c.leaves) {
          if (c.r.nextFloat() < p && c.isAir(x - 1, y, z)) hang(c, x - 1, y, z, 'east');
          if (c.r.nextFloat() < p && c.isAir(x + 1, y, z)) hang(c, x + 1, y, z, 'west');
          if (c.r.nextFloat() < p && c.isAir(x, y, z - 1)) hang(c, x, y, z - 1, 'south');
          if (c.r.nextFloat() < p && c.isAir(x, y, z + 1)) hang(c, x, y, z + 1, 'north');
        }
      };
    }
    case 'cocoa': {
      const p = fr(j.probability), COCOA = B.state('minecraft:cocoa');
      return c => {
        if (c.r.nextFloat() >= p || !c.logs.length) return;
        const ty = c.logs[0][1];
        for (const [x, y, z] of c.logs) {
          if (y - ty > 2) continue;
          for (const d of HORIZONTAL) {
            if (c.r.nextFloat() <= 0.25) {
              const o = OPPOSITE[d], cx = x + DIRS[o][0], cz = z + DIRS[o][2];
              if (c.isAir(cx, y, cz)) c.set(cx, y, cz, B.with(B.with(COCOA, 'age', c.r.nextIntBound(3)), 'facing', FACE[d]));
            }
          }
        }
      };
    }
    case 'beehive': {
      const p = fr(j.probability), NEST = B.with(B.state('minecraft:bee_nest'), 'facing', 'south');
      const SPAWN = [NORTH, EAST, WEST];   // HORIZONTAL minus NORTH(opposite of south)? → filter dir != SOUTH.getOpposite() = NORTH
      return c => {
        if (!c.logs.length) return;
        if (c.r.nextFloat() >= p) return;
        const hiveY = c.leaves.length ? Math.max(c.leaves[0][1] - 1, c.logs[0][1] + 1) : Math.min(c.logs[0][1] + 1 + c.r.nextIntBound(3), c.logs[c.logs.length - 1][1]);
        let places = [];
        for (const [x, y, z] of c.logs) if (y === hiveY) for (const d of [EAST, SOUTH, WEST]) places.push([x + DIRS[d][0], y, z + DIRS[d][2]]);
        if (!places.length) return;
        places = shuffled(places, c.r);
        const hp = places.find(([x, y, z]) => c.isAir(x, y, z) && c.isAir(x, y, z + 1));
        if (!hp) return;
        c.set(hp[0], hp[1], hp[2], NEST);
        const n = 2 + c.r.nextIntBound(2);
        for (let i = 0; i < n; i++) c.r.nextIntBound(599);
      };
    }
    case 'alter_ground': {
      const prov = stateProvider(K, j.provider);
      const placeAt = (c, x, y, z) => {
        for (let dy = 2; dy >= -3; dy--) {
          const s = prov.opt(c.r, c.L, x, y + dy, z);
          if (s !== -1) { c.set(x, y + dy, z, s); break; }
          if (!c.isAir(x, y + dy, z) && dy < 0) break;
        }
      };
      const circle = (c, x, y, z) => { for (let xx = -2; xx <= 2; xx++) for (let zz = -2; zz <= 2; zz++) if (Math.abs(xx) !== 2 || Math.abs(zz) !== 2) placeAt(c, x + xx, y, z + zz); };
      return c => {
        const ps = lowestTrunkOrRoot(c);
        if (!ps.length) return;
        const minY = ps[0][1];
        for (const [x, y, z] of ps) {
          if (y !== minY) continue;
          circle(c, x - 1, y, z - 1); circle(c, x + 2, y, z - 1); circle(c, x - 1, y, z + 2); circle(c, x + 2, y, z + 2);
          for (let i = 0; i < 5; i++) {
            const pl = c.r.nextIntBound(64), xx = pl % 8, zz = (pl / 8) | 0;
            if (xx === 0 || xx === 7 || zz === 0 || zz === 7) circle(c, x - 3 + xx, y, z - 3 + zz);
          }
        }
      };
    }
    case 'attached_to_leaves': {
      const p = fr(j.probability), exz = j.exclusion_radius_xz, ey = j.exclusion_radius_y, prov = stateProvider(K, j.block_provider), req = j.required_empty_blocks;
      const dirs = j.directions.map(dirByName);
      return c => {
        const black = new Set();
        for (const [x, y, z] of shuffled(c.leaves, c.r)) {
          const d = dirs[c.r.nextIntBound(dirs.length)];
          const px = x + DIRS[d][0], py = y + DIRS[d][1], pz = z + DIRS[d][2];
          if (black.has(px + ',' + py + ',' + pz)) continue;
          if (!(c.r.nextFloat() < p)) continue;
          let ok = true;
          for (let i = 1; i <= req && ok; i++) ok = c.isAir(x + DIRS[d][0] * i, y + DIRS[d][1] * i, z + DIRS[d][2] * i);
          if (!ok) continue;
          for (let a = px - exz; a <= px + exz; a++) for (let b = py - ey; b <= py + ey; b++) for (let e = pz - exz; e <= pz + exz; e++) black.add(a + ',' + b + ',' + e);
          c.set(px, py, pz, prov.get(c.r, c.L, px, py, pz));
        }
      };
    }
    case 'attached_to_logs': {
      const p = fr(j.probability), prov = stateProvider(K, j.block_provider), dirs = j.directions.map(dirByName);
      return c => {
        for (const [x, y, z] of shuffled(c.logs, c.r)) {
          const d = dirs[c.r.nextIntBound(dirs.length)];
          const px = x + DIRS[d][0], py = y + DIRS[d][1], pz = z + DIRS[d][2];
          if (c.r.nextFloat() <= p && c.isAir(px, py, pz)) c.set(px, py, pz, prov.get(c.r, c.L, px, py, pz));
        }
      };
    }
    case 'place_on_ground': {
      const tries = j.tries ?? 128, radius = j.radius ?? 2, height = j.height ?? 1, prov = stateProvider(K, j.block_state_provider);
      // 1.21.5 (the decorator's first version) doesn't check the heightmap: the block may go under an overhang
      const underSky = !K.legacy || atLeast(K.version, '1.21.6');
      return c => {
        const ps = lowestTrunkOrRoot(c);
        if (!ps.length) return;
        const [ox, oy, oz] = ps[0];
        let x0 = ox, x1 = ox, z0 = oz, z1 = oz;
        for (const [x, y, z] of ps) if (y === oy) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
        x0 -= radius; x1 += radius; z0 -= radius; z1 += radius;
        const y0 = oy - height, y1 = oy + height;
        for (let i = 0; i < tries; i++) {
          const x = c.r.nextIntBound(x1 - x0 + 1) + x0, y = c.r.nextIntBound(y1 - y0 + 1) + y0, z = c.r.nextIntBound(z1 - z0 + 1) + z0;
          const above = c.L.getBlock(x, y + 1, z);
          if ((B.isAir(above) || B.is(above, 'vine')) && B.solidRender(c.L.getBlock(x, y, z)) && (!underSky || c.L.getHeight(HM.MOTION_BLOCKING_NO_LEAVES, x, z) <= y + 1)) {
            c.set(x, y + 1, z, prov.get(c.r, c.L, x, y + 1, z));
          }
        }
      };
    }
    case 'pale_moss': {
      const lp = fr(j.leaves_probability), tp = fr(j.trunk_probability), gp = fr(j.ground_probability);
      const HANG = B.state('minecraft:pale_hanging_moss');
      const patch = K.compileFeature('minecraft:pale_moss_patch');
      const hanger = (c, x, y, z) => {
        while (c.isAir(x, y - 1, z) && !(c.r.nextFloat() < 0.5)) { c.set(x, y, z, B.with(HANG, 'tip', 'false')); y--; }
        c.set(x, y, z, B.with(HANG, 'tip', 'true'));
      };
      return c => {
        const logs = shuffled(c.logs, c.r);
        if (!logs.length) return;
        let o = logs[0];
        for (const p of logs) if (p[1] < o[1]) o = p;   // Collections.min: first minimal
        if (c.r.nextFloat() < gp) patch(c.L, c.r, o[0], o[1] + 1, o[2]);
        for (const [x, y, z] of c.logs) if (c.r.nextFloat() < tp && c.isAir(x, y - 1, z)) hanger(c, x, y - 1, z);
        for (const [x, y, z] of c.leaves) if (c.r.nextFloat() < lp && c.isAir(x, y - 1, z)) hanger(c, x, y - 1, z);
      };
    }
    case 'creaking_heart': {
      const p = fr(j.probability), HEART = B.with(B.with(B.state('minecraft:creaking_heart'), 'creaking_heart_state', 'dormant'), 'natural', 'true');
      const logs = B.tag('minecraft:logs');
      return c => {
        if (!c.logs.length || c.r.nextFloat() >= p) return;
        const sh = shuffled(c.logs, c.r);
        const t = sh.find(([x, y, z]) => DIRS.every(d => logs(c.L.getBlock(x + d[0], y + d[1], z + d[2]))));
        if (t) c.set(t[0], t[1], t[2], HEART);
      };
    }
    case 'shelf_mushroom': {
      const p = fr(j.probability), SHELF = B.state('minecraft:shelf_mushroom');
      const repl = (c, x, y, z) => {
        if (!B.replaceable(c.L.getBlock(x, y, z))) return false;
        const w = (a, b, d) => B.is(c.L.getBlock(a, b, d), 'water');
        return !(w(x, y, z) || w(x + 1, y, z) || w(x - 1, y, z) || w(x, y, z - 1) || w(x, y, z + 1));
      };
      const isShelf = (c, x, y, z) => B.is(c.L.getBlock(x, y, z), 'shelf_mushroom');
      const adj = (c, x, y, z) => HORIZONTAL.some(d => isShelf(c, x + DIRS[d][0], y, z + DIRS[d][2]));
      const place = (c, x, y, z, d) => c.set(x, y, z, B.with(B.with(SHELF, 'age', c.r.nextIntBound(2)), 'facing', FACE[d]));
      return c => {
        if (c.r.nextFloat() >= p || !c.logs.length) return;
        const logs = c.logs;
        if (logs[0][1] === logs[logs.length - 1][1]) {
          const dirs = logs[0][0] !== logs[logs.length - 1][0] ? [NORTH, SOUTH] : [EAST, WEST];
          for (const [x, y, z] of logs) for (const d of dirs) {
            if (c.r.nextFloat() > 0.25) continue;
            const mx = x + DIRS[d][0], mz = z + DIRS[d][2];
            if (repl(c, mx, y, mz) && !adj(c, mx, y, mz) && !adj(c, x, y, z)) place(c, mx, y, mz, d);
          }
        } else {
          const first = HORIZONTAL[c.r.nextIntBound(4)], dirs = [first, CLOCKWISE[first]];
          const base = logs[0][1];
          for (const [x, y, z] of logs) {
            if (y - base < 1 || y - base > 4) continue;
            for (const d of dirs) {
              if (c.r.nextFloat() > 0.25) continue;
              const mx = x + DIRS[d][0], mz = z + DIRS[d][2];
              if (repl(c, mx, y, mz) && !isShelf(c, mx, y - 1, mz)) { place(c, mx, y, mz, d); break; }
            }
          }
        }
      };
    }
    default: throw new Error('tree decorator ' + j.type);
  }
}
export { FACE };
