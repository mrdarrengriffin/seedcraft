// Strongholds: StrongholdStructure / StrongholdPieces layout.
import { BB, NORTH, SOUTH, WEST, EAST, randomHorizontal, isZAxis, setLargeFeatureSeed } from './util.js';
import { Piece, PiecesBuilder } from './pieces.js';
import { Legacy } from '../random.js';

const DOORS = ['OPENING', 'OPENING', 'WOOD_DOOR', 'GRATES', 'IRON_DOOR'];
const randomSmallDoor = r => DOORS[r.nextIntBound(5)];
const isOkBox = b => b.minY > 10;

class SHPiece extends Piece {
  constructor(type, gd, bb) { super(type, gd, bb); this.entryDoor = 'OPENING'; }
  extra() { return { EntryDoor: this.entryDoor, ...this.more() }; }
  more() { return {}; }
  forward(s, b, r, xOff, yOff) {
    const bb = this.bb, o = this.o;
    switch (o) {
      case NORTH: return generateAndAddPiece(s, b, r, bb.minX + xOff, bb.minY + yOff, bb.minZ - 1, o, this.gd);
      case SOUTH: return generateAndAddPiece(s, b, r, bb.minX + xOff, bb.minY + yOff, bb.maxZ + 1, o, this.gd);
      case WEST: return generateAndAddPiece(s, b, r, bb.minX - 1, bb.minY + yOff, bb.minZ + xOff, o, this.gd);
      case EAST: return generateAndAddPiece(s, b, r, bb.maxX + 1, bb.minY + yOff, bb.minZ + xOff, o, this.gd);
    }
    return null;
  }
  left(s, b, r, yOff, zOff) {
    const bb = this.bb;
    switch (this.o) {
      case NORTH: case SOUTH: return generateAndAddPiece(s, b, r, bb.minX - 1, bb.minY + yOff, bb.minZ + zOff, WEST, this.gd);
      case WEST: case EAST: return generateAndAddPiece(s, b, r, bb.minX + zOff, bb.minY + yOff, bb.minZ - 1, NORTH, this.gd);
    }
    return null;
  }
  right(s, b, r, yOff, zOff) {
    const bb = this.bb;
    switch (this.o) {
      case NORTH: case SOUTH: return generateAndAddPiece(s, b, r, bb.maxX + 1, bb.minY + yOff, bb.minZ + zOff, EAST, this.gd);
      case WEST: case EAST: return generateAndAddPiece(s, b, r, bb.minX + zOff, bb.minY + yOff, bb.maxZ + 1, SOUTH, this.gd);
    }
    return null;
  }
}
// standard piece: orientation + random entry door
function std(type, gd, r, bb, dir) { const p = new type(gd, bb); p.setOrientation(dir); p.entryDoor = randomSmallDoor(r); return p; }

class Straight extends SHPiece {
  constructor(gd, bb) { super('minecraft:shs', gd, bb); }
  static create(b, r, x, y, z, d, gd) {
    const box = BB.orient(x, y, z, -1, -1, 0, 5, 5, 7, d);
    if (!isOkBox(box) || b.findCollision(box)) return null;
    const p = std(Straight, gd, r, box, d); p.leftChild = r.nextIntBound(2) === 0; p.rightChild = r.nextIntBound(2) === 0; return p;
  }
  more() { return { Left: +this.leftChild, Right: +this.rightChild }; }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 1); if (this.leftChild) this.left(s, b, r, 1, 2); if (this.rightChild) this.right(s, b, r, 1, 2); }
}
class PrisonHall extends SHPiece {
  constructor(gd, bb) { super('minecraft:shph', gd, bb); }
  static create(b, r, x, y, z, d, gd) { const box = BB.orient(x, y, z, -1, -1, 0, 9, 5, 11, d); return isOkBox(box) && !b.findCollision(box) ? std(PrisonHall, gd, r, box, d) : null; }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 1); }
}
class LeftTurn extends SHPiece {
  constructor(gd, bb) { super('minecraft:shlt', gd, bb); }
  static create(b, r, x, y, z, d, gd) { const box = BB.orient(x, y, z, -1, -1, 0, 5, 5, 5, d); return isOkBox(box) && !b.findCollision(box) ? std(LeftTurn, gd, r, box, d) : null; }
  addChildren(s, b, r) { if (this.o !== NORTH && this.o !== EAST) this.right(s, b, r, 1, 1); else this.left(s, b, r, 1, 1); }
}
class RightTurn extends SHPiece {
  constructor(gd, bb) { super('minecraft:shrt', gd, bb); }
  static create(b, r, x, y, z, d, gd) { const box = BB.orient(x, y, z, -1, -1, 0, 5, 5, 5, d); return isOkBox(box) && !b.findCollision(box) ? std(RightTurn, gd, r, box, d) : null; }
  addChildren(s, b, r) { if (this.o !== NORTH && this.o !== EAST) this.left(s, b, r, 1, 1); else this.right(s, b, r, 1, 1); }
}
class RoomCrossing extends SHPiece {
  constructor(gd, bb) { super('minecraft:shrc', gd, bb); }
  static create(b, r, x, y, z, d, gd) {
    const box = BB.orient(x, y, z, -4, -1, 0, 11, 7, 11, d);
    if (!isOkBox(box) || b.findCollision(box)) return null;
    const p = std(RoomCrossing, gd, r, box, d); p.roomType = r.nextIntBound(5); return p;
  }
  more() { return { Type: this.roomType }; }
  addChildren(s, b, r) { this.forward(s, b, r, 4, 1); this.left(s, b, r, 1, 4); this.right(s, b, r, 1, 4); }
}
class StraightStairsDown extends SHPiece {
  constructor(gd, bb) { super('minecraft:shssd', gd, bb); }
  static create(b, r, x, y, z, d, gd) { const box = BB.orient(x, y, z, -1, -7, 0, 5, 11, 8, d); return isOkBox(box) && !b.findCollision(box) ? std(StraightStairsDown, gd, r, box, d) : null; }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 1); }
}
class StairsDown extends SHPiece {
  constructor(gd, bb, type = 'minecraft:shsd') { super(type, gd, bb); this.isSource = false; }
  static create(b, r, x, y, z, d, gd) { const box = BB.orient(x, y, z, -1, -7, 0, 5, 11, 5, d); return isOkBox(box) && !b.findCollision(box) ? std(StairsDown, gd, r, box, d) : null; }
  more() { return { Source: +this.isSource }; }
  addChildren(s, b, r) { if (this.isSource) S.imposed = FiveCrossing; this.forward(s, b, r, 1, 1); }
}
class FiveCrossing extends SHPiece {
  constructor(gd, bb) { super('minecraft:sh5c', gd, bb); }
  static create(b, r, x, y, z, d, gd) {
    const box = BB.orient(x, y, z, -4, -3, 0, 10, 9, 11, d);
    if (!isOkBox(box) || b.findCollision(box)) return null;
    const p = std(FiveCrossing, gd, r, box, d);
    p.leftLow = r.nextBoolean(); p.leftHigh = r.nextBoolean(); p.rightLow = r.nextBoolean(); p.rightHigh = r.nextIntBound(3) > 0;
    return p;
  }
  more() { return { leftLow: +this.leftLow, leftHigh: +this.leftHigh, rightLow: +this.rightLow, rightHigh: +this.rightHigh }; }
  addChildren(s, b, r) {
    let a = 3, c = 5;
    if (this.o === WEST || this.o === NORTH) { a = 8 - a; c = 8 - c; }
    this.forward(s, b, r, 5, 1);
    if (this.leftLow) this.left(s, b, r, a, 1);
    if (this.leftHigh) this.left(s, b, r, c, 7);
    if (this.rightLow) this.right(s, b, r, a, 1);
    if (this.rightHigh) this.right(s, b, r, c, 7);
  }
}
class ChestCorridor extends SHPiece {
  constructor(gd, bb) { super('minecraft:shcc', gd, bb); }
  static create(b, r, x, y, z, d, gd) { const box = BB.orient(x, y, z, -1, -1, 0, 5, 5, 7, d); return isOkBox(box) && !b.findCollision(box) ? std(ChestCorridor, gd, r, box, d) : null; }
  more() { return { Chest: 0 }; }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 1); }
}
class Library extends SHPiece {
  constructor(gd, bb) { super('minecraft:shli', gd, bb); this.isTall = bb.ySpan > 6; }
  static create(b, r, x, y, z, d, gd) {
    let box = BB.orient(x, y, z, -4, -1, 0, 14, 11, 15, d);
    if (!isOkBox(box) || b.findCollision(box)) { box = BB.orient(x, y, z, -4, -1, 0, 14, 6, 15, d); if (!isOkBox(box) || b.findCollision(box)) return null; }
    return std(Library, gd, r, box, d);
  }
  more() { return { Tall: +this.isTall }; }
}
class PortalRoom extends SHPiece {
  constructor(gd, bb) { super('minecraft:shpr', gd, bb); }
  static create(b, r, x, y, z, d, gd) {
    const box = BB.orient(x, y, z, -4, -1, 0, 11, 8, 16, d);
    if (!isOkBox(box) || b.findCollision(box)) return null;
    const p = new PortalRoom(gd, box); p.setOrientation(d); return p;
  }
  more() { return { Mob: 0 }; }
  addChildren(s) { if (s) s.portalRoomPiece = this; }
}
class FillerCorridor extends SHPiece {
  constructor(gd, bb, d) { super('minecraft:shfc', gd, bb); this.setOrientation(d); this.steps = isZAxis(d) ? bb.zSpan : bb.xSpan; }
  more() { return { Steps: this.steps }; }
  static findBox(b, x, y, z, d) {
    let box = BB.orient(x, y, z, -1, -1, 0, 5, 5, 4, d);
    const c = b.findCollision(box);
    if (!c) return null;
    if (c.bb.minY === box.minY) {
      for (let depth = 2; depth >= 1; depth--) {
        box = BB.orient(x, y, z, -1, -1, 0, 5, 5, depth, d);
        if (!c.bb.intersects(box)) return BB.orient(x, y, z, -1, -1, 0, 5, 5, depth + 1, d);
      }
    }
    return null;
  }
}

const WEIGHTS = () => [
  { cls: Straight, weight: 40, max: 0 }, { cls: PrisonHall, weight: 5, max: 5 }, { cls: LeftTurn, weight: 20, max: 0 }, { cls: RightTurn, weight: 20, max: 0 },
  { cls: RoomCrossing, weight: 10, max: 6 }, { cls: StraightStairsDown, weight: 5, max: 5 }, { cls: StairsDown, weight: 5, max: 5 },
  { cls: FiveCrossing, weight: 5, max: 4 }, { cls: ChestCorridor, weight: 5, max: 4 }, { cls: Library, weight: 10, max: 2, minDepth: 4 },
  { cls: PortalRoom, weight: 20, max: 1, minDepth: 5 },
].map(w => ({ ...w, count: 0 }));
const S = { pieces: null, imposed: null, total: 0 };   // StrongholdPieces static state
const doPlace = (w, depth) => (w.max === 0 || w.count < w.max) && (w.minDepth === undefined || depth > w.minDepth);

function generatePieceFromSmallDoor(start, b, r, x, y, z, d, depth) {
  let any = false; S.total = 0;
  for (const w of S.pieces) { if (w.max > 0 && w.count < w.max) any = true; S.total += w.weight; }
  if (!any) return null;
  if (S.imposed) { const p = S.imposed.create(b, r, x, y, z, d, depth); S.imposed = null; if (p) return p; }
  for (let attempt = 0; attempt < 5; attempt++) {
    let sel = r.nextIntBound(S.total);
    for (const w of S.pieces) {
      sel -= w.weight;
      if (sel < 0) {
        if (!doPlace(w, depth) || w === start.previousPiece) break;
        const p = w.cls.create(b, r, x, y, z, d, depth);
        if (p) {
          w.count++; start.previousPiece = w;
          if (!(w.max === 0 || w.count < w.max)) S.pieces.splice(S.pieces.indexOf(w), 1);
          return p;
        }
      }
    }
  }
  const box = FillerCorridor.findBox(b, x, y, z, d);
  return box && box.minY > 1 ? new FillerCorridor(depth, box, d) : null;
}
function generateAndAddPiece(start, b, r, x, y, z, d, depth) {
  if (depth > 50) return null;
  if (Math.abs(x - start.bb.minX) <= 112 && Math.abs(z - start.bb.minZ) <= 112) {
    const p = generatePieceFromSmallDoor(start, b, r, x, y, z, d, depth + 1);
    if (p) { b.add(p); start.pending.push(p); }
    return p;
  }
  return null;
}

export function stronghold(ctx) {
  return {
    pos: [ctx.minX, 0, ctx.minZ],
    pieces: () => {
      const b = new PiecesBuilder(), r = new Legacy();
      let tries = 0, start;
      do {
        b.clear();
        setLargeFeatureSeed(r, ctx.seed + BigInt(tries++), ctx.cx, ctx.cz);
        S.pieces = WEIGHTS(); S.imposed = null;
        const dir = randomHorizontal(r);
        const x = ctx.minX + 2, z = ctx.minZ + 2;
        start = new StairsDown(0, isZAxis(dir) ? new BB(x, 64, z, x + 4, 74, z + 4) : new BB(x, 64, z, x + 4, 74, z + 4), 'minecraft:shstart');
        start.isSource = true; start.setOrientation(dir); start.entryDoor = 'OPENING';
        start.pending = []; start.previousPiece = null; start.portalRoomPiece = null;
        b.add(start);
        start.addChildren(start, b, r);
        while (start.pending.length) { const p = start.pending.splice(r.nextIntBound(start.pending.length), 1)[0]; p.addChildren(start, b, r); }
        b.moveBelowSeaLevel(ctx.seaLevel, ctx.genMinY, r, 10);   // ChunkGenerator.getMinY (a superflat world: 0)
      } while (!b.pieces.length || !start.portalRoomPiece);
      return b.pieces;
    },
  };
}
export const PIECE_CLASSES = [Straight, PrisonHall, LeftTurn, RightTurn, RoomCrossing, StraightStairsDown, StairsDown, FiveCrossing, ChestCorridor, Library, PortalRoom, FillerCorridor];
