// Neighbour shape updates for structure templates placed with knownShape=false (StructureTemplate.placeInWorld):
// fences, iron bars / glass panes, walls (low/tall sides + post), chests (single/left/right); every other block is
// delegated to `fallback` (the features stage's BlockState.updateShape model) when given.
import { STATES } from '../surface.js';
import { parseState, stateString, blockOf } from './blockstate.js';

const H = ['north', 'south', 'west', 'east'];
const DIR = ['down', 'up', 'north', 'south', 'west', 'east'], OPP = [1, 0, 3, 2, 5, 4];
const D6 = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const CW = { north: 'east', east: 'south', south: 'west', west: 'north' }, CCW = { north: 'west', west: 'south', south: 'east', east: 'north' };
const EXCEPTION = /leaves$|:(barrier|carved_pumpkin|jack_o_lantern|melon|pumpkin)$|shulker_box$/;

export function createStructureShapes(B, tags, fallback = null) {
  const wooden = tags.block('minecraft:wooden_fences'), walls = tags.block('minecraft:walls'), postOverride = tags.block('minecraft:wall_post_override');
  const isBars = n => n === 'minecraft:iron_bars' || /glass_pane$/.test(n) || /copper_bars$/.test(n);
  const gateAligned = (s, d) => { const f = parseState(s).props.facing; return !!f && ((f === 'north' || f === 'south') ? (d === 'west' || d === 'east') : (d === 'north' || d === 'south')); };
  const sturdy = (s, dirIdx) => B.sturdy(STATES.id(s), dirIdx, 0);

  // bottom-face footprint of the block above a wall, as a coverage test on a 16x16 grid of half-pixel samples
  function topFace(s) {
    const n = blockOf(s), p = parseState(s).props, id = STATES.id(s);
    if (B.fullCollision(id)) return () => true;
    if (/_slab$/.test(n)) return p.type === 'top' ? () => false : () => true;
    if (/_carpet$/.test(n)) return () => true;
    if (/_stairs$/.test(n)) {
      if (p.half !== 'top') return () => true;
      const f = p.facing;   // the lower step of an upside-down stair sits on the facing side
      return (x, z) => (f === 'north' ? z < 8 : f === 'south' ? z >= 8 : f === 'west' ? x < 8 : x >= 8);
    }
    if (walls.has(n)) {
      const arm = { north: (x, z) => x >= 5 && x < 11 && z < 11, south: (x, z) => x >= 5 && x < 11 && z >= 5, west: (x, z) => z >= 5 && z < 11 && x < 11, east: (x, z) => z >= 5 && z < 11 && x >= 5 };
      const parts = H.filter(h => p[h] && p[h] !== 'none').map(h => arm[h]);
      if (p.up === 'true') parts.push((x, z) => x >= 4 && x < 12 && z >= 4 && z < 12);
      return (x, z) => parts.some(f => f(x, z));
    }
    return () => false;
  }
  const covers = (face, x0, z0, x1, z1) => { for (let x = x0 + 0.25; x < x1; x += 0.5) for (let z = z0 + 0.25; z < z1; z += 0.5) if (!face(x, z)) return false; return true; };
  const TEST = { post: [7, 7, 9, 9], north: [7, 0, 9, 9], south: [7, 7, 9, 16], west: [0, 7, 9, 9], east: [7, 7, 16, 9] };

  function wallState(L, s, x, y, z, conn) {
    const above = STATES.names[L.getBlock(x, y + 1, z)], face = topFace(above), p = parseState(s).props;
    for (const h of H) p[h] = conn[h] ? (covers(face, ...TEST[h]) ? 'tall' : 'low') : 'none';
    // shouldRaisePost
    const ap = parseState(above).props, n = p.north === 'none', so = p.south === 'none', w = p.west === 'none', e = p.east === 'none';
    let up;
    if (walls.has(blockOf(above)) && ap.up === 'true') up = true;
    else if ((n && so && w && e) || n !== so || w !== e) up = true;
    else if ((p.north === 'tall' && p.south === 'tall') || (p.east === 'tall' && p.west === 'tall')) up = false;
    else up = postOverride.has(blockOf(above)) || covers(face, ...TEST.post);
    p.up = String(up);
    return stateString(blockOf(s), p);
  }

  function updateShape(L, id, x, y, z, d, nid) {
    const s = STATES.names[id], name = blockOf(s), dn = DIR[d];
    const ns = STATES.names[nid], nn = blockOf(ns);
    if (/_fence$/.test(name) && d >= 2) {
      const isWood = wooden.has(name);
      const c = (!EXCEPTION.test(nn) && sturdy(ns, OPP[d])) || (/_fence$/.test(nn) && wooden.has(nn) === isWood) || (/_fence_gate$/.test(nn) && gateAligned(ns, dn));
      const p = parseState(s).props; p[dn] = String(c);
      return STATES.id(stateString(name, p));
    }
    if (isBars(name) && d >= 2) {
      const c = (!EXCEPTION.test(nn) && sturdy(ns, OPP[d])) || isBars(nn) || walls.has(nn);
      const p = parseState(s).props; p[dn] = String(c);
      return STATES.id(stateString(name, p));
    }
    if (walls.has(name)) {
      if (d === 0) return id;
      const p = parseState(s).props, conn = {};
      for (const h of H) conn[h] = p[h] !== 'none';
      if (d >= 2) conn[dn] = walls.has(nn) || (!EXCEPTION.test(nn) && sturdy(ns, OPP[d])) || isBars(nn) || (/_fence_gate$/.test(nn) && gateAligned(ns, dn));
      return STATES.id(wallState(L, s, x, y, z, conn));
    }
    if (/_stairs$/.test(name) && d >= 2) {   // StairBlock.getStairsShape
      const p = parseState(s).props, f = p.facing, at = dd => STATES.names[L.getBlock(x + D6[DIR.indexOf(dd)][0], y, z + D6[DIR.indexOf(dd)][2])];
      const isSt = t => /_stairs$/.test(blockOf(t)), axis = dd => (dd === 'north' || dd === 'south' ? 'z' : 'x'), OPPD = { north: 'south', south: 'north', east: 'west', west: 'east' };
      const canTake = dd => { const t = at(dd); if (!isSt(t)) return true; const q = parseState(t).props; return q.facing !== f || q.half !== p.half; };
      let shape = 'straight';
      const behind = at(f), bq = parseState(behind).props;
      if (isSt(behind) && bq.half === p.half && axis(bq.facing) !== axis(f) && canTake(OPPD[bq.facing])) shape = bq.facing === CCW[f] ? 'outer_left' : 'outer_right';
      else {
        const front = at(OPPD[f]), fq = parseState(front).props;
        if (isSt(front) && fq.half === p.half && axis(fq.facing) !== axis(f) && canTake(fq.facing)) shape = fq.facing === CCW[f] ? 'inner_left' : 'inner_right';
      }
      p.shape = shape;
      return STATES.id(stateString(name, p));
    }
    if (name.endsWith('_wall_banner') && d >= 2) {   // WallBannerBlock: pops when the block behind it (towards -facing) isn't solid
      const f = parseState(s).props.facing, back = OPP[DIR.indexOf(f)];
      if (d === back && !B.solid(nid)) return STATES.id('minecraft:air');
      return id;
    }
    if ((name === 'minecraft:chest' || name === 'minecraft:trapped_chest') && d >= 2) {
      const p = parseState(s).props, connected = st => (st.type === 'left' ? CW[st.facing] : CCW[st.facing]);
      if (nn === name) {
        const q = parseState(ns).props;
        if (p.type === 'single' && q.type !== 'single' && p.facing === q.facing && connected(q) === DIR[OPP[d]]) { p.type = q.type === 'left' ? 'right' : 'left'; return STATES.id(stateString(name, p)); }
      } else if (connected(p) === dn) { p.type = 'single'; return STATES.id(stateString(name, p)); }
      return id;
    }
    return fallback ? fallback.updateShape(L, id, x, y, z, d, nid) : id;
  }
  // StructureTemplate.updateShapeAtEdge: faces between filled voxels and the outside; Z faces, then Y, then X
  function updateShapeAtEdge(L, flags, shape, sx, sy, sz, x0, y0, z0) {
    const full = (x, y, z) => shape[(x * sy + y) * sz + z] === 1;
    const visit = (d, x, y, z) => {
      const px = x0 + x, py = y0 + y, pz = z0 + z, nx = px + D6[d][0], ny = py + D6[d][1], nz = pz + D6[d][2];
      const st = L.getBlock(px, py, pz), ns = L.getBlock(nx, ny, nz);
      const nst = updateShape(L, st, px, py, pz, d, ns);
      if (nst !== st) L.setBlock(px, py, pz, nst);
      const nns = updateShape(L, ns, nx, ny, nz, OPP[d], nst);
      if (nns !== ns) L.setBlock(nx, ny, nz, nns);
    };
    const pass = (aN, bN, cN, at, negD, posD) => {
      for (let a = 0; a < aN; a++) for (let b = 0; b < bN; b++) {
        let last = false;
        for (let c = 0; c <= cN; c++) {
          const f = c !== cN && full(...at(a, b, c));
          if (!last && f) visit(negD, ...at(a, b, c));
          if (last && !f) visit(posD, ...at(a, b, c - 1));
          last = f;
        }
      }
    };
    pass(sx, sy, sz, (a, b, c) => [a, b, c], 2, 3);
    pass(sz, sx, sy, (a, b, c) => [b, c, a], 0, 1);
    pass(sy, sz, sx, (a, b, c) => [c, a, b], 4, 5);
  }
  return { updateShape, updateShapeAtEdge };
}
