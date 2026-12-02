// StructurePiece block-writing helpers (placeBlock / getBlock / generateBox / ...) for code-built pieces, over a place.js world.
import { transformState, blockOf } from './blockstate.js';
import { LOOT } from '../loot-hook.js';

const SHAPE_CHECK = new Set(['nether_brick_fence', 'torch', 'wall_torch', 'oak_fence', 'spruce_fence', 'dark_oak_fence', 'pale_oak_fence', 'acacia_fence',
  'birch_fence', 'jungle_fence', 'ladder', 'iron_bars'].map(n => 'minecraft:' + n));

export class PieceWriter {
  // piece: Piece (bb, o, mirror, rotation, worldX/Y/Z); env: { world, B, isAir(s), liquid(s), postProcess: Set of "x,y,z" }
  constructor(piece, env, chunkBB) { this.p = piece; this.e = env; this.w = env.world; this.bb = chunkBB; }
  pos(x, y, z) { const p = this.p; return [p.worldX(x, z), p.worldY(y), p.worldZ(x, z)]; }
  canBeReplaced() { return true; }
  placeBlock(state, x, y, z) {
    const [X, Y, Z] = this.pos(x, y, z);
    if (!this.bb.isInside(X, Y, Z) || !this.p.canBeReplaced(this, x, y, z)) return;
    const s = transformState(state, this.p.mirror, this.p.rotation);
    this.w.set(X, Y, Z, s);
    if (SHAPE_CHECK.has(blockOf(s))) this.e.postProcess?.add(X + ',' + Y + ',' + Z);
  }
  getBlock(x, y, z) { const [X, Y, Z] = this.pos(x, y, z); return this.bb.isInside(X, Y, Z) ? this.w.get(X, Y, Z) : 'minecraft:air'; }
  isInterior(x, y, z) { const [X, Y, Z] = this.pos(x, y + 1, z); return this.bb.isInside(X, Y, Z) && Y < this.w.height('OCEAN_FLOOR_WG', X, Z); }
  generateBox(x0, y0, z0, x1, y1, z1, edge, fill, skipAir) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (skipAir && this.e.isAir(this.getBlock(x, y, z))) continue;
      this.placeBlock(y !== y0 && y !== y1 && x !== x0 && x !== x1 && z !== z0 && z !== z1 ? fill : edge, x, y, z);
    }
  }
  generateBoxSel(x0, y0, z0, x1, y1, z1, skipAir, r, selector) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (skipAir && this.e.isAir(this.getBlock(x, y, z))) continue;
      this.placeBlock(selector(r, x, y, z, y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1), x, y, z);
    }
  }
  generateMaybeBox(r, p, x0, y0, z0, x1, y1, z1, edge, fill, skipAir, hasToBeInside) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      if (r.nextFloat() > p) continue;
      if (skipAir && this.e.isAir(this.getBlock(x, y, z))) continue;
      if (hasToBeInside && !this.isInterior(x, y, z)) continue;
      this.placeBlock(y !== y0 && y !== y1 && x !== x0 && x !== x1 && z !== z0 && z !== z1 ? fill : edge, x, y, z);
    }
  }
  generateAirBox(x0, y0, z0, x1, y1, z1) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) this.placeBlock('minecraft:air', x, y, z); }
  // StructurePiece.fillColumnDown: replaceable (air, liquid, glow lichen, seagrass) column below, written without rotation
  fillColumnDown(state, x, y, z) {
    let [X, Y, Z] = this.pos(x, y, z);
    if (!this.bb.isInside(X, Y, Z)) return;
    for (;;) {
      const s = this.w.get(X, Y, Z), n = blockOf(s);
      if (!(this.e.isAir(s) || this.e.liquid(s) || n === 'minecraft:glow_lichen' || n === 'minecraft:seagrass' || n === 'minecraft:tall_seagrass') || Y <= this.w.minY + 1) break;
      this.w.set(X, Y, Z, state); Y--;
    }
  }
  // StructurePiece.createChest (+ reorient): facing away from the single solid neighbour, else the default turned off walls
  createChest(r, x, y, z) { const [X, Y, Z] = this.pos(x, y, z); return this.createChestAt(r, X, Y, Z); }
  createChestAt(r, X, Y, Z) {
    if (!this.bb.isInside(X, Y, Z) || blockOf(this.w.get(X, Y, Z)) === 'minecraft:chest') return false;
    const D = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] }, OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };
    const CW = { north: 'east', east: 'south', south: 'west', west: 'north' };
    const solid = d => this.e.solidRender(this.w.get(X + D[d][0], Y, Z + D[d][1]));
    let facing = null, one = null, chestNear = false;
    for (const d of ['north', 'east', 'south', 'west']) {
      const n = this.w.get(X + D[d][0], Y, Z + D[d][1]);
      if (blockOf(n) === 'minecraft:chest') { chestNear = true; break; }
      if (this.e.solidRender(n)) { if (one !== null) { one = null; break; } one = d; }
    }
    if (chestNear) facing = 'north';
    else if (one !== null) facing = OPP[one];
    else { let d = 'north'; if (solid(d)) d = OPP[d]; if (solid(d)) d = CW[d]; if (solid(d)) d = OPP[d]; facing = d; }
    this.w.set(X, Y, Z, 'minecraft:chest[facing=' + facing + ',type=single,waterlogged=false]');
    const seed = r.nextLong();   // loot table seed
    if (LOOT.on) LOOT.on({ kind: 'chest', x: X, y: Y, z: Z, seed, piece: this.p });   // reporting only
    return true;
  }
  createDispenser(r, x, y, z, facing) {
    const [X, Y, Z] = this.pos(x, y, z);
    if (!this.bb.isInside(X, Y, Z) || blockOf(this.w.get(X, Y, Z)) === 'minecraft:dispenser') return false;
    this.placeBlock('minecraft:dispenser[facing=' + facing + ',triggered=false]', x, y, z);
    const seed = r.nextLong();
    if (LOOT.on) LOOT.on({ kind: 'dispenser', x: X, y: Y, z: Z, seed, piece: this.p });   // reporting only
    return true;
  }
  maybeGenerateBlock(r, p, x, y, z, state) { if (r.nextFloat() < p) this.placeBlock(state, x, y, z); }
  generateUpperHalfSphere(x0, y0, z0, x1, y1, z1, fill, skipAir) {
    const f = Math.fround;
    const dX = f(x1 - x0 + 1), dY = f(y1 - y0 + 1), dZ = f(z1 - z0 + 1), cx = f(x0 + f(dX / 2)), cz = f(z0 + f(dZ / 2));
    for (let y = y0; y <= y1; y++) {
      const ny = f(f(y - y0) / dY);
      for (let x = x0; x <= x1; x++) {
        const nx = f(f(x - cx) / f(dX * 0.5));
        for (let z = z0; z <= z1; z++) {
          const nz = f(f(z - cz) / f(dZ * 0.5));
          if (skipAir && this.e.isAir(this.getBlock(x, y, z))) continue;
          const d = f(f(f(nx * nx) + f(ny * ny)) + f(nz * nz));
          if (d <= f(1.05)) this.placeBlock(fill, x, y, z);
        }
      }
    }
  }
}
