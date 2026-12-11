// Terrain-shaping features: lakes, springs, monster rooms (dungeons), and (below) geodes, icebergs, ice spikes, blue ice,
// fossils, block blobs, underwater magma, huge mushrooms, templates.

import { intProvider, stateProvider, blockPredicate, blockSetTest, ruleTest } from './providers.js';
import { DIRS, DOWN, UP, NORTH, SOUTH, WEST, EAST, HORIZONTAL, CLOCKWISE, OPPOSITE } from './blocks.js';
import { HM } from './world.js';
import { msin, mcos } from './basic.js';
import { LOOT } from '../loot-hook.js';
import { atLeast } from '../version.js';

const fr = Math.fround;
export const FEATURES = {};

// ---------------------------------------------------------------- lake
FEATURES.lake = (K, j) => {
  const { B } = K;
  const fluidP = stateProvider(K, j.fluid), barrierP = stateProvider(K, j.barrier);
  const canPlace = blockPredicate(K, j.can_place_feature), canAirFluid = blockPredicate(K, j.can_replace_with_air_or_fluid), canBarrier = blockPredicate(K, j.can_replace_with_barrier);
  const cornerOrigin = K.legacy && !atLeast(K.version, '26.1');
  const CAVE_AIR = B.state('minecraft:cave_air');
  return (L, r, ox, oy, oz) => {
    if (oy <= L.minY + 4) return false;
    if (cornerOrigin) oy -= 4; else { ox -= 8; oy -= 4; oz -= 8; }   // (before 26.1 the lake started at its origin: no -8)
    const grid = new Uint8Array(2048);
    const spots = r.nextIntBound(4) + 4;
    for (let i = 0; i < spots; i++) {
      const xr = r.nextDouble() * 6.0 + 3.0, yr = r.nextDouble() * 4.0 + 2.0, zr = r.nextDouble() * 6.0 + 3.0;
      const xp = r.nextDouble() * (16.0 - xr - 2.0) + 1.0 + xr / 2.0, yp = r.nextDouble() * (8.0 - yr - 4.0) + 2.0 + yr / 2.0, zp = r.nextDouble() * (16.0 - zr - 2.0) + 1.0 + zr / 2.0;
      for (let xx = 1; xx < 15; xx++) for (let zz = 1; zz < 15; zz++) for (let yy = 1; yy < 7; yy++) {
        const xd = (xx - xp) / (xr / 2.0), yd = (yy - yp) / (yr / 2.0), zd = (zz - zp) / (zr / 2.0);
        if (xd * xd + yd * yd + zd * zd < 1.0) grid[(xx * 16 + zz) * 8 + yy] = 1;
      }
    }
    const g = (x, z, y) => grid[(x * 16 + z) * 8 + y] === 1;
    const edge = (xx, zz, yy) => !g(xx, zz, yy) && ((xx < 15 && g(xx + 1, zz, yy)) || (xx > 0 && g(xx - 1, zz, yy)) || (zz < 15 && g(xx, zz + 1, yy)) || (zz > 0 && g(xx, zz - 1, yy)) || (yy < 7 && g(xx, zz, yy + 1)) || (yy > 0 && g(xx, zz, yy - 1)));
    const fluid = fluidP.get(r, L, ox, oy, oz);
    for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) for (let yy = 0; yy < 8; yy++) {
      if (!edge(xx, zz, yy)) continue;
      const s = L.getBlock(ox + xx, oy + yy, oz + zz);
      if (yy >= 4 && B.liquid(s)) return false;
      if (yy < 4 && !B.solid(s) && s !== fluid) return false;
      if (!canPlace(L, ox + xx, oy + yy, oz + zz)) return false;
    }
    for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) for (let yy = 0; yy < 8; yy++) {
      if (!g(xx, zz, yy)) continue;
      const x = ox + xx, y = oy + yy, z = oz + zz;
      if (canAirFluid(L, x, y, z)) {
        const air = yy >= 4;
        L.setBlock(x, y, z, air ? CAVE_AIR : fluid, 2);
        if (air) K.markAboveForPostProcessing(L, x, y, z);
      }
    }
    const barrier = barrierP.get(r, L, ox, oy, oz);
    if (!B.isAir(barrier)) {
      for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) for (let yy = 0; yy < 8; yy++) {
        if (edge(xx, zz, yy) && (yy < 4 || r.nextIntBound(2) !== 0)) {
          const x = ox + xx, y = oy + yy, z = oz + zz;
          if (B.solid(L.getBlock(x, y, z)) && canBarrier(L, x, y, z)) { L.setBlock(x, y, z, barrier, 2); K.markAboveForPostProcessing(L, x, y, z); }
        }
      }
    }
    if (B.isWaterFluid(fluid)) {
      const ICE = B.state('minecraft:ice');
      for (let xx = 0; xx < 16; xx++) for (let zz = 0; zz < 16; zz++) {
        const x = ox + xx, y = oy + 4, z = oz + zz;
        if (K.shouldFreeze(L, L.biomeId(x, y, z), x, y, z, false) && canAirFluid(L, x, y, z)) L.setBlock(x, y, z, ICE, 2);
      }
    }
    return true;
  };
};

// ---------------------------------------------------------------- spring
FEATURES.spring_feature = (K, j) => {
  const { B } = K;
  const valid = blockSetTest(B, j.valid_blocks), below = j.requires_block_below ?? true, rocks = j.rock_count ?? 4, holes = j.hole_count ?? 1;
  const st = j.state, name = st.Name ?? st.id;
  const lava = name.includes('lava');
  const STATE = B.state(lava ? 'minecraft:lava[level=0]' : 'minecraft:water[level=0]');
  return (L, r, x, y, z) => {
    const g = (a, b, c) => L.getBlock(a, b, c);
    if (!valid(g(x, y + 1, z))) return false;
    if (below && !valid(g(x, y - 1, z))) return false;
    const cur = g(x, y, z);
    if (!B.isAir(cur) && !valid(cur)) return false;
    let rc = 0, hc = 0;
    for (const [a, b, c] of [[x - 1, y, z], [x + 1, y, z], [x, y, z - 1], [x, y, z + 1], [x, y - 1, z]]) {
      const s = g(a, b, c);
      if (valid(s)) rc++;
      if (B.isAir(s)) hc++;
    }
    if (rc === rocks && hc === holes) { L.setBlock(x, y, z, STATE, 2); return true; }
    return false;
  };
};

// ---------------------------------------------------------------- monster room (dungeon)
FEATURES.monster_room = (K) => {
  const { B } = K;
  const cannot = B.tag('minecraft:features_cannot_replace');
  const CAVE_AIR = B.state('minecraft:cave_air'), MOSSY = B.state('minecraft:mossy_cobblestone'), COBBLE = B.state('minecraft:cobblestone');
  const CHEST = B.state('minecraft:chest'), SPAWNER = B.state('minecraft:spawner');
  const safeSet = (L, x, y, z, s) => { if (!cannot(L.getBlock(x, y, z))) { L.setBlock(x, y, z, s, 2); return true; } return false; };
  const reorient = (L, x, y, z, s) => {
    let solid = -1;
    for (const d of HORIZONTAL) {
      const n = L.getBlock(x + DIRS[d][0], y, z + DIRS[d][2]);
      if (B.is(n, 'chest')) return s;
      if (B.solidRender(n)) { if (solid >= 0) { solid = -1; break; } solid = d; }
    }
    const names = ['down', 'up', 'north', 'south', 'west', 'east'];
    if (solid >= 0) return B.with(s, 'facing', names[OPPOSITE[solid]]);
    let lock = names.indexOf(B.prop(s, 'facing'));
    const sr = d => B.solidRender(L.getBlock(x + DIRS[d][0], y, z + DIRS[d][2]));
    if (sr(lock)) lock = OPPOSITE[lock];
    if (sr(lock)) lock = CLOCKWISE[lock];
    if (sr(lock)) lock = OPPOSITE[lock];
    return B.with(s, 'facing', names[lock]);
  };
  return (L, r, ox, oy, oz) => {
    const xr = r.nextIntBound(2) + 2, minX = -xr - 1, maxX = xr + 1;
    const zr = r.nextIntBound(2) + 2, minZ = -zr - 1, maxZ = zr + 1;
    let holes = 0;
    for (let dx = minX; dx <= maxX; dx++) for (let dy = -1; dy <= 4; dy++) for (let dz = minZ; dz <= maxZ; dz++) {
      const x = ox + dx, y = oy + dy, z = oz + dz;
      const solid = B.solid(L.getBlock(x, y, z));
      if (dy === -1 && !solid) return false;
      if (dy === 4 && !solid) return false;
      if ((dx === minX || dx === maxX || dz === minZ || dz === maxZ) && dy === 0 && B.isAir(L.getBlock(x, y, z)) && B.isAir(L.getBlock(x, y + 1, z))) holes++;
    }
    if (holes < 1 || holes > 5) return false;
    for (let dx = minX; dx <= maxX; dx++) for (let dy = 3; dy >= -1; dy--) for (let dz = minZ; dz <= maxZ; dz++) {
      const x = ox + dx, y = oy + dy, z = oz + dz;
      const w = L.getBlock(x, y, z);
      if (dx === minX || dy === -1 || dz === minZ || dx === maxX || dy === 4 || dz === maxZ) {
        if (y >= L.minY && !B.solid(L.getBlock(x, y - 1, z))) L.setBlock(x, y, z, CAVE_AIR, 2);
        else if (B.solid(w) && !B.is(w, 'chest')) {
          if (dy === -1 && r.nextIntBound(4) !== 0) safeSet(L, x, y, z, MOSSY); else safeSet(L, x, y, z, COBBLE);
        }
      } else if (!B.is(w, 'chest') && !B.is(w, 'spawner')) safeSet(L, x, y, z, CAVE_AIR);
    }
    for (let cc = 0; cc < 2; cc++) for (let i = 0; i < 3; i++) {
      const x = ox + r.nextIntBound(xr * 2 + 1) - xr, y = oy, z = oz + r.nextIntBound(zr * 2 + 1) - zr;
      if (!B.isAir(L.getBlock(x, y, z))) continue;
      let walls = 0;
      for (const d of HORIZONTAL) if (B.solid(L.getBlock(x + DIRS[d][0], y, z + DIRS[d][2]))) walls++;
      if (walls === 1) {
        if (safeSet(L, x, y, z, reorient(L, x, y, z, CHEST))) { const seed = r.nextLong(); if (LOOT.on) LOOT.on({ kind: 'dungeon', x, y, z, seed, table: 'minecraft:chests/simple_dungeon' }); }   // loot table seed (reported only)
        else if (B.hasBlockEntity(L.getBlock(x, y, z))) r.nextLong();
        break;
      }
    }
    safeSet(L, ox, oy, oz, SPAWNER);
    return true;
  };
};


// ---------------------------------------------------------------- coral claw / tree (warm ocean)
const CW = { 2: 5, 5: 3, 3: 4, 4: 2 }, CCW = { 2: 4, 4: 3, 3: 5, 5: 2 };
const shuffle = (a, r) => { for (let i = a.length; i > 1; i--) { const s = r.nextIntBound(i); const t = a[i - 1]; a[i - 1] = a[s]; a[s] = t; } return a; };
FEATURES.coral_claw = (K, j) => {
  const f = K.compilePlaced(j.feature);
  return (L, r, ox, oy, oz) => {
    if (!f.place(L, r, ox, oy, oz)) return false;
    const claw = HORIZONTAL[r.nextIntBound(4)];
    const n = r.nextIntBound(2) + 2;
    const dirs = shuffle([claw, CW[claw], CCW[claw]], r);
    for (const bd of dirs.slice(0, n)) {
      let x = ox, y = oy, z = oz;
      const side = r.nextIntBound(2) + 1;
      x += DIRS[bd][0]; z += DIRS[bd][2];
      let seg, inway;
      if (bd === claw) { seg = claw; inway = r.nextIntBound(3) + 2; }
      else { y++; seg = [bd, UP][r.nextIntBound(2)]; inway = r.nextIntBound(3) + 3; }
      for (let i = 0; i < side && f.place(L, r, x, y, z); i++) { x += DIRS[seg][0]; y += DIRS[seg][1]; z += DIRS[seg][2]; }
      x -= DIRS[seg][0]; y -= DIRS[seg][1]; z -= DIRS[seg][2];
      y++;
      for (let i = 0; i < inway; i++) {
        x += DIRS[claw][0]; z += DIRS[claw][2];
        if (!f.place(L, r, x, y, z)) break;
        if (r.nextFloat() < 0.25) y++;
      }
    }
    return true;
  };
};
FEATURES.coral_tree = (K, j) => {
  const f = K.compilePlaced(j.feature);
  return (L, r, ox, oy, oz) => {
    let y = oy;
    const th = r.nextIntBound(3) + 1;
    for (let i = 0; i < th; i++) { if (!f.place(L, r, ox, y, oz)) return true; y++; }
    const ty = y;
    const nb = r.nextIntBound(3) + 2;
    const dirs = shuffle([...HORIZONTAL], r);
    for (const bd of dirs.slice(0, nb)) {
      let x = ox + DIRS[bd][0], yy = ty, z = oz + DIRS[bd][2];
      const bh = r.nextIntBound(5) + 2;
      let seg = 0;
      for (let jj = 0; jj < bh && f.place(L, r, x, yy, z); jj++) {
        seg++; yy++;
        if (jj === 0 || (seg >= 2 && r.nextFloat() < 0.25)) { x += DIRS[bd][0]; z += DIRS[bd][2]; seg = 0; }
      }
    }
    return true;
  };
};
