// Mineshaft block placement (MineshaftPieces.*.postProcess) on a PieceWriter. Installs place(w, random) on the piece classes.
import { MSPiece, Corridor, Crossing, Stairs, Room } from './mineshaft.js';
import { LOOT } from '../loot-hook.js';

const CAVE_AIR = 'minecraft:cave_air';
const MST_BLOCKS = [
  { wood: 'minecraft:oak_log[axis=y]', planks: 'minecraft:oak_planks', fence: 'minecraft:oak_fence[east=false,north=false,south=false,waterlogged=false,west=false]' },
  { wood: 'minecraft:dark_oak_log[axis=y]', planks: 'minecraft:dark_oak_planks', fence: 'minecraft:dark_oak_fence[east=false,north=false,south=false,waterlogged=false,west=false]' },
];
const nameOf = s => { const i = s.indexOf('['); return i < 0 ? s : s.slice(0, i); };
const withProp = (s, k, v) => s.replace(new RegExp(k + '=[a-z_0-9]+'), k + '=' + v);
const DIRS6 = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]], OPP = [1, 0, 3, 2, 5, 4];
const f = Math.fround;

MSPiece.prototype.canBeReplaced = function (w, x, y, z) {
  const t = MST_BLOCKS[this.mst], n = nameOf(w.getBlock(x, y, z));
  return n !== t.planks && n !== nameOf(t.wood) && n !== nameOf(t.fence) && n !== 'minecraft:iron_chain';
};
MSPiece.prototype.isInInvalidLocation = function (w) {
  const b = this.bb, c = w.bb, e = w.e;
  const x0 = Math.max(b.minX - 1, c.minX), y0 = Math.max(b.minY - 1, c.minY), z0 = Math.max(b.minZ - 1, c.minZ);
  const x1 = Math.min(b.maxX + 1, c.maxX), y1 = Math.min(b.maxY + 1, c.maxY), z1 = Math.min(b.maxZ + 1, c.maxZ);
  if (e.mineshaftBlocking(e.biomeAt((x0 + x1) / 2 | 0, (y0 + y1) / 2 | 0, (z0 + z1) / 2 | 0))) return true;
  const L = (x, y, z) => e.liquid(w.w.get(x, y, z));
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (L(x, y0, z) || L(x, y1, z)) return true;
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (L(x, y, z0) || L(x, y, z1)) return true;
  for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) if (L(x0, y, z) || L(x1, y, z)) return true;
  return false;
};
MSPiece.prototype.setPlanksBlock = function (w, planks, x, y, z) {
  if (!w.isInterior(x, y, z)) return;
  const [X, Y, Z] = w.pos(x, y, z);
  if (!w.e.sturdy(w.w.get(X, Y, Z), 1)) w.w.set(X, Y, Z, planks);
};
const replaceableByStructures = (e, s) => { const n = nameOf(s); return e.isAir(s) || e.liquid(s) || n === 'minecraft:glow_lichen' || n === 'minecraft:seagrass' || n === 'minecraft:tall_seagrass'; };

Corridor.prototype.place = function (w, r) {
  if (this.isInInvalidLocation(w)) return;
  const t = MST_BLOCKS[this.mst], e = w.e, length = this.numSections * 5 - 1;
  w.generateBox(0, 0, 0, 2, 1, length, CAVE_AIR, CAVE_AIR, false);
  w.generateMaybeBox(r, f(0.8), 0, 2, 0, 2, 2, length, CAVE_AIR, CAVE_AIR, false, false);
  if (this.spiderCorridor) w.generateMaybeBox(r, f(0.6), 0, 0, 0, 2, 1, length, 'minecraft:cobweb', CAVE_AIR, false, true);
  const cobweb = (p, x, y, z) => {
    if (!w.isInterior(x, y, z) || !(r.nextFloat() < f(p))) return;
    const P = w.pos(x, y, z); let n = 0;
    for (let d = 0; d < 6; d++) {
      const X = P[0] + DIRS6[d][0], Y = P[1] + DIRS6[d][1], Z = P[2] + DIRS6[d][2];
      if (w.bb.isInside(X, Y, Z) && e.sturdy(w.w.get(X, Y, Z), OPP[d]) && ++n >= 2) { w.placeBlock('minecraft:cobweb', x, y, z); return; }
    }
  };
  const chest = (x, y, z) => {
    const [X, Y, Z] = w.pos(x, y, z);
    if (w.bb.isInside(X, Y, Z) && e.isAir(w.w.get(X, Y, Z)) && !e.isAir(w.w.get(X, Y - 1, Z))) {
      w.placeBlock('minecraft:rail[shape=' + (r.nextBoolean() ? 'north_south' : 'east_west') + ',waterlogged=false]', x, y, z);
      const seed = r.nextLong();   // chest minecart loot seed
      if (LOOT.on) LOOT.on({ kind: 'minecart', x: X, y: Y, z: Z, seed, piece: this });   // reporting only
    }
  };
  for (let section = 0; section < this.numSections; section++) {
    const z = 2 + section * 5;
    let supported = true;   // placeSupport(0, 0, z, 2, 2)
    for (let x = 0; x <= 2; x++) if (e.isAir(w.getBlock(x, 3, z))) { supported = false; break; }
    if (supported) {
      w.generateBox(0, 0, z, 0, 1, z, withProp(t.fence, 'west', 'true'), CAVE_AIR, false);
      w.generateBox(2, 0, z, 2, 1, z, withProp(t.fence, 'east', 'true'), CAVE_AIR, false);
      if (r.nextIntBound(4) === 0) { w.generateBox(0, 2, z, 0, 2, z, t.planks, CAVE_AIR, false); w.generateBox(2, 2, z, 2, 2, z, t.planks, CAVE_AIR, false); }
      else {
        w.generateBox(0, 2, z, 2, 2, z, t.planks, CAVE_AIR, false);
        w.maybeGenerateBlock(r, f(0.05), 1, 2, z - 1, 'minecraft:wall_torch[facing=south]');
        w.maybeGenerateBlock(r, f(0.05), 1, 2, z + 1, 'minecraft:wall_torch[facing=north]');
      }
    }
    cobweb(0.1, 0, 2, z - 1); cobweb(0.1, 2, 2, z - 1); cobweb(0.1, 0, 2, z + 1); cobweb(0.1, 2, 2, z + 1);
    cobweb(0.05, 0, 2, z - 2); cobweb(0.05, 2, 2, z - 2); cobweb(0.05, 0, 2, z + 2); cobweb(0.05, 2, 2, z + 2);
    if (r.nextIntBound(100) === 0) chest(2, 0, z - 1);
    if (r.nextIntBound(100) === 0) chest(0, 0, z + 1);
    if (this.spiderCorridor && !this.hasPlacedSpider) {
      const nz = z - 1 + r.nextIntBound(3), [X, Y, Z] = w.pos(1, 0, nz);
      if (w.bb.isInside(X, Y, Z) && w.isInterior(1, 0, nz)) { this.hasPlacedSpider = true; w.w.set(X, Y, Z, 'minecraft:spawner'); }
    }
  }
  for (let x = 0; x <= 2; x++) for (let z = 0; z <= length; z++) this.setPlanksBlock(w, t.planks, x, -1, z);
  this.placeDoubleLowerOrUpperSupport(w, 0, -1, 2);
  if (this.numSections > 1) this.placeDoubleLowerOrUpperSupport(w, 0, -1, length - 2);
  if (this.hasRails) {
    for (let z = 0; z <= length; z++) {
      const floor = w.getBlock(1, -1, z);
      if (!e.isAir(floor) && e.solidRender(floor)) w.maybeGenerateBlock(r, w.isInterior(1, 0, z) ? f(0.7) : f(0.9), 1, 0, z, 'minecraft:rail[shape=north_south,waterlogged=false]');
    }
  }
};
Corridor.prototype.placeDoubleLowerOrUpperSupport = function (w, x, y, z) {
  const t = MST_BLOCKS[this.mst];
  if (nameOf(w.getBlock(x, y, z)) === t.planks) this.fillPillarDownOrChainUp(w, t.wood, x, y, z);
  if (nameOf(w.getBlock(x + 2, y, z)) === t.planks) this.fillPillarDownOrChainUp(w, t.wood, x + 2, y, z);
};
Corridor.prototype.fillPillarDownOrChainUp = function (w, pillar, x, y, z) {
  const [X, Y0, Z] = w.pos(x, y, z), e = w.e, W = w.w;
  if (!w.bb.isInside(X, Y0, Z)) return;
  let below = true, above = true;
  for (let d = 1; below || above; d++) {
    if (below) {
      const s = W.get(X, Y0 - d, Z), empty = replaceableByStructures(e, s) && nameOf(s) !== 'minecraft:lava';
      if (!empty && e.sturdy(s, 1)) { for (let yy = Y0 - d + 1; yy < Y0; yy++) W.set(X, yy, Z, pillar); return; }
      below = d <= 20 && empty && Y0 - d > W.minY + 1;
    }
    if (above) {
      const s = W.get(X, Y0 + d, Z), empty = replaceableByStructures(e, s);
      if (!empty && e.sturdyCenter(s, 0) && !e.falling(s)) {
        W.set(X, Y0 + 1, Z, MST_BLOCKS[this.mst].fence);
        for (let yy = Y0 + 2; yy < Y0 + d; yy++) W.set(X, yy, Z, 'minecraft:iron_chain[axis=y,waterlogged=false]');
        return;
      }
      above = d <= 50 && empty && Y0 + d < W.minY + W.ySize - 1;
    }
  }
};
Crossing.prototype.place = function (w) {
  if (this.isInInvalidLocation(w)) return;
  const b = this.bb, P = MST_BLOCKS[this.mst].planks, A = CAVE_AIR;
  if (this.isTwoFloored) {
    w.generateBox(b.minX + 1, b.minY, b.minZ, b.maxX - 1, b.minY + 2, b.maxZ, A, A, false);
    w.generateBox(b.minX, b.minY, b.minZ + 1, b.maxX, b.minY + 2, b.maxZ - 1, A, A, false);
    w.generateBox(b.minX + 1, b.maxY - 2, b.minZ, b.maxX - 1, b.maxY, b.maxZ, A, A, false);
    w.generateBox(b.minX, b.maxY - 2, b.minZ + 1, b.maxX, b.maxY, b.maxZ - 1, A, A, false);
    w.generateBox(b.minX + 1, b.minY + 3, b.minZ + 1, b.maxX - 1, b.minY + 3, b.maxZ - 1, A, A, false);
  } else {
    w.generateBox(b.minX + 1, b.minY, b.minZ, b.maxX - 1, b.maxY, b.maxZ, A, A, false);
    w.generateBox(b.minX, b.minY, b.minZ + 1, b.maxX, b.maxY, b.maxZ - 1, A, A, false);
  }
  const pillar = (x, z) => { if (!w.e.isAir(w.getBlock(x, b.maxY + 1, z))) w.generateBox(x, b.minY, z, x, b.maxY, z, P, A, false); };
  pillar(b.minX + 1, b.minZ + 1); pillar(b.minX + 1, b.maxZ - 1); pillar(b.maxX - 1, b.minZ + 1); pillar(b.maxX - 1, b.maxZ - 1);
  for (let x = b.minX; x <= b.maxX; x++) for (let z = b.minZ; z <= b.maxZ; z++) this.setPlanksBlock(w, P, x, b.minY - 1, z);
};
Room.prototype.place = function (w) {
  if (this.isInInvalidLocation(w)) return;
  const b = this.bb, A = CAVE_AIR;
  w.generateBox(b.minX, b.minY + 1, b.minZ, b.maxX, Math.min(b.minY + 3, b.maxY), b.maxZ, A, A, false);
  for (const e of this.entrances) w.generateBox(e.minX, e.maxY - 2, e.minZ, e.maxX, e.maxY, e.maxZ, A, A, false);
  w.generateUpperHalfSphere(b.minX, b.minY + 4, b.minZ, b.maxX, b.maxY, b.maxZ, A, false);
};
Stairs.prototype.place = function (w) {
  if (this.isInInvalidLocation(w)) return;
  const A = CAVE_AIR;
  w.generateBox(0, 5, 0, 2, 7, 1, A, A, false);
  w.generateBox(0, 0, 7, 2, 2, 8, A, A, false);
  for (let i = 0; i < 5; i++) w.generateBox(0, 5 - i - (i < 4 ? 1 : 0), 2 + i, 2, 7 - i, 2 + i, A, A, false);
};
