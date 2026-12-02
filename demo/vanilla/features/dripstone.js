// Speleothems (pointed dripstone, sulfur spikes), speleothem clusters and large dripstone; Column.scan.

import { intProvider, floatProvider, blockSetTest } from './providers.js';
import { DIRS, DOWN, UP, HORIZONTAL, OPPOSITE } from './blocks.js';
import { msin, mcos } from '../version.js';

const fr = Math.fround;
export const FEATURES = {};

// Column.scan → null (origin not inside) | { floor, ceiling } (either may be null); Range height = ceiling - floor - 1
export function columnScan(L, x, y, z, range, inside, edge) {
  if (!inside(L.getBlock(x, y, z))) return null;
  const dir = d => {
    let yy = y;
    for (let i = 1; i < range && inside(L.getBlock(x, yy, z)); i++) yy += d;
    return edge(L.getBlock(x, yy, z)) ? yy : null;
  };
  const ceiling = dir(1), floor = dir(-1);
  return { floor, ceiling };
}
const clampedLerpF = (f, a, b) => (f < 0 ? a : f > 1 ? b : fr(a + fr(f * fr(b - a))));
const clampedMapF = (v, a, b, c, d) => clampedLerpF(fr(fr(v - a) / fr(b - a)), c, d);
const clampedMapD = (v, a, b, c, d) => { const f = (v - a) / (b - a); return f < 0 ? c : f > 1 ? d : c + f * (d - c); };
function providerRange(j) {
  if (typeof j === 'number') return [j, j];
  const t = (j.type ?? 'uniform').replace('minecraft:', '');
  if (t === 'clamped') { const [a, b] = providerRange(j.source); return [Math.max(j.min_inclusive, a), Math.min(j.max_inclusive, b)]; }
  if (t === 'constant') return [j.value, j.value];
  return [j.min_inclusive ?? j.min, j.max_inclusive ?? j.max];
}
const blockName = v => (typeof v === 'string' ? v : (v.Name ?? v.id));

function speleothemKit(K, j) {
  const { B } = K;
  const base = B.state(blockName(j.base_block)), pointed = B.state(blockName(j.pointed_block));
  const repl = blockSetTest(B, j.replaceable_blocks);
  const dirProp = B.hasProp(pointed, 'vertical_direction') ? 'vertical_direction' : 'tip_direction';
  const isBase = s => B.base(s) === B.base(base) || repl(s);
  const emptyOrWater = s => B.isAir(s) || B.is(s, 'water');
  const placeBase = (L, x, y, z) => { if (repl(L.getBlock(x, y, z))) { L.setBlock(x, y, z, base, 2); return true; } return false; };
  const pointedState = (dir, th) => B.with(B.with(pointed, dirProp, dir === UP ? 'up' : 'down'), 'thickness', th);
  // transform: 26.4 placement_options.base_block_transformer ('set_attached': the column's first block gets attached=true)
  function grow(L, x, y, z, dir, height, merged, transform = 'none') {
    const o = OPPOSITE[dir];
    if (!isBase(L.getBlock(x, y + DIRS[o][1], z))) return;
    const seq = [];
    if (height >= 3) { seq.push('base'); for (let i = 0; i < height - 3; i++) seq.push('middle'); }
    if (height >= 2) seq.push('frustum');
    if (height >= 1) seq.push(merged ? 'tip_merge' : 'tip');
    let py = y;
    for (let i = 0; i < seq.length; i++) {
      let p = pointedState(dir, seq[i]);
      if (i === 0 && transform === 'set_attached' && B.hasProp(p, 'attached')) p = B.with(p, 'attached', 'true');
      const s = B.with(p, 'waterlogged', B.isWaterFluid(L.getBlock(x, py, z)) ? 'true' : 'false');
      L.setBlock(x, py, z, s, 2);
      py += DIRS[dir][1];
    }
  }
  return { base, pointed, repl, isBase, emptyOrWater, placeBase, grow };
}

FEATURES.speleothem = (K, j) => {
  const S = speleothemKit(K, j);
  const taller = fr(j.chance_of_taller_generation ?? 0.2), dirS = fr(j.chance_of_directional_spread ?? 0.7), r2 = fr(j.chance_of_spread_radius2 ?? 0.5), r3 = fr(j.chance_of_spread_radius3 ?? 0.5);
  return (L, r, x, y, z) => {
    const above = S.isBase(L.getBlock(x, y + 1, z)), below = S.isBase(L.getBlock(x, y - 1, z));
    let tip;
    if (above && below) tip = r.nextBoolean() ? DOWN : UP; else if (above) tip = DOWN; else if (below) tip = UP; else return false;
    const rx = x, ry = y - DIRS[tip][1], rz = z;
    S.placeBase(L, rx, ry, rz);
    for (const d of HORIZONTAL) {
      if (r.nextFloat() > dirS) continue;
      const x1 = rx + DIRS[d][0], z1 = rz + DIRS[d][2];
      S.placeBase(L, x1, ry, z1);
      if (r.nextFloat() > r2) continue;
      const d2 = r.nextIntBound(6), x2 = x1 + DIRS[d2][0], y2 = ry + DIRS[d2][1], z2 = z1 + DIRS[d2][2];
      S.placeBase(L, x2, y2, z2);
      if (r.nextFloat() > r3) continue;
      const d3 = r.nextIntBound(6);
      S.placeBase(L, x2 + DIRS[d3][0], y2 + DIRS[d3][1], z2 + DIRS[d3][2]);
    }
    const h = r.nextFloat() < taller && S.emptyOrWater(L.getBlock(x, y + DIRS[tip][1], z)) ? 2 : 1;
    S.grow(L, x, y, z, tip, h, false);
    return true;
  };
};

FEATURES.speleothem_cluster = (K, j) => {
  const S = speleothemKit(K, j), { B } = K;
  const range = j.floor_to_ceiling_search_range, height = intProvider(j.height), radius = intProvider(j.radius), maxDiff = j.max_stalagmite_stalactite_height_diff;
  const dev = j.height_deviation, thick = intProvider(j.speleothem_block_layer_thickness), density = floatProvider(j.density), wetness = floatProvider(j.wetness);
  const chanceMax = fr(j.chance_of_speleothem_at_max_distance_from_center), edgeMax = j.max_distance_from_edge_affecting_chance_of_speleothem, centerMax = j.max_distance_from_center_affecting_height_bias;
  const notEmpty = s => !S.emptyOrWater(s);
  const baseStone = B.tag('minecraft:base_stone_overworld');
  // 26.4 placement_options (defaults = 26.3 behaviour, except that the heights are cut at the first non-placeable block)
  const po = j.placement_options ?? {}, mode = po.placement_mode ?? 'floor_and_ceiling', transform = po.base_block_transformer ?? 'none';
  const canPlace = (po.allow_water_placement ?? true) ? S.emptyOrWater : s => B.isAir(s), v264 = K.v264;
  const available = (L, x, y, z, dy, want) => { let n = 0; while (n < want && canPlace(L.getBlock(x, y, z))) { n++; y += dy; } return n; };
  const WATER = B.state('minecraft:water');
  const isLava = (L, x, y, z) => B.is(L.getBlock(x, y, z), 'lava');
  const adjWater = (L, x, y, z) => { const s = L.getBlock(x, y, z); return baseStone(s) || B.isWaterFluid(s); };
  const canPool = (L, x, y, z) => {
    const s = L.getBlock(x, y, z);
    if (B.is(s, 'water') || B.base(s) === B.base(S.base) || B.base(s) === B.base(S.pointed)) return false;
    if (B.isWaterFluid(L.getBlock(x, y + 1, z))) return false;
    for (const d of HORIZONTAL) if (!adjWater(L, x + DIRS[d][0], y, z + DIRS[d][2])) return false;
    return adjWater(L, x, y - 1, z);
  };
  const replaceWithBase = (L, x, y, z, n, dy) => { for (let i = 0; i < n; i++) { if (!S.placeBase(L, x, y, z)) return; y += dy; } };
  const spHeight = (r, dx, dz, dens, maxH) => {
    if (r.nextFloat() > dens) return 0;
    const dist = Math.abs(dx) + Math.abs(dz);
    const mean = fr(clampedMapD(dist, 0.0, centerMax, maxH / 2.0, 0.0));
    const v = fr(mean + fr(fr(r.nextGaussian()) * dev));
    return Math.trunc(Math.min(Math.max(v, 0.0), maxH));
  };
  return (L, r, ox, oy, oz) => {
    if (!S.emptyOrWater(L.getBlock(ox, oy, oz))) return false;
    const h = height(r), wet = wetness(r), dens = density(r), xr = radius(r), zr = radius(r);
    for (let dx = -xr; dx <= xr; dx++) for (let dz = -zr; dz <= zr; dz++) {
      const edge = Math.min(xr - Math.abs(dx), zr - Math.abs(dz));
      const chance = clampedMapF(edge, 0, edgeMax, chanceMax, 1.0);
      placeColumn(L, r, ox + dx, oy, oz + dz, dx, dz, wet, chance, h, dens);
    }
    return true;
  };
  function placeColumn(L, r, x, y, z, dx, dz, wet, chance, clusterH, dens) {
    const col = columnScan(L, x, y, z, range, v264 ? canPlace : S.emptyOrWater, notEmpty);
    if (!col) return;
    const ceiling = mode !== 'floor_only' ? col.ceiling : null;
    let floor = mode !== 'ceiling_only' ? col.floor : null;
    // getMaxHeightForThisColumn (the scanned column's height counts unless both ends are used)
    const scanH = col.ceiling !== null && col.floor !== null ? col.ceiling - col.floor - 1 : null;
    const maxH = mode !== 'floor_and_ceiling' && scanH !== null ? Math.min(clusterH, scanH) : clusterH;
    if (ceiling === null && floor === null) return;
    const wantPool = r.nextFloat() < wet;
    if (wantPool && floor !== null && canPool(L, x, floor, z)) { L.setBlock(x, floor, z, WATER, 2); floor = floor - 1; }
    const wantTop = r.nextDouble() < chance;
    let topH = 0;
    if (ceiling !== null && wantTop && !isLava(L, x, ceiling, z)) {
      replaceWithBase(L, x, ceiling, z, thick(r), 1);
      topH = spHeight(r, dx, dz, dens, mode === 'floor_and_ceiling' && floor !== null ? Math.min(clusterH, ceiling - floor) : maxH);
    }
    const wantBot = r.nextDouble() < chance;
    let botH = 0;
    if (floor !== null && wantBot && !isLava(L, x, floor, z)) {
      replaceWithBase(L, x, floor, z, thick(r), -1);
      botH = ceiling !== null ? Math.max(0, topH + (r.nextIntBound(2 * maxDiff + 1) - maxDiff)) : spHeight(r, dx, dz, dens, maxH);
    }
    let aTop, aBot;
    if (ceiling !== null && floor !== null && ceiling - topH <= floor + botH) {
      const lowest = Math.max(ceiling - topH, floor + 1), highest = Math.min(floor + botH, ceiling - 1);
      const bottom = r.nextIntBound(highest + 1 - lowest + 1) + lowest;
      aTop = ceiling - bottom; aBot = bottom - 1 - floor;
    } else { aTop = topH; aBot = botH; }
    if (v264) {
      if (ceiling !== null) aTop = available(L, x, ceiling - 1, z, -1, aTop);
      if (floor !== null) aBot = available(L, x, floor + 1, z, 1, aBot);
    }
    const colH = ceiling !== null && floor !== null ? ceiling - floor - 1 : null;
    const merge = r.nextBoolean() && aTop > 0 && aBot > 0 && colH !== null && aTop + aBot === colH;
    if (ceiling !== null) S.grow(L, x, ceiling - 1, z, DOWN, aTop, merge, transform);
    if (floor !== null) S.grow(L, x, floor + 1, z, UP, aBot, merge, transform);
  }
};

// 26.4 large_speleothem: large_dripstone with its block in base_block
FEATURES.large_speleothem = (K, j) => FEATURES.large_dripstone(K, j);
FEATURES.large_dripstone = (K, j) => {
  const { B } = K;
  const repl = blockSetTest(B, j.replaceable_blocks), range = j.floor_to_ceiling_search_range ?? 30;
  const [rMin, rMax] = providerRange(j.column_radius);
  const scaleP = floatProvider(j.height_scale), ratio = fr(j.max_column_radius_to_cave_height_ratio);
  const topBlunt = floatProvider(j.stalactite_bluntness), botBlunt = floatProvider(j.stalagmite_bluntness), windP = floatProvider(j.wind_speed);
  const minRW = j.min_radius_for_wind, minBW = fr(j.min_bluntness_for_wind);
  const DRIP = B.state(j.base_block ? blockName(j.base_block) : 'minecraft:dripstone_block'), baseStone = B.tag('minecraft:base_stone_overworld');
  const emptyOrWater = s => B.isAir(s) || B.is(s, 'water');
  const ewl = s => emptyOrWater(s) || B.is(s, 'lava');
  const isBaseOrLava = s => B.base(s) === B.base(DRIP) || repl(s) || B.is(s, 'lava');
  const spHeight = (d, rad, scale, blunt) => {
    if (d < blunt) d = blunt;
    const rr = d / rad * 0.384;
    const h = scale * (0.75 * Math.pow(rr, 1.3333333333333333) - Math.pow(rr, 0.6666666666666666) - 0.3333333333333333 * Math.log(rr));
    return Math.max(h, 0.0) / 0.384 * rad;
  };
  const embedded = (L, x, y, z, rad) => {
    if (ewl(L.getBlock(x, y, z))) return false;
    const inc = fr(6.0 / rad);
    for (let a = 0; a < fr(Math.PI * 2); a = fr(a + inc)) {
      const dx = Math.trunc(fr(mcos(a) * rad)), dz = Math.trunc(fr(msin(a) * rad));
      if (ewl(L.getBlock(x + dx, y, z + dz))) return false;
    }
    return true;
  };
  return (L, r, ox, oy, oz) => {
    if (!emptyOrWater(L.getBlock(ox, oy, oz))) return false;
    const col = columnScan(L, ox, oy, oz, range, emptyOrWater, isBaseOrLava);
    if (!col || col.floor === null || col.ceiling === null) return false;
    const ch = col.ceiling - col.floor - 1;
    if (ch < 4) return false;
    const maxR = Math.min(Math.max(Math.trunc(ch * ratio), rMin), rMax);
    const radius = r.nextIntBound(maxR - rMin + 1) + rMin;
    const mk = (y, up, bp) => { const blunt = bp(r), scale = scaleP(r); return { x: ox, y, z: oz, up, radius, blunt, scale }; };
    const top = mk(col.ceiling - 1, false, topBlunt), bot = mk(col.floor + 1, true, botBlunt);
    let wind = null;
    if (top.radius >= minRW && top.blunt >= minBW && bot.radius >= minRW && bot.blunt >= minBW) {
      const speed = windP(r), dir = fr(r.nextFloat() * fr(Math.PI));
      wind = { oy, vx: fr(mcos(dir) * speed), vz: fr(msin(dir) * speed), max: 16 - radius };
    }
    const off = (x, y, z) => {
      if (!wind) return [x, y, z];
      const dy = wind.oy - y;
      const dx = Math.min(Math.max(Math.floor(wind.vx * dy), -wind.max), wind.max), dz = Math.min(Math.max(Math.floor(wind.vz * dy), -wind.max), wind.max);
      return [x + dx, y, z + dz];
    };
    const height0 = d => Math.trunc(spHeight(0, d.radius, d.scale, d.blunt));
    const settle = d => {
      while (d.radius > 1) {
        let y = d.y;
        const tries = Math.min(10, height0(d));
        for (let i = 0; i < tries; i++) {
          if (B.is(L.getBlock(d.x, y, d.z), 'lava')) return false;
          const [wx, wy, wz] = off(d.x, y, d.z);
          if (embedded(L, wx, wy, wz, d.radius)) { d.y = y; return true; }
          y += d.up ? -1 : 1;
        }
        d.radius = d.radius >> 1;
      }
      return false;
    };
    const place = d => {
      for (let dx = -d.radius; dx <= d.radius; dx++) for (let dz = -d.radius; dz <= d.radius; dz++) {
        const cr = fr(Math.sqrt(dx * dx + dz * dz));
        if (cr > d.radius) continue;
        let h = Math.trunc(spHeight(cr, d.radius, d.scale, d.blunt));
        if (h <= 0) continue;
        if (r.nextFloat() < 0.2) h = Math.trunc(h * fr(fr(r.nextFloat() * fr(1.0 - 0.8)) + 0.8));
        const x = d.x + dx, z = d.z + dz;
        let y = d.y, out = false;
        const maxY = d.up ? L.getHeight(0, x, z) : 2147483647;
        for (let i = 0; i < h && y < maxY; i++) {
          const [wx, wy, wz] = off(x, y, z);
          const s = L.getBlock(wx, wy, wz);
          if (ewl(s)) { out = true; L.setBlock(wx, wy, wz, DRIP, 2); }
          else if (out && baseStone(s)) break;
          y += d.up ? 1 : -1;
        }
      }
    };
    const a = settle(top), b = settle(bot);
    if (a) place(top);
    if (b) place(bot);
    return true;
  };
};
