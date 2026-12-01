// Stronghold block placement (StrongholdPieces.*.postProcess), on PieceWriter. Installs place(w, random) per piece type.
import { PIECE_CLASSES } from './stronghold.js';
import { canonical } from './blockstate.js';

const f = Math.fround;
const S = s => canonical(s.includes(':') ? s : 'minecraft:' + s);
const CA = 'minecraft:cave_air', SB = S('stone_bricks'), SLAB = S('smooth_stone_slab');
// SmoothStoneSelector: edges random stone bricks (cracked / mossy / infested / plain), inside cave air
const SEL = (r, x, y, z, edge) => {
  if (!edge) return CA;
  const v = r.nextFloat();
  return v < f(0.2) ? S('cracked_stone_bricks') : v < f(0.5) ? S('mossy_stone_bricks') : v < f(0.55) ? S('infested_stone_bricks') : SB;
};
const box = (w, r, a, b, c, d, e, g, skipAir = true) => w.generateBoxSel(a, b, c, d, e, g, skipAir, r, SEL);
const fill = (w, a, b, c, d, e, g, s, t = s) => w.generateBox(a, b, c, d, e, g, s, t, false);
const bars = sides => S('iron_bars[' + sides.map(s => s + '=true').join(',') + ']');
const fence = sides => S('oak_fence[' + sides.map(s => s + '=true').join(',') + ']');

function smallDoor(w, type, x, y, z) {
  switch (type) {
    case 'OPENING': fill(w, x, y, z, x + 2, y + 2, z, CA); break;
    case 'WOOD_DOOR': case 'IRON_DOOR': {
      for (const [dx, dy] of [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2], [2, 1], [2, 0]]) w.placeBlock(SB, x + dx, y + dy, z);
      const d = type === 'WOOD_DOOR' ? 'oak_door' : 'iron_door';
      w.placeBlock(S(d), x + 1, y, z); w.placeBlock(S(d + '[half=upper]'), x + 1, y + 1, z);
      if (type === 'IRON_DOOR') { w.placeBlock(S('stone_button[facing=north]'), x + 2, y + 1, z + 1); w.placeBlock(S('stone_button[facing=south]'), x + 2, y + 1, z - 1); }
      break;
    }
    case 'GRATES':
      w.placeBlock(CA, x + 1, y, z); w.placeBlock(CA, x + 1, y + 1, z);
      w.placeBlock(bars(['west']), x, y, z); w.placeBlock(bars(['west']), x, y + 1, z);
      for (const dx of [0, 1, 2]) w.placeBlock(bars(['east', 'west']), x + dx, y + 2, z);
      w.placeBlock(bars(['east']), x + 2, y + 1, z); w.placeBlock(bars(['east']), x + 2, y, z);
  }
}
const torch = d => S('wall_torch[facing=' + d + ']');

const PLACE = {
  'minecraft:shcc'(w, r) {   // chest corridor
    box(w, r, 0, 0, 0, 4, 4, 6); smallDoor(w, this.entryDoor, 1, 1, 0); smallDoor(w, 'OPENING', 1, 1, 6);
    fill(w, 3, 1, 2, 3, 1, 4, SB);
    const sl = S('stone_brick_slab');
    w.placeBlock(sl, 3, 1, 1); w.placeBlock(sl, 3, 1, 5); w.placeBlock(sl, 3, 2, 2); w.placeBlock(sl, 3, 2, 4);
    for (let z = 2; z <= 4; z++) w.placeBlock(sl, 2, 1, z);
    const [X, Y, Z] = w.pos(3, 2, 3);
    if (!this.hasPlacedChest && w.bb.isInside(X, Y, Z)) { this.hasPlacedChest = true; w.createChest(r, 3, 2, 3); }
  },
  'minecraft:shfc'(w) {   // filler corridor
    for (let i = 0; i < this.steps; i++) {
      for (let x = 0; x <= 4; x++) w.placeBlock(SB, x, 0, i);
      for (let y = 1; y <= 3; y++) { w.placeBlock(SB, 0, y, i); for (let x = 1; x <= 3; x++) w.placeBlock(CA, x, y, i); w.placeBlock(SB, 4, y, i); }
      for (let x = 0; x <= 4; x++) w.placeBlock(SB, x, 4, i);
    }
  },
  'minecraft:sh5c'(w, r) {   // five-way crossing
    box(w, r, 0, 0, 0, 9, 8, 10); smallDoor(w, this.entryDoor, 4, 3, 0);
    if (this.leftLow) fill(w, 0, 3, 1, 0, 5, 3, CA);
    if (this.rightLow) fill(w, 9, 3, 1, 9, 5, 3, CA);
    if (this.leftHigh) fill(w, 0, 5, 7, 0, 7, 9, CA);
    if (this.rightHigh) fill(w, 9, 5, 7, 9, 7, 9, CA);
    fill(w, 5, 1, 10, 7, 3, 10, CA);
    box(w, r, 1, 2, 1, 8, 2, 6, false); box(w, r, 4, 1, 5, 4, 4, 9, false); box(w, r, 8, 1, 5, 8, 4, 9, false); box(w, r, 1, 4, 7, 3, 4, 9, false); box(w, r, 1, 3, 5, 3, 3, 6, false);
    fill(w, 1, 3, 4, 3, 3, 4, SLAB); fill(w, 1, 4, 6, 3, 4, 6, SLAB);
    box(w, r, 5, 1, 7, 7, 1, 8, false);
    fill(w, 5, 1, 9, 7, 1, 9, SLAB); fill(w, 5, 2, 7, 7, 2, 7, SLAB); fill(w, 4, 5, 7, 4, 5, 9, SLAB); fill(w, 8, 5, 7, 8, 5, 9, SLAB);
    fill(w, 5, 5, 7, 7, 5, 9, S('smooth_stone_slab[type=double]'));
    w.placeBlock(torch('south'), 6, 5, 6);
  },
  'minecraft:shlt'(w, r) { turn(this, w, r, false); },
  'minecraft:shrt'(w, r) { turn(this, w, r, true); },
  'minecraft:shli'(w, r) {   // library
    const h = this.isTall ? 11 : 6, pl = S('oak_planks'), bs = S('bookshelf');
    box(w, r, 0, 0, 0, 13, h - 1, 14); smallDoor(w, this.entryDoor, 4, 1, 0);
    w.generateMaybeBox(r, f(0.07), 2, 1, 1, 11, 4, 13, S('cobweb'), S('cobweb'), false, false);
    for (let d = 1; d <= 13; d++) {
      const s = (d - 1) % 4 === 0 ? pl : bs;
      fill(w, 1, 1, d, 1, 4, d, s); fill(w, 12, 1, d, 12, 4, d, s);
      if (s === pl) { w.placeBlock(torch('east'), 2, 3, d); w.placeBlock(torch('west'), 11, 3, d); }
      if (this.isTall) { fill(w, 1, 6, d, 1, 9, d, s); fill(w, 12, 6, d, 12, 9, d, s); }
    }
    for (let d = 3; d < 12; d += 2) { fill(w, 3, 1, d, 4, 3, d, bs); fill(w, 6, 1, d, 7, 3, d, bs); fill(w, 9, 1, d, 10, 3, d, bs); }
    if (this.isTall) {
      fill(w, 1, 5, 1, 3, 5, 13, pl); fill(w, 10, 5, 1, 12, 5, 13, pl); fill(w, 4, 5, 1, 9, 5, 2, pl); fill(w, 4, 5, 12, 9, 5, 13, pl);
      w.placeBlock(pl, 9, 5, 11); w.placeBlock(pl, 8, 5, 11); w.placeBlock(pl, 9, 5, 10);
      const we = fence(['east', 'west']), ns = fence(['north', 'south']);
      fill(w, 3, 6, 3, 3, 6, 11, ns); fill(w, 10, 6, 3, 10, 6, 9, ns); fill(w, 4, 6, 2, 9, 6, 2, we); fill(w, 4, 6, 12, 7, 6, 12, we);
      w.placeBlock(fence(['east', 'north']), 3, 6, 2); w.placeBlock(fence(['east', 'south']), 3, 6, 12); w.placeBlock(fence(['north', 'west']), 10, 6, 2);
      for (let i = 0; i <= 2; i++) { w.placeBlock(fence(['south', 'west']), 8 + i, 6, 12 - i); if (i !== 2) w.placeBlock(fence(['east', 'north']), 8 + i, 6, 11 - i); }
      for (let y = 1; y <= 7; y++) w.placeBlock(S('ladder[facing=south]'), 10, y, 13);
      const e = fence(['east']), wf = fence(['west']);
      w.placeBlock(e, 6, 9, 7); w.placeBlock(wf, 7, 9, 7); w.placeBlock(e, 6, 8, 7); w.placeBlock(wf, 7, 8, 7);
      w.placeBlock(fence(['east', 'north', 'south', 'west']), 6, 7, 7); w.placeBlock(fence(['east', 'north', 'south', 'west']), 7, 7, 7);
      w.placeBlock(e, 5, 7, 7); w.placeBlock(wf, 8, 7, 7);
      w.placeBlock(fence(['east', 'north']), 6, 7, 6); w.placeBlock(fence(['east', 'south']), 6, 7, 8); w.placeBlock(fence(['north', 'west']), 7, 7, 6); w.placeBlock(fence(['south', 'west']), 7, 7, 8);
      for (const [x, z] of [[5, 7], [8, 7], [6, 6], [6, 8], [7, 6], [7, 8]]) w.placeBlock(S('torch'), x, 8, z);
    }
    w.createChest(r, 3, 3, 5);
    if (this.isTall) { w.placeBlock(CA, 12, 9, 1); w.createChest(r, 12, 8, 1); }
  },
  'minecraft:shpr'(w, r) {   // portal room
    box(w, r, 0, 0, 0, 10, 7, 15, false); smallDoor(w, 'GRATES', 4, 1, 0);
    for (const b of [[1, 6, 1, 1, 6, 14], [9, 6, 1, 9, 6, 14], [2, 6, 1, 8, 6, 2], [2, 6, 14, 8, 6, 14], [1, 1, 1, 2, 1, 4], [8, 1, 1, 9, 1, 4]]) box(w, r, ...b, false);
    const lava = S('lava');
    fill(w, 1, 1, 1, 1, 1, 3, lava); fill(w, 9, 1, 1, 9, 1, 3, lava);
    box(w, r, 3, 1, 8, 7, 1, 12, false); fill(w, 4, 1, 9, 6, 1, 11, lava);
    const ns = bars(['north', 'south']), we = bars(['east', 'west']);
    for (let z = 3; z < 14; z += 2) { fill(w, 0, 3, z, 0, 4, z, ns); fill(w, 10, 3, z, 10, 4, z, ns); }
    for (let x = 2; x < 9; x += 2) fill(w, x, 3, 15, x, 4, 15, we);
    const stairs = S('stone_brick_stairs[facing=north]');
    box(w, r, 4, 1, 5, 6, 1, 7, false); box(w, r, 4, 2, 6, 6, 2, 7, false); box(w, r, 4, 3, 7, 6, 3, 7, false);
    for (let x = 4; x <= 6; x++) { w.placeBlock(stairs, x, 1, 4); w.placeBlock(stairs, x, 2, 5); w.placeBlock(stairs, x, 3, 6); }
    const eyes = []; let all = true;
    for (let i = 0; i < 12; i++) { eyes[i] = r.nextFloat() > f(0.9); all = all && eyes[i]; }
    const frame = (d, i) => S(`end_portal_frame[eye=${eyes[i]},facing=${d}]`);
    [[4, 8], [5, 8], [6, 8]].forEach(([x, z], i) => w.placeBlock(frame('north', i), x, 3, z));
    [[4, 12], [5, 12], [6, 12]].forEach(([x, z], i) => w.placeBlock(frame('south', 3 + i), x, 3, z));
    [[3, 9], [3, 10], [3, 11]].forEach(([x, z], i) => w.placeBlock(frame('east', 6 + i), x, 3, z));
    [[7, 9], [7, 10], [7, 11]].forEach(([x, z], i) => w.placeBlock(frame('west', 9 + i), x, 3, z));
    if (all) for (let z = 9; z <= 11; z++) for (let x = 4; x <= 6; x++) w.placeBlock(S('end_portal'), x, 3, z);
    if (!this.hasPlacedSpawner) {
      const [X, Y, Z] = w.pos(5, 3, 6);
      if (w.bb.isInside(X, Y, Z)) { this.hasPlacedSpawner = true; w.w.set(X, Y, Z, 'minecraft:spawner'); }
    }
  },
  'minecraft:shph'(w, r) {   // prison hall
    box(w, r, 0, 0, 0, 8, 4, 10); smallDoor(w, this.entryDoor, 1, 1, 0);
    fill(w, 1, 1, 10, 3, 3, 10, CA);
    for (const z of [1, 3, 7, 9]) box(w, r, 4, 1, z, 4, 3, z, false);
    for (let y = 1; y <= 3; y++) {
      w.placeBlock(bars(['north', 'south']), 4, y, 4); w.placeBlock(bars(['east', 'north', 'south']), 4, y, 5); w.placeBlock(bars(['north', 'south']), 4, y, 6);
      for (const x of [5, 6, 7]) w.placeBlock(bars(['east', 'west']), x, y, 5);
    }
    w.placeBlock(bars(['north', 'south']), 4, 3, 2); w.placeBlock(bars(['north', 'south']), 4, 3, 8);
    const lo = S('iron_door[facing=west]'), hi = S('iron_door[facing=west,half=upper]');
    w.placeBlock(lo, 4, 1, 2); w.placeBlock(hi, 4, 2, 2); w.placeBlock(lo, 4, 1, 8); w.placeBlock(hi, 4, 2, 8);
  },
  'minecraft:shrc'(w, r) {   // room crossing
    box(w, r, 0, 0, 0, 10, 6, 10); smallDoor(w, this.entryDoor, 4, 1, 0);
    fill(w, 4, 1, 10, 6, 3, 10, CA); fill(w, 0, 1, 4, 0, 3, 6, CA); fill(w, 10, 1, 4, 10, 3, 6, CA);
    const cob = S('cobblestone'), pl = S('oak_planks');
    switch (this.roomType) {
      case 0:
        for (const y of [1, 2, 3]) w.placeBlock(SB, 5, y, 5);
        w.placeBlock(torch('west'), 4, 3, 5); w.placeBlock(torch('east'), 6, 3, 5); w.placeBlock(torch('south'), 5, 3, 4); w.placeBlock(torch('north'), 5, 3, 6);
        for (const [x, z] of [[4, 4], [4, 5], [4, 6], [6, 4], [6, 5], [6, 6], [5, 4], [5, 6]]) w.placeBlock(SLAB, x, 1, z);
        break;
      case 1:
        for (let i = 0; i < 5; i++) { w.placeBlock(SB, 3, 1, 3 + i); w.placeBlock(SB, 7, 1, 3 + i); w.placeBlock(SB, 3 + i, 1, 3); w.placeBlock(SB, 3 + i, 1, 7); }
        for (const y of [1, 2, 3]) w.placeBlock(SB, 5, y, 5);
        w.placeBlock(S('water'), 5, 4, 5);
        break;
      case 2:
        for (let z = 1; z <= 9; z++) { w.placeBlock(cob, 1, 3, z); w.placeBlock(cob, 9, 3, z); }
        for (let x = 1; x <= 9; x++) { w.placeBlock(cob, x, 3, 1); w.placeBlock(cob, x, 3, 9); }
        for (const [x, y, z] of [[5, 1, 4], [5, 1, 6], [5, 3, 4], [5, 3, 6], [4, 1, 5], [6, 1, 5], [4, 3, 5], [6, 3, 5]]) w.placeBlock(cob, x, y, z);
        for (let y = 1; y <= 3; y++) for (const [x, z] of [[4, 4], [6, 4], [4, 6], [6, 6]]) w.placeBlock(cob, x, y, z);
        w.placeBlock(S('wall_torch'), 5, 3, 5);
        for (let z = 2; z <= 8; z++) {
          w.placeBlock(pl, 2, 3, z); w.placeBlock(pl, 3, 3, z);
          if (z <= 3 || z >= 7) { w.placeBlock(pl, 4, 3, z); w.placeBlock(pl, 5, 3, z); w.placeBlock(pl, 6, 3, z); }
          w.placeBlock(pl, 7, 3, z); w.placeBlock(pl, 8, 3, z);
        }
        for (const y of [1, 2, 3]) w.placeBlock(S('ladder[facing=west]'), 9, y, 3);
        w.createChest(r, 3, 4, 8);
    }
  },
  'minecraft:shsd'(w, r) { stairsDown(this, w, r); },
  'minecraft:shstart'(w, r) { stairsDown(this, w, r); },
  'minecraft:shs'(w, r) {   // straight
    box(w, r, 0, 0, 0, 4, 4, 6); smallDoor(w, this.entryDoor, 1, 1, 0); smallDoor(w, 'OPENING', 1, 1, 6);
    w.maybeGenerateBlock(r, f(0.1), 1, 2, 1, torch('east')); w.maybeGenerateBlock(r, f(0.1), 3, 2, 1, torch('west'));
    w.maybeGenerateBlock(r, f(0.1), 1, 2, 5, torch('east')); w.maybeGenerateBlock(r, f(0.1), 3, 2, 5, torch('west'));
    if (this.leftChild) fill(w, 0, 1, 2, 0, 3, 4, CA);
    if (this.rightChild) fill(w, 4, 1, 2, 4, 3, 4, CA);
  },
  'minecraft:shssd'(w, r) {   // straight stairs down
    box(w, r, 0, 0, 0, 4, 10, 7); smallDoor(w, this.entryDoor, 1, 7, 0); smallDoor(w, 'OPENING', 1, 1, 7);
    const st = S('cobblestone_stairs[facing=south]');
    for (let i = 0; i < 6; i++) {
      for (const x of [1, 2, 3]) w.placeBlock(st, x, 6 - i, 1 + i);
      if (i < 5) for (const x of [1, 2, 3]) w.placeBlock(SB, x, 5 - i, 1 + i);
    }
  },
};
function turn(p, w, r, right) {
  box(w, r, 0, 0, 0, 4, 4, 4); smallDoor(w, p.entryDoor, 1, 1, 0);
  const ne = p.o === 2 || p.o === 5;   // NORTH or EAST
  if (ne === right) fill(w, 4, 1, 1, 4, 3, 3, CA); else fill(w, 0, 1, 1, 0, 3, 3, CA);
}
function stairsDown(p, w, r) {
  box(w, r, 0, 0, 0, 4, 10, 4); smallDoor(w, p.entryDoor, 1, 7, 0); smallDoor(w, 'OPENING', 1, 1, 4);
  const sl = SLAB;
  for (const [s, x, y, z] of [[SB, 2, 6, 1], [SB, 1, 5, 1], [sl, 1, 6, 1], [SB, 1, 5, 2], [SB, 1, 4, 3], [sl, 1, 5, 3], [SB, 2, 4, 3], [SB, 3, 3, 3], [sl, 3, 4, 3],
    [SB, 3, 3, 2], [SB, 3, 2, 1], [sl, 3, 3, 1], [SB, 2, 2, 1], [SB, 1, 1, 1], [sl, 1, 2, 1], [SB, 1, 1, 2], [sl, 1, 1, 3]]) w.placeBlock(s, x, y, z);
}
for (const C of PIECE_CLASSES) C.prototype.place = function (w, r) { const fn = PLACE[this.type]; if (fn) fn.call(this, w, r); };
