// Woodland mansions: start position, the 11x11 room planner (corridors grown from the entrance, rooms identified per floor,
// a random stair room into the third floor) and the template piece list (walls, roofs, corridors, carpets, rooms).
import { NORTH, SOUTH, WEST, EAST, UP, R_NONE, R_CW90, R_180, R_CCW90, M_NONE, M_LEFT_RIGHT, M_FRONT_BACK, rotateDir, ROT_NAMES, MIRROR_NAMES, STEP, OPPOSITE,
  CLOCKWISE, COUNTER_CLOCKWISE, FROM2D, HORIZONTAL, shuffle } from './util.js';
import { TemplatePiece } from './simple.js';

class MansionPiece extends TemplatePiece {
  constructor(ctx, name, pos, rot, mirror = M_NONE) { super('minecraft:wmp', 0, ctx, 'minecraft:woodland_mansion/' + name, rot, mirror, [0, 0, 0], pos); this.name = name; }
  extra() { return { TPX: this.tpos[0], TPY: this.tpos[1], TPZ: this.tpos[2], Template: this.name, Rot: ROT_NAMES[this.rot], Mi: MIRROR_NAMES[this.mirrorT] }; }
}

const CORRIDOR = 1, ROOM = 2, START = 3, BLOCKED = 5;
const R1x1 = 65536, R1x2 = 131072, R2x2 = 262144, ORIGIN = 1048576, DOOR = 2097152, STAIRS = 4194304, CORR_FLAG = 8388608, TYPE_MASK = 983040, ID_MASK = 65535;
class Grid {
  constructor(w, h, outside) { this.w = w; this.h = h; this.out = outside; this.g = new Int32Array(w * h); }
  set(x, y, v) { if (x >= 0 && x < this.w && y >= 0 && y < this.h) this.g[x * this.h + y] = v; }
  fill(x0, y0, x1, y1, v) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, v); }
  get(x, y) { return x >= 0 && x < this.w && y >= 0 && y < this.h ? this.g[x * this.h + y] : this.out; }
  setif(x, y, ifv, v) { if (this.get(x, y) === ifv) this.set(x, y, v); }
  edgesTo(x, y, v) { return this.get(x - 1, y) === v || this.get(x + 1, y) === v || this.get(x, y + 1) === v || this.get(x, y - 1) === v; }
}
const isHouse = (g, x, y) => { const v = g.get(x, y); return v >= 1 && v <= 4; };
const sx = d => STEP[d][0], sz = d => STEP[d][2];

// ---------------------------------------------------------------- MansionGrid
function planMansion(r) {
  const ex = 7, ey = 4, base = new Grid(11, 11, BLOCKED);
  base.fill(ex, ey, ex + 1, ey + 1, START); base.fill(ex - 1, ey, ex - 1, ey + 1, ROOM); base.fill(ex + 2, ey - 2, ex + 3, ey + 3, BLOCKED);
  base.fill(ex + 1, ey - 2, ex + 1, ey - 1, CORRIDOR); base.fill(ex + 1, ey + 2, ex + 1, ey + 3, CORRIDOR);
  base.set(ex - 1, ey - 1, CORRIDOR); base.set(ex - 1, ey + 2, CORRIDOR);
  base.fill(0, 0, 11, 1, BLOCKED); base.fill(0, 9, 11, 11, BLOCKED);
  const corridor = (g, x, y, head, depth) => {
    if (depth <= 0) return;
    g.set(x, y, CORRIDOR);
    g.setif(x + sx(head), y + sz(head), 0, CORRIDOR);
    for (let a = 0; a < 8; a++) {
      const nd = FROM2D[r.nextIntBound(4)];
      if (nd !== OPPOSITE[head] && (nd !== EAST || !r.nextBoolean())) {
        const nx = x + sx(head), ny = y + sz(head);
        if (g.get(nx + sx(nd), ny + sz(nd)) === 0 && g.get(nx + sx(nd) * 2, ny + sz(nd) * 2) === 0) { corridor(g, nx + sx(nd), ny + sz(nd), nd, depth - 1); break; }
      }
    }
    const cw = CLOCKWISE[head], ccw = COUNTER_CLOCKWISE[head];
    g.setif(x + sx(cw), y + sz(cw), 0, ROOM); g.setif(x + sx(ccw), y + sz(ccw), 0, ROOM);
    g.setif(x + sx(head) + sx(cw), y + sz(head) + sz(cw), 0, ROOM); g.setif(x + sx(head) + sx(ccw), y + sz(head) + sz(ccw), 0, ROOM);
    g.setif(x + sx(head) * 2, y + sz(head) * 2, 0, ROOM); g.setif(x + sx(cw) * 2, y + sz(cw) * 2, 0, ROOM); g.setif(x + sx(ccw) * 2, y + sz(ccw) * 2, 0, ROOM);
  };
  const cleanEdges = g => {
    let touched = false;
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      if (g.get(x, y) !== 0) continue;
      const n = isHouse(g, x + 1, y) + isHouse(g, x - 1, y) + isHouse(g, x, y + 1) + isHouse(g, x, y - 1);
      if (n >= 3) { g.set(x, y, ROOM); touched = true; }
      else if (n === 2 && isHouse(g, x + 1, y + 1) + isHouse(g, x - 1, y + 1) + isHouse(g, x + 1, y - 1) + isHouse(g, x - 1, y - 1) <= 1) { g.set(x, y, ROOM); touched = true; }
    }
    return touched;
  };
  corridor(base, ex, ey - 2, WEST, 6); corridor(base, ex, ey + 3, WEST, 6); corridor(base, ex - 2, ey - 1, WEST, 3); corridor(base, ex - 2, ey + 2, WEST, 3);
  while (cleanEdges(base));
  const floors = [new Grid(11, 11, BLOCKED), new Grid(11, 11, BLOCKED), new Grid(11, 11, BLOCKED)];
  const identify = (from, rooms) => {
    const list = [];
    for (let y = 0; y < from.h; y++) for (let x = 0; x < from.w; x++) if (from.get(x, y) === ROOM) list.push([x, y]);
    shuffle(list, r);
    let id = 10;
    for (const [x, y] of list) {
      if (rooms.get(x, y) !== 0) continue;
      let x0 = x, x1 = x, y0 = y, y1 = y, type = R1x1;
      const free = (dx, dy) => rooms.get(x + dx, y + dy) === 0 && from.get(x + dx, y + dy) === ROOM;
      if (free(1, 0) && free(0, 1) && free(1, 1)) { x1++; y1++; type = R2x2; }
      else if (free(-1, 0) && free(0, 1) && free(-1, 1)) { x0--; y1++; type = R2x2; }
      else if (free(-1, 0) && free(0, -1) && free(-1, -1)) { x0--; y0--; type = R2x2; }
      else if (free(1, 0)) { x1++; type = R1x2; }
      else if (free(0, 1)) { y1++; type = R1x2; }
      else if (free(-1, 0)) { x0--; type = R1x2; }
      else if (free(0, -1)) { y0--; type = R1x2; }
      let dx = r.nextBoolean() ? x0 : x1, dy = r.nextBoolean() ? y0 : y1, flag = DOOR;
      if (!from.edgesTo(dx, dy, CORRIDOR)) {
        dx = dx === x0 ? x1 : x0; dy = dy === y0 ? y1 : y0;
        if (!from.edgesTo(dx, dy, CORRIDOR)) {
          dy = dy === y0 ? y1 : y0;
          if (!from.edgesTo(dx, dy, CORRIDOR)) {
            dx = dx === x0 ? x1 : x0; dy = dy === y0 ? y1 : y0;
            if (!from.edgesTo(dx, dy, CORRIDOR)) { flag = 0; dx = x0; dy = y0; }
          }
        }
      }
      for (let ry = y0; ry <= y1; ry++) for (let rx = x0; rx <= x1; rx++) rooms.set(rx, ry, rx === dx && ry === dy ? ORIGIN | flag | type | id : type | id);
      id++;
    }
  };
  const m = { base, floors, ex, ey };
  m.isRoomId = (x, y, floor, id) => (floors[floor].get(x, y) & ID_MASK) === id;
  m.roomDir1x2 = (x, y, floor, id) => { for (const d of HORIZONTAL) if (m.isRoomId(x + sx(d), y + sz(d), floor, id)) return d; return null; };
  identify(base, floors[0]); identify(base, floors[1]);
  floors[0].fill(ex + 1, ey, ex + 1, ey + 1, CORR_FLAG); floors[1].fill(ex + 1, ey, ex + 1, ey + 1, CORR_FLAG);
  const third = m.third = new Grid(base.w, base.h, BLOCKED);
  // setupThirdFloor
  const f1 = floors[1], cand = [];
  for (let y = 0; y < third.h; y++) for (let x = 0; x < third.w; x++) { const d = f1.get(x, y); if ((d & TYPE_MASK) === R1x2 && (d & DOOR) === DOOR) cand.push([x, y]); }
  if (!cand.length) third.fill(0, 0, third.w, third.h, BLOCKED);
  else {
    const [px, py] = cand[r.nextIntBound(cand.length)], data = f1.get(px, py);
    f1.set(px, py, data | STAIRS);
    const rd = m.roomDir1x2(px, py, 1, data & ID_MASK), qx = px + sx(rd), qy = py + sz(rd);
    for (let y = 0; y < third.h; y++) for (let x = 0; x < third.w; x++) {
      if (!isHouse(base, x, y)) third.set(x, y, BLOCKED);
      else if (x === px && y === py) third.set(x, y, START);
      else if (x === qx && y === qy) { third.set(x, y, START); floors[2].set(x, y, CORR_FLAG); }
    }
    const dirs = HORIZONTAL.filter(d => third.get(qx + sx(d), qy + sz(d)) === 0);
    if (!dirs.length) { third.fill(0, 0, third.w, third.h, BLOCKED); f1.set(px, py, data); }
    else { const cd = dirs[r.nextIntBound(dirs.length)]; corridor(third, qx + sx(cd), qy + sz(cd), cd, 4); while (cleanEdges(third)); }
  }
  identify(third, floors[2]);
  return m;
}

// ---------------------------------------------------------------- MansionPiecePlacer
const rel = (p, d, n = 1) => [p[0] + STEP[d][0] * n, p[1] + STEP[d][1] * n, p[2] + STEP[d][2] * n];
const up = (p, n = 1) => [p[0], p[1] + n, p[2]];
const rr = (a, b) => (a + b) & 3;   // Rotation.getRotated
const rotPos = (p, rot) => rot === R_CW90 ? [-p[2], p[1], p[0]] : rot === R_180 ? [-p[0], p[1], -p[2]] : rot === R_CCW90 ? [p[2], p[1], -p[0]] : p;
const FLOORS = [
  { r1x1: r => 'a' + (r.nextIntBound(5) + 1), side: r => '1x2_a' + (r.nextIntBound(9) + 1), front: r => '1x2_b' + (r.nextIntBound(5) + 1), secret: r => '1x2_s' + (r.nextIntBound(2) + 1), r2x2: r => '2x2_a' + (r.nextIntBound(4) + 1) },
  { r1x1: r => 'b' + (r.nextIntBound(5) + 1), side: (r, s) => (s ? '1x2_c_stairs' : '1x2_c' + (r.nextIntBound(4) + 1)), front: (r, s) => (s ? '1x2_d_stairs' : '1x2_d' + (r.nextIntBound(5) + 1)),
    secret: r => '1x2_se' + (r.nextIntBound(1) + 1), r2x2: r => '2x2_b' + (r.nextIntBound(5) + 1) },
];
FLOORS[2] = FLOORS[1];

function placePieces(ctx, origin, rotation, m, r) {
  const pieces = [], add = (name, pos, rot, mir = M_NONE) => pieces.push(new MansionPiece(ctx, name, pos, rot, mir));
  const R = d => rotateDir(rotation, d);
  const data = { pos: origin, rot: rotation, wall: 'wall_flat' };
  // entrance
  add('entrance', rel(data.pos, rotateDir(data.rot, WEST), 9), data.rot);
  data.pos = rel(data.pos, rotateDir(data.rot, SOUTH), 16);
  const second = { pos: up(data.pos, 8), rot: data.rot, wall: 'wall_window' };
  const startX = m.ex + 1, startY = m.ey + 1, endX = m.ex + 1, endY = m.ey;
  const wallPiece = d => { add(d.wall, rel(d.pos, rotateDir(d.rot, EAST), 7), d.rot); d.pos = rel(d.pos, rotateDir(d.rot, SOUTH), 8); };
  const turn = d => {
    d.pos = rel(d.pos, rotateDir(d.rot, SOUTH), -1); add('wall_corner', d.pos, d.rot);
    d.pos = rel(d.pos, rotateDir(d.rot, SOUTH), -7); d.pos = rel(d.pos, rotateDir(d.rot, WEST), -6); d.rot = rr(d.rot, R_CW90);
  };
  const innerTurn = d => { d.pos = rel(d.pos, rotateDir(d.rot, SOUTH), 6); d.pos = rel(d.pos, rotateDir(d.rot, EAST), 8); d.rot = rr(d.rot, R_CCW90); };
  const outerWalls = (d, g, dir, x, y, ex, ey) => {
    const start = dir;
    do {
      if (!isHouse(g, x + sx(dir), y + sz(dir))) {
        turn(d); dir = CLOCKWISE[dir];
        if (x !== ex || y !== ey || start !== dir) wallPiece(d);
      } else if (isHouse(g, x + sx(dir) + sx(COUNTER_CLOCKWISE[dir]), y + sz(dir) + sz(COUNTER_CLOCKWISE[dir]))) {
        innerTurn(d); x += sx(dir); y += sz(dir); dir = COUNTER_CLOCKWISE[dir];
      } else {
        x += sx(dir); y += sz(dir);
        if (x !== ex || y !== ey || start !== dir) wallPiece(d);
      }
    } while (x !== ex || y !== ey || start !== dir);
  };
  const base = m.base, third = m.third;
  outerWalls(data, base, SOUTH, startX, startY, endX, endY);
  outerWalls(second, base, SOUTH, startX, startY, endX, endY);
  const td = { pos: up(data.pos, 19), rot: data.rot, wall: 'wall_window' };
  outer: for (let y = 0; y < third.h; y++) for (let x = third.w - 1; x >= 0; x--) {
    if (!isHouse(third, x, y)) continue;
    td.pos = rel(td.pos, R(SOUTH), 8 + (y - startY) * 8); td.pos = rel(td.pos, R(EAST), (x - startX) * 8);
    wallPiece(td); outerWalls(td, third, SOUTH, x, y, x, y);
    break outer;
  }
  // roofs
  const cell = (o, x, y) => rel(rel(o, R(SOUTH), 8 + (y - startY) * 8), R(EAST), (x - startX) * 8);
  const roof = (o, g, above) => {
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      const p = cell(o, x, y), ab = above && isHouse(above, x, y);
      if (!isHouse(g, x, y) || ab) continue;
      add('roof', up(p, 3), rotation);
      if (!isHouse(g, x + 1, y)) add('roof_front', rel(p, R(EAST), 6), rotation);
      if (!isHouse(g, x - 1, y)) add('roof_front', rel(rel(p, R(EAST), 0), R(SOUTH), 7), rr(rotation, R_180));
      if (!isHouse(g, x, y - 1)) add('roof_front', rel(p, R(WEST), 1), rr(rotation, R_CCW90));
      if (!isHouse(g, x, y + 1)) add('roof_front', rel(rel(p, R(EAST), 6), R(SOUTH), 6), rr(rotation, R_CW90));
    }
    if (above) for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      const p = cell(o, x, y);
      if (!isHouse(g, x, y) || !isHouse(above, x, y)) continue;
      if (!isHouse(g, x + 1, y)) add('small_wall', rel(p, R(EAST), 7), rotation);
      if (!isHouse(g, x - 1, y)) add('small_wall', rel(rel(p, R(WEST), 1), R(SOUTH), 6), rr(rotation, R_180));
      if (!isHouse(g, x, y - 1)) add('small_wall', rel(rel(p, R(WEST), 0), R(NORTH), 1), rr(rotation, R_CCW90));
      if (!isHouse(g, x, y + 1)) add('small_wall', rel(rel(p, R(EAST), 6), R(SOUTH), 7), rr(rotation, R_CW90));
      if (!isHouse(g, x + 1, y)) {
        if (!isHouse(g, x, y - 1)) add('small_wall_corner', rel(rel(p, R(EAST), 7), R(NORTH), 2), rotation);
        if (!isHouse(g, x, y + 1)) add('small_wall_corner', rel(rel(p, R(EAST), 8), R(SOUTH), 7), rr(rotation, R_CW90));
      }
      if (!isHouse(g, x - 1, y)) {
        if (!isHouse(g, x, y - 1)) add('small_wall_corner', rel(rel(p, R(WEST), 2), R(NORTH), 1), rr(rotation, R_CCW90));
        if (!isHouse(g, x, y + 1)) add('small_wall_corner', rel(rel(p, R(WEST), 1), R(SOUTH), 8), rr(rotation, R_180));
      }
    }
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      const p = cell(o, x, y), ab = above && isHouse(above, x, y);
      if (!isHouse(g, x, y) || ab) continue;
      if (!isHouse(g, x + 1, y)) {
        const p2 = rel(p, R(EAST), 6);
        if (!isHouse(g, x, y + 1)) add('roof_corner', rel(p2, R(SOUTH), 6), rotation);
        else if (isHouse(g, x + 1, y + 1)) add('roof_inner_corner', rel(p2, R(SOUTH), 5), rotation);
        if (!isHouse(g, x, y - 1)) add('roof_corner', p2, rr(rotation, R_CCW90));
        else if (isHouse(g, x + 1, y - 1)) add('roof_inner_corner', rel(rel(p, R(EAST), 9), R(NORTH), 2), rr(rotation, R_CW90));
      }
      if (!isHouse(g, x - 1, y)) {
        const p2 = rel(rel(p, R(EAST), 0), R(SOUTH), 0);
        if (!isHouse(g, x, y + 1)) add('roof_corner', rel(p2, R(SOUTH), 6), rr(rotation, R_CW90));
        else if (isHouse(g, x - 1, y + 1)) add('roof_inner_corner', rel(rel(p2, R(SOUTH), 8), R(WEST), 3), rr(rotation, R_CCW90));
        if (!isHouse(g, x, y - 1)) add('roof_corner', p2, rr(rotation, R_180));
        else if (isHouse(g, x - 1, y - 1)) add('roof_inner_corner', rel(p2, R(SOUTH), 1), rr(rotation, R_180));
      }
    }
  };
  roof(up(origin, 16), base, third);
  roof(up(origin, 27), third, null);
  // floors: corridors, carpets, room walls/doors, rooms
  for (let fl = 0; fl < 3; fl++) {
    const fo = up(origin, 8 * fl + (fl === 2 ? 3 : 0)), rooms = m.floors[fl], g = fl === 2 ? third : base;
    const southPiece = fl === 0 ? 'carpet_south_1' : 'carpet_south_2', westPiece = fl === 0 ? 'carpet_west_1' : 'carpet_west_2';
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      if (g.get(x, y) !== CORRIDOR) continue;
      const p = cell(fo, x, y);
      add('corridor_floor', p, rotation);
      const c = (dx, dy) => g.get(x + dx, y + dy) === CORRIDOR || (rooms.get(x + dx, y + dy) & CORR_FLAG) === CORR_FLAG;
      if (c(0, -1)) add('carpet_north', up(rel(p, R(EAST), 1)), rotation);
      if (c(1, 0)) add('carpet_east', up(rel(rel(p, R(SOUTH), 1), R(EAST), 5)), rotation);
      if (c(0, 1)) add(southPiece, rel(rel(p, R(SOUTH), 5), R(WEST), 1), rotation);
      if (c(-1, 0)) add(westPiece, rel(rel(p, R(WEST), 1), R(NORTH), 1), rotation);
    }
    const wallP = fl === 0 ? 'indoors_wall_1' : 'indoors_wall_2', doorP = fl === 0 ? 'indoors_door_1' : 'indoors_door_2', col = FLOORS[fl];
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      let tfStart = fl === 2 && g.get(x, y) === START;
      if (g.get(x, y) !== ROOM && !tfStart) continue;
      const d = rooms.get(x, y), type = d & TYPE_MASK, id = d & ID_MASK;
      tfStart = tfStart && (d & CORR_FLAG) === CORR_FLAG;
      const doors = [];
      if ((d & DOOR) === DOOR) for (const dir of HORIZONTAL) if (g.get(x + sx(dir), y + sz(dir)) === CORRIDOR) doors.push(dir);
      let door = null;
      if (doors.length) door = doors[r.nextIntBound(doors.length)];
      else if ((d & ORIGIN) === ORIGIN) door = UP;
      const rp = rel(rel(fo, R(SOUTH), 8 + (y - startY) * 8), R(EAST), -1 + (x - startX) * 8);
      if (isHouse(g, x - 1, y) && !m.isRoomId(x - 1, y, fl, id)) add(door === WEST ? doorP : wallP, rp, rotation);
      if (g.get(x + 1, y) === CORRIDOR && !tfStart) add(door === EAST ? doorP : wallP, rel(rp, R(EAST), 8), rotation);
      if (isHouse(g, x, y + 1) && !m.isRoomId(x, y + 1, fl, id)) add(door === SOUTH ? doorP : wallP, rel(rel(rp, R(SOUTH), 7), R(EAST), 7), rr(rotation, R_CW90));
      if (g.get(x, y - 1) === CORRIDOR && !tfStart) add(door === NORTH ? doorP : wallP, rel(rel(rp, R(NORTH), 1), R(EAST), 7), rr(rotation, R_CW90));
      if (type === R1x1) {
        let pr = R_NONE, name = '1x1_' + col.r1x1(r);
        if (door !== EAST) {
          if (door === NORTH) pr = rr(pr, R_CCW90);
          else if (door === WEST) pr = rr(pr, R_180);
          else if (door === SOUTH) pr = rr(pr, R_CW90);
          else name = '1x1_as' + (r.nextIntBound(4) + 1);
        }
        const z0 = pr === R_CCW90 ? [0, 0, 6] : pr === R_CW90 ? [6, 0, 0] : pr === R_180 ? [6, 0, 6] : [0, 0, 0];
        const o = rotPos([1 + z0[0], 0, z0[2]], rotation);
        add(name, [rp[0] + o[0], rp[1], rp[2] + o[2]], rr(pr, rotation));
      } else if (type === R1x2 && door !== null) {
        const rd = m.roomDir1x2(x, y, fl, id), st = (d & STAIRS) === STAIRS;
        const E_ = n => rel(rp, R(EAST), n);
        if (door === EAST && rd === SOUTH) add(col.side(r, st), E_(1), rotation);
        else if (door === EAST && rd === NORTH) add(col.side(r, st), rel(E_(1), R(SOUTH), 6), rotation, M_LEFT_RIGHT);
        else if (door === WEST && rd === NORTH) add(col.side(r, st), rel(E_(7), R(SOUTH), 6), rr(rotation, R_180));
        else if (door === WEST && rd === SOUTH) add(col.side(r, st), E_(7), rotation, M_FRONT_BACK);
        else if (door === SOUTH && rd === EAST) add(col.side(r, st), E_(1), rr(rotation, R_CW90), M_LEFT_RIGHT);
        else if (door === SOUTH && rd === WEST) add(col.side(r, st), E_(7), rr(rotation, R_CW90));
        else if (door === NORTH && rd === WEST) add(col.side(r, st), rel(E_(7), R(SOUTH), 6), rr(rotation, R_CW90), M_FRONT_BACK);
        else if (door === NORTH && rd === EAST) add(col.side(r, st), rel(E_(1), R(SOUTH), 6), rr(rotation, R_CCW90));
        else if (door === SOUTH && rd === NORTH) add(col.front(r, st), rel(E_(1), R(NORTH), 8), rotation);
        else if (door === NORTH && rd === SOUTH) add(col.front(r, st), rel(E_(7), R(SOUTH), 14), rr(rotation, R_180));
        else if (door === WEST && rd === EAST) add(col.front(r, st), E_(15), rr(rotation, R_CW90));
        else if (door === EAST && rd === WEST) add(col.front(r, st), rel(rel(rp, R(WEST), 7), R(SOUTH), 6), rr(rotation, R_CCW90));
        else if (door === UP && rd === EAST) add(col.secret(r), E_(15), rr(rotation, R_CW90));
        else if (door === UP && rd === SOUTH) add(col.secret(r), rel(E_(1), R(NORTH), 0), rotation);
      } else if (type === R2x2 && door !== null && door !== UP) {
        let rd = CLOCKWISE[door];
        if (!m.isRoomId(x + sx(rd), y + sz(rd), fl, id)) rd = OPPOSITE[rd];
        let e = 0, s = 0, rot = rotation, mir = M_NONE;
        if (door === EAST && rd === SOUTH) e = -7;
        else if (door === EAST && rd === NORTH) { e = -7; s = 6; mir = M_LEFT_RIGHT; }
        else if (door === NORTH && rd === EAST) { e = 1; s = 14; rot = rr(rotation, R_CCW90); }
        else if (door === NORTH && rd === WEST) { e = 7; s = 14; rot = rr(rotation, R_CCW90); mir = M_LEFT_RIGHT; }
        else if (door === SOUTH && rd === WEST) { e = 7; s = -8; rot = rr(rotation, R_CW90); }
        else if (door === SOUTH && rd === EAST) { e = 1; s = -8; rot = rr(rotation, R_CW90); mir = M_LEFT_RIGHT; }
        else if (door === WEST && rd === NORTH) { e = 15; s = 6; rot = rr(rotation, R_180); }
        else if (door === WEST && rd === SOUTH) { e = 15; mir = M_FRONT_BACK; }
        add(col.r2x2(r), rel(rel(rp, R(EAST), e), R(SOUTH), s), rot, mir);
      } else if (type === R2x2 && door === UP) add('2x2_s1', rel(rp, R(EAST), 1), rotation, M_NONE);
    }
  }
  return pieces;
}

// WoodlandMansionStructure.findGenerationPoint
export function woodland_mansion(ctx) {
  const x = ctx.minX + 7, z = ctx.minZ + 7;
  if (!ctx.couldExistInTerrainColumn(x, z)) return null;
  const r = ctx.random, rot = r.nextIntBound(4);
  const [ox, oz] = rot === R_CW90 ? [-5, 5] : rot === R_180 ? [-5, -5] : rot === R_CCW90 ? [5, -5] : [5, 5];
  const y = ctx.lowestY(x, z, ox, oz);
  if (y < 60) return null;
  const origin = [x, y, z];
  return { pos: origin, pieces: () => placePieces(ctx, origin, rot, planMansion(r), r) };
}
