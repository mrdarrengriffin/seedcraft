// Block placement for the scattered single-piece structures: swamp huts, jungle temples, desert pyramids (+ suspicious sand),
// buried treasure. Installs place(w, random) on the piece classes from simple.js; w is a PieceWriter (piecewriter.js).
import { ScatteredPiece, BuriedTreasurePiece } from './simple.js';
import { canonical } from './blockstate.js';
import { Legacy } from '../random.js';
import { BB } from './util.js';
import { LOOT } from '../loot-hook.js';


const f = Math.fround;
const S = s => canonical(s.includes(':') ? s : 'minecraft:' + s);
const AIR = 'minecraft:air';

// ScatteredFeaturePiece height fits (the first chunk that places the piece fixes heightPosition and moves the box)
function averageGroundHeight(p, w, offset) {
  if (p.heightPosition >= 0) return true;
  let total = 0, count = 0;
  for (let z = p.bb.minZ; z <= p.bb.maxZ; z++) for (let x = p.bb.minX; x <= p.bb.maxX; x++)
    if (w.bb.isInside(x, 64, z)) { total += w.w.height('MOTION_BLOCKING_NO_LEAVES', x, z); count++; }
  if (!count) return false;
  p.heightPosition = total / count | 0;
  p.bb.move(0, p.heightPosition - p.bb.minY + offset, 0);
  return true;
}
function lowestGroundHeight(p, w, offset) {
  if (p.heightPosition >= 0) return true;
  let lo = w.w.minY + w.w.ySize;
  for (let z = p.bb.minZ; z <= p.bb.maxZ; z++) for (let x = p.bb.minX; x <= p.bb.maxX; x++) lo = Math.min(lo, w.w.height('MOTION_BLOCKING_NO_LEAVES', x, z));
  p.heightPosition = lo;
  p.bb.move(0, lo - p.bb.minY + offset, 0);
  return true;
}

// ---------------------------------------------------------------- swamp hut
function swampHut(w) {
  if (!averageGroundHeight(this, w, 0)) return;
  const pl = S('spruce_planks'), log = S('oak_log'), fence = S('oak_fence');
  for (const [a, b, c, d, e, g] of [[1, 1, 1, 5, 1, 7], [1, 4, 2, 5, 4, 7], [2, 1, 0, 4, 1, 0], [2, 2, 2, 3, 3, 2], [1, 2, 3, 1, 3, 6], [5, 2, 3, 5, 3, 6], [2, 2, 7, 4, 3, 7]])
    w.generateBox(a, b, c, d, e, g, pl, pl, false);
  for (const [x, z] of [[1, 2], [5, 2], [1, 7], [5, 7]]) w.generateBox(x, 0, z, x, 3, z, log, log, false);
  w.placeBlock(fence, 2, 3, 2); w.placeBlock(fence, 3, 3, 7);
  w.placeBlock(AIR, 1, 3, 4); w.placeBlock(AIR, 5, 3, 4); w.placeBlock(AIR, 5, 3, 5);
  w.placeBlock(S('potted_red_mushroom'), 1, 3, 5); w.placeBlock(S('crafting_table'), 3, 2, 6); w.placeBlock(S('cauldron'), 4, 2, 6);
  w.placeBlock(fence, 1, 2, 1); w.placeBlock(fence, 5, 2, 1);
  const st = (face, shape = 'straight') => S(`spruce_stairs[facing=${face},shape=${shape}]`);
  w.generateBox(0, 4, 1, 6, 4, 1, st('north'), st('north'), false);
  w.generateBox(0, 4, 2, 0, 4, 7, st('east'), st('east'), false);
  w.generateBox(6, 4, 2, 6, 4, 7, st('west'), st('west'), false);
  w.generateBox(0, 4, 8, 6, 4, 8, st('south'), st('south'), false);
  w.placeBlock(st('north', 'outer_right'), 0, 4, 1); w.placeBlock(st('north', 'outer_left'), 6, 4, 1);
  w.placeBlock(st('south', 'outer_left'), 0, 4, 8); w.placeBlock(st('south', 'outer_right'), 6, 4, 8);
  for (let z = 2; z <= 7; z += 5) for (let x = 1; x <= 5; x += 4) w.fillColumnDown(log, x, -1, z);
}

// ---------------------------------------------------------------- jungle temple
function jungleTemple(w, r) {
  if (!averageGroundHeight(this, w, 0)) return;
  const sel = rr => (rr.nextFloat() < f(0.4) ? S('cobblestone') : S('mossy_cobblestone'));
  const G = (a, b, c, d, e, g) => w.generateBoxSel(a, b, c, d, e, g, false, r, sel);
  const A = (a, b, c, d, e, g) => w.generateAirBox(a, b, c, d, e, g);
  G(0, -4, 0, this.width - 1, 0, this.depth - 1);
  for (const b of [[2, 1, 2, 9, 2, 2], [2, 1, 12, 9, 2, 12], [2, 1, 3, 2, 2, 11], [9, 1, 3, 9, 2, 11], [1, 3, 1, 10, 6, 1], [1, 3, 13, 10, 6, 13], [1, 3, 2, 1, 6, 12],
    [10, 3, 2, 10, 6, 12], [2, 3, 2, 9, 3, 12], [2, 6, 2, 9, 6, 12], [3, 7, 3, 8, 7, 11], [4, 8, 4, 7, 8, 10]]) G(...b);
  for (const b of [[3, 1, 3, 8, 2, 11], [4, 3, 6, 7, 3, 9], [2, 4, 2, 9, 5, 12], [4, 6, 5, 7, 6, 9], [5, 7, 6, 6, 7, 8], [5, 1, 2, 6, 2, 2], [5, 2, 12, 6, 2, 12],
    [5, 5, 1, 6, 5, 1], [5, 5, 13, 6, 5, 13]]) A(...b);
  for (const [x, z] of [[1, 5], [10, 5], [1, 9], [10, 9]]) w.placeBlock(AIR, x, 5, z);
  for (let z = 0; z <= 14; z += 14) for (const x of [2, 4, 7, 9]) G(x, 4, z, x, 5, z);
  G(5, 6, 0, 6, 6, 0);
  for (let x = 0; x <= 11; x += 11) { for (let z = 2; z <= 12; z += 2) G(x, 4, z, x, 5, z); G(x, 6, 5, x, 6, 5); G(x, 6, 9, x, 6, 9); }
  for (const [x, z] of [[2, 2], [9, 2], [2, 12], [9, 12]]) G(x, 7, z, x, 9, z);
  for (const [x, z] of [[4, 4], [7, 4], [4, 10], [7, 10]]) G(x, 9, z, x, 9, z);
  G(5, 9, 7, 6, 9, 7);
  const cs = d => S(`cobblestone_stairs[facing=${d}]`), N = cs('north'), Sth = cs('south');
  w.placeBlock(N, 5, 9, 6); w.placeBlock(N, 6, 9, 6); w.placeBlock(Sth, 5, 9, 8); w.placeBlock(Sth, 6, 9, 8);
  for (const x of [4, 5, 6, 7]) w.placeBlock(N, x, 0, 0);
  for (const x of [4, 7]) { w.placeBlock(N, x, 1, 8); w.placeBlock(N, x, 2, 9); w.placeBlock(N, x, 3, 10); }
  G(4, 1, 9, 4, 1, 9); G(7, 1, 9, 7, 1, 9); G(4, 1, 10, 7, 2, 10); G(5, 4, 5, 6, 4, 5);
  w.placeBlock(cs('east'), 4, 4, 5); w.placeBlock(cs('west'), 7, 4, 5);
  for (let i = 0; i < 4; i++) { w.placeBlock(Sth, 5, -i, 6 + i); w.placeBlock(Sth, 6, -i, 6 + i); A(5, -i, 7 + i, 6, -i, 9 + i); }
  A(1, -3, 12, 10, -1, 13); A(1, -3, 1, 3, -1, 13); A(1, -3, 1, 9, -1, 5);
  for (let z = 1; z <= 13; z += 2) G(1, -3, z, 1, -2, z);
  for (let z = 2; z <= 12; z += 2) G(1, -1, z, 3, -1, z);
  G(2, -2, 1, 5, -2, 1); G(7, -2, 1, 9, -2, 1); G(6, -3, 1, 6, -3, 1); G(6, -1, 1, 6, -1, 1);
  const hook = d => S(`tripwire_hook[attached=true,facing=${d}]`), wire = (a, b) => S(`tripwire[attached=true,${a}=true,${b}=true]`);
  const red = sides => S('redstone_wire[' + Object.entries(sides).map(([k, v]) => k + '=' + v).join(',') + ']');
  const NS = red({ north: 'side', south: 'side' }), mossy = S('mossy_cobblestone');
  w.placeBlock(hook('east'), 1, -3, 8); w.placeBlock(hook('west'), 4, -3, 8); w.placeBlock(wire('east', 'west'), 2, -3, 8); w.placeBlock(wire('east', 'west'), 3, -3, 8);
  for (let z = 7; z >= 2; z--) w.placeBlock(NS, 5, -3, z);
  w.placeBlock(red({ north: 'side', west: 'side' }), 5, -3, 1); w.placeBlock(red({ east: 'side', west: 'side' }), 4, -3, 1); w.placeBlock(mossy, 3, -3, 1);
  if (!this.placedTrap1) this.placedTrap1 = w.createDispenser(r, 3, -2, 1, 'north');
  w.placeBlock(S('vine[south=true]'), 3, -2, 2);
  w.placeBlock(hook('north'), 7, -3, 1); w.placeBlock(hook('south'), 7, -3, 5);
  for (const z of [2, 3, 4]) w.placeBlock(wire('north', 'south'), 7, -3, z);
  w.placeBlock(red({ east: 'side', west: 'side' }), 8, -3, 6); w.placeBlock(red({ west: 'side', south: 'side' }), 9, -3, 6);
  w.placeBlock(red({ north: 'side', south: 'up' }), 9, -3, 5); w.placeBlock(mossy, 9, -3, 4); w.placeBlock(NS, 9, -2, 4);
  if (!this.placedTrap2) this.placedTrap2 = w.createDispenser(r, 9, -2, 3, 'west');
  w.placeBlock(S('vine[east=true]'), 8, -1, 3); w.placeBlock(S('vine[east=true]'), 8, -2, 3);
  if (!this.placedMainChest) this.placedMainChest = w.createChest(r, 8, -3, 3);
  for (const [x, y, z] of [[9, -3, 2], [8, -3, 1], [4, -3, 5], [5, -2, 5], [5, -1, 5], [6, -3, 5], [7, -2, 5], [7, -1, 5], [8, -3, 5]]) w.placeBlock(mossy, x, y, z);
  G(9, -1, 1, 9, -1, 5); A(8, -3, 8, 10, -1, 10);
  for (const x of [8, 9, 10]) w.placeBlock(S('chiseled_stone_bricks'), x, -2, 11);
  for (const x of [8, 9, 10]) w.placeBlock(S('lever[face=wall,facing=north]'), x, -2, 12);
  G(8, -3, 8, 8, -3, 10); G(10, -3, 8, 10, -3, 10);
  w.placeBlock(mossy, 10, -2, 9); w.placeBlock(NS, 8, -2, 9); w.placeBlock(NS, 8, -2, 10);
  w.placeBlock(red({ north: 'side', south: 'side', east: 'side', west: 'side' }), 10, -1, 9);
  w.placeBlock(S('sticky_piston[facing=up]'), 9, -2, 8); w.placeBlock(S('sticky_piston[facing=west]'), 10, -2, 8); w.placeBlock(S('sticky_piston[facing=west]'), 10, -1, 8);
  w.placeBlock(S('repeater[facing=north]'), 10, -2, 10);
  if (!this.placedHiddenChest) this.placedHiddenChest = w.createChest(r, 9, -3, 10);
}

// ---------------------------------------------------------------- desert pyramid
function desertPyramid(w, r) {
  const off = -r.nextIntBound(3);
  if (!lowestGroundHeight(this, w, off)) return;
  const W = this.width, D = this.depth, ss = S('sandstone'), cut = S('cut_sandstone'), chis = S('chiseled_sandstone'), or = S('orange_terracotta');
  const B = (a, b, c, d, e, g, s, t = s) => w.generateBox(a, b, c, d, e, g, s, t, false), P = (s, x, y, z) => w.placeBlock(s, x, y, z);
  B(0, -4, 0, W - 1, 0, D - 1, ss);
  for (let i = 1; i <= 9; i++) { B(i, i, i, W - 1 - i, i, D - 1 - i, ss); B(i + 1, i, i + 1, W - 2 - i, i, D - 2 - i, AIR); }
  for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) w.fillColumnDown(ss, x, -5, z);
  const st = d => S(`sandstone_stairs[facing=${d}]`), N = st('north'), So = st('south'), E = st('east'), Wst = st('west');
  B(0, 0, 0, 4, 9, 4, ss, AIR); B(1, 10, 1, 3, 10, 3, ss);
  P(N, 2, 10, 0); P(So, 2, 10, 4); P(E, 0, 10, 2); P(Wst, 4, 10, 2);
  B(W - 5, 0, 0, W - 1, 9, 4, ss, AIR); B(W - 4, 10, 1, W - 2, 10, 3, ss);
  P(N, W - 3, 10, 0); P(So, W - 3, 10, 4); P(E, W - 5, 10, 2); P(Wst, W - 1, 10, 2);
  B(8, 0, 0, 12, 4, 4, ss, AIR); B(9, 1, 0, 11, 3, 4, AIR);
  for (const [x, y] of [[9, 1], [9, 2], [9, 3], [10, 3], [11, 3], [11, 2], [11, 1]]) P(cut, x, y, 1);
  B(4, 1, 1, 8, 3, 3, ss, AIR); B(4, 1, 2, 8, 2, 2, AIR); B(12, 1, 1, 16, 3, 3, ss, AIR); B(12, 1, 2, 16, 2, 2, AIR);
  B(5, 4, 5, W - 6, 4, D - 6, ss); B(9, 4, 9, 11, 4, 11, AIR);
  for (const [x, z] of [[8, 8], [12, 8], [8, 12], [12, 12]]) B(x, 1, z, x, 3, z, cut);
  B(1, 1, 5, 4, 4, 11, ss); B(W - 5, 1, 5, W - 2, 4, 11, ss);
  B(6, 7, 9, 6, 7, 11, ss); B(W - 7, 7, 9, W - 7, 7, 11, ss);
  B(5, 5, 9, 5, 7, 11, cut); B(W - 6, 5, 9, W - 6, 7, 11, cut);
  P(AIR, 5, 5, 10); P(AIR, 5, 6, 10); P(AIR, 6, 6, 10); P(AIR, W - 6, 5, 10); P(AIR, W - 6, 6, 10); P(AIR, W - 7, 6, 10);
  B(2, 4, 4, 2, 6, 4, AIR); B(W - 3, 4, 4, W - 3, 6, 4, AIR);
  P(N, 2, 4, 5); P(N, 2, 3, 4); P(N, W - 3, 4, 5); P(N, W - 3, 3, 4);
  B(1, 1, 3, 2, 2, 3, ss); B(W - 3, 1, 3, W - 2, 2, 3, ss);
  P(ss, 1, 1, 2); P(ss, W - 2, 1, 2); P(S('sandstone_slab'), 1, 2, 2); P(S('sandstone_slab'), W - 2, 2, 2);
  P(Wst, 2, 1, 2); P(E, W - 3, 1, 2);
  B(4, 3, 5, 4, 3, 17, ss); B(W - 5, 3, 5, W - 5, 3, 17, ss);
  B(3, 1, 5, 4, 2, 16, AIR); B(W - 6, 1, 5, W - 5, 2, 16, AIR);
  for (let z = 5; z <= 17; z += 2) { P(cut, 4, 1, z); P(chis, 4, 2, z); P(cut, W - 5, 1, z); P(chis, W - 5, 2, z); }
  for (const [x, z] of [[10, 7], [10, 8], [9, 9], [11, 9], [8, 10], [12, 10], [7, 10], [13, 10], [9, 11], [11, 11], [10, 12], [10, 13]]) P(or, x, 0, z);
  P(S('blue_terracotta'), 10, 0, 10);
  // corner towers' faces: rows y 2..8 at z 1..3 (x = 0 and W-1), and the front pattern at z 0 around x = 2 and W-3
  const COL = [[cut, or, cut], [cut, or, cut], [or, chis, or], [cut, or, cut], [or, chis, or], [or, or, or], [cut, cut, cut]];
  for (let x = 0; x <= W - 1; x += W - 1) for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) P(COL[i][j], x, 2 + i, 1 + j);
  for (let x = 2; x <= W - 3; x += W - 3 - 2) for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) P(COL[i][j], x - 1 + j, 2 + i, 0);
  B(8, 4, 0, 12, 6, 0, cut); P(AIR, 8, 6, 0); P(AIR, 12, 6, 0); P(or, 9, 5, 0); P(chis, 10, 5, 0); P(or, 11, 5, 0);
  B(8, -14, 8, 12, -11, 12, cut); B(8, -10, 8, 12, -10, 12, chis); B(8, -9, 8, 12, -9, 12, cut); B(8, -8, 8, 12, -1, 12, ss);
  B(9, -11, 9, 11, -1, 11, AIR); P(S('stone_pressure_plate'), 10, -11, 10); B(9, -13, 9, 11, -13, 11, S('tnt'), AIR);
  for (const [ax, az, bx, bz] of [[8, 10, 7, 10], [12, 10, 13, 10], [10, 8, 10, 7], [10, 12, 10, 13]]) {
    P(AIR, ax, -11, az); P(AIR, ax, -10, az); P(chis, bx, -10, bz); P(cut, bx, -11, bz);
  }
  for (const [d, dx, dz] of [[2, 0, -1], [3, 1, 0], [0, 0, 1], [1, -1, 0]]) {   // Plane.HORIZONTAL: north east south west (2D data values 2 3 0 1)
    if (!this.hasPlacedChest[d]) this.hasPlacedChest[d] = w.createChest(r, 10 + dx * 2, -11, 10 + dz * 2);
  }
  // cellar (stairs, sand pile, room); level.getRandom() is the WorldGenRegion random
  const lr = w.e.regionRandom, cx = 16, cy = -4, cz = 13;
  const ccw = S('sandstone_stairs[facing=west]');   // default (north) rotated counter-clockwise
  P(ccw, 13, -1, 17); P(ccw, 14, -2, 17); P(ccw, 15, -3, 17);
  const sand = S('sand'), variant = lr.nextBoolean();
  for (let dx = -4; dx <= 0; dx++) P(sand, cx + dx, cy + 4, cz + 4);
  P(sand, cx - 2, cy + 3, cz + 4); P(variant ? sand : ss, cx - 1, cy + 3, cz + 4); P(!variant ? sand : ss, cx, cy + 3, cz + 4);
  P(sand, cx - 1, cy + 2, cz + 4); P(ss, cx, cy + 2, cz + 4); P(sand, cx, cy + 1, cz + 4);
  const R = (a, b, c, d, e, g, s) => w.generateBox(a, b, c, d, e, g, s, s, true);
  for (const [y, s] of [[cy + 1, cut], [cy + 2, chis], [-1, cut]]) {
    R(cx - 3, y, cz - 3, cx - 3, y, cz + 2, s); R(cx + 3, y, cz - 3, cx + 3, y, cz + 2, s); R(cx - 3, y, cz - 3, cx + 3, y, cz - 2, s); R(cx - 3, y, cz + 3, cx + 3, y, cz + 3, s);
  }
  const sandAt = (x, y, z) => this.sandPositions.push(w.pos(x, y, z));
  for (let y = cy + 1; y <= cy + 3; y++) for (let x = cx - 2; x <= cx + 2; x++) for (let z = cz - 2; z <= cz + 2; z++) sandAt(x, y, z);
  for (let x = cx - 2; x <= cx + 2; x++) for (let z = cz - 2; z <= cz + 2; z++) P(lr.nextFloat() < f(0.33) ? ss : sand, x, cy + 4, z);
  const rp = Legacy.fromSeed(w.e.seed).forkPositional().at(...w.pos(cx - 2, cy + 4, cz - 2));
  const rx = rp.nextIntBound(5) + cx - 2, rz = rp.nextIntBound(5) + cz - 2;
  this.collapsedRoof = w.pos(rx, cy + 4, rz);
  P(S('blue_terracotta'), cx, cy, cz);
  for (const [dx, dz] of [[1, -1], [1, 1], [-1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2], [3, 0]]) P(or, cx + dx, cy, cz + dz);
  sandAt(cx + 3, cy + 1, cz); sandAt(cx + 3, cy + 2, cz); P(cut, cx + 4, cy + 1, cz); P(chis, cx + 4, cy + 2, cz);
  P(or, cx - 3, cy, cz); sandAt(cx - 3, cy + 1, cz); sandAt(cx - 3, cy + 2, cz); P(cut, cx - 4, cy + 1, cz); P(chis, cx - 4, cy + 2, cz);
  P(or, cx, cy, cz + 3); sandAt(cx, cy + 1, cz + 3); sandAt(cx, cy + 2, cz + 3);
  P(or, cx, cy, cz - 3); sandAt(cx, cy + 1, cz - 3); sandAt(cx, cy + 2, cz - 3);
  P(cut, cx, cy + 1, cz - 4); P(chis, cx, -2, cz - 4);
}
// DesertPyramidStructure.afterPlace: suspicious sand among the cellar's sand positions
export function desertPyramidAfterPlace(w, st, chunkBB, seed) {
  const uniq = new Map();
  let roof = null;
  for (const p of st.pieces) { if (!p.sandPositions) continue; for (const q of p.sandPositions) uniq.set(q.join(','), q); roof = p.collapsedRoof; }
  const put = (q, s) => {
    if (!chunkBB.isInside(q[0], q[1], q[2])) return;
    w.set(q[0], q[1], q[2], s);
    // reporting only (loot-hook.js): the brushable block's loot seed is its position, BlockPos.asLong
    if (LOOT.on && s.startsWith('minecraft:suspicious_sand')) LOOT.on({ kind: 'brushable', x: q[0], y: q[1], z: q[2], seed: BigInt.asIntN(64, (BigInt(q[0] & 0x3ffffff) << 38n) | (BigInt(q[2] & 0x3ffffff) << 12n) | BigInt(q[1] & 0xfff)),
      table: 'minecraft:archaeology/desert_pyramid', block: 'minecraft:suspicious_sand' });
  };
  if (roof) put(roof, 'minecraft:suspicious_sand[dusted=0]');
  const list = [...uniq.values()].sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);   // Vec3i order: y, z, x
  const bb = BB.encapsulating(st.pieces.map(p => p.bb)), c = bb.center();
  const r = Legacy.fromSeed(seed).forkPositional().at(c[0], c[1], c[2]);
  for (let i = list.length; i > 1; i--) { const j = r.nextIntBound(i); const t = list[i - 1]; list[i - 1] = list[j]; list[j] = t; }
  let n = Math.min(uniq.size, 5 + r.nextIntBound(3));
  for (const q of list) { if (n > 0) { n--; put(q, 'minecraft:suspicious_sand[dusted=0]'); } else put(q, 'minecraft:sand'); }
}

// ---------------------------------------------------------------- buried treasure
function buriedTreasure(w, r) {
  const W = w.w, e = w.e, x = this.bb.minX, z = this.bb.minZ;
  const liquid = s => /^minecraft:(water|lava)(\[|$)/.test(s);
  for (let y = W.height('OCEAN_FLOOR_WG', x, z); y > W.minY; y--) {
    const cur = W.get(x, y, z), below = W.get(x, y - 1, z), bn = below.replace(/\[.*/, '');
    if (!['minecraft:sandstone', 'minecraft:stone', 'minecraft:andesite', 'minecraft:granite', 'minecraft:diorite'].includes(bn)) continue;
    const soft = !e.isAir(cur) && !liquid(cur) ? cur : S('sand');
    for (const [d, dx, dy, dz] of [[0, 0, -1, 0], [1, 0, 1, 0], [2, 0, 0, -1], [3, 0, 0, 1], [4, -1, 0, 0], [5, 1, 0, 0]]) {
      const X = x + dx, Y = y + dy, Z = z + dz, rel = W.get(X, Y, Z);
      if (e.isAir(rel) || liquid(rel)) {
        const rb = W.get(X, Y - 1, Z);
        W.set(X, Y, Z, (e.isAir(rb) || liquid(rb)) && d !== 1 ? below : soft);
      }
    }
    this.bb = new BB(x, y, z, x, y, z);
    w.createChestAt(r, x, y, z);
    return;
  }
}

ScatteredPiece.prototype.place = function (w, r) {
  if (this.type === 'minecraft:tesh') return swampHut.call(this, w, r);
  if (this.type === 'minecraft:tejp') return jungleTemple.call(this, w, r);
  if (this.type === 'minecraft:tedp') return desertPyramid.call(this, w, r);
};
BuriedTreasurePiece.prototype.place = buriedTreasure;
