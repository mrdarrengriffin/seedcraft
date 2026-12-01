// End cities: EndCityStructure (chunk block 7,7; lowest corner of a 5×5 box at least y 60) and EndCityPieces (recursive
// house / tower / bridge / fat-tower generators over end_city/* templates, a ship at most once per city).
// Block placement: place.js 'minecraft:ecp' (template + data markers).
import { BB, transformPos, M_NONE, ROT_NAMES, R_CW90, R_180, R_CCW90 } from './util.js';
import { TemplatePiece } from './simple.js';

class EndCityPiece extends TemplatePiece {
  constructor(ctx, name, pos, rot, overwrite) {
    super('minecraft:ecp', 0, ctx, 'minecraft:end_city/' + name, rot, M_NONE, [0, 0, 0], pos);
    this.name = name; this.overwrite = overwrite;
  }
  move(dx, dy, dz) { super.move(dx, dy, dz); this.tpos[0] += dx; this.tpos[1] += dy; this.tpos[2] += dz; }
  extra() { return { ...super.extra(), Template: this.name, Rot: ROT_NAMES[this.rot], OW: +this.overwrite }; }
}
const rotated = (a, b) => (a + b) & 3;   // Rotation.getRotated

export function end_city(ctx) {
  const r = ctx.random, x = ctx.minX + 7, z = ctx.minZ + 7;
  if (!ctx.couldExistInTerrainColumn(x, z)) return null;
  const rot = r.nextIntBound(4);
  // Structure.getLowestYIn5by5Box
  const ox = rot === R_CW90 || rot === R_180 ? -5 : 5, oz = rot === R_180 || rot === R_CCW90 ? -5 : 5;
  const y = ctx.lowestY(x, z, ox, oz);
  if (y < 60) return null;
  const start = [x, y, z];
  return { pos: start, pieces: () => startHouseTower(ctx, start, rot, r) };
}

function startHouseTower(ctx, origin, rot, r) {
  const st = { ship: false };
  const pieces = [];
  const add = (list, p) => { list.push(p); return p; };
  // addPiece: child at the parent's template position, moved by the offset rotated with the parent's settings
  const piece = (parent, off, name, rotation, ow) => {
    const c = new EndCityPiece(ctx, name, parent.tpos, rotation, ow);
    const o = transformPos(off[0], off[1], off[2], M_NONE, parent.rot, 0, 0);
    c.move(o[0], o[1], o[2]);
    return c;
  };
  function recursive(gen, depth, parent, off, list) {
    if (depth > 8) return false;
    const child = [];
    if (gen(depth, parent, off, child)) {
      let collision = false;
      const tag = r.nextInt();
      for (const c of child) {
        c.gd = tag;
        const hit = list.find(p => p.bb.intersects(c.bb));
        if (hit && hit.gd !== parent.gd) { collision = true; break; }
      }
      if (!collision) { for (const c of child) list.push(c); return true; }
    }
    return false;
  }
  function houseTower(depth, parent, off, list) {
    if (depth > 8) return false;
    const rotation = parent.rot;
    let last = add(list, piece(parent, off, 'base_floor', rotation, true));
    const floors = r.nextIntBound(3);
    if (floors === 0) last = add(list, piece(last, [-1, 4, -1], 'base_roof', rotation, true));
    else if (floors === 1) {
      last = add(list, piece(last, [-1, 0, -1], 'second_floor_2', rotation, false));
      last = add(list, piece(last, [-1, 8, -1], 'second_roof', rotation, false));
      recursive(tower, depth + 1, last, null, list);
    } else {
      last = add(list, piece(last, [-1, 0, -1], 'second_floor_2', rotation, false));
      last = add(list, piece(last, [-1, 4, -1], 'third_floor_2', rotation, false));
      last = add(list, piece(last, [-1, 8, -1], 'third_roof', rotation, true));
      recursive(tower, depth + 1, last, null, list);
    }
    return true;
  }
  const TOWER_BRIDGES = [[0, [1, -1, 0]], [R_CW90, [6, -1, 1]], [R_CCW90, [0, -1, 5]], [R_180, [5, -1, 6]]];
  function tower(depth, parent, off, list) {
    const rotation = parent.rot;
    let last = add(list, piece(parent, [3 + r.nextIntBound(2), -3, 3 + r.nextIntBound(2)], 'tower_base', rotation, true));
    last = add(list, piece(last, [0, 7, 0], 'tower_piece', rotation, true));
    let bridge = r.nextIntBound(3) === 0 ? last : null;
    const h = 1 + r.nextIntBound(3);
    for (let i = 0; i < h; i++) {
      last = add(list, piece(last, [0, 4, 0], 'tower_piece', rotation, true));
      if (i < h - 1 && r.nextBoolean()) bridge = last;
    }
    if (bridge !== null) {
      for (const [br, off2] of TOWER_BRIDGES) {
        if (r.nextBoolean()) {
          const b = add(list, piece(bridge, off2, 'bridge_end', rotated(rotation, br), true));
          recursive(towerBridge, depth + 1, b, null, list);
        }
      }
      last = add(list, piece(last, [-1, 4, -1], 'tower_top', rotation, true));
    } else {
      if (depth !== 7) return recursive(fatTower, depth + 1, last, null, list);
      last = add(list, piece(last, [-1, 4, -1], 'tower_top', rotation, true));
    }
    return true;
  }
  function towerBridge(depth, parent, off, list) {
    const rotation = parent.rot;
    const len = r.nextIntBound(4) + 1;
    let last = add(list, piece(parent, [0, 0, -4], 'bridge_piece', rotation, true));
    last.gd = -1;
    let ny = 0;
    for (let i = 0; i < len; i++) {
      if (r.nextBoolean()) { last = add(list, piece(last, [0, ny, -4], 'bridge_piece', rotation, true)); ny = 0; }
      else {
        if (r.nextBoolean()) last = add(list, piece(last, [0, ny, -4], 'bridge_steep_stairs', rotation, true));
        else last = add(list, piece(last, [0, ny, -8], 'bridge_gentle_stairs', rotation, true));
        ny = 4;
      }
    }
    if (!st.ship && r.nextIntBound(10 - depth) === 0) {
      add(list, piece(last, [-8 + r.nextIntBound(8), ny, -70 + r.nextIntBound(10)], 'ship', rotation, true));
      st.ship = true;
    } else if (!recursive(houseTower, depth + 1, last, [-3, ny + 1, -11], list)) return false;
    last = add(list, piece(last, [4, ny, 0], 'bridge_end', rotated(rotation, R_180), true));
    last.gd = -1;
    return true;
  }
  const FAT_BRIDGES = [[0, [4, -1, 0]], [R_CW90, [12, -1, 4]], [R_CCW90, [0, -1, 8]], [R_180, [8, -1, 12]]];
  function fatTower(depth, parent, off, list) {
    const rotation = parent.rot;
    let last = add(list, piece(parent, [-3, 4, -3], 'fat_tower_base', rotation, true));
    last = add(list, piece(last, [0, 4, 0], 'fat_tower_middle', rotation, true));
    for (let i = 0; i < 2 && r.nextIntBound(3) !== 0; i++) {
      last = add(list, piece(last, [0, 8, 0], 'fat_tower_middle', rotation, true));
      for (const [br, off2] of FAT_BRIDGES) {
        if (r.nextBoolean()) {
          const b = add(list, piece(last, off2, 'bridge_end', rotated(rotation, br), true));
          recursive(towerBridge, depth + 1, b, null, list);
        }
      }
    }
    add(list, piece(last, [-2, 8, -2], 'fat_tower_top', rotation, true));
    return true;
  }

  let last = add(pieces, new EndCityPiece(ctx, 'base_floor', origin, rot, true));
  last = add(pieces, piece(last, [-1, 0, -1], 'second_floor_1', rot, false));
  last = add(pieces, piece(last, [-1, 4, -1], 'third_floor_1', rot, false));
  last = add(pieces, piece(last, [-1, 8, -1], 'third_roof', rot, true));
  recursive(tower, 1, last, null, pieces);
  return pieces;
}
export { BB };
