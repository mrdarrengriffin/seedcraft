// alone.js — reporting only (the finds: finder.js, the Seed finder's "Search my seed"): what one chunk's decoration places
// when it runs before any of its neighbours' decorations.
//
// The game decorates a chunk once the chunks around it have their terrain, in whatever order its threads get there, and a
// neighbour decorated first can change what this chunk's decoration finds. A dungeon (MonsterRoomFeature) needs a solid floor
// and ceiling and one to five openings in its walls when its chunk decorates; a neighbour's sculk vein, tree, lake or structure
// piece can close one or fill a gap, and the dungeon is there or not. decorate.js's shared world decorates a chunk after
// whichever neighbours were asked for first; this decorates it on a fresh world, before any of them (an order the game can
// take too). Where the two disagree, the find depends on the order and can't be promised.
//
//   const alone = createAlone({cg, loader, setup: deco => …});   // setup: give the decorator its structures or template placer,
//                                                                 // as the shared one has them (its own structure generator:
//                                                                 // pieces remember where they were placed)
//   alone.placed(cx, cz, pick) → [pick(id, x, y, z, random)…]: what the chunk's decoration places, alone (pick: K.onPlaced's
//                                arguments → an entry, or undefined to leave it out; the random is live, copy it to read it).
//                                Each chunk's list is kept and returned again, so use one pick per instance.
import { createDecorator } from './decorate.js';
import { LOOT } from './loot-hook.js';

export function createAlone({ cg, loader, setup = null, protoCache = 16, keep = 32 }) {
  // the no-features chunks, kept (least recently used out; ~200 KB each): checks near each other share their neighbours
  const protos = new Map();
  const copy = c => ({ ...c, blocks: c.blocks.slice(), heightmap: c.heightmap.slice() });
  const cgc = Object.assign(Object.create(Object.getPrototypeOf(cg)), cg, {
    generateChunkNoFeatures(cx, cz, opts) {
      const k = cx + ',' + cz;
      let c = protos.get(k);
      if (c) { protos.delete(k); protos.set(k, c); }
      else {
        c = copy(cg.generateChunkNoFeatures(cx, cz, opts));
        protos.set(k, c);
        while (protos.size > protoCache) protos.delete(protos.keys().next().value);
      }
      return copy(c);
    },
  });
  let deco = null, pickNow = null, out = null;
  const done = new Map();   // 'cx,cz' → the chunk's entries (each chunk decorated alone once)
  function placed(cx, cz, pick) {
    const k = cx + ',' + cz;
    let l = done.get(k);
    if (l) return l;
    if (!deco) {
      deco = createDecorator(cgc, loader, { cacheChunks: 12, hot: 12, finalsCache: 1 });
      setup?.(deco);
      deco.K.onPlaced = (id, x, y, z, r) => { const e = pickNow(id, x, y, z, r); if (e !== undefined) out.push(e); };
    }
    l = out = []; pickNow = pick;
    const on = LOOT.on, start = LOOT.start;
    LOOT.on = null;   // (its chests aren't the world's)
    try { deco.decorateOnly(deco.newWorld(), cx, cz); } finally { LOOT.on = on; LOOT.start = start; out = pickNow = null; }
    done.set(k, l);
    while (done.size > keep) done.delete(done.keys().next().value);
    return l;
  }
  return { placed };
}
