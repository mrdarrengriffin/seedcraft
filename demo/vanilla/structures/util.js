// Shared structure-generation primitives (26.3): bounding boxes, directions, rotations/mirrors, worldgen random seeding.
import { Legacy, getSeed } from '../random.js';

// ---------------------------------------------------------------- BoundingBox (inclusive integer box, mutable like the game's)
export class BB {
  constructor(x0, y0, z0, x1, y1, z1) {
    this.minX = x0; this.minY = y0; this.minZ = z0; this.maxX = x1; this.maxY = y1; this.maxZ = z1;
    if (x1 < x0 || y1 < y0 || z1 < z0) {   // BoundingBox constructor: invalid boxes are made valid (logged by the game)
      this.minX = Math.min(x0, x1); this.minY = Math.min(y0, y1); this.minZ = Math.min(z0, z1);
      this.maxX = Math.max(x0, x1); this.maxY = Math.max(y0, y1); this.maxZ = Math.max(z0, z1);
    }
  }
  static fromCorners(a, b) { return new BB(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])); }
  static fromArray(a) { return new BB(a[0], a[1], a[2], a[3], a[4], a[5]); }
  // BoundingBox.orientBox
  static orient(fx, fy, fz, ox, oy, oz, w, h, d, dir) {
    switch (dir) {
      case NORTH: return new BB(fx + ox, fy + oy, fz - d + 1 + oz, fx + w - 1 + ox, fy + h - 1 + oy, fz + oz);
      case WEST: return new BB(fx - d + 1 + oz, fy + oy, fz + ox, fx + oz, fy + h - 1 + oy, fz + w - 1 + ox);
      case EAST: return new BB(fx + oz, fy + oy, fz + ox, fx + d - 1 + oz, fy + h - 1 + oy, fz + w - 1 + ox);
      default: return new BB(fx + ox, fy + oy, fz + oz, fx + w - 1 + ox, fy + h - 1 + oy, fz + d - 1 + oz);
    }
  }
  copy() { return new BB(this.minX, this.minY, this.minZ, this.maxX, this.maxY, this.maxZ); }
  toArray() { return [this.minX, this.minY, this.minZ, this.maxX, this.maxY, this.maxZ]; }
  intersects(o) { return this.maxX >= o.minX && this.minX <= o.maxX && this.maxZ >= o.minZ && this.minZ <= o.maxZ && this.maxY >= o.minY && this.minY <= o.maxY; }
  intersectsXZ(x0, z0, x1, z1) { return this.maxX >= x0 && this.minX <= x1 && this.maxZ >= z0 && this.minZ <= z1; }
  isInside(x, y, z) { return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ && y >= this.minY && y <= this.maxY; }
  encapsulate(o) {
    this.minX = Math.min(this.minX, o.minX); this.minY = Math.min(this.minY, o.minY); this.minZ = Math.min(this.minZ, o.minZ);
    this.maxX = Math.max(this.maxX, o.maxX); this.maxY = Math.max(this.maxY, o.maxY); this.maxZ = Math.max(this.maxZ, o.maxZ);
    return this;
  }
  encapsulatePos(x, y, z) {
    this.minX = Math.min(this.minX, x); this.minY = Math.min(this.minY, y); this.minZ = Math.min(this.minZ, z);
    this.maxX = Math.max(this.maxX, x); this.maxY = Math.max(this.maxY, y); this.maxZ = Math.max(this.maxZ, z);
    return this;
  }
  move(dx, dy, dz) { this.minX += dx; this.minY += dy; this.minZ += dz; this.maxX += dx; this.maxY += dy; this.maxZ += dz; return this; }
  moved(dx, dy, dz) { return this.copy().move(dx, dy, dz); }
  inflated(ix, iy = ix, iz = ix) { return new BB(this.minX - ix, this.minY - iy, this.minZ - iz, this.maxX + ix, this.maxY + iy, this.maxZ + iz); }
  get xSpan() { return this.maxX - this.minX + 1; }
  get ySpan() { return this.maxY - this.minY + 1; }
  get zSpan() { return this.maxZ - this.minZ + 1; }
  center() { return [this.minX + ((this.maxX - this.minX + 1) / 2 | 0), this.minY + ((this.maxY - this.minY + 1) / 2 | 0), this.minZ + ((this.maxZ - this.minZ + 1) / 2 | 0)]; }
  static encapsulating(boxes) { let r = null; for (const b of boxes) r = r ? r.encapsulate(b) : b.copy(); return r; }
}

// ---------------------------------------------------------------- Directions (3D data values: down up north south west east)
export const DOWN = 0, UP = 1, NORTH = 2, SOUTH = 3, WEST = 4, EAST = 5;
export const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'];
export const DIR_BY_NAME = Object.fromEntries(DIR_NAMES.map((n, i) => [n, i]));
export const STEP = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
export const OPPOSITE = [UP, DOWN, SOUTH, NORTH, EAST, WEST];
export const CLOCKWISE = { [NORTH]: EAST, [EAST]: SOUTH, [SOUTH]: WEST, [WEST]: NORTH };
export const COUNTER_CLOCKWISE = { [NORTH]: WEST, [WEST]: SOUTH, [SOUTH]: EAST, [EAST]: NORTH };
// 2D data values (Direction.get2DDataValue): south 0, west 1, north 2, east 3
export const DATA2D = { [SOUTH]: 0, [WEST]: 1, [NORTH]: 2, [EAST]: 3 };
export const FROM2D = [SOUTH, WEST, NORTH, EAST];
// Direction.Plane.HORIZONTAL order: north east south west
export const HORIZONTAL = [NORTH, EAST, SOUTH, WEST];
export const randomHorizontal = r => HORIZONTAL[r.nextIntBound(4)];
export const isZAxis = d => d === NORTH || d === SOUTH;

// ---------------------------------------------------------------- Rotation / Mirror
export const R_NONE = 0, R_CW90 = 1, R_180 = 2, R_CCW90 = 3;
export const ROT_NAMES = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'];
export const ROT_BY_NAME = Object.fromEntries(ROT_NAMES.map((n, i) => [n, i]));
export const M_NONE = 0, M_LEFT_RIGHT = 1, M_FRONT_BACK = 2;
export const MIRROR_NAMES = ['NONE', 'LEFT_RIGHT', 'FRONT_BACK'];
export const rotateDir = (rot, d) => {
  if (d < 2) return d;
  switch (rot) { case R_CW90: return CLOCKWISE[d]; case R_180: return OPPOSITE[d]; case R_CCW90: return COUNTER_CLOCKWISE[d]; default: return d; }
};
export const mirrorDir = (m, d) => {
  if (m === M_LEFT_RIGHT) return d === NORTH || d === SOUTH ? OPPOSITE[d] : d;
  if (m === M_FRONT_BACK) return d === WEST || d === EAST ? OPPOSITE[d] : d;
  return d;
};
export const randomRotation = r => r.nextIntBound(4);
export function shuffledRotations(r) { const a = [0, 1, 2, 3]; shuffle(a, r); return a; }

// StructureTemplate.transform(pos, mirror, rotation, pivot)
export function transformPos(x, y, z, mirror, rot, px, pz) {
  if (mirror === M_LEFT_RIGHT) z = -z; else if (mirror === M_FRONT_BACK) x = -x;
  switch (rot) {
    case R_CCW90: return [px - pz + z, y, px + pz - x];
    case R_CW90: return [px + pz - z, y, pz - px + x];
    case R_180: return [px + px - x, y, pz + pz - z];
    default: return [x, y, z];
  }
}
// StructureTemplate.getBoundingBox(position, rotation, pivot, mirror, size)
export function templateBB(pos, rot, pivot, mirror, size) {
  const c1 = transformPos(0, 0, 0, mirror, rot, pivot[0], pivot[2]);
  const c2 = transformPos(size[0] - 1, size[1] - 1, size[2] - 1, mirror, rot, pivot[0], pivot[2]);
  return BB.fromCorners(c1, c2).move(pos[0], pos[1], pos[2]);
}
export const rotatedSize = (size, rot) => (rot === R_CW90 || rot === R_CCW90 ? [size[2], size[1], size[0]] : size);

// ---------------------------------------------------------------- randoms
export function shuffle(list, r) {
  for (let i = list.length; i > 1; i--) { const j = r.nextIntBound(i); const t = list[i - 1]; list[i - 1] = list[j]; list[j] = t; }
  return list;
}
export const randomBetweenInclusive = (r, a, b) => r.nextIntBound(b - a + 1) + a;
const M64 = (1n << 64n) - 1n;
const i64 = v => BigInt.asIntN(64, v);
// WorldgenRandom.setLargeFeatureSeed
export function largeFeatureRandom(seed, cx, cz) {
  const r = Legacy.fromSeed(seed);
  const xs = r.nextLong(), zs = r.nextLong();
  r.setSeed(i64(BigInt(cx) * xs) ^ i64(BigInt(cz) * zs) ^ BigInt(seed));
  return r;
}
export function setLargeFeatureSeed(r, seed, cx, cz) {
  r.setSeed(seed);
  const xs = r.nextLong(), zs = r.nextLong();
  r.setSeed(i64(BigInt(cx) * xs) ^ i64(BigInt(cz) * zs) ^ BigInt(seed));
  return r;
}
// WorldgenRandom.setLargeFeatureWithSalt
export function largeFeatureWithSalt(seed, x, z, salt) {
  return Legacy.fromSeed(i64(BigInt(x) * 341873128712n + BigInt(z) * 132897987541n + BigInt(seed) + BigInt(salt)));
}
// RandomSource.create(Mth.getSeed(pos))
export const posRandom = (x, y, z) => Legacy.fromSeed(getSeed(x, y, z));
export { M64, i64 };

// QuartPos
export const quart = b => b >> 2;

// ---------------------------------------------------------------- decoration-stage random (ChunkGenerator.applyBiomeDecoration)
// WorldgenRandom(new XoroshiroRandomSource(...)): BitRandomSource methods (Legacy's algorithms) over next(bits) = xoroshiro.nextLong() >>> (64 - bits)
import { Xoroshiro } from '../random.js';
export class DecorationRandom extends Legacy {
  constructor() { super(); this.x = Xoroshiro.fromSeed(0n); }
  setSeed(seed) { this.x = Xoroshiro.fromSeed(BigInt.asIntN(64, BigInt(seed))); }
  next(bits) { const r = this.x.next64(); return bits === 32 ? r.hi | 0 : (r.hi >>> (32 - bits)) | 0; }
  // setDecorationSeed(levelSeed, blockX, blockZ) → decoration seed (BigInt)
  setDecorationSeed(seed, x, z) {
    this.setSeed(seed);
    const xs = this.nextLong() | 1n, zs = this.nextLong() | 1n;
    const res = i64(i64(BigInt(x) * xs) + i64(BigInt(z) * zs)) ^ BigInt(seed);
    this.setSeed(res);
    return res;
  }
  setFeatureSeed(seed, index, step) { this.setSeed(i64(BigInt(seed) + BigInt(index) + BigInt(10000 * step))); }
}
// The structure registry in identifier order (vanilla data pack), for per-step structure indices
export const ALL_STRUCTURES = ('abandoned_camp_bamboo_jungle abandoned_camp_birch_forest abandoned_camp_cherry_grove abandoned_camp_dappled_forest ' +
  'abandoned_camp_flower_forest abandoned_camp_forest abandoned_camp_meadow abandoned_camp_old_growth_birch_forest abandoned_camp_old_growth_pine_taiga ' +
  'abandoned_camp_old_growth_spruce_taiga abandoned_camp_pale_garden abandoned_camp_savanna abandoned_camp_snowy_taiga abandoned_camp_sparse_jungle ' +
  'abandoned_camp_swamp abandoned_camp_taiga abandoned_camp_windswept_forest abandoned_camp_wooded_badlands ancient_city bastion_remnant buried_treasure ' +
  'desert_pyramid end_city fortress igloo jungle_pyramid mansion mineshaft mineshaft_mesa monument nether_fossil ocean_ruin_cold ocean_ruin_warm ' +
  'pillager_outpost ruined_portal ruined_portal_desert ruined_portal_jungle ruined_portal_mountain ruined_portal_nether ruined_portal_ocean ' +
  'ruined_portal_swamp shipwreck shipwreck_beached stronghold swamp_hut trail_ruins trial_chambers village_desert village_plains village_savanna ' +
  'village_snowy village_taiga').split(' ').map(n => 'minecraft:' + n);
