// Ocean monument: the building's room layout (5x5x3 room graph with randomly closed openings, room fitters, wings,
// penthouse) and the block placement of every part, on PieceWriter. Installs place(w, random) on simple.js's MonumentBuilding.
import { MonumentBuilding } from './simple.js';
import { Piece } from './pieces.js';
import { PieceWriter } from './piecewriter.js';
import { BB, NORTH, SOUTH, WEST, EAST, isZAxis, shuffle } from './util.js';

const D = 0, U = 1, N = 2, S = 3, W = 4, E = 5;
const STEP = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]], OPP = [1, 0, 3, 2, 5, 4];
const GRAY = 'minecraft:prismarine', LIGHT = 'minecraft:prismarine_bricks', BLACK = 'minecraft:dark_prismarine', LAMP = 'minecraft:sea_lantern';
const WATER = 'minecraft:water[level=0]', AIR = 'minecraft:air';
const KEEP = new Set(['minecraft:ice', 'minecraft:packed_ice', 'minecraft:blue_ice', 'minecraft:water']);
const idx = (x, y, z) => y * 25 + z * 5 + x;

// ---------------------------------------------------------------- room graph
class Room {
  constructor(index) { this.index = index; this.conn = new Array(6).fill(null); this.open = new Array(6).fill(false); this.claimed = false; this.isSource = false; this.scan = 0; }
  link(d, r) { this.conn[d] = r; r.conn[OPP[d]] = this; }
  updateOpenings() { for (let i = 0; i < 6; i++) this.open[i] = this.conn[i] !== null; }
  findSource(scan) {
    if (this.isSource) return true;
    this.scan = scan;
    for (let i = 0; i < 6; i++) if (this.conn[i] && this.open[i] && this.conn[i].scan !== scan && this.conn[i].findSource(scan)) return true;
    return false;
  }
  get special() { return this.index >= 75; }
  countOpenings() { let c = 0; for (const o of this.open) if (o) c++; return c; }
}
function roomGraph(r, b) {
  const grid = new Array(75).fill(null);
  for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) { grid[idx(x, 0, z)] = new Room(idx(x, 0, z)); }
  for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) { grid[idx(x, 1, z)] = new Room(idx(x, 1, z)); }
  for (let x = 1; x < 4; x++) for (let z = 0; z < 2; z++) { grid[idx(x, 2, z)] = new Room(idx(x, 2, z)); }
  b.sourceRoom = grid[idx(2, 0, 0)];
  for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) for (let y = 0; y < 3; y++) {
    const room = grid[idx(x, y, z)];
    if (!room) continue;
    for (let d = 0; d < 6; d++) {
      const nx = x + STEP[d][0], ny = y + STEP[d][1], nz = z + STEP[d][2];
      if (nx < 0 || nx >= 5 || nz < 0 || nz >= 5 || ny < 0 || ny >= 3) continue;
      const n = grid[idx(nx, ny, nz)];
      if (n) room.link(nz === z ? d : OPP[d], n);   // north/south links are stored flipped (the grid's z runs against the piece's)
    }
  }
  const roof = new Room(1003), left = new Room(1001), right = new Room(1002);
  grid[idx(2, 2, 0)].link(U, roof); grid[idx(0, 1, 0)].link(S, left); grid[idx(4, 1, 0)].link(S, right);
  roof.claimed = left.claimed = right.claimed = true;
  b.sourceRoom.isSource = true;
  const core = b.coreRoom = grid[idx(r.nextIntBound(4), 0, 2)];
  core.claimed = true;
  for (const path of [[E], [N], [E, N], [U], [E, U], [N, U], [E, N, U]]) { let q = core; for (const d of path) q = q.conn[d]; q.claimed = true; }
  const defs = [];
  for (const room of grid) if (room) { room.updateOpenings(); defs.push(room); }
  roof.updateOpenings();
  shuffle(defs, r);
  let scan = 1;
  for (const def of defs) {
    let closed = 0, attempts = 0;
    while (closed < 2 && attempts < 5) {
      attempts++;
      const f = r.nextIntBound(6);
      if (!def.open[f]) continue;
      const of = OPP[f];
      def.open[f] = false; def.conn[f].open[of] = false;
      if (def.findSource(scan++) && def.conn[f].findSource(scan++)) closed++;
      else { def.open[f] = true; def.conn[f].open[of] = true; }
    }
  }
  defs.push(roof, left, right);
  return defs;
}

// ---------------------------------------------------------------- room pieces (box in grid units relative to the building)
class MonumentRoom extends Piece {
  constructor(kind, dir, def, w, h, d, extra = {}) {
    const i = def.index, rx = i % 5, rz = (i / 5 | 0) % 5, ry = i / 25 | 0;
    const W = w * 8, H = h * 4, Dp = d * 8;
    const bb = isZAxis(dir) ? new BB(0, 0, 0, W - 1, H - 1, Dp - 1) : new BB(0, 0, 0, Dp - 1, H - 1, W - 1);
    switch (dir) {
      case NORTH: bb.move(rx * 8, ry * 4, -(rz + d) * 8 + 1); break;
      case SOUTH: bb.move(rx * 8, ry * 4, rz * 8); break;
      case WEST: bb.move(-(rz + d) * 8 + 1, ry * 4, rx * 8); break;
      default: bb.move(rz * 8, ry * 4, rx * 8);
    }
    super('minecraft:om' + kind, 1, bb);
    this.setOrientation(dir); this.def = def; Object.assign(this, extra);
  }
}
class BoxPiece extends Piece {
  constructor(kind, dir, bb, extra = {}) { super('minecraft:om' + kind, 1, bb); this.setOrientation(dir); Object.assign(this, extra); }
}
const FITTERS = [
  { fits: d => d.open[E] && !d.conn[E].claimed && d.open[U] && !d.conn[U].claimed && d.conn[E].open[U] && !d.conn[E].conn[U].claimed,
    make: (dir, d) => { d.claimed = d.conn[E].claimed = d.conn[U].claimed = d.conn[E].conn[U].claimed = true; return new MonumentRoom('dxyr', dir, d, 2, 2, 1); } },
  { fits: d => d.open[N] && !d.conn[N].claimed && d.open[U] && !d.conn[U].claimed && d.conn[N].open[U] && !d.conn[N].conn[U].claimed,
    make: (dir, d) => { d.claimed = d.conn[N].claimed = d.conn[U].claimed = d.conn[N].conn[U].claimed = true; return new MonumentRoom('dyzr', dir, d, 1, 2, 2); } },
  { fits: d => d.open[N] && !d.conn[N].claimed,
    make: (dir, d) => { let s = d; if (!d.open[N] || d.conn[N].claimed) s = d.conn[S]; s.claimed = s.conn[N].claimed = true; return new MonumentRoom('dzr', dir, s, 1, 1, 2); } },
  { fits: d => d.open[E] && !d.conn[E].claimed, make: (dir, d) => { d.claimed = d.conn[E].claimed = true; return new MonumentRoom('dxr', dir, d, 2, 1, 1); } },
  { fits: d => d.open[U] && !d.conn[U].claimed, make: (dir, d) => { d.claimed = d.conn[U].claimed = true; return new MonumentRoom('dyr', dir, d, 1, 2, 1); } },
  { fits: d => !d.open[W] && !d.open[E] && !d.open[N] && !d.open[S] && !d.open[U], make: (dir, d) => { d.claimed = true; return new MonumentRoom('simplet', dir, d, 1, 1, 1); } },
  { fits: () => true, make: (dir, d, r) => { d.claimed = true; return new MonumentRoom('simple', dir, d, 1, 1, 1, { mainDesign: r.nextIntBound(3) }); } },
];
// MonumentBuilding constructor (after the orientation pick): rooms, wings, penthouse
function layout(b) {
  const r = b.random, dir = b.o;
  const defs = roomGraph(r, b);
  b.sourceRoom.claimed = true;
  const kids = [new MonumentRoom('entry', dir, b.sourceRoom, 1, 1, 1), new MonumentRoom('cr', dir, b.coreRoom, 2, 2, 2)];
  for (const d of defs) {
    if (d.claimed || d.special) continue;
    for (const f of FITTERS) if (f.fits(d)) { kids.push(f.make(dir, d, r)); break; }
  }
  const off = [b.worldX(9, 22), b.worldY(0), b.worldZ(9, 22)];
  for (const k of kids) k.bb.move(off[0], off[1], off[2]);
  const wp = (x, y, z) => [b.worldX(x, z), b.worldY(y), b.worldZ(x, z)];
  let wing = r.nextInt();
  kids.push(new BoxPiece('wr', dir, BB.fromCorners(wp(1, 1, 1), wp(23, 8, 21)), { mainDesign: wing++ & 1 }));
  kids.push(new BoxPiece('wr', dir, BB.fromCorners(wp(34, 1, 1), wp(56, 8, 21)), { mainDesign: wing & 1 }));
  kids.push(new BoxPiece('penthouse', dir, BB.fromCorners(wp(22, 13, 22), wp(35, 17, 35))));
  return kids;
}

// ---------------------------------------------------------------- shared placement helpers
function helpers(w) {
  const box = (a, b, c, d, e, f, s) => w.generateBox(a, b, c, d, e, f, s, s, false);
  const water = (a, b, c, d, e, f) => {
    for (let y = b; y <= e; y++) for (let x = a; x <= d; x++) for (let z = c; z <= f; z++) {
      const s = w.getBlock(x, y, z), n = s.replace(/\[.*/, '');
      if (KEEP.has(n)) continue;
      w.placeBlock(w.p.worldY(y) >= w.e.seaLevel && s !== WATER ? AIR : WATER, x, y, z);
    }
  };
  const onFill = (a, b, c, d, e, f, s) => { for (let y = b; y <= e; y++) for (let x = a; x <= d; x++) for (let z = c; z <= f; z++) if (w.getBlock(x, y, z) === WATER) w.placeBlock(s, x, y, z); };
  const floor = (xo, zo, down) => {
    if (!down) return box(xo, 0, zo, xo + 7, 0, zo + 7, GRAY);
    box(xo, 0, zo, xo + 2, 0, zo + 7, GRAY); box(xo + 5, 0, zo, xo + 7, 0, zo + 7, GRAY);
    box(xo + 3, 0, zo, xo + 4, 0, zo + 2, GRAY); box(xo + 3, 0, zo + 5, xo + 4, 0, zo + 7, GRAY);
    box(xo + 3, 0, zo + 2, xo + 4, 0, zo + 2, LIGHT); box(xo + 3, 0, zo + 5, xo + 4, 0, zo + 5, LIGHT);
    box(xo + 2, 0, zo + 3, xo + 2, 0, zo + 4, LIGHT); box(xo + 5, 0, zo + 3, xo + 5, 0, zo + 4, LIGHT);
  };
  const hits = (x0, z0, x1, z1) => {
    const p = w.p, ax = p.worldX(x0, z0), az = p.worldZ(x0, z0), bx = p.worldX(x1, z1), bz = p.worldZ(x1, z1);
    return w.bb.intersectsXZ(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
  };
  const P = (s, x, y, z) => w.placeBlock(s, x, y, z);
  return { box, water, onFill, floor, hits, P };
}

// ---------------------------------------------------------------- the building shell
function building(w, r) {
  const { box, water, hits, P } = helpers(w), b = this;
  water(0, 0, 0, 58, Math.max(w.e.seaLevel, 64) - b.bb.minY, 58);
  // wings
  for (const [flip, xo] of [[false, 0], [true, 33]]) {
    if (!hits(xo, 0, xo + 23, 20)) continue;
    box(xo, 0, 0, xo + 24, 0, 20, GRAY); water(xo, 1, 0, xo + 24, 10, 20);
    for (let i = 0; i < 4; i++) {
      box(xo + i, i + 1, i, xo + i, i + 1, 20, LIGHT); box(xo + i + 7, i + 5, i + 7, xo + i + 7, i + 5, 20, LIGHT);
      box(xo + 17 - i, i + 5, i + 7, xo + 17 - i, i + 5, 20, LIGHT); box(xo + 24 - i, i + 1, i, xo + 24 - i, i + 1, 20, LIGHT);
      box(xo + i + 1, i + 1, i, xo + 23 - i, i + 1, i, LIGHT); box(xo + i + 8, i + 5, i + 7, xo + 16 - i, i + 5, i + 7, LIGHT);
    }
    box(xo + 4, 4, 4, xo + 6, 4, 20, GRAY); box(xo + 7, 4, 4, xo + 17, 4, 6, GRAY); box(xo + 18, 4, 4, xo + 20, 4, 20, GRAY); box(xo + 11, 8, 11, xo + 13, 8, 20, GRAY);
    P(LIGHT, xo + 12, 9, 12); P(LIGHT, xo + 12, 9, 15); P(LIGHT, xo + 12, 9, 18);
    const lp = xo + (flip ? 19 : 5), rp = xo + (flip ? 5 : 19);
    for (let z = 20; z >= 5; z -= 3) P(LIGHT, lp, 5, z);
    for (let z = 19; z >= 7; z -= 3) P(LIGHT, rp, 5, z);
    for (let i = 0; i < 4; i++) P(LIGHT, flip ? xo + 24 - (17 - i * 3) : xo + 17 - i * 3, 5, 5);
    P(LIGHT, rp, 5, 5);
    box(xo + 11, 1, 12, xo + 13, 7, 12, GRAY); box(xo + 12, 1, 11, xo + 12, 7, 13, GRAY);
  }
  // entrance arches
  if (hits(22, 5, 35, 17)) {
    water(25, 0, 0, 32, 8, 20);
    for (let i = 0; i < 4; i++) {
      const z = 5 + i * 4;
      box(24, 2, z, 24, 4, z, LIGHT); box(22, 4, z, 23, 4, z, LIGHT); P(LIGHT, 25, 5, z); P(LIGHT, 26, 6, z); P(LAMP, 26, 5, z);
      box(33, 2, z, 33, 4, z, LIGHT); box(34, 4, z, 35, 4, z, LIGHT); P(LIGHT, 32, 5, z); P(LIGHT, 31, 6, z); P(LAMP, 31, 5, z);
      box(27, 6, z, 30, 6, z, GRAY);
    }
  }
  // entrance wall
  if (hits(15, 20, 42, 21)) {
    box(15, 0, 21, 42, 0, 21, GRAY); water(26, 1, 21, 31, 3, 21);
    for (const [a, y, c] of [[21, 12, 36], [17, 11, 40], [16, 10, 41]]) box(a, y, 21, c, y, 21, GRAY);
    box(15, 7, 21, 42, 9, 21, GRAY);
    for (const [a, y, c] of [[16, 6, 41], [17, 5, 40], [21, 4, 36], [22, 3, 26], [31, 3, 35], [23, 2, 25], [32, 2, 34]]) box(a, y, 21, c, y, 21, GRAY);
    box(28, 4, 20, 29, 4, 21, LIGHT);
    for (const [x, y] of [[27, 3], [30, 3], [26, 2], [31, 2], [25, 1], [32, 1]]) P(LIGHT, x, y, 21);
    for (let i = 0; i < 7; i++) { P(BLACK, 28 - i, 6 + i, 21); P(BLACK, 29 + i, 6 + i, 21); }
    for (let i = 0; i < 4; i++) { P(BLACK, 28 - i, 9 + i, 21); P(BLACK, 29 + i, 9 + i, 21); }
    P(BLACK, 28, 12, 21); P(BLACK, 29, 12, 21);
    for (let i = 0; i < 3; i++) { P(BLACK, 22 - i * 2, 8, 21); P(BLACK, 22 - i * 2, 9, 21); P(BLACK, 35 + i * 2, 8, 21); P(BLACK, 35 + i * 2, 9, 21); }
    for (const [a, b2, c, e] of [[15, 13, 42, 15], [15, 1, 15, 6], [16, 1, 16, 5], [17, 1, 20, 4], [21, 1, 21, 3], [22, 1, 22, 2], [23, 1, 24, 1], [42, 1, 42, 6], [41, 1, 41, 5],
      [37, 1, 40, 4], [36, 1, 36, 3], [33, 1, 34, 1], [35, 1, 35, 2]]) water(a, b2, 21, c, e, 21);
  }
  // roof
  if (hits(21, 21, 36, 36)) {
    box(21, 0, 22, 36, 0, 36, GRAY); water(21, 1, 22, 36, 23, 36);
    for (let i = 0; i < 4; i++) {
      box(21 + i, 13 + i, 21 + i, 36 - i, 13 + i, 21 + i, LIGHT); box(21 + i, 13 + i, 36 - i, 36 - i, 13 + i, 36 - i, LIGHT);
      box(21 + i, 13 + i, 22 + i, 21 + i, 13 + i, 35 - i, LIGHT); box(36 - i, 13 + i, 22 + i, 36 - i, 13 + i, 35 - i, LIGHT);
    }
    box(25, 16, 25, 32, 16, 32, GRAY);
    for (const [x, z] of [[25, 25], [32, 25], [25, 32], [32, 32]]) box(x, 17, z, x, 19, z, LIGHT);
    for (const [ax, az, bx, bz] of [[26, 26, 27, 27], [26, 31, 27, 30], [31, 31, 30, 30], [31, 26, 30, 27]]) { P(LIGHT, ax, 20, az); P(LIGHT, bx, 21, bz); P(LAMP, bx, 20, bz); }
    box(28, 21, 27, 29, 21, 27, GRAY); box(27, 21, 28, 27, 21, 29, GRAY); box(28, 21, 30, 29, 21, 30, GRAY); box(30, 21, 28, 30, 21, 29, GRAY);
  }
  // lower wall
  if (hits(0, 21, 6, 58)) {
    box(0, 0, 21, 6, 0, 57, GRAY); water(0, 1, 21, 6, 7, 57); box(4, 4, 21, 6, 4, 53, GRAY);
    for (let i = 0; i < 4; i++) box(i, i + 1, 21, i, i + 1, 57 - i, LIGHT);
    for (let z = 23; z < 53; z += 3) P(LIGHT, 5, 5, z);
    P(LIGHT, 5, 5, 52);
    for (let i = 0; i < 4; i++) box(i, i + 1, 21, i, i + 1, 57 - i, LIGHT);
    box(4, 1, 52, 6, 3, 52, GRAY); box(5, 1, 51, 5, 3, 53, GRAY);
  }
  if (hits(51, 21, 58, 58)) {
    box(51, 0, 21, 57, 0, 57, GRAY); water(51, 1, 21, 57, 7, 57); box(51, 4, 21, 53, 4, 53, GRAY);
    for (let i = 0; i < 4; i++) box(57 - i, i + 1, 21, 57 - i, i + 1, 57 - i, LIGHT);
    for (let z = 23; z < 53; z += 3) P(LIGHT, 52, 5, z);
    P(LIGHT, 52, 5, 52);
    box(51, 1, 52, 53, 3, 52, GRAY); box(52, 1, 51, 52, 3, 53, GRAY);
  }
  if (hits(0, 51, 57, 57)) {
    box(7, 0, 51, 50, 0, 57, GRAY); water(7, 1, 51, 50, 10, 57);
    for (let i = 0; i < 4; i++) box(i + 1, i + 1, 57 - i, 56 - i, i + 1, 57 - i, LIGHT);
  }
  // middle wall
  if (hits(7, 21, 13, 50)) {
    box(7, 0, 21, 13, 0, 50, GRAY); water(7, 1, 21, 13, 10, 50); box(11, 8, 21, 13, 8, 53, GRAY);
    for (let i = 0; i < 4; i++) box(i + 7, i + 5, 21, i + 7, i + 5, 54, LIGHT);
    for (let z = 21; z <= 45; z += 3) P(LIGHT, 12, 9, z);
  }
  if (hits(44, 21, 50, 54)) {
    box(44, 0, 21, 50, 0, 50, GRAY); water(44, 1, 21, 50, 10, 50); box(44, 8, 21, 46, 8, 53, GRAY);
    for (let i = 0; i < 4; i++) box(50 - i, i + 5, 21, 50 - i, i + 5, 54, LIGHT);
    for (let z = 21; z <= 45; z += 3) P(LIGHT, 45, 9, z);
  }
  if (hits(8, 44, 49, 54)) {
    box(14, 0, 44, 43, 0, 50, GRAY); water(14, 1, 44, 43, 10, 50);
    for (let x = 12; x <= 45; x += 3) {
      P(LIGHT, x, 9, 45); P(LIGHT, x, 9, 52);
      if (x === 12 || x === 18 || x === 24 || x === 33 || x === 39 || x === 45)
        for (const [y, z] of [[9, 47], [9, 50], [10, 45], [10, 46], [10, 51], [10, 52], [11, 47], [11, 50], [12, 48], [12, 49]]) P(LIGHT, x, y, z);
    }
    for (let i = 0; i < 3; i++) box(8 + i, 5 + i, 54, 49 - i, 5 + i, 54, GRAY);
    box(11, 8, 54, 46, 8, 54, LIGHT); box(14, 8, 44, 43, 8, 53, GRAY);
  }
  // upper wall
  if (hits(14, 21, 20, 43)) {
    box(14, 0, 21, 20, 0, 43, GRAY); water(14, 1, 22, 20, 14, 43); box(18, 12, 22, 20, 12, 39, GRAY); box(18, 12, 21, 20, 12, 21, LIGHT);
    for (let i = 0; i < 4; i++) box(i + 14, i + 9, 21, i + 14, i + 9, 43 - i, LIGHT);
    for (let z = 23; z <= 39; z += 3) P(LIGHT, 19, 13, z);
  }
  if (hits(37, 21, 43, 43)) {
    box(37, 0, 21, 43, 0, 43, GRAY); water(37, 1, 22, 43, 14, 43); box(37, 12, 22, 39, 12, 39, GRAY); box(37, 12, 21, 39, 12, 21, LIGHT);
    for (let i = 0; i < 4; i++) box(43 - i, i + 9, 21, 43 - i, i + 9, 43 - i, LIGHT);
    for (let z = 23; z <= 39; z += 3) P(LIGHT, 38, 13, z);
  }
  if (hits(15, 37, 42, 43)) {
    box(21, 0, 37, 36, 0, 43, GRAY); water(21, 1, 37, 36, 14, 43); box(21, 12, 37, 36, 12, 39, GRAY);
    for (let i = 0; i < 4; i++) box(15 + i, i + 9, 43 - i, 42 - i, i + 9, 43 - i, LIGHT);
    for (let x = 21; x <= 36; x += 3) P(LIGHT, x, 13, 38);
  }
  // pillars under the building
  for (let px = 0; px < 7; px++) {
    let pz = 0;
    while (pz < 7) {
      if (pz === 0 && px === 3) pz = 6;
      const bx = px * 9, bz = pz * 9;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { P(LIGHT, bx + i, 0, bz + j); w.fillColumnDown(LIGHT, bx + i, -1, bz + j); }
      pz += px !== 0 && px !== 6 ? 6 : 1;
    }
  }
  for (let i = 0; i < 5; i++) {
    water(-1 - i, i * 2, -1 - i, -1 - i, 23, 58 + i); water(58 + i, i * 2, -1 - i, 58 + i, 23, 58 + i);
    water(-i, i * 2, -1 - i, 57 + i, 23, -1 - i); water(-i, i * 2, 58 + i, 57 + i, 23, 58 + i);
  }
  b.children ??= layout(b);
  for (const k of b.children) if (k.bb.intersects(w.bb)) k.place(new PieceWriter(k, w.e, w.bb), r);
}

// ---------------------------------------------------------------- rooms
function walls3(box, x0, z0, x1, z1) {   // three bands (light / gray / light) around a 1-high room
  for (const [y, s] of [[3, LIGHT], [2, GRAY], [1, LIGHT]]) { box(x0, y, z0, x0, y, z1, s); box(x1, y, z0, x1, y, z1, s); box(x0 + 1, y, z0, x1, y, z0, s); box(x0 + 1, y, z1, x1 - 1, y, z1, s); }
}
const ROOMS = {
  'minecraft:omcr'(w) {
    const { box, onFill, P } = helpers(w);
    onFill(1, 8, 0, 14, 8, 14, GRAY);
    box(0, 7, 0, 0, 7, 15, LIGHT); box(15, 7, 0, 15, 7, 15, LIGHT); box(1, 7, 0, 15, 7, 0, LIGHT); box(1, 7, 15, 14, 7, 15, LIGHT);
    for (let y = 1; y <= 6; y++) {
      const s = y === 2 || y === 6 ? GRAY : LIGHT;
      for (let x = 0; x <= 15; x += 15) { box(x, y, 0, x, y, 1, s); box(x, y, 6, x, y, 9, s); box(x, y, 14, x, y, 15, s); }
      box(1, y, 0, 1, y, 0, s); box(6, y, 0, 9, y, 0, s); box(14, y, 0, 14, y, 0, s); box(1, y, 15, 14, y, 15, s);
    }
    box(6, 3, 6, 9, 6, 9, BLACK); box(7, 4, 7, 8, 5, 8, 'minecraft:gold_block');
    for (let y = 3; y <= 6; y += 3) for (let x = 6; x <= 9; x += 3) { P(LAMP, x, y, 6); P(LAMP, x, y, 9); }
    for (const [x, z] of [[5, 6], [5, 9], [10, 6], [10, 9], [6, 5], [9, 5], [6, 10], [9, 10]]) box(x, 1, z, x, 2, z, LIGHT);
    for (const [x, z] of [[5, 5], [5, 10], [10, 5], [10, 10]]) box(x, 2, z, x, 6, z, LIGHT);
    for (const b of [[5, 7, 1, 5, 7, 6], [10, 7, 1, 10, 7, 6], [5, 7, 9, 5, 7, 14], [10, 7, 9, 10, 7, 14], [1, 7, 5, 6, 7, 5], [1, 7, 10, 6, 7, 10], [9, 7, 5, 14, 7, 5], [9, 7, 10, 14, 7, 10],
      [2, 1, 2, 2, 1, 3], [3, 1, 2, 3, 1, 2], [13, 1, 2, 13, 1, 3], [12, 1, 2, 12, 1, 2], [2, 1, 12, 2, 1, 13], [3, 1, 13, 3, 1, 13], [13, 1, 12, 13, 1, 13], [12, 1, 13, 12, 1, 13]]) box(...b, LIGHT);
  },
  'minecraft:omdxr'(w) {
    const { box, water, onFill, floor, P } = helpers(w), west = this.def, east = west.conn[E];
    if (west.index / 25 >= 1) { floor(8, 0, east.open[D]); floor(0, 0, west.open[D]); }
    if (!west.conn[U]) onFill(1, 4, 1, 7, 4, 6, GRAY);
    if (!east.conn[U]) onFill(8, 4, 1, 14, 4, 6, GRAY);
    walls3(box, 0, 0, 15, 7);
    box(5, 1, 0, 10, 1, 4, LIGHT); box(6, 2, 0, 9, 2, 3, GRAY); box(5, 3, 0, 10, 3, 4, LIGHT); P(LAMP, 6, 2, 3); P(LAMP, 9, 2, 3);
    if (west.open[S]) water(3, 1, 0, 4, 2, 0);
    if (west.open[N]) water(3, 1, 7, 4, 2, 7);
    if (west.open[W]) water(0, 1, 3, 0, 2, 4);
    if (east.open[S]) water(11, 1, 0, 12, 2, 0);
    if (east.open[N]) water(11, 1, 7, 12, 2, 7);
    if (east.open[E]) water(15, 1, 3, 15, 2, 4);
  },
  'minecraft:omdxyr'(w) {
    const { box, water, onFill, floor, P } = helpers(w), west = this.def, east = west.conn[E], wu = west.conn[U], eu = east.conn[U];
    if (west.index / 25 >= 1) { floor(8, 0, east.open[D]); floor(0, 0, west.open[D]); }
    if (!wu.conn[U]) onFill(1, 8, 1, 7, 8, 6, GRAY);
    if (!eu.conn[U]) onFill(8, 8, 1, 14, 8, 6, GRAY);
    for (let y = 1; y <= 7; y++) { const s = y === 2 || y === 6 ? GRAY : LIGHT; box(0, y, 0, 0, y, 7, s); box(15, y, 0, 15, y, 7, s); box(1, y, 0, 15, y, 0, s); box(1, y, 7, 14, y, 7, s); }
    for (const b of [[2, 1, 3, 2, 7, 4], [3, 1, 2, 4, 7, 2], [3, 1, 5, 4, 7, 5], [13, 1, 3, 13, 7, 4], [11, 1, 2, 12, 7, 2], [11, 1, 5, 12, 7, 5], [5, 1, 3, 5, 3, 4], [10, 1, 3, 10, 3, 4],
      [5, 7, 2, 10, 7, 5], [5, 5, 2, 5, 7, 2], [10, 5, 2, 10, 7, 2], [5, 5, 5, 5, 7, 5], [10, 5, 5, 10, 7, 5]]) box(...b, LIGHT);
    P(LIGHT, 6, 6, 2); P(LIGHT, 9, 6, 2); P(LIGHT, 6, 6, 5); P(LIGHT, 9, 6, 5);
    box(5, 4, 3, 6, 4, 4, LIGHT); box(9, 4, 3, 10, 4, 4, LIGHT);
    P(LAMP, 5, 4, 2); P(LAMP, 5, 4, 5); P(LAMP, 10, 4, 2); P(LAMP, 10, 4, 5);
    for (const [room, y] of [[null, 1], [null, 5]]) {
      const ww = y === 1 ? west : wu, ee = y === 1 ? east : eu;
      if (ww.open[S]) water(3, y, 0, 4, y + 1, 0);
      if (ww.open[N]) water(3, y, 7, 4, y + 1, 7);
      if (ww.open[W]) water(0, y, 3, 0, y + 1, 4);
      if (ee.open[S]) water(11, y, 0, 12, y + 1, 0);
      if (ee.open[N]) water(11, y, 7, 12, y + 1, 7);
      if (ee.open[E]) water(15, y, 3, 15, y + 1, 4);
    }
  },
  'minecraft:omdyr'(w) {
    const { box, onFill, floor } = helpers(w), def = this.def, above = def.conn[U];
    if (def.index / 25 >= 1) floor(0, 0, def.open[D]);
    if (!above.conn[U]) onFill(1, 8, 1, 6, 8, 6, GRAY);
    box(0, 4, 0, 0, 4, 7, LIGHT); box(7, 4, 0, 7, 4, 7, LIGHT); box(1, 4, 0, 6, 4, 0, LIGHT); box(1, 4, 7, 6, 4, 7, LIGHT);
    for (const b of [[2, 4, 1, 2, 4, 2], [1, 4, 2, 1, 4, 2], [5, 4, 1, 5, 4, 2], [6, 4, 2, 6, 4, 2], [2, 4, 5, 2, 4, 6], [1, 4, 5, 1, 4, 5], [5, 4, 5, 5, 4, 6], [6, 4, 5, 6, 4, 5]]) box(...b, LIGHT);
    let d = def;
    for (let y = 1; y <= 5; y += 4) {
      const side = (open, a, b) => {   // a(…) gives the wall box for 0..7 along the side, b the opening frame
        if (open) b(); else a();
      };
      side(d.open[S], () => { box(0, y, 0, 7, y + 2, 0, LIGHT); box(0, y + 1, 0, 7, y + 1, 0, GRAY); }, () => { box(2, y, 0, 2, y + 2, 0, LIGHT); box(5, y, 0, 5, y + 2, 0, LIGHT); box(3, y + 2, 0, 4, y + 2, 0, LIGHT); });
      side(d.open[N], () => { box(0, y, 7, 7, y + 2, 7, LIGHT); box(0, y + 1, 7, 7, y + 1, 7, GRAY); }, () => { box(2, y, 7, 2, y + 2, 7, LIGHT); box(5, y, 7, 5, y + 2, 7, LIGHT); box(3, y + 2, 7, 4, y + 2, 7, LIGHT); });
      side(d.open[W], () => { box(0, y, 0, 0, y + 2, 7, LIGHT); box(0, y + 1, 0, 0, y + 1, 7, GRAY); }, () => { box(0, y, 2, 0, y + 2, 2, LIGHT); box(0, y, 5, 0, y + 2, 5, LIGHT); box(0, y + 2, 3, 0, y + 2, 4, LIGHT); });
      side(d.open[E], () => { box(7, y, 0, 7, y + 2, 7, LIGHT); box(7, y + 1, 0, 7, y + 1, 7, GRAY); }, () => { box(7, y, 2, 7, y + 2, 2, LIGHT); box(7, y, 5, 7, y + 2, 5, LIGHT); box(7, y + 2, 3, 7, y + 2, 4, LIGHT); });
      d = above;
    }
  },
  'minecraft:omdyzr'(w) {
    const { box, water, onFill, floor } = helpers(w), south = this.def, north = south.conn[N], nu = north.conn[U], su = south.conn[U];
    if (south.index / 25 >= 1) { floor(0, 8, north.open[D]); floor(0, 0, south.open[D]); }
    if (!su.conn[U]) onFill(1, 8, 1, 6, 8, 7, GRAY);
    if (!nu.conn[U]) onFill(1, 8, 8, 6, 8, 14, GRAY);
    for (let y = 1; y <= 7; y++) { const s = y === 2 || y === 6 ? GRAY : LIGHT; box(0, y, 0, 0, y, 15, s); box(7, y, 0, 7, y, 15, s); box(1, y, 0, 6, y, 0, s); box(1, y, 15, 6, y, 15, s); }
    for (let y = 1; y <= 7; y++) box(3, y, 7, 4, y, 8, y === 2 || y === 6 ? LAMP : BLACK);
    if (south.open[S]) water(3, 1, 0, 4, 2, 0);
    if (south.open[E]) water(7, 1, 3, 7, 2, 4);
    if (south.open[W]) water(0, 1, 3, 0, 2, 4);
    if (north.open[N]) water(3, 1, 15, 4, 2, 15);
    if (north.open[W]) water(0, 1, 11, 0, 2, 12);
    if (north.open[E]) water(7, 1, 11, 7, 2, 12);
    if (su.open[S]) water(3, 5, 0, 4, 6, 0);
    if (su.open[E]) { water(7, 5, 3, 7, 6, 4); box(5, 4, 2, 6, 4, 5, LIGHT); box(6, 1, 2, 6, 3, 2, LIGHT); box(6, 1, 5, 6, 3, 5, LIGHT); }
    if (su.open[W]) { water(0, 5, 3, 0, 6, 4); box(1, 4, 2, 2, 4, 5, LIGHT); box(1, 1, 2, 1, 3, 2, LIGHT); box(1, 1, 5, 1, 3, 5, LIGHT); }
    if (nu.open[N]) water(3, 5, 15, 4, 6, 15);
    if (nu.open[W]) { water(0, 5, 11, 0, 6, 12); box(1, 4, 10, 2, 4, 13, LIGHT); box(1, 1, 10, 1, 3, 10, LIGHT); box(1, 1, 13, 1, 3, 13, LIGHT); }
    if (nu.open[E]) { water(7, 5, 11, 7, 6, 12); box(5, 4, 10, 6, 4, 13, LIGHT); box(6, 1, 10, 6, 3, 10, LIGHT); box(6, 1, 13, 6, 3, 13, LIGHT); }
  },
  'minecraft:omdzr'(w) {
    const { box, water, onFill, floor, P } = helpers(w), south = this.def, north = south.conn[N];
    if (south.index / 25 >= 1) { floor(0, 8, north.open[D]); floor(0, 0, south.open[D]); }
    if (!south.conn[U]) onFill(1, 4, 1, 6, 4, 7, GRAY);
    if (!north.conn[U]) onFill(1, 4, 8, 6, 4, 14, GRAY);
    for (const [y, s] of [[3, LIGHT], [2, GRAY], [1, LIGHT]]) { box(0, y, 0, 0, y, 15, s); box(7, y, 0, 7, y, 15, s); box(1, y, 0, 7, y, 0, s); box(1, y, 15, 6, y, 15, s); }
    for (const b of [[1, 1, 1, 1, 1, 2], [6, 1, 1, 6, 1, 2], [1, 3, 1, 1, 3, 2], [6, 3, 1, 6, 3, 2], [1, 1, 13, 1, 1, 14], [6, 1, 13, 6, 1, 14], [1, 3, 13, 1, 3, 14], [6, 3, 13, 6, 3, 14],
      [2, 1, 6, 2, 3, 6], [5, 1, 6, 5, 3, 6], [2, 1, 9, 2, 3, 9], [5, 1, 9, 5, 3, 9], [3, 2, 6, 4, 2, 6], [3, 2, 9, 4, 2, 9], [2, 2, 7, 2, 2, 8], [5, 2, 7, 5, 2, 8]]) box(...b, LIGHT);
    P(LAMP, 2, 2, 5); P(LAMP, 5, 2, 5); P(LAMP, 2, 2, 10); P(LAMP, 5, 2, 10);
    P(LIGHT, 2, 3, 5); P(LIGHT, 5, 3, 5); P(LIGHT, 2, 3, 10); P(LIGHT, 5, 3, 10);
    if (south.open[S]) water(3, 1, 0, 4, 2, 0);
    if (south.open[E]) water(7, 1, 3, 7, 2, 4);
    if (south.open[W]) water(0, 1, 3, 0, 2, 4);
    if (north.open[N]) water(3, 1, 15, 4, 2, 15);
    if (north.open[W]) water(0, 1, 11, 0, 2, 12);
    if (north.open[E]) water(7, 1, 11, 7, 2, 12);
  },
  'minecraft:omentry'(w) {
    const { box, water } = helpers(w), def = this.def;
    for (const b of [[0, 3, 0, 2, 3, 7], [5, 3, 0, 7, 3, 7], [0, 2, 0, 1, 2, 7], [6, 2, 0, 7, 2, 7], [0, 1, 0, 0, 1, 7], [7, 1, 0, 7, 1, 7], [0, 1, 7, 7, 3, 7], [1, 1, 0, 2, 3, 0], [5, 1, 0, 6, 3, 0]]) box(...b, LIGHT);
    if (def.open[N]) water(3, 1, 7, 4, 2, 7);
    if (def.open[W]) water(0, 1, 3, 1, 2, 4);
    if (def.open[E]) water(6, 1, 3, 7, 2, 4);
  },
  'minecraft:ompenthouse'(w) {
    const { box, water, P } = helpers(w);
    box(2, -1, 2, 11, -1, 11, LIGHT); box(0, -1, 0, 1, -1, 11, GRAY); box(12, -1, 0, 13, -1, 11, GRAY); box(2, -1, 0, 11, -1, 1, GRAY); box(2, -1, 12, 11, -1, 13, GRAY);
    box(0, 0, 0, 0, 0, 13, LIGHT); box(13, 0, 0, 13, 0, 13, LIGHT); box(1, 0, 0, 12, 0, 0, LIGHT); box(1, 0, 13, 12, 0, 13, LIGHT);
    for (let i = 2; i <= 11; i += 3) { P(LAMP, 0, 0, i); P(LAMP, 13, 0, i); P(LAMP, i, 0, 0); }
    box(2, 0, 3, 4, 0, 9, LIGHT); box(9, 0, 3, 11, 0, 9, LIGHT); box(4, 0, 9, 9, 0, 11, LIGHT);
    P(LIGHT, 5, 0, 8); P(LIGHT, 8, 0, 8); P(LIGHT, 10, 0, 10); P(LIGHT, 3, 0, 10);
    box(3, 0, 3, 3, 0, 7, BLACK); box(10, 0, 3, 10, 0, 7, BLACK); box(6, 0, 10, 7, 0, 10, BLACK);
    for (const x of [3, 10]) for (let z = 2; z <= 8; z += 3) box(x, 0, z, x, 2, z, LIGHT);
    box(5, 0, 10, 5, 2, 10, LIGHT); box(8, 0, 10, 8, 2, 10, LIGHT); box(6, -1, 7, 7, -1, 8, BLACK);
    water(6, -1, 3, 7, -1, 4);
  },
  'minecraft:omsimple'(w, r) {
    const { box, water, onFill, floor, P } = helpers(w), def = this.def, o = def.open;
    if (def.index / 25 >= 1) floor(0, 0, o[D]);
    if (!def.conn[U]) onFill(1, 4, 1, 6, 4, 6, GRAY);
    const pillar = this.mainDesign !== 0 && r.nextBoolean() && !o[D] && !o[U] && def.countOpenings() > 1;
    if (this.mainDesign === 0) {
      for (const [x0, z0, x1, z1, gx, gz, lx, lz] of [[0, 0, 2, 2, 0, 0, 1, 1], [5, 0, 7, 2, 7, 0, 6, 1], [0, 5, 2, 7, 0, 7, 1, 6], [5, 5, 7, 7, 7, 7, 6, 6]]) {
        box(x0, 1, z0, x1, 1, z1, LIGHT); box(x0, 3, z0, x1, 3, z1, LIGHT);
        box(gx, 2, z0, gx, 2, z1, GRAY); box(x0 === gx ? x0 + 1 : x0, 2, gz, x0 === gx ? x1 : x1 - 1, 2, gz, GRAY);
        P(LAMP, lx, 2, lz);
      }
      if (o[S]) box(3, 3, 0, 4, 3, 0, LIGHT); else { box(3, 3, 0, 4, 3, 1, LIGHT); box(3, 2, 0, 4, 2, 0, GRAY); box(3, 1, 0, 4, 1, 1, LIGHT); }
      if (o[N]) box(3, 3, 7, 4, 3, 7, LIGHT); else { box(3, 3, 6, 4, 3, 7, LIGHT); box(3, 2, 7, 4, 2, 7, GRAY); box(3, 1, 6, 4, 1, 7, LIGHT); }
      if (o[W]) box(0, 3, 3, 0, 3, 4, LIGHT); else { box(0, 3, 3, 1, 3, 4, LIGHT); box(0, 2, 3, 0, 2, 4, GRAY); box(0, 1, 3, 1, 1, 4, LIGHT); }
      if (o[E]) box(7, 3, 3, 7, 3, 4, LIGHT); else { box(6, 3, 3, 7, 3, 4, LIGHT); box(7, 2, 3, 7, 2, 4, GRAY); box(6, 1, 3, 7, 1, 4, LIGHT); }
    } else if (this.mainDesign === 1) {
      for (const [x, z] of [[2, 2], [2, 5], [5, 5], [5, 2]]) box(x, 1, z, x, 3, z, LIGHT);
      for (const [x, z] of [[2, 2], [2, 5], [5, 5], [5, 2]]) P(LAMP, x, 2, z);
      for (const b of [[0, 1, 0, 1, 3, 0], [0, 1, 1, 0, 3, 1], [0, 1, 7, 1, 3, 7], [0, 1, 6, 0, 3, 6], [6, 1, 7, 7, 3, 7], [7, 1, 6, 7, 3, 6], [6, 1, 0, 7, 3, 0], [7, 1, 1, 7, 3, 1]]) box(...b, LIGHT);
      for (const [x, z] of [[1, 0], [0, 1], [1, 7], [0, 6], [6, 7], [7, 6], [6, 0], [7, 1]]) P(GRAY, x, 2, z);
      if (!o[S]) { box(1, 3, 0, 6, 3, 0, LIGHT); box(1, 2, 0, 6, 2, 0, GRAY); box(1, 1, 0, 6, 1, 0, LIGHT); }
      if (!o[N]) { box(1, 3, 7, 6, 3, 7, LIGHT); box(1, 2, 7, 6, 2, 7, GRAY); box(1, 1, 7, 6, 1, 7, LIGHT); }
      if (!o[W]) { box(0, 3, 1, 0, 3, 6, LIGHT); box(0, 2, 1, 0, 2, 6, GRAY); box(0, 1, 1, 0, 1, 6, LIGHT); }
      if (!o[E]) { box(7, 3, 1, 7, 3, 6, LIGHT); box(7, 2, 1, 7, 2, 6, GRAY); box(7, 1, 1, 7, 1, 6, LIGHT); }
    } else {
      ringRoom(box);
      if (o[S]) water(3, 1, 0, 4, 2, 0);
      if (o[N]) water(3, 1, 7, 4, 2, 7);
      if (o[W]) water(0, 1, 3, 0, 2, 4);
      if (o[E]) water(7, 1, 3, 7, 2, 4);
    }
    if (pillar) { box(3, 1, 3, 4, 1, 4, LIGHT); box(3, 2, 3, 4, 2, 4, GRAY); box(3, 3, 3, 4, 3, 4, LIGHT); }
  },
  'minecraft:omsimplet'(w, r) {
    const { box, water, onFill, floor } = helpers(w), def = this.def;
    if (def.index / 25 >= 1) floor(0, 0, def.open[D]);
    if (!def.conn[U]) onFill(1, 4, 1, 6, 4, 6, GRAY);
    for (let x = 1; x <= 6; x++) for (let z = 1; z <= 6; z++) {
      if (r.nextIntBound(3) !== 0) { const y0 = 2 + (r.nextIntBound(4) === 0 ? 0 : 1); box(x, y0, z, x, 3, z, 'minecraft:wet_sponge'); }
    }
    ringRoom(box);
    if (def.open[S]) water(3, 1, 0, 4, 2, 0);
  },
  'minecraft:omwr'(w) {
    const { box, P } = helpers(w);
    if (this.mainDesign === 0) {
      for (let i = 0; i < 4; i++) box(10 - i, 3 - i, 20 - i, 12 + i, 3 - i, 20, LIGHT);
      for (const b of [[7, 0, 6, 15, 0, 16], [6, 0, 6, 6, 3, 20], [16, 0, 6, 16, 3, 20], [7, 1, 7, 7, 1, 20], [15, 1, 7, 15, 1, 20], [7, 1, 6, 9, 3, 6], [13, 1, 6, 15, 3, 6],
        [8, 1, 7, 9, 1, 7], [13, 1, 7, 14, 1, 7], [9, 0, 5, 13, 0, 5]]) box(...b, LIGHT);
      box(10, 0, 7, 12, 0, 7, BLACK); box(8, 0, 10, 8, 0, 12, BLACK); box(14, 0, 10, 14, 0, 12, BLACK);
      for (let z = 18; z >= 7; z -= 3) { P(LAMP, 6, 3, z); P(LAMP, 16, 3, z); }
      for (const [x, y, z] of [[10, 0, 10], [12, 0, 10], [10, 0, 12], [12, 0, 12], [8, 3, 6], [14, 3, 6]]) P(LAMP, x, y, z);
      for (const [x, z] of [[4, 4], [18, 4], [4, 18], [18, 18]]) { P(LIGHT, x, 2, z); P(LAMP, x, 1, z); P(LIGHT, x, 0, z); }
      P(LIGHT, 9, 7, 20); P(LIGHT, 13, 7, 20);
      box(6, 0, 21, 7, 4, 21, LIGHT); box(15, 0, 21, 16, 4, 21, LIGHT);
    } else {
      box(9, 3, 18, 13, 3, 20, LIGHT); box(9, 0, 18, 9, 2, 18, LIGHT); box(13, 0, 18, 13, 2, 18, LIGHT);
      for (const x of [9, 13]) { P(LIGHT, x, 6, 20); P(LAMP, x, 5, 20); P(LIGHT, x, 4, 20); }
      box(7, 3, 7, 15, 3, 14, LIGHT);
      for (const x of [10, 12]) { box(x, 0, 10, x, 6, 10, LIGHT); box(x, 0, 12, x, 6, 12, LIGHT); P(LAMP, x, 0, 10); P(LAMP, x, 0, 12); P(LAMP, x, 4, 10); P(LAMP, x, 4, 12); }
      for (const x of [8, 14]) { box(x, 0, 7, x, 2, 7, LIGHT); box(x, 0, 14, x, 2, 14, LIGHT); }
      box(8, 3, 8, 8, 3, 13, BLACK); box(14, 3, 8, 14, 3, 13, BLACK);
    }
  },
};
function ringRoom(box) {   // the dark-striped single room (simple design 2 / sponge room)
  for (const [y, s] of [[1, LIGHT], [2, BLACK], [3, LIGHT]]) { box(0, y, 0, 0, y, 7, s); box(7, y, 0, 7, y, 7, s); box(1, y, 0, 6, y, 0, s); box(1, y, 7, 6, y, 7, s); }
  box(0, 1, 3, 0, 2, 4, BLACK); box(7, 1, 3, 7, 2, 4, BLACK); box(3, 1, 0, 4, 2, 0, BLACK); box(3, 1, 7, 4, 2, 7, BLACK);
}

MonumentBuilding.prototype.place = function (w, r) { building.call(this, w, r); };
for (const C of [MonumentRoom, BoxPiece]) C.prototype.place = function (w, r) { ROOMS[this.type].call(this, w, r); };
export { layout as monumentLayout };
