// End feature types (26.3): end_spike (the ten obsidian pillars, sizes shuffled from the world seed), end_platform,
// end_gateway, chorus_plant (ChorusFlowerBlock.generatePlant), end_island. Each factory: (K, json) → place(L, r, x, y, z).

import { Legacy } from '../random.js';
import { DIRS, HORIZONTAL, OPPOSITE, DOWN, UP, NORTH, SOUTH, WEST, EAST } from './blocks.js';

export const FEATURES = {};

// EndSpikeFeature.getSpikesForLevel: key = new SingleThreadedRandomSource(seed).nextLong() & 65535; sizes = 0..9 shuffled
// (Util.toShuffledList) with a random seeded by the key; spike i at angle 2(-π + iπ/10), 42 blocks out.
export function endSpikes(worldSeed) {
  const key = BigInt.asUintN(16, Legacy.fromSeed(BigInt.asIntN(64, BigInt(worldSeed))).nextLong());
  const r = Legacy.fromSeed(key);
  const sizes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = sizes.length; i > 1; i--) { const j = r.nextIntBound(i); const t = sizes[i - 1]; sizes[i - 1] = sizes[j]; sizes[j] = t; }
  const out = [];
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(42.0 * Math.cos(2.0 * (-Math.PI + (Math.PI / 10) * i)));
    const z = Math.floor(42.0 * Math.sin(2.0 * (-Math.PI + (Math.PI / 10) * i)));
    const size = sizes[i];
    out.push({ x, z, radius: 2 + Math.trunc(size / 3), height: 76 + size * 3, guarded: size === 1 || size === 2 });
  }
  return out;
}

FEATURES.end_spike = (K, j) => {
  const { B } = K;
  const fixed = (j.spikes ?? []).map(s => ({ x: s.centerX ?? 0, z: s.centerZ ?? 0, radius: s.radius ?? 0, height: s.height ?? 0, guarded: !!s.guarded }));
  const spikes = fixed.length ? fixed : endSpikes(K.worldSeed);
  const OBSIDIAN = B.state('minecraft:obsidian'), AIR = B.state('minecraft:air'), BEDROCK = B.state('minecraft:bedrock');
  const FIRE = B.state('minecraft:fire'), BARS = B.state('minecraft:iron_bars');
  const bars = (n, s, w, e) => B.with(B.with(B.with(B.with(BARS, 'north', n ? 'true' : 'false'), 'south', s ? 'true' : 'false'), 'west', w ? 'true' : 'false'), 'east', e ? 'true' : 'false');
  function placeSpike(L, r, s) {
    const rad = s.radius;
    // BlockPos.betweenClosed: x fastest, then y, then z
    for (let z = s.z - rad; z <= s.z + rad; z++) for (let y = L.minY; y <= s.height + 10; y++) for (let x = s.x - rad; x <= s.x + rad; x++) {
      const dx = x - s.x, dz = z - s.z;
      if (dx * dx + dz * dz <= rad * rad + 1 && y < s.height) L.setBlock(x, y, z, OBSIDIAN, 3);
      else if (y > 65) L.setBlock(x, y, z, AIR, 3);
    }
    if (s.guarded) {
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 0; dy <= 3; dy++) {
        const xs = Math.abs(dx) === 2, zs = Math.abs(dz) === 2, top = dy === 3;
        if (!(xs || zs || top)) continue;
        const xe = dx === -2 || dx === 2 || top, ze = dz === -2 || dz === 2 || top;
        L.setBlock(s.x + dx, s.height + dy, s.z + dz, bars(xe && dz !== -2, xe && dz !== 2, ze && dx !== -2, ze && dx !== 2), 3);
      }
    }
    r.nextFloat();   // the end crystal's yaw
    L.setBlock(s.x, s.height, s.z, BEDROCK, 3);
    L.setBlock(s.x, s.height + 1, s.z, FIRE, 3);   // FireBlock.getState over bedrock (sturdy top): default fire
  }
  return (L, r, ox, oy, oz) => {
    for (const s of spikes) if ((s.x >> 4) === (ox >> 4) && (s.z >> 4) === (oz >> 4)) placeSpike(L, r, s);
    return true;
  };
};

FEATURES.end_platform = (K) => {
  const { B } = K;
  const OBSIDIAN = B.state('minecraft:obsidian'), AIR = B.state('minecraft:air');
  return (L, r, ox, oy, oz) => {
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy < 3; dy++) {
      const want = dy === -1 ? OBSIDIAN : AIR, x = ox + dx, y = oy + dy, z = oz + dz;
      if (B.base(L.getBlock(x, y, z)) !== B.base(want)) L.setBlock(x, y, z, want, 3);
    }
    return true;
  };
};

FEATURES.end_gateway = (K) => {
  const { B } = K;
  const GATEWAY = B.state('minecraft:end_gateway'), AIR = B.state('minecraft:air'), BEDROCK = B.state('minecraft:bedrock');
  return (L, r, ox, oy, oz) => {
    for (let z = oz - 1; z <= oz + 1; z++) for (let y = oy - 2; y <= oy + 2; y++) for (let x = ox - 1; x <= ox + 1; x++) {
      const sx = x === ox, sy = y === oy, sz = z === oz, end = Math.abs(y - oy) === 2;
      let s;
      if (sx && sy && sz) s = GATEWAY;
      else if (sy) s = AIR;
      else if (end && sx && sz) s = BEDROCK;
      else if ((sx || sz) && !end) s = BEDROCK;
      else s = AIR;
      L.setBlock(x, y, z, s, 3);
    }
    return true;
  };
};

FEATURES.end_island = (K) => {
  const { B } = K;
  const END_STONE = B.state('minecraft:end_stone'), fr = Math.fround;
  return (L, r, ox, oy, oz) => {
    let size = fr(r.nextIntBound(3) + 4.0);
    for (let y = 0; size > 0.5; y--) {
      const lim = fr(fr(size + 1.0) * fr(size + 1.0));
      for (let x = Math.floor(-size); x <= Math.ceil(size); x++) for (let z = Math.floor(-size); z <= Math.ceil(size); z++) {
        if (x * x + z * z <= lim) L.setBlock(ox + x, oy + y, oz + z, END_STONE, 3);
      }
      size = fr(size - fr(r.nextIntBound(2) + 0.5));
    }
    return true;
  };
};

// ChorusPlantFeature → ChorusFlowerBlock.generatePlant(level, origin, random, 8)
FEATURES.chorus_plant = (K) => {
  const { B } = K;
  const PLANT = B.state('minecraft:chorus_plant'), FLOWER5 = B.with(B.state('minecraft:chorus_flower'), 'age', 5);
  const plantBase = B.base(PLANT), flowerBase = B.base(FLOWER5), supports = B.tag('minecraft:supports_chorus_plant');
  const isEmpty = (L, x, y, z) => B.isAir(L.getBlock(x, y, z));
  const conn = id => { const b = B.base(id); return b === plantBase || b === flowerBase; };
  const PROPS = ['down', 'up', 'north', 'south', 'west', 'east'];
  function withConnections(L, x, y, z) {   // ChorusPlantBlock.getStateWithConnections
    let s = PLANT;
    for (let d = 0; d < 6; d++) {
      const n = L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]);
      const v = conn(n) || (d === DOWN && supports(n));
      s = B.with(s, PROPS[d], v ? 'true' : 'false');
    }
    return s;
  }
  const allNeighborsEmpty = (L, x, y, z, ignore) => {
    for (const d of HORIZONTAL) if (d !== ignore && !isEmpty(L, x + DIRS[d][0], y, z + DIRS[d][2])) return false;
    return true;
  };
  const setPlant = (L, x, y, z) => L.setBlock(x, y, z, withConnections(L, x, y, z), 2);
  function grow(L, r, cx, cy, cz, sx, sz, spread, depth) {
    let height = r.nextIntBound(4) + 1;
    if (depth === 0) height++;
    for (let i = 0; i < height; i++) {
      const ty = cy + i + 1;
      if (!allNeighborsEmpty(L, cx, ty, cz, -1)) return;
      setPlant(L, cx, ty, cz);
      setPlant(L, cx, ty - 1, cz);
    }
    let placed = false;
    if (depth < 4) {
      let stems = r.nextIntBound(4);
      if (depth === 0) stems++;
      for (let i = 0; i < stems; i++) {
        const d = HORIZONTAL[r.nextIntBound(4)];
        const tx = cx + DIRS[d][0], ty = cy + height, tz = cz + DIRS[d][2];
        if (Math.abs(tx - sx) < spread && Math.abs(tz - sz) < spread && isEmpty(L, tx, ty, tz) && isEmpty(L, tx, ty - 1, tz) && allNeighborsEmpty(L, tx, ty, tz, OPPOSITE[d])) {
          placed = true;
          setPlant(L, tx, ty, tz);
          setPlant(L, tx - DIRS[d][0], ty, tz - DIRS[d][2]);
          grow(L, r, tx, ty, tz, sx, sz, spread, depth + 1);
        }
      }
    }
    if (!placed) L.setBlock(cx, cy + height, cz, FLOWER5, 2);
  }
  return (L, r, x, y, z) => {
    if (!isEmpty(L, x, y, z) || !supports(L.getBlock(x, y - 1, z))) return false;
    setPlant(L, x, y, z);
    grow(L, r, x, y, z, x, z, 8, 0);
    return true;
  };
};
export { NORTH, SOUTH, WEST, EAST, UP };
