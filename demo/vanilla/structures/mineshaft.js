// Mineshafts (normal + mesa): MineshaftStructure / MineshaftPieces layout.
import { BB, NORTH, SOUTH, WEST, EAST, DATA2D, isZAxis } from './util.js';
import { Piece, PiecesBuilder } from './pieces.js';

class MSPiece extends Piece {
  constructor(type, gd, mst, bb) { super(type, gd, bb); this.mst = mst; }
  extra() { return { MST: this.mst }; }
}

function createRandomShaftPiece(builder, r, x, y, z, dir, gd, mst) {
  const sel = r.nextIntBound(100);
  if (sel >= 80) { const b = findCrossing(builder, r, x, y, z, dir); if (b) return new Crossing(gd, b, dir, mst); }
  else if (sel >= 70) { const b = findStairs(builder, r, x, y, z, dir); if (b) return new Stairs(gd, b, dir, mst); }
  else { const b = findCorridor(builder, r, x, y, z, dir); if (b) return new Corridor(gd, r, b, dir, mst); }
  return null;
}
function generateAndAddPiece(start, builder, r, x, y, z, dir, depth) {
  if (depth > 8) return null;
  if (Math.abs(x - start.bb.minX) <= 80 && Math.abs(z - start.bb.minZ) <= 80) {
    const p = createRandomShaftPiece(builder, r, x, y, z, dir, depth + 1, start.mst);
    if (p) { builder.add(p); p.addChildren(start, builder, r); }
    return p;
  }
  return null;
}

function findCorridor(builder, r, x, y, z, dir) {
  for (let len = r.nextIntBound(3) + 2; len > 0; len--) {
    const L = len * 5;
    const box = dir === SOUTH ? new BB(0, 0, 0, 2, 2, L - 1) : dir === WEST ? new BB(-(L - 1), 0, 0, 0, 2, 2) : dir === EAST ? new BB(0, 0, 0, L - 1, 2, 2) : new BB(0, 0, -(L - 1), 2, 2, 0);
    box.move(x, y, z);
    if (!builder.findCollision(box)) return box;
  }
  return null;
}
class Corridor extends MSPiece {
  constructor(gd, r, bb, dir, mst) {
    super('minecraft:mscorridor', gd, mst, bb);
    this.setOrientation(dir);
    this.hasRails = r.nextIntBound(3) === 0;
    this.spiderCorridor = !this.hasRails && r.nextIntBound(23) === 0;
    this.numSections = (isZAxis(dir) ? bb.zSpan : bb.xSpan) / 5 | 0;
  }
  extra() { return { ...super.extra(), hr: +this.hasRails, sc: +this.spiderCorridor, hps: 0, Num: this.numSections }; }
  addChildren(start, builder, r) {
    const d = this.gd, o = this.o, b = this.bb, sel = r.nextIntBound(4);
    const add = (x, y, z, dir, depth = d) => generateAndAddPiece(start, builder, r, x, y, z, dir, depth);
    switch (o) {
      case SOUTH:
        if (sel <= 1) add(b.minX, b.minY - 1 + r.nextIntBound(3), b.maxZ + 1, o);
        else if (sel === 2) add(b.minX - 1, b.minY - 1 + r.nextIntBound(3), b.maxZ - 3, WEST);
        else add(b.maxX + 1, b.minY - 1 + r.nextIntBound(3), b.maxZ - 3, EAST);
        break;
      case WEST:
        if (sel <= 1) add(b.minX - 1, b.minY - 1 + r.nextIntBound(3), b.minZ, o);
        else if (sel === 2) add(b.minX, b.minY - 1 + r.nextIntBound(3), b.minZ - 1, NORTH);
        else add(b.minX, b.minY - 1 + r.nextIntBound(3), b.maxZ + 1, SOUTH);
        break;
      case EAST:
        if (sel <= 1) add(b.maxX + 1, b.minY - 1 + r.nextIntBound(3), b.minZ, o);
        else if (sel === 2) add(b.maxX - 3, b.minY - 1 + r.nextIntBound(3), b.minZ - 1, NORTH);
        else add(b.maxX - 3, b.minY - 1 + r.nextIntBound(3), b.maxZ + 1, SOUTH);
        break;
      default:
        if (sel <= 1) add(b.minX, b.minY - 1 + r.nextIntBound(3), b.minZ - 1, o);
        else if (sel === 2) add(b.minX - 1, b.minY - 1 + r.nextIntBound(3), b.minZ, WEST);
        else add(b.maxX + 1, b.minY - 1 + r.nextIntBound(3), b.minZ, EAST);
    }
    if (d < 8) {
      if (o !== NORTH && o !== SOUTH) {
        for (let x = b.minX + 3; x + 3 <= b.maxX; x += 5) {
          const s = r.nextIntBound(5);
          if (s === 0) add(x, b.minY, b.minZ - 1, NORTH, d + 1);
          else if (s === 1) add(x, b.minY, b.maxZ + 1, SOUTH, d + 1);
        }
      } else {
        for (let z = b.minZ + 3; z + 3 <= b.maxZ; z += 5) {
          const s = r.nextIntBound(5);
          if (s === 0) add(b.minX - 1, b.minY, z, WEST, d + 1);
          else if (s === 1) add(b.maxX + 1, b.minY, z, EAST, d + 1);
        }
      }
    }
  }
}

function findCrossing(builder, r, x, y, z, dir) {
  const y1 = r.nextIntBound(4) === 0 ? 6 : 2;
  const box = dir === SOUTH ? new BB(-1, 0, 0, 3, y1, 4) : dir === WEST ? new BB(-4, 0, -1, 0, y1, 3) : dir === EAST ? new BB(0, 0, -1, 4, y1, 3) : new BB(-1, 0, -4, 3, y1, 0);
  box.move(x, y, z);
  return builder.findCollision(box) ? null : box;
}
class Crossing extends MSPiece {
  constructor(gd, bb, dir, mst) { super('minecraft:mscrossing', gd, mst, bb); this.direction = dir; this.isTwoFloored = bb.ySpan > 3; }
  extra() { return { ...super.extra(), tf: +this.isTwoFloored, D: DATA2D[this.direction] }; }
  addChildren(start, builder, r) {
    const d = this.gd, b = this.bb, add = (x, y, z, dir) => generateAndAddPiece(start, builder, r, x, y, z, dir, d);
    switch (this.direction) {
      case SOUTH: add(b.minX + 1, b.minY, b.maxZ + 1, SOUTH); add(b.minX - 1, b.minY, b.minZ + 1, WEST); add(b.maxX + 1, b.minY, b.minZ + 1, EAST); break;
      case WEST: add(b.minX + 1, b.minY, b.minZ - 1, NORTH); add(b.minX + 1, b.minY, b.maxZ + 1, SOUTH); add(b.minX - 1, b.minY, b.minZ + 1, WEST); break;
      case EAST: add(b.minX + 1, b.minY, b.minZ - 1, NORTH); add(b.minX + 1, b.minY, b.maxZ + 1, SOUTH); add(b.maxX + 1, b.minY, b.minZ + 1, EAST); break;
      default: add(b.minX + 1, b.minY, b.minZ - 1, NORTH); add(b.minX - 1, b.minY, b.minZ + 1, WEST); add(b.maxX + 1, b.minY, b.minZ + 1, EAST);
    }
    if (this.isTwoFloored) {
      if (r.nextBoolean()) add(b.minX + 1, b.minY + 4, b.minZ - 1, NORTH);
      if (r.nextBoolean()) add(b.minX - 1, b.minY + 4, b.minZ + 1, WEST);
      if (r.nextBoolean()) add(b.maxX + 1, b.minY + 4, b.minZ + 1, EAST);
      if (r.nextBoolean()) add(b.minX + 1, b.minY + 4, b.maxZ + 1, SOUTH);
    }
  }
}

function findStairs(builder, r, x, y, z, dir) {
  const box = dir === SOUTH ? new BB(0, -5, 0, 2, 2, 8) : dir === WEST ? new BB(-8, -5, 0, 0, 2, 2) : dir === EAST ? new BB(0, -5, 0, 8, 2, 2) : new BB(0, -5, -8, 2, 2, 0);
  box.move(x, y, z);
  return builder.findCollision(box) ? null : box;
}
class Stairs extends MSPiece {
  constructor(gd, bb, dir, mst) { super('minecraft:msstairs', gd, mst, bb); this.setOrientation(dir); }
  addChildren(start, builder, r) {
    const d = this.gd, b = this.bb, add = (x, y, z, dir) => generateAndAddPiece(start, builder, r, x, y, z, dir, d);
    switch (this.o) {
      case SOUTH: add(b.minX, b.minY, b.maxZ + 1, SOUTH); break;
      case WEST: add(b.minX - 1, b.minY, b.minZ, WEST); break;
      case EAST: add(b.maxX + 1, b.minY, b.minZ, EAST); break;
      default: add(b.minX, b.minY, b.minZ - 1, NORTH);
    }
  }
}

class Room extends MSPiece {
  constructor(gd, r, west, north, mst) {
    super('minecraft:msroom', gd, mst, new BB(west, 50, north, west + 7 + r.nextIntBound(6), 54 + r.nextIntBound(6), north + 7 + r.nextIntBound(6)));
    this.entrances = [];
  }
  extra() { return { ...super.extra(), Entrances: this.entrances.map(b => b.toArray()) }; }
  move(dx, dy, dz) { super.move(dx, dy, dz); for (const e of this.entrances) e.move(dx, dy, dz); }
  addChildren(start, builder, r) {
    const d = this.gd, b = this.bb;
    let hs = b.ySpan - 3 - 1; if (hs <= 0) hs = 1;
    const side = (span, mk) => {
      let pos = 0;
      while (pos < span) {
        pos += r.nextIntBound(span);
        if (pos + 3 > span) break;
        mk(pos);
        pos += 4;
      }
    };
    side(b.xSpan, pos => { const c = generateAndAddPiece(start, builder, r, b.minX + pos, b.minY + r.nextIntBound(hs) + 1, b.minZ - 1, NORTH, d);
      if (c) this.entrances.push(new BB(c.bb.minX, c.bb.minY, b.minZ, c.bb.maxX, c.bb.maxY, b.minZ + 1)); });
    side(b.xSpan, pos => { const c = generateAndAddPiece(start, builder, r, b.minX + pos, b.minY + r.nextIntBound(hs) + 1, b.maxZ + 1, SOUTH, d);
      if (c) this.entrances.push(new BB(c.bb.minX, c.bb.minY, b.maxZ - 1, c.bb.maxX, c.bb.maxY, b.maxZ)); });
    side(b.zSpan, pos => { const c = generateAndAddPiece(start, builder, r, b.minX - 1, b.minY + r.nextIntBound(hs) + 1, b.minZ + pos, WEST, d);
      if (c) this.entrances.push(new BB(b.minX, c.bb.minY, c.bb.minZ, b.minX + 1, c.bb.maxY, c.bb.maxZ)); });
    side(b.zSpan, pos => { const c = generateAndAddPiece(start, builder, r, b.maxX + 1, b.minY + r.nextIntBound(hs) + 1, b.minZ + pos, EAST, d);
      if (c) this.entrances.push(new BB(b.maxX - 1, c.bb.minY, c.bb.minZ, b.maxX, c.bb.maxY, c.bb.maxZ)); });
  }
}

// MineshaftStructure.findGenerationPoint
export function mineshaft(ctx, def) {
  const r = ctx.random, mst = def.mineshaft_type === 'mesa' ? 1 : 0;
  r.nextDouble();
  const builder = new PiecesBuilder();
  const room = new Room(0, r, ctx.minX + 2, ctx.minZ + 2, mst);
  builder.add(room);
  room.addChildren(room, builder, r);
  let dy;
  if (mst === 1) {
    const c = builder.bb().center();
    const surface = ctx.baseHeight(c[0], c[2], 'WORLD_SURFACE_WG');
    const target = surface <= ctx.seaLevel ? ctx.seaLevel : r.nextIntBound(surface - ctx.seaLevel + 1) + ctx.seaLevel;
    dy = target - c[1];
    builder.offsetY(dy);
  } else dy = builder.moveBelowSeaLevel(ctx.seaLevel, ctx.genMinY, r, 10);   // ChunkGenerator.getMinY (a superflat world: 0)
  return { pos: [ctx.minX + 8, 50 + dy, ctx.minZ], pieces: builder.pieces };
}
export { MSPiece, Corridor, Crossing, Stairs, Room };
