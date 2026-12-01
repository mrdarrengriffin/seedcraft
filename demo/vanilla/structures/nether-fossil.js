// Nether fossils: NetherFossilStructure (random column in the chunk, first air-over-solid going down from a random height)
// and NetherFossilPieces (one template piece; block placement and the dried ghast in place.js 'minecraft:nefos').
import { M_NONE } from './util.js';
import { TemplatePiece } from './simple.js';
import { ROT_NAMES } from './util.js';
import { heightProvider } from '../features/providers.js';

const FOSSILS = Array.from({ length: 14 }, (_, i) => 'minecraft:nether_fossils/fossil_' + (i + 1));

class NetherFossilPiece extends TemplatePiece {
  constructor(ctx, id, pos, rot) { super('minecraft:nefos', 0, ctx, id, rot, M_NONE, [0, 0, 0], pos); }
  extra() { return { ...super.extra(), Rot: ROT_NAMES[this.rot] }; }
}

export function nether_fossil(ctx, def) {
  const r = ctx.random;
  const x = ctx.minX + r.nextIntBound(16), z = ctx.minZ + r.nextIntBound(16);
  const sea = ctx.seaLevel;
  // WorldGenerationContext(generator, level): min gen y / gen depth of the generator
  const G = { minY: Math.max(ctx.minY, ctx.genMinY ?? ctx.minY), height: Math.min(ctx.height, ctx.genDepth ?? ctx.height), seaLevel: sea };
  let y = heightProvider(def.height, G)(r);
  const col = ctx.column(x, z), at = yy => { const i = yy - ctx.minY; return i >= 0 && i < col.length ? col[i] : 0; };
  // NoiseColumn: 0 air, 1 the default block (netherrack: sturdy top), 3 lava (not sturdy); no soul sand before surface rules
  while (y > sea) {
    const cur = at(y), below = at(--y);
    if (cur === 0 && below === 1) break;
  }
  if (y <= sea) return null;
  const pos = [x, y, z];
  return { pos, pieces: () => { const rot = r.nextIntBound(4); return [new NetherFossilPiece(ctx, FOSSILS[r.nextIntBound(FOSSILS.length)], pos, rot)]; } };
}
