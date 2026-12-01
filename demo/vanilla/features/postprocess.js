// LevelChunk.postProcessGeneration (on promotion to FULL): every marked position gets Block.updateFromNeighbourShapes
// (updateShape against each neighbour in UPDATE_SHAPE_ORDER W, E, N, S, D, U). Fluids at marked positions would get one fluid
// tick and LiquidBlocks a block tick (not simulated).

import { DIRS, WEST, EAST, NORTH, SOUTH, DOWN, UP } from './blocks.js';
const ORDER = [WEST, EAST, NORTH, SOUTH, DOWN, UP];

export function postProcessChunk(K, W, rec) {
  if (!rec.post.length) return;
  const { B } = K;
  const L = W.region(rec.cx, rec.cz);
  const up = B.tag('minecraft:enables_bubble_column_push_up'), down = B.tag('minecraft:enables_bubble_column_drag_down');
  const COL_UP = B.state('minecraft:bubble_column[drag=false]'), COL_DOWN = B.state('minecraft:bubble_column[drag=true]');
  const minY = W.minY, ox = rec.cx << 4, oz = rec.cz << 4;
  // ShortList per section in insertion order (duplicates are processed again, harmlessly)
  const marks = rec.post.slice().sort((a, b) => (a >> 12) - (b >> 12));   // section index order, stable within a section
  for (const p of marks) {
    const y = (p >> 8) + minY, z = oz + ((p >> 4) & 15), x = ox + (p & 15);
    const s = L.getBlock(x, y, z);
    if (B.isLiquidBlock(s)) {
      // LiquidBlock.tick: a full water source becomes a bubble column over magma / soul sand (BubbleColumnBlock.updateColumn)
      if (B.isWaterSource(s)) {
        const below = L.getBlock(x, y - 1, z);
        const col = up(below) ? COL_UP : down(below) ? COL_DOWN : B.is(below, 'bubble_column') ? below : -1;
        if (col !== -1) for (let yy = y; B.is(L.getBlock(x, yy, z), 'bubble_column') || (B.is(L.getBlock(x, yy, z), 'water') && B.isWaterSource(L.getBlock(x, yy, z))); yy++) {
          if (yy >= W.maxY) break;
          W.setInChunk(rec, x & 15, yy, z & 15, col);
        }
      }
      continue;
    }
    if (B.fluid(s) !== 0) continue;
    let st = s;
    for (const d of ORDER) st = K.updateShape(L, st, x, y, z, d, L.getBlock(x + DIRS[d][0], y + DIRS[d][1], z + DIRS[d][2]));
    if (st !== s) L.setBlock(x, y, z, st, 276);
  }
  rec.post.length = 0;
}
