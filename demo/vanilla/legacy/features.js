// Feature types of the 1.18 – 26.2 world generator that 26.3 replaced with data (coral, kelp, seagrass, sea pickles, the desert
// well, …): their code, for features/index.js to use when the data is older (K.legacy). Same calling convention as the
// feature modules: FEATURES[type](K, json) → (L, random, x, y, z) → boolean.

import { DIRS, UP, HORIZONTAL, CLOCKWISE, COUNTER_CLOCKWISE } from '../features/blocks.js';
import { HM } from '../features/world.js';
import { intProvider } from '../features/providers.js';
import { addNetherFeatures } from './features-nether.js';

const fr = Math.fround;
export const LEGACY_FEATURES = {};
addNetherFeatures(LEGACY_FEATURES);
const shuffle = (a, r) => { for (let i = a.length; i > 1; i--) { const s = r.nextIntBound(i), t = a[i - 1]; a[i - 1] = a[s]; a[s] = t; } return a; };

// ---- CoralFeature: a random block of #coral_blocks, placed by the shape below
function coral(place) {
  return K => {
    const B = K.B, WATER = B.state('minecraft:water'), PICKLE = B.state('minecraft:sea_pickle');
    const list = t => [...B.tagSet(t)].map(n => B.state(n));
    const blocks = list('minecraft:coral_blocks'), corals = list('minecraft:corals'), walls = list('minecraft:wall_corals');
    const isCoral = B.tag('minecraft:corals');
    const isWater = s => B.is(s, 'water');
    // CoralFeature.placeCoralBlock
    const block = (L, r, x, y, z, s) => {
      const t = L.getBlock(x, y, z);
      if (!((isWater(t) || isCoral(t)) && isWater(L.getBlock(x, y + 1, z)))) return false;
      L.setBlock(x, y, z, s, 3);
      if (r.nextFloat() < fr(0.25)) L.setBlock(x, y + 1, z, corals[r.nextIntBound(corals.length)], 2);
      else if (r.nextFloat() < fr(0.05)) L.setBlock(x, y + 1, z, B.with(PICKLE, 'pickles', String(r.nextIntBound(4) + 1)), 2);
      for (const d of HORIZONTAL) {
        if (r.nextFloat() < fr(0.2)) {
          const nx = x + DIRS[d][0], nz = z + DIRS[d][2];
          if (isWater(L.getBlock(nx, y, nz))) {
            let w = walls[r.nextIntBound(walls.length)];
            if (B.hasProp(w, 'facing')) w = B.with(w, 'facing', ['down', 'up', 'north', 'south', 'west', 'east'][d]);
            L.setBlock(nx, y, nz, w, 2);
          }
        }
      }
      return true;
    };
    void WATER;
    return (L, r, x, y, z) => place(L, r, x, y, z, blocks[r.nextIntBound(blocks.length)], block);
  };
}
LEGACY_FEATURES.coral_tree = coral((L, r, ox, oy, oz, s, block) => {
  let y = oy;
  const th = r.nextIntBound(3) + 1;
  for (let i = 0; i < th; i++) { if (!block(L, r, ox, y, oz, s)) return true; y++; }
  const ty = y, nb = r.nextIntBound(3) + 2, dirs = shuffle([...HORIZONTAL], r);
  for (const bd of dirs.slice(0, nb)) {
    let x = ox + DIRS[bd][0], yy = ty, z = oz + DIRS[bd][2], seg = 0;
    const bh = r.nextIntBound(5) + 2;
    for (let j = 0; j < bh && block(L, r, x, yy, z, s); j++) {
      seg++; yy++;
      if (j === 0 || (seg >= 2 && r.nextFloat() < fr(0.25))) { x += DIRS[bd][0]; z += DIRS[bd][2]; seg = 0; }
    }
  }
  return true;
});
LEGACY_FEATURES.coral_claw = coral((L, r, ox, oy, oz, s, block) => {
  if (!block(L, r, ox, oy, oz, s)) return false;
  const claw = HORIZONTAL[r.nextIntBound(4)], n = r.nextIntBound(2) + 2;
  const dirs = shuffle([claw, CLOCKWISE[claw], COUNTER_CLOCKWISE[claw]], r);
  for (const bd of dirs.slice(0, n)) {
    let x = ox + DIRS[bd][0], y = oy, z = oz + DIRS[bd][2], seg, inway;
    const side = r.nextIntBound(2) + 1;
    if (bd === claw) { seg = claw; inway = r.nextIntBound(3) + 2; }
    else { y++; seg = [bd, UP][r.nextIntBound(2)]; inway = r.nextIntBound(3) + 3; }
    for (let i = 0; i < side && block(L, r, x, y, z, s); i++) { x += DIRS[seg][0]; y += DIRS[seg][1]; z += DIRS[seg][2]; }
    x -= DIRS[seg][0]; y -= DIRS[seg][1]; z -= DIRS[seg][2];
    y++;
    for (let i = 0; i < inway; i++) {
      x += DIRS[claw][0]; z += DIRS[claw][2];
      if (!block(L, r, x, y, z, s)) break;
      if (r.nextFloat() < fr(0.25)) y++;
    }
  }
  return true;
});
LEGACY_FEATURES.coral_mushroom = coral((L, r, ox, oy, oz, s, block) => {
  const h = r.nextIntBound(3) + 3, w = r.nextIntBound(3) + 3, l = r.nextIntBound(3) + 3, sink = r.nextIntBound(3) + 1;
  for (let x = 0; x <= w; x++) for (let y = 0; y <= h; y++) for (let z = 0; z <= l; z++) {
    const edgeXY = (x === 0 || x === w) && (y === 0 || y === h), edgeZY = (z === 0 || z === l) && (y === 0 || y === h), edgeXZ = (x === 0 || x === w) && (z === 0 || z === l);
    const shell = x === 0 || x === w || y === 0 || y === h || z === 0 || z === l;
    if (!edgeXY && !edgeZY && !edgeXZ && shell && !(r.nextFloat() < fr(0.1))) block(L, r, ox + x, oy + y - sink, oz + z, s);
  }
  return true;
});

// ---- RandomPatchFeature (random_patch, flower, no_bonemeal_flower before 26.1): `tries` times its placed feature at an offset
// of nextInt(xz + 1) - nextInt(xz + 1) (x, then y with y_spread, then z)
LEGACY_FEATURES.random_patch = (K, j) => {
  const f = K.compilePlaced(j.feature), tries = j.tries ?? 128, xz = (j.xz_spread ?? 7) + 1, y = (j.y_spread ?? 3) + 1;
  return (L, r, ox, oy, oz) => {
    let placed = 0;
    for (let i = 0; i < tries; i++) {
      const dx = r.nextIntBound(xz) - r.nextIntBound(xz), dy = r.nextIntBound(y) - r.nextIntBound(y), dz = r.nextIntBound(xz) - r.nextIntBound(xz);
      if (f.place(L, r, ox + dx, oy + dy, oz + dz, false)) placed++;
    }
    return placed > 0;
  };
};
LEGACY_FEATURES.flower = LEGACY_FEATURES.random_patch;
LEGACY_FEATURES.no_bonemeal_flower = LEGACY_FEATURES.random_patch;

// ---- KelpFeature
LEGACY_FEATURES.kelp = K => {
  const B = K.B, KELP = B.state('minecraft:kelp'), PLANT = B.state('minecraft:kelp_plant');
  const water = (L, x, y, z) => B.is(L.getBlock(x, y, z), 'water');
  const top = r => B.with(KELP, 'age', String(r.nextIntBound(4) + 20));
  return (L, r, ox, oy, oz) => {
    let placed = 0, y = L.getHeight(HM.OCEAN_FLOOR, ox, oz);
    if (!water(L, ox, y, oz)) return false;
    const height = 1 + r.nextIntBound(10);
    for (let h = 0; h <= height; h++) {
      if (water(L, ox, y, oz) && water(L, ox, y + 1, oz) && K.canSurvive(L, PLANT, ox, y, oz)) {
        if (h === height) { L.setBlock(ox, y, oz, top(r), 2); placed++; } else L.setBlock(ox, y, oz, PLANT, 2);
      } else if (h > 0) {
        if (K.canSurvive(L, KELP, ox, y - 1, oz) && !B.is(L.getBlock(ox, y - 2, oz), 'kelp')) { L.setBlock(ox, y - 1, oz, top(r), 2); placed++; }
        break;
      }
      y++;
    }
    return placed > 0;
  };
};

// ---- SeagrassFeature (probability: tall seagrass)
LEGACY_FEATURES.seagrass = (K, j) => {
  const B = K.B, TALL = B.state('minecraft:tall_seagrass'), SHORT = B.state('minecraft:seagrass'), p = j.probability;
  const TALL_LOWER = B.with(TALL, 'half', 'lower'), TALL_UPPER = B.with(TALL, 'half', 'upper');
  return (L, r, ox, oy, oz) => {
    const x = ox + r.nextIntBound(8) - r.nextIntBound(8), z = oz + r.nextIntBound(8) - r.nextIntBound(8);
    const y = L.getHeight(HM.OCEAN_FLOOR, x, z);
    if (!B.is(L.getBlock(x, y, z), 'water')) return false;
    const tall = r.nextDouble() < p, s = tall ? TALL_LOWER : SHORT;
    if (!K.canSurvive(L, s, x, y, z)) return false;
    if (tall) { if (B.is(L.getBlock(x, y + 1, z), 'water')) { L.setBlock(x, y, z, s, 2); L.setBlock(x, y + 1, z, TALL_UPPER, 2); } }
    else L.setBlock(x, y, z, s, 2);
    return true;
  };
};

// ---- SeaPickleFeature (count)
LEGACY_FEATURES.sea_pickle = (K, j) => {
  const B = K.B, PICKLE = B.state('minecraft:sea_pickle'), count = intProvider(j.count);
  return (L, r, ox, oy, oz) => {
    let placed = 0;
    const n = count(r);
    for (let i = 0; i < n; i++) {
      const x = ox + r.nextIntBound(8) - r.nextIntBound(8), z = oz + r.nextIntBound(8) - r.nextIntBound(8);
      const y = L.getHeight(HM.OCEAN_FLOOR, x, z);
      const s = B.with(PICKLE, 'pickles', String(r.nextIntBound(4) + 1));
      if (B.is(L.getBlock(x, y, z), 'water') && K.canSurvive(L, s, x, y, z)) { L.setBlock(x, y, z, s, 2); placed++; }
    }
    return placed > 0;
  };
};

// ---- DesertWellFeature
LEGACY_FEATURES.desert_well = K => {
  const B = K.B, SAND = B.state('minecraft:sand'), SLAB = B.state('minecraft:sandstone_slab'), STONE = B.state('minecraft:sandstone'),
    WATER = B.state('minecraft:water'), SUS = B.state('minecraft:suspicious_sand');
  const empty = (L, x, y, z) => B.isAir(L.getBlock(x, y, z));
  return (L, r, ox, oy, oz) => {
    let y = oy + 1;
    while (empty(L, ox, y, oz) && y > L.minY + 2) y--;
    if (!B.is(L.getBlock(ox, y, oz), 'sand')) return false;
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if (empty(L, ox + dx, y - 1, oz + dz) && empty(L, ox + dx, y - 2, oz + dz)) return false;
    const set = (dx, dy, dz, s, f = 2) => L.setBlock(ox + dx, y + dy, oz + dz, s, f);
    for (let dy = -2; dy <= 0; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) set(dx, dy, dz, STONE);
    set(0, 0, 0, WATER);
    for (const d of HORIZONTAL) set(DIRS[d][0], 0, DIRS[d][2], WATER);
    set(0, -1, 0, SAND);
    for (const d of HORIZONTAL) set(DIRS[d][0], -1, DIRS[d][2], SAND);
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if (dx === -2 || dx === 2 || dz === -2 || dz === 2) set(dx, 1, dz, STONE);
    set(2, 1, 0, SLAB); set(-2, 1, 0, SLAB); set(0, 1, 2, SLAB); set(0, 1, -2, SLAB);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) set(dx, 4, dz, dx === 0 && dz === 0 ? STONE : SLAB);
    for (let dy = 1; dy <= 3; dy++) { set(-1, dy, -1, STONE); set(-1, dy, 1, STONE); set(1, dy, -1, STONE); set(1, dy, 1, STONE); }
    const water = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]];   // origin, east, south, west, north
    const a = water[r.nextIntBound(5)]; set(a[0], -1, a[1], SUS, 3);
    const b = water[r.nextIntBound(5)]; set(b[0], -2, b[1], SUS, 3);
    return true;
  };
};
