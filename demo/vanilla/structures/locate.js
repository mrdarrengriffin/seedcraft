// Finding structures (26.3): exact starts per structure set, the game's /locate search, and the nearest-N search.
//
//   import { createLocator } from './structures/locate.js';
//   const L = createLocator(sg);                 // sg = createStructureGenerator(...) (index.js), with templates
//   L.startAt(setId, cx, cz)                     -> start | null: what ChunkGenerator.createStructures keeps for this set in
//                                                   this chunk (placement, frequency, exclusion zone, weighted choice, each
//                                                   structure's generation point and its biome check)
//   L.cells(setId, gx0, gz0, n)                  -> starts of an n×n block of random_spread grid cells
//   L.rings(setId)                               -> starts of a concentric_rings set (strongholds), in the game's ring order
//   L.locate(setId, want, x, y, z, maxRadius)    -> what /locate structure answers: {start, pos: [x, z], dist} | null
//   L.detail(start)                              -> {bb, boxes, portal?}: the start's pieces (bounding box, piece boxes)
//
// A start (plain data, worker → page): {set, id, cx, cz, x, y, z, lx, lz, info}
//   x, y, z: the structure's generation point (where the game checks the biome); lx, lz: the position /locate reports
//   (the chunk's corner plus the placement's locate_offset); info: variant details (a village's start piece, a portal's template).
//
// Pieces aren't assembled for the start itself: a start exists when the generation point exists and passes the biome check,
// and every structure type that builds its pieces lazily (jigsaw, stronghold, portals…) always has at least one piece. Types
// that build pieces eagerly (mineshafts, monuments…) are checked for an empty piece list like StructureStart.isValid.
import { STRUCTURE_TYPES } from './types.js';
import { largeFeatureRandom, quart, BB } from './util.js';

export function createLocator(sg) {
  const cache = new Map();   // set|cx|cz -> start | null (bounded)
  const stubs = new Map();   // set|cx|cz -> {stub} of starts with lazy pieces, for detail() (bounded)
  const setOf = id => { const s = sg.sets.get(id); if (!s) throw new Error('unknown structure set ' + id); return s; };

  // Structure.generate up to the start's validity: the generation point, the biome check at it, non-empty pieces
  function tryStructure(set, structureId, cx, cz) {
    const s = sg.getStructure(structureId), gen = STRUCTURE_TYPES[s.type];
    if (!gen) return null;
    const ctx = sg.makeContext(s, cx, cz), stub = gen(ctx, s.def);
    if (!stub) return null;
    const [x, y, z] = stub.pos;
    if (!s.biomes.has(sg.biomeAt(quart(x), quart(y), quart(z)))) return null;
    if (Array.isArray(stub.pieces) && !stub.pieces.length) return null;
    const off = set.placement.locateOffset ?? [0, 0, 0];
    return { set: set.id, id: structureId, cx, cz, x, y, z, lx: (cx << 4) + off[0], lz: (cz << 4) + off[2], info: stub.info ?? null, _stub: stub };
  }

  // ChunkGenerator.tryGenerateStructure over the set's weighted list (a failing choice is dropped and the draw repeated)
  function startAt(setId, cx, cz) {
    const key = setId + '|' + cx + '|' + cz;
    if (cache.has(key)) return cache.get(key);
    const set = setOf(setId);
    let res = null;
    if (set.placement.isStructureChunk(sg.state, cx, cz)) {
      const opts = set.structures.slice();
      if (opts.length === 1) res = tryStructure(set, opts[0].id, cx, cz);
      else {
        const r = largeFeatureRandom(sg.seed, cx, cz);
        let total = opts.reduce((a, o) => a + o.weight, 0);
        while (opts.length && !res) {
          let choice = r.nextIntBound(total), idx = 0;
          for (const o of opts) { choice -= o.weight; if (choice < 0) break; idx++; }
          const sel = opts[idx];
          res = tryStructure(set, sel.id, cx, cz);
          if (!res) { opts.splice(idx, 1); total -= sel.weight; }
        }
      }
    }
    if (cache.size > 200000) cache.clear();
    if (res) {
      if (stubs.size > 4000) stubs.clear();
      stubs.set(key, res._stub);
      delete res._stub;
    }
    cache.set(key, res);
    return res;
  }

  function cells(setId, gx0, gz0, n) {
    const set = setOf(setId), p = set.placement, out = [];
    if (p.type !== 'random_spread') throw new Error(setId + ' is not random_spread');
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const [cx, cz] = p.potentialChunk(sg.seed, (gx0 + i) * p.spacing, (gz0 + j) * p.spacing);
      const st = startAt(setId, cx, cz);
      if (st) out.push(st);
    }
    return out;
  }

  // concentric rings: every ring position (resolved like ChunkGeneratorStructureState: the biome search) and its start
  function rings(setId) {
    const set = setOf(setId), p = set.placement;
    if (p.type !== 'concentric_rings') throw new Error(setId + ' is not concentric_rings');
    return sg.state.ringPositions(p).map((g, i) => {
      const [cx, cz] = g.resolve(), st = startAt(setId, cx, cz);
      return { ring: i, cx, cz, start: st };
    });
  }

  // The positions ChunkGenerator.findNearestMapStructure walks, and what it returns (LocateCommand: radius 100, no references).
  // want: Set of structure ids (a structure or a tag), or null for every structure of the set.
  function locate(setId, want, x, y, z, maxRadius = 100, onRing = null) {
    const set = setOf(setId), p = set.placement;
    const ok = st => st && (!want || want.has(st.id));
    let found = null;
    if (p.type === 'concentric_rings') {
      // nearest ring position by its chunk centre at y 32 (squared 3D distance; a tie keeps the earlier ring)
      let best = Infinity;
      for (const g of sg.state.ringPositions(p)) {
        const [cx, cz] = g.resolve();
        const d = ((cx << 4) + 8 - x) ** 2 + (32 - y) ** 2 + ((cz << 4) + 8 - z) ** 2;
        if (found && d >= best) continue;
        const st = startAt(setId, cx, cz);
        if (ok(st)) { found = st; best = d; }
      }
    } else if (p.type === 'random_spread') {
      const ox = x >> 4, oz = z >> 4;
      for (let r = 0; r <= maxRadius && !found; r++) {
        onRing?.(r);
        // the ring's edge, x outer and z inner; the first start found in this order is the answer
        for (let i = -r; i <= r && !found; i++) {
          const xEdge = i === -r || i === r;
          for (let k = -r; k <= r; k++) {
            if (!xEdge && k !== -r && k !== r) continue;
            const [cx, cz] = p.potentialChunk(sg.seed, ox + p.spacing * i, oz + p.spacing * k);
            const st = startAt(setId, cx, cz);
            if (ok(st)) { found = st; break; }
          }
        }
      }
    }
    if (!found) return null;
    return { start: found, pos: [found.lx, found.lz], dist: locateDist(x, z, found.lx, found.lz) };
  }

  // The start's pieces: bounding box (StructureStart.getBoundingBox without the terrain-adaptation margin), piece boxes,
  // and for strongholds the portal room. Assembles jigsaw pieces (needs the templates).
  function detail(start, maxBoxes = 600) {
    const key = start.set + '|' + start.cx + '|' + start.cz;
    let stub = stubs.get(key);
    if (!stub) {
      cache.delete(key);
      const again = startAt(start.set, start.cx, start.cz);
      if (!again) return null;
      stub = stubs.get(key);
    }
    const pieces = typeof stub.pieces === 'function' ? (stub._pieces ??= stub.pieces()) : stub.pieces;
    if (!pieces?.length) return null;
    const bb = BB.encapsulating(pieces.map(q => q.bb));
    const box = b => [b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ];
    const out = { bb: box(bb), boxes: pieces.slice(0, maxBoxes).map(q => box(q.bb)), pieces: pieces.length };
    const portal = pieces.find(q => q.type === 'minecraft:shpr');
    if (portal) { const b = portal.bb; out.portal = [(b.minX + b.maxX) >> 1, b.minY, (b.minZ + b.maxZ) >> 1]; }
    return out;
  }

  // The n nearest starts to x, z that pass test(start): candidate chunks come straight from the placement (cheap arithmetic),
  // ring of grid cells by ring, and only candidates nearer than anything unseen are generated, nearest first. Stops when the
  // n-th find is nearer than every unseen cell (less a margin: a start's point can sit up to ~128 blocks from its chunk).
  // Returns {starts: [...with d], reach} (reach: blocks searched all round; less than maxDist only when done early).
  function nearest(setId, x, z, n = 1, test = null, maxDist = 60000, timeLimit = 30000) {
    const set = setOf(setId), p = set.placement, out = [], t0 = Date.now(), MARGIN = 128;
    const ok = st => st && (!test || test(st));
    const add = st => out.push({ ...st, d: Math.hypot(st.x - x, st.z - z) });
    if (p.type === 'concentric_rings') {
      // the biome search moves a ring position by at most 112 blocks: resolve (the costly part) nearest first, only while it can matter
      const cand = sg.state.ringPositions(p).map(g => ({ g, d: Math.hypot((g.ix << 4) + 8 - x, (g.iz << 4) + 8 - z) })).sort((a, b) => a.d - b.d);
      for (const c of cand) {
        if (out.length >= n && out[n - 1].d + 112 + MARGIN < c.d) break;
        const [cx, cz] = c.g.resolve(), st = startAt(setId, cx, cz);
        if (ok(st)) { add(st); out.sort((a, b) => a.d - b.d); }
      }
      return { starts: out.slice(0, n), reach: maxDist };
    }
    const cs = p.spacing * 16, gx0 = Math.floor((x >> 4) / p.spacing), gz0 = Math.floor((z >> 4) / p.spacing);
    const edge = Math.min(x - gx0 * cs, (gx0 + 1) * cs - x, z - gz0 * cs, (gz0 + 1) * cs - z);
    let queue = [];
    for (let r = 0; ; r++) {
      for (let i = -r; i <= r; i++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(k)) !== r) continue;
        const [cx, cz] = p.potentialChunk(sg.seed, (gx0 + i) * p.spacing, (gz0 + k) * p.spacing);
        queue.push({ cx, cz, d: Math.hypot((cx << 4) + 8 - x, (cz << 4) + 8 - z) });
      }
      const bound = r * cs + edge;   // every cell not yet queued is at least this far
      queue.sort((a, b) => a.d - b.d);
      let used = 0;
      for (const c of queue) {
        if (c.d > bound + MARGIN) break;
        used++;
        const st = startAt(setId, c.cx, c.cz);
        if (ok(st)) add(st);
      }
      queue = queue.slice(used);
      out.sort((a, b) => a.d - b.d);
      if (out.length >= n && out[n - 1].d <= bound - MARGIN) return { starts: out.slice(0, n), reach: bound };
      if (bound >= maxDist || Date.now() - t0 > timeLimit) return { starts: out.slice(0, n), reach: bound };
    }
  }

  return { startAt, cells, rings, locate, detail, nearest, sg };
}

/** Squared distance from a start to a point (the generation point; horizontal). */
export const startDist2 = (st, x, z) => (st.x - x) ** 2 + (st.z - z) ** 2;

/** LocateCommand's distance for a structure: Mth.floor(Mth.sqrt(dx * dx + dz * dz)) in Java int / float arithmetic (the int
 *  square sum wraps past 2^31, beyond about 46 000 blocks, as the game's does; NaN floors to 0). */
export function locateDist(x0, z0, x1, z1) {
  const dx = (x1 - x0) | 0, dz = (z1 - z0) | 0, s = (Math.imul(dx, dx) + Math.imul(dz, dz)) | 0;
  const f = Math.fround(Math.sqrt(Math.fround(s)));
  return Number.isNaN(f) ? 0 : Math.floor(f);
}
