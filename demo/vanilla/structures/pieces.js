// StructurePiece base + StructurePiecesBuilder equivalents (piece layout only; block placement lives in place.js / per-structure files).
import { BB, DATA2D, NORTH, SOUTH, WEST, EAST, M_NONE, M_LEFT_RIGHT, R_NONE, R_CW90 } from './util.js';

export class Piece {
  constructor(type, gd, bb) { this.type = type; this.gd = gd; this.bb = bb; this.setOrientation(null); }
  setOrientation(o) {
    this.o = o;
    if (o === null) { this.rotation = R_NONE; this.mirror = M_NONE; return; }
    switch (o) {
      case SOUTH: this.mirror = M_LEFT_RIGHT; this.rotation = R_NONE; break;
      case WEST: this.mirror = M_LEFT_RIGHT; this.rotation = R_CW90; break;
      case EAST: this.mirror = M_NONE; this.rotation = R_CW90; break;
      default: this.mirror = M_NONE; this.rotation = R_NONE;
    }
  }
  addChildren() {}
  canBeReplaced() { return true; }
  move(dx, dy, dz) { this.bb.move(dx, dy, dz); }
  // StructurePiece.getWorldX/Y/Z
  worldX(x, z) { const o = this.o; if (o === null) return x; return o === NORTH || o === SOUTH ? this.bb.minX + x : o === WEST ? this.bb.maxX - z : o === EAST ? this.bb.minX + z : x; }
  worldY(y) { return this.o === null ? y : y + this.bb.minY; }
  worldZ(x, z) { const o = this.o; if (o === null) return z; return o === NORTH ? this.bb.maxZ - z : o === SOUTH ? this.bb.minZ + z : o === WEST || o === EAST ? this.bb.minZ + x : z; }
  /** The common NBT fields (id, BB, O, GD) + piece-specific extras(), for comparison with chunk NBT. */
  tag() { return { id: this.type, BB: this.bb.toArray(), O: this.o === null ? -1 : DATA2D[this.o], GD: this.gd, ...this.extra() }; }
  extra() { return {}; }
}

export class PiecesBuilder {
  constructor() { this.pieces = []; }
  add(p) { this.pieces.push(p); }
  findCollision(box) { for (const p of this.pieces) if (p.bb.intersects(box)) return p; return null; }
  bb() { return BB.encapsulating(this.pieces.map(p => p.bb)); }
  offsetY(dy) { for (const p of this.pieces) p.move(0, dy, 0); }
  // StructurePiecesBuilder.moveBelowSeaLevel
  moveBelowSeaLevel(seaLevel, minY, random, offset) {
    const maxY = seaLevel - offset, box = this.bb();
    let y1 = box.ySpan + minY + 1;
    if (y1 < maxY) y1 += random.nextIntBound(maxY - y1);
    const dy = y1 - box.maxY;
    this.offsetY(dy);
    return dy;
  }
  moveInsideHeights(random, lo, hi) {
    const box = this.bb(), span = hi - lo + 1 - box.ySpan;
    const y0 = span > 1 ? lo + random.nextIntBound(span) : lo;
    this.offsetY(y0 - box.minY);
  }
  clear() { this.pieces.length = 0; }
}
