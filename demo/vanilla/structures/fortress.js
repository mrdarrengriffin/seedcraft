// Nether fortresses: NetherFortressStructure / NetherFortressPieces layout (code-built pieces). Block placement: fortress-place.js.
import { BB, NORTH, SOUTH, WEST, EAST, randomHorizontal } from './util.js';
import { Piece, PiecesBuilder } from './pieces.js';

const isOkBox = b => b.minY > 10;

class NBPiece extends Piece {
  // generateAndAddPiece: within 112 blocks of the start, pick from the bridge or castle list; beyond that an (unadded) end filler
  child(s, b, r, x, y, z, d, castle) {
    const depth = this.gd;
    if (Math.abs(x - s.bb.minX) <= 112 && Math.abs(z - s.bb.minZ) <= 112) {
      const p = generatePiece(s, castle ? s.castle : s.bridge, b, r, x, y, z, d, depth + 1);
      if (p) { b.add(p); s.pending.push(p); }
      return p;
    }
    return BridgeEndFiller.create(b, r, x, y, z, d, depth);
  }
  forward(s, b, r, xOff, yOff, castle) {
    const bb = this.bb, o = this.o;
    switch (o) {
      case NORTH: return this.child(s, b, r, bb.minX + xOff, bb.minY + yOff, bb.minZ - 1, o, castle);
      case SOUTH: return this.child(s, b, r, bb.minX + xOff, bb.minY + yOff, bb.maxZ + 1, o, castle);
      case WEST: return this.child(s, b, r, bb.minX - 1, bb.minY + yOff, bb.minZ + xOff, o, castle);
      case EAST: return this.child(s, b, r, bb.maxX + 1, bb.minY + yOff, bb.minZ + xOff, o, castle);
    }
    return null;
  }
  left(s, b, r, yOff, zOff, castle) {
    const bb = this.bb;
    switch (this.o) {
      case NORTH: case SOUTH: return this.child(s, b, r, bb.minX - 1, bb.minY + yOff, bb.minZ + zOff, WEST, castle);
      case WEST: case EAST: return this.child(s, b, r, bb.minX + zOff, bb.minY + yOff, bb.minZ - 1, NORTH, castle);
    }
    return null;
  }
  right(s, b, r, yOff, zOff, castle) {
    const bb = this.bb;
    switch (this.o) {
      case NORTH: case SOUTH: return this.child(s, b, r, bb.maxX + 1, bb.minY + yOff, bb.minZ + zOff, EAST, castle);
      case WEST: case EAST: return this.child(s, b, r, bb.minX + zOff, bb.minY + yOff, bb.maxZ + 1, SOUTH, castle);
    }
    return null;
  }
}
// simple factory: oriented box, ok-height and collision-free → new piece
const simple = (C, ox, oy, w, h, d) => (b, r, x, y, z, dir, gd) => {
  const box = BB.orient(x, y, z, ox, oy, 0, w, h, d, dir);
  return isOkBox(box) && !b.findCollision(box) ? new C(gd, box, dir, r) : null;
};

class BridgeCrossing extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nebcr', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 8, 3, false); this.left(s, b, r, 3, 8, false); this.right(s, b, r, 3, 8, false); }
}
BridgeCrossing.create = simple(BridgeCrossing, -8, -3, 19, 10, 19);
class BridgeEndFiller extends NBPiece {
  constructor(gd, bb, d, r) { super('minecraft:nebef', gd, bb); this.setOrientation(d); this.selfSeed = r.nextInt(); }
  extra() { return { Seed: this.selfSeed }; }
}
BridgeEndFiller.create = simple(BridgeEndFiller, -1, -3, 5, 10, 8);
class BridgeStraight extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nebs', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 3, false); }
}
BridgeStraight.create = simple(BridgeStraight, -1, -3, 5, 10, 19);
class CastleCorridorStairs extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:neccs', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 0, true); }
}
CastleCorridorStairs.create = simple(CastleCorridorStairs, -1, -7, 5, 14, 10);
class CastleCorridorTBalcony extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nectb', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) {
    const z = this.o === WEST || this.o === NORTH ? 5 : 1;
    this.left(s, b, r, 0, z, r.nextIntBound(8) > 0);
    this.right(s, b, r, 0, z, r.nextIntBound(8) > 0);
  }
}
CastleCorridorTBalcony.create = simple(CastleCorridorTBalcony, -3, 0, 9, 7, 9);
class CastleEntrance extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nece', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 5, 3, true); }
}
CastleEntrance.create = simple(CastleEntrance, -5, -3, 13, 14, 13);
class CastleSmallCorridorCrossing extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nescsc', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 0, true); this.left(s, b, r, 0, 1, true); this.right(s, b, r, 0, 1, true); }
}
CastleSmallCorridorCrossing.create = simple(CastleSmallCorridorCrossing, -1, 0, 5, 7, 5);
class CastleSmallCorridorLeftTurn extends NBPiece {
  constructor(gd, bb, d, r) { super('minecraft:nesclt', gd, bb); this.setOrientation(d); this.isNeedingChest = r.nextIntBound(3) === 0; }
  extra() { return { Chest: +this.isNeedingChest }; }
  addChildren(s, b, r) { this.left(s, b, r, 0, 1, true); }
}
CastleSmallCorridorLeftTurn.create = simple(CastleSmallCorridorLeftTurn, -1, 0, 5, 7, 5);
class CastleSmallCorridor extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nesc', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 1, 0, true); }
}
CastleSmallCorridor.create = simple(CastleSmallCorridor, -1, 0, 5, 7, 5);
class CastleSmallCorridorRightTurn extends NBPiece {
  constructor(gd, bb, d, r) { super('minecraft:nescrt', gd, bb); this.setOrientation(d); this.isNeedingChest = r.nextIntBound(3) === 0; }
  extra() { return { Chest: +this.isNeedingChest }; }
  addChildren(s, b, r) { this.right(s, b, r, 0, 1, true); }
}
CastleSmallCorridorRightTurn.create = simple(CastleSmallCorridorRightTurn, -1, 0, 5, 7, 5);
class CastleStalkRoom extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:necsr', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 5, 3, true); this.forward(s, b, r, 5, 11, true); }
}
CastleStalkRoom.create = simple(CastleStalkRoom, -5, -3, 13, 14, 13);
class MonsterThrone extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nemt', gd, bb); this.setOrientation(d); this.hasPlacedSpawner = false; }
  extra() { return { Mob: +this.hasPlacedSpawner }; }
}
MonsterThrone.create = simple(MonsterThrone, -2, 0, 7, 8, 9);
class RoomCrossing extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nerc', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.forward(s, b, r, 2, 0, false); this.left(s, b, r, 0, 2, false); this.right(s, b, r, 0, 2, false); }
}
RoomCrossing.create = simple(RoomCrossing, -2, 0, 7, 9, 7);
class StairsRoom extends NBPiece {
  constructor(gd, bb, d) { super('minecraft:nesr', gd, bb); this.setOrientation(d); }
  addChildren(s, b, r) { this.right(s, b, r, 6, 2, false); }
}
StairsRoom.create = simple(StairsRoom, -2, 0, 7, 11, 7);
// StartPiece: a bridge crossing (same piece id) at y 64 holding the generation state
class StartPiece extends BridgeCrossing {
  constructor(r, x, z) {
    const d = randomHorizontal(r);
    super(0, new BB(x, 64, z, x + 18, 73, z + 18), d);
    this.previousPiece = null; this.pending = [];
    this.bridge = BRIDGE_WEIGHTS(); this.castle = CASTLE_WEIGHTS();
  }
}

const W = (cls, weight, max, allowInRow = false) => ({ cls, weight, max, allowInRow, count: 0 });
const BRIDGE_WEIGHTS = () => [W(BridgeStraight, 30, 0, true), W(BridgeCrossing, 10, 4), W(RoomCrossing, 10, 4), W(StairsRoom, 10, 3), W(MonsterThrone, 5, 2), W(CastleEntrance, 5, 1)];
const CASTLE_WEIGHTS = () => [W(CastleSmallCorridor, 25, 0, true), W(CastleSmallCorridorCrossing, 15, 5), W(CastleSmallCorridorRightTurn, 5, 10),
  W(CastleSmallCorridorLeftTurn, 5, 10), W(CastleCorridorStairs, 10, 3, true), W(CastleCorridorTBalcony, 7, 2), W(CastleStalkRoom, 5, 2)];
const valid = w => w.max === 0 || w.count < w.max;

function generatePiece(s, list, b, r, x, y, z, d, depth) {
  let any = false, total = 0;
  for (const w of list) { if (w.max > 0 && w.count < w.max) any = true; total += w.weight; }
  if (any && total > 0 && depth <= 30) {
    for (let attempt = 0; attempt < 5; attempt++) {
      let sel = r.nextIntBound(total);
      for (const w of list) {
        sel -= w.weight;
        if (sel < 0) {
          if (!valid(w) || (w === s.previousPiece && !w.allowInRow)) break;
          const p = w.cls.create(b, r, x, y, z, d, depth);
          if (p) {
            w.count++; s.previousPiece = w;
            if (!valid(w)) list.splice(list.indexOf(w), 1);
            return p;
          }
        }
      }
    }
  }
  return BridgeEndFiller.create(b, r, x, y, z, d, depth);
}

export function fortress(ctx) {
  return {
    pos: [ctx.minX, 64, ctx.minZ],
    pieces: () => {
      const r = ctx.random, b = new PiecesBuilder();
      const start = new StartPiece(r, ctx.minX + 2, ctx.minZ + 2);
      b.add(start);
      start.addChildren(start, b, r);
      while (start.pending.length) { const p = start.pending.splice(r.nextIntBound(start.pending.length), 1)[0]; p.addChildren(start, b, r); }
      b.moveInsideHeights(r, 48, 70);
      return b.pieces;
    },
  };
}
export const PIECE_CLASSES = [BridgeCrossing, BridgeEndFiller, BridgeStraight, CastleCorridorStairs, CastleCorridorTBalcony, CastleEntrance, CastleSmallCorridorCrossing,
  CastleSmallCorridorLeftTurn, CastleSmallCorridor, CastleSmallCorridorRightTurn, CastleStalkRoom, MonsterThrone, RoomCrossing, StairsRoom];
