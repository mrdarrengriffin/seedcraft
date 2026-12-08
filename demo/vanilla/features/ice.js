// Geodes, blue ice, ice spikes, icebergs.

import { intProvider, stateProvider, blockPredicate, blockSetTest } from './providers.js';
import { DIRS, stateFromJson } from './blocks.js';
import { NormalNoise } from '../noise.js';
import { Legacy } from '../random.js';

const fr = Math.fround;
export const FEATURES = {};

// ---------------------------------------------------------------- geode
FEATURES.geode = (K, j) => {
  const { B } = K;
  const bs = j.blocks, ls = j.layers ?? {}, cs = j.crack ?? {};
  const filling = stateProvider(K, bs.filling_provider), inner = stateProvider(K, bs.inner_layer_provider), alt = stateProvider(K, bs.alternate_inner_layer_provider);
  const middle = stateProvider(K, bs.middle_layer_provider), outer = stateProvider(K, bs.outer_layer_provider);
  const placements = bs.inner_placements.map(s => stateFromJson(s));
  const cannot = blockSetTest(B, bs.cannot_replace), invalid = blockSetTest(B, bs.invalid_blocks);
  const Lf = ls.filling ?? 1.7, Li = ls.inner_layer ?? 2.2, Lm = ls.middle_layer ?? 3.2, Lo = ls.outer_layer ?? 4.2;
  const crackChance = fr(cs.generate_crack_chance ?? 1.0), baseCrack = cs.base_crack_size ?? 2.0, crackOff = cs.crack_point_offset ?? 2;
  const potChance = fr(j.use_potential_placements_chance ?? 0.35), altChance = fr(j.use_alternate_layer0_chance ?? 0.0), reqAlt = j.placements_require_layer0_alternate ?? true;
  const owdJ = j.outer_wall_distance ?? { type: 'uniform', min_inclusive: 4, max_inclusive: 5 };
  const owd = intProvider(owdJ), owdMax = owdJ.max_inclusive ?? owdJ.value ?? owdJ;
  const dist = intProvider(j.distribution_points ?? { type: 'uniform', min_inclusive: 3, max_inclusive: 4 }), pOff = intProvider(j.point_offset ?? { type: 'uniform', min_inclusive: 1, max_inclusive: 2 });
  const minG = j.min_gen_offset ?? -16, maxG = j.max_gen_offset ?? 16, noiseMul = j.noise_multiplier ?? 0.05, threshold = j.invalid_blocks_threshold;
  // NormalNoise.createParity(-4, 1.0): base amplitude = old parity normalization / new normalization factor
  const unit = new NormalNoise({ base_octave: -4, octave_count: 1, base_amplitude: 1.0 });
  const parity = 1.0 * 0.5 * 0.3333333333333333 / (0.1 * (1.0 + 1.0 / (0 + 1)));
  const noise = new NormalNoise({ base_octave: -4, octave_count: 1, base_amplitude: parity / unit.normalizationFactor }).create(Legacy.fromSeed(K.worldSeed));
  const safeSet = (L, x, y, z, s) => { if (!cannot(L.getBlock(x, y, z))) L.setBlock(x, y, z, s, 2); };
  const invSqrt = v => 1.0 / Math.sqrt(v);
  const FACE = ['down', 'up', 'north', 'south', 'west', 'east'];
  return (L, r, ox, oy, oz) => {
    const pts = [];
    const n = dist(r);
    const crackAdj = n / owdMax;
    const innerAir = 1.0 / Math.sqrt(Lf), innermost = 1.0 / Math.sqrt(Li + crackAdj), innerCrust = 1.0 / Math.sqrt(Lm + crackAdj), outerCrust = 1.0 / Math.sqrt(Lo + crackAdj);
    const crackSize = 1.0 / Math.sqrt(baseCrack + r.nextDouble() / 2.0 + (n > 3 ? crackAdj : 0.0));
    const crack = r.nextFloat() < crackChance;
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const px = ox + owd(r), py = oy + owd(r), pz = oz + owd(r);
      const s = L.getBlock(px, py, pz);
      if ((B.isAir(s) || invalid(s)) && ++bad > threshold) return false;
      pts.push([px, py, pz, pOff(r)]);
    }
    const cracks = [];
    if (crack) {
      const oi = r.nextIntBound(4), co = n * 2 + 1;
      const [cx, cz] = oi === 0 ? [co, 0] : oi === 1 ? [0, co] : oi === 2 ? [co, co] : [0, 0];
      cracks.push([ox + cx, oy + 7, oz + cz], [ox + cx, oy + 5, oz + cz], [ox + cx, oy + 1, oz + cz]);
    }
    const potential = [];
    for (let z = oz + minG; z <= oz + maxG; z++) for (let y = oy + minG; y <= oy + maxG; y++) for (let x = ox + minG; x <= ox + maxG; x++) {
      const no = noise.get(x, y, z) * noiseMul;
      let shell = 0.0;
      for (const [px, py, pz, po] of pts) shell += invSqrt((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2 + po) + no;
      if (shell < outerCrust) continue;
      if (shell >= innerAir) { safeSet(L, x, y, z, filling.get(r, L, x, y, z)); continue; }
      let ck = 0.0;
      for (const [px, py, pz] of cracks) ck += invSqrt((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2 + crackOff) + no;
      if (crack && ck >= crackSize) safeSet(L, x, y, z, 0);
      else if (shell >= innermost) {
        const useAlt = r.nextFloat() < altChance;
        safeSet(L, x, y, z, (useAlt ? alt : inner).get(r, L, x, y, z));
        if ((!reqAlt || useAlt) && r.nextFloat() < potChance) potential.push([x, y, z]);
      } else if (shell >= innerCrust) safeSet(L, x, y, z, middle.get(r, L, x, y, z));
      else safeSet(L, x, y, z, outer.get(r, L, x, y, z));
    }
    for (const [x, y, z] of potential) {
      let s = placements[r.nextIntBound(placements.length)];
      for (let d = 0; d < 6; d++) {
        if (B.hasProp(s, 'facing')) s = B.with(s, 'facing', FACE[d]);
        const px = x + DIRS[d][0], py = y + DIRS[d][1], pz = z + DIRS[d][2], ps = L.getBlock(px, py, pz);
        if (B.hasProp(s, 'waterlogged')) s = B.with(s, 'waterlogged', B.fluid(ps) === 1 || B.fluid(ps) === 3 ? 'true' : 'false');
        if (B.isAir(ps) || (B.is(ps, 'water') && B.fluidAmount(ps) === 8)) { safeSet(L, px, py, pz, s); break; }
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- blue ice
FEATURES.blue_ice = (K) => {
  const { B } = K;
  const BLUE = B.state('minecraft:blue_ice');
  return (L, r, ox, oy, oz) => {
    if (oy > L.seaLevel - 1) return false;
    if (!B.is(L.getBlock(ox, oy, oz), 'water') && !B.is(L.getBlock(ox, oy - 1, oz), 'water')) return false;
    let found = false;
    for (let d = 1; d < 6 && !found; d++) if (B.is(L.getBlock(ox + DIRS[d][0], oy + DIRS[d][1], oz + DIRS[d][2]), 'packed_ice')) found = true;
    if (!found) return false;
    L.setBlock(ox, oy, oz, BLUE, 2);
    for (let i = 0; i < 200; i++) {
      const yo = r.nextIntBound(5) - r.nextIntBound(6);
      let xz = 3;
      if (yo < 2) xz += Math.trunc(yo / 2);
      if (xz < 1) continue;
      const x = ox + r.nextIntBound(xz) - r.nextIntBound(xz), y = oy + yo, z = oz + r.nextIntBound(xz) - r.nextIntBound(xz);
      const s = L.getBlock(x, y, z);
      if (B.isAir(s) || B.is(s, 'water') || B.is(s, 'packed_ice') || B.is(s, 'ice')) {
        for (let d = 0; d < 6; d++) if (B.is(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]), 'blue_ice')) { L.setBlock(x, y, z, BLUE, 2); break; }
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- ice spike
FEATURES.spike = (K, j) => {
  const { B } = K;
  const st = stateFromJson(j.state), canOn = blockPredicate(K, j.can_place_on), canRepl = blockPredicate(K, j.can_replace);
  return (L, r, ox, oy, oz) => {
    while (B.isAir(L.getBlock(ox, oy, oz)) && oy > L.minY + 2) oy--;
    if (!canOn(L, ox, oy, oz)) return false;
    oy += r.nextIntBound(4);
    const h = r.nextIntBound(4) + 7;
    const w = (h >> 2) + r.nextIntBound(2);
    if (w > 1 && r.nextIntBound(60) === 0) oy += 10 + r.nextIntBound(30);
    for (let yo = 0; yo < h; yo++) {
      const scale = fr(fr(1.0 - fr(yo / h)) * w);
      const nw = Math.ceil(scale);
      for (let xo = -nw; xo <= nw; xo++) {
        const dx = fr(Math.abs(xo) - 0.25);
        for (let zo = -nw; zo <= nw; zo++) {
          const dz = fr(Math.abs(zo) - 0.25);
          if (((xo === 0 && zo === 0) || !(fr(fr(dx * dx) + fr(dz * dz)) > fr(scale * scale))) && ((xo !== -nw && xo !== nw && zo !== -nw && zo !== nw) || !(r.nextFloat() > 0.75))) {
            let s = L.getBlock(ox + xo, oy + yo, oz + zo);
            if (B.isAir(s) || canRepl(L, ox + xo, oy + yo, oz + zo)) L.setBlock(ox + xo, oy + yo, oz + zo, st, 3);
            if (yo !== 0 && nw > 1) {
              s = L.getBlock(ox + xo, oy - yo, oz + zo);
              if (B.isAir(s) || canRepl(L, ox + xo, oy - yo, oz + zo)) L.setBlock(ox + xo, oy - yo, oz + zo, st, 3);
            }
          }
        }
      }
    }
    const pw = Math.min(Math.max(w - 1, 0), 1);
    for (let xo = -pw; xo <= pw; xo++) for (let zo = -pw; zo <= pw; zo++) {
      let cy = oy - 1, run = 50;
      if (Math.abs(xo) === 1 && Math.abs(zo) === 1) run = r.nextIntBound(5);
      while (cy > 50) {
        const s = L.getBlock(ox + xo, cy, oz + zo);
        if (!B.isAir(s) && !canRepl(L, ox + xo, cy, oz + zo) && s !== st) break;
        L.setBlock(ox + xo, cy, oz + zo, st, 3);
        cy--;
        if (--run <= 0) { cy -= r.nextIntBound(5) + 1; run = r.nextIntBound(5); }
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- iceberg
FEATURES.iceberg = (K, j) => {
  const { B } = K;
  const main = stateFromJson(j.state);
  const SNOWB = B.state('minecraft:snow_block'), WATER = B.state('minecraft:water');
  const icebergState = s => B.is(s, 'packed_ice') || B.is(s, 'snow_block') || B.is(s, 'blue_ice');
  const set = (L, x, y, z, s) => L.setBlock(x, y, z, s, 3);
  const half = v => (v / 2) | 0;
  const radRound = (r, yo, h, w) => {
    const k = fr(3.5 - r.nextFloat());
    let scale = fr(fr(1.0 - fr(fr(Math.pow(yo, 2.0)) / fr(h * k))) * w);
    if (h > 15 + r.nextIntBound(5)) {
      const t = yo < 3 + r.nextIntBound(6) ? half(yo) : yo;
      scale = fr(fr(1.0 - fr(t / fr(fr(h * k) * fr(0.4)))) * w);
    }
    return Math.ceil(fr(scale / 2.0)) | 0;
  };
  const radEllipse = (yo, h, w) => Math.ceil(fr(fr(fr(1.0 - fr(fr(Math.pow(yo, 2.0)) / fr(h * 1.0))) * w) / 2.0)) | 0;
  const radSteep = (r, yo, h, w) => { const k = fr(1.0 + fr(r.nextFloat() / 2.0)); return Math.ceil(fr(fr(fr(1.0 - fr(yo / fr(h * k))) * w) / 2.0)) | 0; };
  const sdCircle = (xo, zo, radius, r) => { const off = fr(fr(10.0 * Math.min(Math.max(r.nextFloat(), fr(0.2)), fr(0.8))) / radius); return off + Math.pow(xo, 2.0) + Math.pow(zo, 2.0) - Math.pow(radius, 2.0); };
  const sdEllipse = (xo, zo, lx, lz, a, c, ang) => Math.pow(((xo - lx) * Math.cos(ang) - (zo - lz) * Math.sin(ang)) / a, 2.0) + Math.pow(((xo - lx) * Math.sin(ang) + (zo - lz) * Math.cos(ang)) / c, 2.0) - 1.0;
  const ellC = (yo, h, c) => (yo > 0 && h - yo <= 3 ? c - (4 - (h - yo)) : c);
  function setIce(L, r, x, y, z, hDiff, h, ell, snowTop) {
    const s = L.getBlock(x, y, z);
    if (!(B.isAir(s) || B.is(s, 'snow_block') || B.is(s, 'ice') || B.is(s, 'water'))) return;
    const rnd = !ell || r.nextDouble() > 0.05;
    const div = ell ? 3 : 2;
    if (snowTop && !B.is(s, 'water') && hDiff <= r.nextIntBound(Math.max(1, (h / div) | 0)) + h * 0.6 && rnd) set(L, x, y, z, SNOWB);
    else set(L, x, y, z, main);
  }
  function genBlock(L, r, ox, oy, oz, h, xo, yo, zo, radius, a, ell, c, ang, snowTop) {
    const sd = ell ? sdEllipse(xo, zo, 0, 0, a, ellC(yo, h, c), ang) : sdCircle(xo, zo, radius, r);
    if (!(sd < 0.0)) return;
    const cmp = ell ? -0.5 : -6 - r.nextIntBound(3);
    if (sd > cmp && r.nextDouble() > 0.9) return;
    setIce(L, r, ox + xo, oy + yo, oz + zo, h - yo, h, ell, snowTop);
  }
  function carve(L, radius, yo, ox, oy, oz, under, ang, lx, lz, eA, eC) {
    const a = radius + 1 + ((eA / 3) | 0), c = Math.min(radius - 3, 3) + half(eC) - 1;
    for (let xo = -a; xo < a; xo++) for (let zo = -a; zo < a; zo++) {
      if (!(sdEllipse(xo, zo, lx, lz, a, c, ang) < 0.0)) continue;
      const x = ox + xo, y = oy + yo, z = oz + zo, s = L.getBlock(x, y, z);
      if (icebergState(s) || B.is(s, 'snow_block')) {
        if (under) set(L, x, y, z, WATER);
        else { set(L, x, y, z, 0); if (B.is(L.getBlock(x, y + 1, z), 'snow')) set(L, x, y + 1, z, 0); }
      }
    }
  }
  return (L, r, ox, oy, oz) => {
    oy = L.seaLevel;
    const snowTop = r.nextDouble() > 0.7;
    const ang = r.nextDouble() * 2.0 * Math.PI;
    const eA = 11 - r.nextIntBound(5), eC = 3 + r.nextIntBound(3);
    const ell = r.nextDouble() > 0.7;
    let over = ell ? r.nextIntBound(6) + 6 : r.nextIntBound(15) + 3;
    if (!ell && r.nextDouble() > 0.9) over += r.nextIntBound(19) + 7;
    const under = Math.min(over + r.nextIntBound(11), 18);
    const w = Math.min(over + r.nextIntBound(7) - r.nextIntBound(5), 11);
    const a = ell ? eA : 11;
    for (let xo = -a; xo < a; xo++) for (let zo = -a; zo < a; zo++) for (let yo = 0; yo < over; yo++) {
      const radius = ell ? radEllipse(yo, over, w) : radRound(r, yo, over, w);
      if (ell || xo < radius) genBlock(L, r, ox, oy, oz, over, xo, yo, zo, radius, a, ell, eC, ang, snowTop);
    }
    const sa = ell ? eA : half(w);
    for (let x = -sa; x <= sa; x++) for (let z = -sa; z <= sa; z++) for (let yo = 0; yo <= over; yo++) {
      const px = ox + x, py = oy + yo, pz = oz + z, s = L.getBlock(px, py, pz);
      if (!(icebergState(s) || B.is(s, 'snow'))) continue;
      if (B.isAir(L.getBlock(px, py - 1, pz))) { set(L, px, py, pz, 0); set(L, px, py + 1, pz, 0); }
      else if (icebergState(s)) {
        let cnt = 0;
        for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) if (!icebergState(L.getBlock(px + dx, py, pz + dz))) cnt++;
        if (cnt >= 3) set(L, px, py, pz, 0);
      }
    }
    for (let xo = -a; xo < a; xo++) for (let zo = -a; zo < a; zo++) for (let yo = -1; yo > -under; yo--) {
      const newA = ell ? Math.ceil(fr(a * fr(1.0 - fr(fr(Math.pow(yo, 2.0)) / fr(under * 8.0))))) : a;
      const radius = radSteep(r, -yo, under, w);
      if (xo < radius) genBlock(L, r, ox, oy, oz, under, xo, yo, zo, radius, newA, ell, eC, ang, snowTop);
    }
    const cut = ell ? r.nextDouble() > 0.1 : r.nextDouble() > 0.7;
    if (cut) {
      const sx = r.nextBoolean() ? -1 : 1, sz = r.nextBoolean() ? -1 : 1;
      let xOff = r.nextIntBound(Math.max(half(w) - 2, 1));
      if (r.nextBoolean()) xOff = half(w) + 1 - r.nextIntBound(Math.max(w - half(w) - 1, 1));
      let zOff = r.nextIntBound(Math.max(half(w) - 2, 1));
      if (r.nextBoolean()) zOff = half(w) + 1 - r.nextIntBound(Math.max(w - half(w) - 1, 1));
      if (ell) xOff = zOff = r.nextIntBound(Math.max(eA - 5, 1));
      const lx = sx * xOff, lz = sz * zOff;
      const cang = ell ? ang + Math.PI / 2 : r.nextDouble() * 2.0 * Math.PI;
      for (let yo = 0; yo < over - 3; yo++) carve(L, radRound(r, yo, over, w), yo, ox, oy, oz, false, cang, lx, lz, eA, eC);
      for (let yo = -1; yo > -over + r.nextIntBound(5); yo--) carve(L, radSteep(r, -yo, over, w), yo, ox, oy, oz, true, cang, lx, lz, eA, eC);
    }
    return true;
  };
};

// ---------------------------------------------------------------- crevasse (26.4 ice caves: CrevasseFeature)
// Two branches from the origin (yaw, yaw + π) walk max_length/2 steps, turning by gaussian × float × twistiness; at each step
// the cursor finds the carvable surface near the last surface y and claims the columns within a tapering radius (each column's
// depth = carvable blocks below its own surface, up to the tapered carve depth). Columns not connected to the origin through
// neighbours without a > 1 step are dropped; fewer than min_footprint → nothing. Columns are carved in x, then z order from
// the surface down: below the fill level they get fill_block (water), above it air unless that would open a side to a
// fluid; open sides and the filled bottom are sealed with the column's original surface block; the surface gets surface_block.
FEATURES.crevasse = (K, j) => {
  const { B } = K;
  const maxWidth = j.max_width, maxLength = j.max_length, minFootprint = j.min_footprint;
  const cursorRange = j.cursor_surface_search_range, columnRange = j.column_surface_search_range;
  const twist = fr(j.twistiness), taperK = fr(j.tapering), turn = fr(j.turn_factor);
  const carveDepthP = intProvider(j.carve_depth), fillDepthP = intProvider(j.fill_depth);
  const surfaceP = stateProvider(K, j.surface_block), fillP = stateProvider(K, j.fill_block);
  const carvable = blockPredicate(K, j.carvable_blocks), barrier = blockPredicate(K, j.acceptable_barrier);
  const AIR = B.state('minecraft:air'), PI_F = fr(Math.PI), TWO_PI_F = fr(Math.PI * 2);
  const key = (x, z) => x * 67108864 + z;
  const HZ = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // Direction.Plane.HORIZONTAL: north, east, south, west
  function surfaceAt(L, x, cy, z, range) {
    let y = cy + Math.trunc(range / 2);
    let aboveEmpty = B.isAir(L.getBlock(x, y + 1, z));
    const minY = Math.max(L.minY, y - range);
    for (; y >= minY; y--) {
      const s = L.getBlock(x, y, z);
      if (carvable(L, x, y, z) && aboveEmpty) return { x, y, z, block: s };
      aboveEmpty = B.isAir(s);
    }
    return null;
  }
  function branch(L, r, cols, ox, oy, oz, len, carveDepth, yaw) {
    let cx = ox, cz = oz, prevY = oy, acc = 0;
    for (let step = 0; step < len; step++) {
      cx += Math.cos(yaw); cz += Math.sin(yaw);
      const td = fr(r.nextGaussian()), tm = r.nextFloat();
      acc = fr(fr(acc * 0.5) + fr(fr(td * tm) * twist));
      yaw = fr(yaw + fr(acc * turn));
      const bx = Math.floor(cx), bz = Math.floor(cz);
      const surf = surfaceAt(L, bx, prevY, bz, cursorRange);
      if (!surf) continue;
      const taper = fr(1 - fr(fr(fr(step) / len) * taperK));
      const radius = Math.max(fr(fr(maxWidth * 0.5) * taper), 0.5), rSq = fr(radius * radius);
      const maxDepth = Math.max(Math.trunc(fr(carveDepth * taper)), 1), er = Math.ceil(radius);
      for (let x = bx - er; x <= bx + er; x++) for (let z = bz - er; z <= bz + er; z++) {
        const dx = x - bx, dz = z - bz;
        if (dx * dx + dz * dz > rSq) continue;
        const k = key(x, z);
        if (cols.has(k)) continue;
        const cs = surfaceAt(L, x, surf.y, z, columnRange);
        if (!cs) continue;
        let depth = 1;
        for (let ty = cs.y - 1; depth < maxDepth && carvable(L, x, ty, z); depth++) ty--;
        cols.set(k, { x, y: cs.y, z, block: cs.block, depth: depth - 1 });
      }
      prevY = surf.y;
    }
  }
  const steep = (cols, c) => HZ.some(([dx, dz]) => { const n = cols.get(key(c.x + dx, c.z + dz)); return n && Math.abs(c.y - n.y) > 1; });
  function keepConnected(cols, ox, oz) {
    const o = cols.get(key(ox, oz));
    if (!o || steep(cols, o)) return new Map();
    const list = [o], seen = new Set([key(ox, oz)]);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      for (const [dx, dz] of HZ) {
        const k = key(c.x + dx, c.z + dz), n = cols.get(k);
        if (n && !seen.has(k) && !steep(cols, n)) { list.push(n); seen.add(k); }
      }
    }
    return new Map(list.map(c => [key(c.x, c.z), c]));
  }
  const sideFluid = (L, x, y, z) => HZ.some(([dx, dz]) => B.fluid(L.getBlock(x + dx, y, z + dz)) !== 0);
  return (L, r, ox, oy, oz) => {
    const carveDepth = carveDepthP(r);
    if (oy <= L.minY + carveDepth) return false;
    const len = Math.trunc(maxLength / 2), yaw = fr(r.nextFloat() * TWO_PI_F), fillDepth = fillDepthP(r);
    let cols = new Map();
    for (let d = 0; d < 2; d++) branch(L, r, cols, ox, oy, oz, len, carveDepth, fr(yaw + fr(d * PI_F)));
    cols = keepConnected(cols, ox, oz);
    if (cols.size < minFootprint) return false;
    let lowest = Infinity; for (const c of cols.values()) lowest = Math.min(lowest, c.y);
    const fillLevel = Math.min(oy - fillDepth, lowest - 1);
    const sorted = [...cols.values()].sort((a, b) => a.x - b.x || a.z - b.z);
    for (const c of sorted) {
      const bottom = c.y - c.depth;
      let carved = false;
      for (let y = c.y; y >= bottom; y--) {
        const fill = fillP.opt(r, L, c.x, y, c.z);
        const shouldFill = fill !== -1 && y <= fillLevel;
        if (!shouldFill && sideFluid(L, c.x, y, c.z)) break;
        const place = shouldFill ? fill : AIR;
        for (const [dx, dz] of HZ) {   // sealExternalSides
          const nx = c.x + dx, nz = c.z + dz;
          if (barrier(L, nx, y, nz)) continue;
          const n = cols.get(key(nx, nz));
          if (n && y >= n.y - n.depth && y <= n.y) continue;
          if (B.base(L.getBlock(nx, y, nz)) !== B.base(place)) L.setBlock(nx, y, nz, c.block, 2);
        }
        L.setBlock(c.x, y, c.z, place, 2);
        if (shouldFill && y === bottom && !barrier(L, c.x, y - 1, c.z) && B.base(L.getBlock(c.x, y - 1, c.z)) !== B.base(place)) L.setBlock(c.x, y - 1, c.z, c.block, 2);
        carved = true;
      }
      if (carved) { const s = surfaceP.opt(r, L, c.x, c.y, c.z); if (s !== -1) L.setBlock(c.x, c.y, c.z, s, 2); }
    }
    return true;
  };
};
