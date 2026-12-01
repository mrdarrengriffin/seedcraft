// Nether fortress block placement (NetherFortressPieces.*.postProcess), on PieceWriter. Installs place(w, random) per piece type.
import { PIECE_CLASSES } from './fortress.js';
import { canonical } from './blockstate.js';
import { Legacy } from '../random.js';

const S = s => canonical('minecraft:' + s);
const NB = S('nether_bricks'), AIR = S('air');
const fill = (w, a, b, c, d, e, g, s = NB) => w.generateBox(a, b, c, d, e, g, s, s, false);
const air = (w, a, b, c, d, e, g) => fill(w, a, b, c, d, e, g, AIR);
const fence = (...sides) => S('nether_brick_fence[' + sides.map(s => s + '=true').join(',') + ']');
const stairs = facing => S('nether_brick_stairs[facing=' + facing + ']');
const NS = fence('north', 'south'), WE = fence('east', 'west'), NSE = fence('east', 'north', 'south'), NSW = fence('north', 'south', 'west');
const col = (w, x, z) => w.fillColumnDown(NB, x, -1, z);
const cols = (w, x0, z0, x1, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) col(w, x, z); };

// bridge crossing / start: two crossing bridges with supports at all four ends
function crossing(w) {
  fill(w, 7, 3, 0, 11, 4, 18); fill(w, 0, 3, 7, 18, 4, 11);
  air(w, 8, 5, 0, 10, 7, 18); air(w, 0, 5, 8, 18, 7, 10);
  for (const b of [[7, 5, 0, 7, 5, 7], [7, 5, 11, 7, 5, 18], [11, 5, 0, 11, 5, 7], [11, 5, 11, 11, 5, 18], [0, 5, 7, 7, 5, 7], [11, 5, 7, 18, 5, 7],
    [0, 5, 11, 7, 5, 11], [11, 5, 11, 18, 5, 11], [7, 2, 0, 11, 2, 5], [7, 2, 13, 11, 2, 18], [7, 0, 0, 11, 1, 3], [7, 0, 15, 11, 1, 18]]) fill(w, ...b);
  for (let x = 7; x <= 11; x++) for (let z = 0; z <= 2; z++) { col(w, x, z); col(w, x, 18 - z); }
  fill(w, 0, 2, 7, 5, 2, 11); fill(w, 13, 2, 7, 18, 2, 11); fill(w, 0, 0, 7, 3, 1, 11); fill(w, 15, 0, 7, 18, 1, 11);
  for (let x = 0; x <= 2; x++) for (let z = 7; z <= 11; z++) { col(w, x, z); col(w, 18 - x, z); }
}
// shared shell of castle entrance and stalk room (13x14x13 hall with fenced windows and battlements)
function hall(w) {
  fill(w, 0, 3, 0, 12, 4, 12); air(w, 0, 5, 0, 12, 13, 12);
  for (const b of [[0, 5, 0, 1, 12, 12], [11, 5, 0, 12, 12, 12], [2, 5, 11, 4, 12, 12], [8, 5, 11, 10, 12, 12], [5, 9, 11, 7, 12, 12], [2, 5, 0, 4, 12, 1],
    [8, 5, 0, 10, 12, 1], [5, 9, 0, 7, 12, 1], [2, 11, 2, 10, 12, 10]]) fill(w, ...b);
}
function battlements(w) {
  for (let i = 1; i <= 11; i += 2) {
    fill(w, i, 10, 0, i, 11, 0, WE); fill(w, i, 10, 12, i, 11, 12, WE); fill(w, 0, 10, i, 0, 11, i, NS); fill(w, 12, 10, i, 12, 11, i, NS);
    w.placeBlock(NB, i, 13, 0); w.placeBlock(NB, i, 13, 12); w.placeBlock(NB, 0, 13, i); w.placeBlock(NB, 12, 13, i);
    if (i !== 11) { w.placeBlock(WE, i + 1, 13, 0); w.placeBlock(WE, i + 1, 13, 12); w.placeBlock(NS, 0, 13, i + 1); w.placeBlock(NS, 12, 13, i + 1); }
  }
  w.placeBlock(fence('east', 'north'), 0, 13, 0); w.placeBlock(fence('east', 'south'), 0, 13, 12);
  w.placeBlock(fence('south', 'west'), 12, 13, 12); w.placeBlock(fence('north', 'west'), 12, 13, 0);
  for (let z = 3; z <= 9; z += 2) { fill(w, 1, 7, z, 1, 8, z, NSW); fill(w, 11, 7, z, 11, 8, z, NSE); }
}
function hallBase(w) {
  fill(w, 4, 2, 0, 8, 2, 12); fill(w, 0, 2, 4, 12, 2, 8); fill(w, 4, 0, 0, 8, 1, 3); fill(w, 4, 0, 9, 8, 1, 12); fill(w, 0, 0, 4, 3, 1, 8); fill(w, 9, 0, 4, 12, 1, 8);
  for (let x = 4; x <= 8; x++) for (let z = 0; z <= 2; z++) { col(w, x, z); col(w, x, 12 - z); }
  for (let x = 0; x <= 2; x++) for (let z = 4; z <= 8; z++) { col(w, x, z); col(w, 12 - x, z); }
}
// small corridor shell: floor, air, roof
const corridorShell = w => { fill(w, 0, 0, 0, 4, 1, 4); air(w, 0, 2, 0, 4, 5, 4); };
const corridorEnd = w => { fill(w, 0, 6, 0, 4, 6, 4); cols(w, 0, 0, 4, 4); };

const PLACE = {
  'minecraft:nebcr'(w) { crossing(w); },
  'minecraft:nebef'(w) {   // bridge end filler: ragged broken bridge end from its own seed
    const r = Legacy.fromSeed(BigInt(this.selfSeed));
    for (let x = 0; x <= 4; x++) for (let y = 3; y <= 4; y++) { const z = r.nextIntBound(8); fill(w, x, y, 0, x, y, z); }
    let z = r.nextIntBound(8); fill(w, 0, 5, 0, 0, 5, z);
    z = r.nextIntBound(8); fill(w, 4, 5, 0, 4, 5, z);
    for (let x = 0; x <= 4; x++) { const z = r.nextIntBound(5); fill(w, x, 2, 0, x, 2, z); }
    for (let x = 0; x <= 4; x++) for (let y = 0; y <= 1; y++) { const z = r.nextIntBound(3); fill(w, x, y, 0, x, y, z); }
  },
  'minecraft:nebs'(w) {   // bridge straight
    fill(w, 0, 3, 0, 4, 4, 18); air(w, 1, 5, 0, 3, 7, 18); fill(w, 0, 5, 0, 0, 5, 18); fill(w, 4, 5, 0, 4, 5, 18);
    fill(w, 0, 2, 0, 4, 2, 5); fill(w, 0, 2, 13, 4, 2, 18); fill(w, 0, 0, 0, 4, 1, 3); fill(w, 0, 0, 15, 4, 1, 18);
    for (let x = 0; x <= 4; x++) for (let z = 0; z <= 2; z++) { col(w, x, z); col(w, x, 18 - z); }
    for (const [x, s] of [[0, NSE], [4, NSW]]) { fill(w, x, 1, 1, x, 4, 1, s); fill(w, x, 3, 4, x, 4, 4, s); fill(w, x, 3, 14, x, 4, 14, s); fill(w, x, 1, 17, x, 4, 17, s); }
  },
  'minecraft:neccs'(w) {   // castle corridor stairs
    const st = stairs('south');
    for (let z = 0; z <= 9; z++) {
      const floor = Math.max(1, 7 - z), roof = Math.min(Math.max(floor + 5, 14 - z), 13);
      fill(w, 0, 0, z, 4, floor, z); air(w, 1, floor + 1, z, 3, roof - 1, z);
      if (z <= 6) for (let x = 1; x <= 3; x++) w.placeBlock(st, x, floor + 1, z);
      fill(w, 0, roof, z, 4, roof, z); fill(w, 0, floor + 1, z, 0, roof - 1, z); fill(w, 4, floor + 1, z, 4, roof - 1, z);
      if ((z & 1) === 0) { fill(w, 0, floor + 2, z, 0, floor + 3, z, NS); fill(w, 4, floor + 2, z, 4, floor + 3, z, NS); }
      for (let x = 0; x <= 4; x++) col(w, x, z);
    }
  },
  'minecraft:nectb'(w) {   // castle corridor T balcony
    fill(w, 0, 0, 0, 8, 1, 8); air(w, 0, 2, 0, 8, 5, 8); fill(w, 0, 6, 0, 8, 6, 5); fill(w, 0, 2, 0, 2, 5, 0); fill(w, 6, 2, 0, 8, 5, 0);
    fill(w, 1, 3, 0, 1, 4, 0, WE); fill(w, 7, 3, 0, 7, 4, 0, WE); fill(w, 0, 2, 4, 8, 2, 8); air(w, 1, 1, 4, 2, 2, 4); air(w, 6, 1, 4, 7, 2, 4);
    fill(w, 1, 3, 8, 7, 3, 8, WE);
    w.placeBlock(fence('east', 'south'), 0, 3, 8); w.placeBlock(fence('south', 'west'), 8, 3, 8);
    fill(w, 0, 3, 6, 0, 3, 7, NS); fill(w, 8, 3, 6, 8, 3, 7, NS);
    fill(w, 0, 3, 4, 0, 5, 5); fill(w, 8, 3, 4, 8, 5, 5); fill(w, 1, 3, 5, 2, 5, 5); fill(w, 6, 3, 5, 7, 5, 5);
    fill(w, 1, 4, 5, 1, 5, 5, WE); fill(w, 7, 4, 5, 7, 5, 5, WE);
    for (let z = 0; z <= 5; z++) for (let x = 0; x <= 8; x++) col(w, x, z);
  },
  'minecraft:nece'(w) {   // castle entrance: hall with a lava well in the middle
    hall(w);
    fill(w, 5, 8, 0, 7, 8, 0, S('nether_brick_fence'));
    battlements(w);
    hallBase(w);
    fill(w, 5, 5, 5, 7, 5, 7); air(w, 6, 1, 6, 6, 4, 6);
    w.placeBlock(NB, 6, 0, 6); w.placeBlock(S('lava'), 6, 5, 6);
  },
  'minecraft:nescsc'(w) {   // small corridor crossing
    corridorShell(w);
    fill(w, 0, 2, 0, 0, 5, 0); fill(w, 4, 2, 0, 4, 5, 0); fill(w, 0, 2, 4, 0, 5, 4); fill(w, 4, 2, 4, 4, 5, 4);
    corridorEnd(w);
  },
  'minecraft:nesclt'(w, r) {   // small corridor left turn (maybe a chest)
    corridorShell(w);
    fill(w, 4, 2, 0, 4, 5, 4); fill(w, 4, 3, 1, 4, 4, 1, NS); fill(w, 4, 3, 3, 4, 4, 3, NS);
    fill(w, 0, 2, 0, 0, 5, 0); fill(w, 0, 2, 4, 3, 5, 4); fill(w, 1, 3, 4, 1, 4, 4, WE); fill(w, 3, 3, 4, 3, 4, 4, WE);
    const [X, Y, Z] = w.pos(3, 2, 3);
    if (this.isNeedingChest && w.bb.isInside(X, Y, Z)) { this.isNeedingChest = false; w.createChest(r, 3, 2, 3); }
    corridorEnd(w);
  },
  'minecraft:nesc'(w) {   // small corridor
    corridorShell(w);
    fill(w, 0, 2, 0, 0, 5, 4); fill(w, 4, 2, 0, 4, 5, 4);
    fill(w, 0, 3, 1, 0, 4, 1, NS); fill(w, 0, 3, 3, 0, 4, 3, NS); fill(w, 4, 3, 1, 4, 4, 1, NS); fill(w, 4, 3, 3, 4, 4, 3, NS);
    corridorEnd(w);
  },
  'minecraft:nescrt'(w, r) {   // small corridor right turn (maybe a chest)
    corridorShell(w);
    fill(w, 0, 2, 0, 0, 5, 4); fill(w, 0, 3, 1, 0, 4, 1, NS); fill(w, 0, 3, 3, 0, 4, 3, NS);
    fill(w, 4, 2, 0, 4, 5, 0); fill(w, 1, 2, 4, 4, 5, 4); fill(w, 1, 3, 4, 1, 4, 4, WE); fill(w, 3, 3, 4, 3, 4, 4, WE);
    const [X, Y, Z] = w.pos(1, 2, 3);
    if (this.isNeedingChest && w.bb.isInside(X, Y, Z)) { this.isNeedingChest = false; w.createChest(r, 1, 2, 3); }
    corridorEnd(w);
  },
  'minecraft:necsr'(w) {   // castle stalk room: central staircase and nether wart beds
    hall(w);
    battlements(w);
    const st = stairs('north');
    for (let i = 0; i <= 6; i++) {
      const z = i + 4;
      for (let x = 5; x <= 7; x++) w.placeBlock(st, x, 5 + i, z);
      if (z >= 5 && z <= 8) fill(w, 5, 5, z, 7, i + 4, z);
      else if (z >= 9 && z <= 10) fill(w, 5, 8, z, 7, i + 4, z);
      if (i >= 1) air(w, 5, 6 + i, z, 7, 9 + i, z);
    }
    for (let x = 5; x <= 7; x++) w.placeBlock(st, x, 12, 11);
    fill(w, 5, 6, 7, 5, 7, 7, NSE); fill(w, 7, 6, 7, 7, 7, 7, NSW); air(w, 5, 13, 12, 7, 13, 12);
    for (const b of [[2, 5, 2, 3, 5, 3], [2, 5, 9, 3, 5, 10], [2, 5, 4, 2, 5, 8], [9, 5, 2, 10, 5, 3], [9, 5, 9, 10, 5, 10], [10, 5, 4, 10, 5, 8]]) fill(w, ...b);
    const ws = stairs('west'), es = stairs('east');
    for (const z of [2, 3, 9, 10]) w.placeBlock(ws, 4, 5, z);
    for (const z of [2, 3, 9, 10]) w.placeBlock(es, 8, 5, z);
    const ss = S('soul_sand'), wart = S('nether_wart');
    fill(w, 3, 4, 4, 4, 4, 8, ss); fill(w, 8, 4, 4, 9, 4, 8, ss); fill(w, 3, 5, 4, 4, 5, 8, wart); fill(w, 8, 5, 4, 9, 5, 8, wart);
    hallBase(w);
  },
  'minecraft:nemt'(w) {   // monster throne: blaze spawner
    air(w, 0, 2, 0, 6, 7, 7);
    for (const b of [[1, 0, 0, 5, 1, 7], [1, 2, 1, 5, 2, 7], [1, 3, 2, 5, 3, 7], [1, 4, 3, 5, 4, 7], [1, 2, 0, 1, 4, 2], [5, 2, 0, 5, 4, 2], [1, 5, 2, 1, 5, 3],
      [5, 5, 2, 5, 5, 3], [0, 5, 3, 0, 5, 8], [6, 5, 3, 6, 5, 8], [1, 5, 8, 5, 5, 8]]) fill(w, ...b);
    w.placeBlock(fence('west'), 1, 6, 3); w.placeBlock(fence('east'), 5, 6, 3);
    w.placeBlock(fence('east', 'north'), 0, 6, 3); w.placeBlock(fence('north', 'west'), 6, 6, 3);
    fill(w, 0, 6, 4, 0, 6, 7, NS); fill(w, 6, 6, 4, 6, 6, 7, NS);
    w.placeBlock(fence('east', 'south'), 0, 6, 8); w.placeBlock(fence('south', 'west'), 6, 6, 8);
    fill(w, 1, 6, 8, 5, 6, 8, WE);
    w.placeBlock(fence('east'), 1, 7, 8); fill(w, 2, 7, 8, 4, 7, 8, WE); w.placeBlock(fence('west'), 5, 7, 8);
    w.placeBlock(fence('east'), 2, 8, 8); w.placeBlock(WE, 3, 8, 8); w.placeBlock(fence('west'), 4, 8, 8);
    if (!this.hasPlacedSpawner) {
      const [X, Y, Z] = w.pos(3, 5, 5);
      if (w.bb.isInside(X, Y, Z)) { this.hasPlacedSpawner = true; w.w.set(X, Y, Z, 'minecraft:spawner'); }
    }
    cols(w, 0, 0, 6, 6);
  },
  'minecraft:nerc'(w) {   // room crossing
    fill(w, 0, 0, 0, 6, 1, 6); air(w, 0, 2, 0, 6, 7, 6);
    for (const b of [[0, 2, 0, 1, 6, 0], [0, 2, 6, 1, 6, 6], [5, 2, 0, 6, 6, 0], [5, 2, 6, 6, 6, 6], [0, 2, 0, 0, 6, 1], [0, 2, 5, 0, 6, 6], [6, 2, 0, 6, 6, 1], [6, 2, 5, 6, 6, 6]]) fill(w, ...b);
    fill(w, 2, 6, 0, 4, 6, 0); fill(w, 2, 5, 0, 4, 5, 0, WE); fill(w, 2, 6, 6, 4, 6, 6); fill(w, 2, 5, 6, 4, 5, 6, WE);
    fill(w, 0, 6, 2, 0, 6, 4); fill(w, 0, 5, 2, 0, 5, 4, NS); fill(w, 6, 6, 2, 6, 6, 4); fill(w, 6, 5, 2, 6, 5, 4, NS);
    cols(w, 0, 0, 6, 6);
  },
  'minecraft:nesr'(w) {   // stairs room
    fill(w, 0, 0, 0, 6, 1, 6); air(w, 0, 2, 0, 6, 10, 6);
    fill(w, 0, 2, 0, 1, 8, 0); fill(w, 5, 2, 0, 6, 8, 0); fill(w, 0, 2, 1, 0, 8, 6); fill(w, 6, 2, 1, 6, 8, 6); fill(w, 1, 2, 6, 5, 8, 6);
    fill(w, 0, 3, 2, 0, 5, 4, NS); fill(w, 6, 3, 2, 6, 5, 2, NS); fill(w, 6, 3, 4, 6, 5, 4, NS);
    w.placeBlock(NB, 5, 2, 5); fill(w, 4, 2, 5, 4, 3, 5); fill(w, 3, 2, 5, 3, 4, 5); fill(w, 2, 2, 5, 2, 5, 5); fill(w, 1, 2, 5, 1, 6, 5);
    fill(w, 1, 7, 1, 5, 7, 4); air(w, 6, 8, 2, 6, 8, 4); fill(w, 2, 6, 0, 4, 8, 0); fill(w, 2, 5, 0, 4, 5, 0, WE);
    cols(w, 0, 0, 6, 6);
  },
};
for (const C of PIECE_CLASSES) C.prototype.place = function (w, r) { const fn = PLACE[this.type]; if (fn) fn.call(this, w, r); };
