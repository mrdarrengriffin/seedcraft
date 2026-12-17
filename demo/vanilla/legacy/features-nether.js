// The Nether's feature types of the 1.18 – 26.2 world generator that 26.3 replaced with data: glowstone blobs, basalt pillars and
// columns, weeping and twisting vines, nether forest vegetation. Registered into LEGACY_FEATURES (legacy/features.js).

import { DIRS } from '../features/blocks.js';
import { intProvider, stateProvider } from '../features/providers.js';

const fr = Math.fround;
const nextInt = (r, a, b) => (a >= b ? a : r.nextIntBound(b - a + 1) + a);   // Mth.nextInt(random, min, max)

export function addNetherFeatures(F) {
  // GlowstoneFeature
  F.glowstone_blob = K => {
    const B = K.B, GLOW = B.state('minecraft:glowstone');
    return (L, r, ox, oy, oz) => {
      if (!B.isAir(L.getBlock(ox, oy, oz))) return false;
      const a = L.getBlock(ox, oy + 1, oz);
      if (!B.is(a, 'netherrack') && !B.is(a, 'basalt') && !B.is(a, 'blackstone')) return false;
      L.setBlock(ox, oy, oz, GLOW, 2);
      for (let i = 0; i < 1500; i++) {
        const x = ox + r.nextIntBound(8) - r.nextIntBound(8), y = oy - r.nextIntBound(12), z = oz + r.nextIntBound(8) - r.nextIntBound(8);
        if (!B.isAir(L.getBlock(x, y, z))) continue;
        let n = 0;
        for (let d = 0; d < 6; d++) { if (B.is(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]), 'glowstone')) n++; if (n > 1) break; }
        if (n === 1) L.setBlock(x, y, z, GLOW, 2);
      }
      return true;
    };
  };

  // NetherForestVegetationFeature (state_provider, spread_width, spread_height)
  F.nether_forest_vegetation = (K, j) => {
    const B = K.B, provider = stateProvider(K, j.state_provider), w = j.spread_width, h = j.spread_height, nylium = B.tag('minecraft:nylium');
    return (L, r, ox, oy, oz) => {
      if (!nylium(L.getBlock(ox, oy - 1, oz))) return false;
      if (!(oy >= L.minY + 1 && oy + 1 <= L.maxY - 1)) return false;
      let placed = 0;
      for (let i = 0; i < w * w; i++) {
        const x = ox + r.nextIntBound(w) - r.nextIntBound(w), y = oy + r.nextIntBound(h) - r.nextIntBound(h), z = oz + r.nextIntBound(w) - r.nextIntBound(w);
        const s = provider.get(r, L, x, y, z);
        if (B.isAir(L.getBlock(x, y, z)) && y > L.minY && K.canSurvive(L, s, x, y, z)) { L.setBlock(x, y, z, s, 2); placed++; }
      }
      return placed > 0;
    };
  };

  // BasaltPillarFeature
  F.basalt_pillar = K => {
    const B = K.B, BASALT = B.state('minecraft:basalt'), air = (L, x, y, z) => B.isAir(L.getBlock(x, y, z));
    return (L, r, ox, oy, oz) => {
      if (!air(L, ox, oy, oz) || air(L, ox, oy + 1, oz)) return false;
      const hang = (x, y, z) => { if (r.nextIntBound(10) !== 0) { L.setBlock(x, y, z, BASALT, 2); return true; } return false; };
      let n = true, s = true, w = true, e = true, y = oy;
      while (air(L, ox, y, oz)) {
        if (L.isOutsideBuildHeight(y)) return true;
        L.setBlock(ox, y, oz, BASALT, 2);
        n = n && hang(ox, y, oz - 1); s = s && hang(ox, y, oz + 1); w = w && hang(ox - 1, y, oz); e = e && hang(ox + 1, y, oz);
        y--;
      }
      y++;
      for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (r.nextBoolean()) L.setBlock(ox + dx, y, oz + dz, BASALT, 2);
      y--;
      for (let dx = -3; dx < 4; dx++) for (let dz = -3; dz < 4; dz++) {
        if (r.nextIntBound(10) < 10 - Math.abs(dx) * Math.abs(dz)) {
          const bx = ox + dx, bz = oz + dz;
          let by = y, drop = 3;
          while (air(L, bx, by - 1, bz)) { by--; if (--drop <= 0) break; }
          if (!air(L, bx, by - 1, bz)) L.setBlock(bx, by, bz, BASALT, 2);
        }
      }
      return true;
    };
  };

  // WeepingVinesFeature
  F.weeping_vines = K => {
    const B = K.B, WART = B.state('minecraft:nether_wart_block'), VINES = B.state('minecraft:weeping_vines'), PLANT = B.state('minecraft:weeping_vines_plant');
    const air = (L, x, y, z) => B.isAir(L.getBlock(x, y, z)), roof = s => B.is(s, 'netherrack') || B.is(s, 'nether_wart_block');
    return (L, r, ox, oy, oz) => {
      if (!air(L, ox, oy, oz) || !roof(L.getBlock(ox, oy + 1, oz))) return false;
      L.setBlock(ox, oy, oz, WART, 2);
      for (let i = 0; i < 200; i++) {
        const x = ox + r.nextIntBound(6) - r.nextIntBound(6), y = oy + r.nextIntBound(2) - r.nextIntBound(5), z = oz + r.nextIntBound(6) - r.nextIntBound(6);
        if (!air(L, x, y, z)) continue;
        let n = 0;
        for (let d = 0; d < 6; d++) { if (roof(L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]))) n++; if (n > 1) break; }
        if (n === 1) L.setBlock(x, y, z, WART, 2);
      }
      for (let i = 0; i < 100; i++) {
        const x = ox + r.nextIntBound(8) - r.nextIntBound(8), z0 = r.nextIntBound(2) - r.nextIntBound(7), z = oz + r.nextIntBound(8) - r.nextIntBound(8);
        let y = oy + z0;
        if (!air(L, x, y, z) || !roof(L.getBlock(x, y + 1, z))) continue;
        let h = nextInt(r, 1, 8);
        if (r.nextIntBound(6) === 0) h *= 2;
        if (r.nextIntBound(5) === 0) h = 1;
        for (let k = 0; k <= h; k++) {
          if (air(L, x, y, z)) {
            if (k === h || !air(L, x, y - 1, z)) { L.setBlock(x, y, z, B.with(VINES, 'age', String(nextInt(r, 17, 25))), 2); break; }
            L.setBlock(x, y, z, PLANT, 2);
          }
          y--;
        }
      }
      return true;
    };
  };

  // TwistingVinesFeature (spread_width, spread_height, max_height)
  F.twisting_vines = (K, j) => {
    const B = K.B, VINES = B.state('minecraft:twisting_vines'), PLANT = B.state('minecraft:twisting_vines_plant');
    const w = j.spread_width, sh = j.spread_height, mh = j.max_height;
    const air = (L, x, y, z) => B.isAir(L.getBlock(x, y, z));
    const invalid = (L, x, y, z) => { if (!air(L, x, y, z)) return true; const b = L.getBlock(x, y - 1, z); return !B.is(b, 'netherrack') && !B.is(b, 'warped_nylium') && !B.is(b, 'warped_wart_block'); };
    return (L, r, ox, oy, oz) => {
      if (invalid(L, ox, oy, oz)) return false;
      for (let i = 0; i < w * w; i++) {
        const x = ox + nextInt(r, -w, w); let y = oy + nextInt(r, -sh, sh); const z = oz + nextInt(r, -w, w);
        let ok = true;
        do { y--; if (L.isOutsideBuildHeight(y)) { ok = false; break; } } while (air(L, x, y, z));
        if (!ok) continue;
        y++;
        if (invalid(L, x, y, z)) continue;
        let h = nextInt(r, 1, mh);
        if (r.nextIntBound(6) === 0) h *= 2;
        if (r.nextIntBound(5) === 0) h = 1;
        for (let k = 1; k <= h; k++) {
          if (air(L, x, y, z)) {
            if (k === h || !air(L, x, y + 1, z)) { L.setBlock(x, y, z, B.with(VINES, 'age', String(nextInt(r, 17, 25))), 2); break; }
            L.setBlock(x, y, z, PLANT, 2);
          }
          y++;
        }
      }
      return true;
    };
  };

  // BasaltColumnsFeature (height, reach); the lava "sea" is the generator's sea level
  F.basalt_columns = (K, j) => {
    const B = K.B, BASALT = B.state('minecraft:basalt'), height = intProvider(j.height), reachP = intProvider(j.reach);
    const CANNOT = ['lava', 'bedrock', 'magma_block', 'soul_sand', 'nether_bricks', 'nether_brick_fence', 'nether_brick_stairs', 'nether_wart', 'chest', 'spawner'];
    const cannot = s => CANNOT.some(n => B.is(s, n));
    return (L, r, ox, oy, oz) => {
      const sea = K.seaLevel;
      const airOrLava = (x, y, z) => { const s = L.getBlock(x, y, z); return B.isAir(s) || (B.is(s, 'lava') && y <= sea); };
      const canPlaceAt = (x, y, z) => { if (!airOrLava(x, y, z)) return false; const b = L.getBlock(x, y - 1, z); return !B.isAir(b) && !cannot(b); };
      if (!canPlaceAt(ox, oy, oz)) return false;
      const colH = height(r), clustered = r.nextFloat() < fr(0.9), reach = Math.min(colH, clustered ? 5 : 8), count = clustered ? 50 : 15;
      let placed = false;
      for (let i = 0; i < count; i++) {   // BlockPos.randomBetweenClosed: x, then z (one y: no draw)
        const px = nextInt(r, ox - reach, ox + reach), pz = nextInt(r, oz - reach, oz + reach);
        const left = colH - (Math.abs(px - ox) + Math.abs(pz - oz));
        if (left < 0) continue;
        const rr = reachP(r);
        for (let z = pz - rr; z <= pz + rr; z++) for (let x = px - rr; x <= px + rr; x++) {   // BlockPos.betweenClosed: x innermost
          const step = Math.abs(x - px) + Math.abs(z - pz);
          let cy = null, y = oy, limit = step;
          if (airOrLava(x, y, z)) { while (y > L.minY + 1 && limit > 0) { limit--; if (canPlaceAt(x, y, z)) { cy = y; break; } y--; } }
          else { while (y <= L.maxY - 1 && limit > 0) { limit--; const s = L.getBlock(x, y, z); if (cannot(s)) break; if (B.isAir(s)) { cy = y; break; } y++; } }
          if (cy === null) continue;
          let c = cy;
          for (let by = left - (step >> 1); by >= 0; by--) {
            if (airOrLava(x, c, z)) { L.setBlock(x, c, z, BASALT, 3); c++; placed = true; }
            else { if (!B.is(L.getBlock(x, c, z), 'basalt')) break; c++; }
          }
        }
      }
      return placed;
    };
  };
}
