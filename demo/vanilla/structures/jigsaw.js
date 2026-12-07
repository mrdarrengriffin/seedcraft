// Jigsaw structures (JigsawStructure + JigsawPlacement): villages, outposts, ancient cities, trail ruins, trial chambers, camps.
import { BB, DIR_BY_NAME, STEP, OPPOSITE, UP, DOWN, NORTH, SOUTH, ROT_NAMES, rotateDir, transformPos, templateBB, shuffle, shuffledRotations, M_NONE,
  randomBetweenInclusive } from './util.js';
import { Piece } from './pieces.js';
import { Legacy, LegacyPositional } from '../random.js';

// ---------------------------------------------------------------- templates (jigsaw view)
const tplCache = new WeakMap();
// StructureTemplate: size + jigsaw blocks in palette order (block entities sorted by y, x, z)
export function compileTemplate(nbt) {
  let t = tplCache.get(nbt);
  if (t) return t;
  const palettes = nbt.palettes ?? (nbt.palette?.length ? [nbt.palette] : []);
  const size = [...nbt.size].map(Number);
  const jigsawsPerPalette = palettes.map(pal => {
    const names = pal.map(e => e.Name ?? e.id ?? e.name);
    const be = [];
    for (const b of nbt.blocks) if (b.nbt) be.push(b);
    be.sort((a, b) => a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0] || a.pos[2] - b.pos[2]);
    const out = [];
    for (const b of be) {
      if (names[b.state] !== 'minecraft:jigsaw') continue;
      const P = pal[b.state].Properties ?? pal[b.state].properties ?? {};
      const [front, top] = (P.orientation ?? 'north_up').split('_').map(n => DIR_BY_NAME[n]);
      const n = b.nbt;
      const horizontal = front >= 2;
      out.push({
        pos: b.pos.map(Number), front, top,
        rollable: (n.joint ?? (horizontal ? 'aligned' : 'rollable')) === 'rollable',
        name: n.name ?? 'minecraft:empty', pool: n.pool ?? 'minecraft:empty', target: n.target ?? 'minecraft:empty',
        placementPriority: n.placement_priority ?? 0, selectionPriority: n.selection_priority ?? 0,
      });
    }
    return out;
  });
  t = { size, palettes: palettes.length, jigsawsPerPalette };
  tplCache.set(nbt, t);
  return t;
}
const ns = id => (id.includes(':') ? id : 'minecraft:' + id);

// ---------------------------------------------------------------- pool elements
class Element {
  constructor(json, ctx) { this.json = json; this.projection = json.projection ?? 'rigid'; this.ctx = ctx; }
  get rigid() { return this.projection === 'rigid'; }
  groundLevelDelta() { return 1; }
}
class SingleElement extends Element {
  constructor(json, ctx) { super(json, ctx); this.location = ns(json.location); }
  tpl() { return this._t ??= compileTemplate(this.ctx.templates(this.location)); }
  jigsaws(pos, rot) {
    const t = this.tpl();
    if (!t.palettes) return [];
    let list = t.jigsawsPerPalette[0];
    if (t.palettes > 1) list = t.jigsawsPerPalette[Legacy.fromSeed(getSeedL(pos)).nextIntBound(t.palettes)];
    return list.map(j => {
      const p = transformPos(j.pos[0], j.pos[1], j.pos[2], M_NONE, rot, 0, 0);
      return { ...j, pos: [p[0] + pos[0], p[1] + pos[1], p[2] + pos[2]], front: rotateDir(rot, j.front), top: rotateDir(rot, j.top) };
    });
  }
  shuffledJigsaws(pos, rot, r) {
    const l = this.jigsaws(pos, rot);
    shuffle(l, r);
    return stableSortDesc(l);
  }
  bb(pos, rot) { return templateBB(pos, rot, [0, 0, 0], M_NONE, this.tpl().size); }
}
class FeatureElement extends Element {
  shuffledJigsaws(pos) { return [{ pos: pos.slice(), front: DOWN, top: SOUTH, rollable: true, name: null, pool: 'minecraft:empty', target: 'minecraft:empty', placementPriority: 0, selectionPriority: 0 }]; }
  bb(pos) { return new BB(pos[0], pos[1], pos[2], pos[0], pos[1], pos[2]); }
}
class ListElement extends Element {
  constructor(json, ctx) { super(json, ctx); this.elements = json.elements.map(e => makeElement(e, ctx)); }
  shuffledJigsaws(pos, rot, r) { return this.elements[0].shuffledJigsaws(pos, rot, r); }
  bb(pos, rot) { return BB.encapsulating(this.elements.map(e => e.bb(pos, rot))); }
}
const EMPTY = { empty: true };
function makeElement(json, ctx) {
  switch (json.element_type) {
    case 'minecraft:single_pool_element': case 'minecraft:legacy_single_pool_element': return new SingleElement(json, ctx);
    case 'minecraft:feature_pool_element': return new FeatureElement(json, ctx);
    case 'minecraft:list_pool_element': return new ListElement(json, ctx);
    case 'minecraft:empty_pool_element': return EMPTY;
    default: throw new Error('pool element ' + json.element_type);
  }
}
// List.sort(HIGHEST_SELECTION_PRIORITY_FIRST) — stable
function stableSortDesc(l) {
  if (l.every(j => j.selectionPriority === l[0]?.selectionPriority)) return l;
  return l.map((j, i) => [j, i]).sort((a, b) => b[0].selectionPriority - a[0].selectionPriority || a[1] - b[1]).map(a => a[0]);
}
import { getSeed } from '../random.js';
const getSeedL = p => getSeed(p[0], p[1], p[2]);

// ---------------------------------------------------------------- pools
function createPools(ctx) {
  const cache = ctx.poolCache;
  return function pool(id) {
    id = ns(id);
    if (cache.has(id)) return cache.get(id);
    let p = null;
    try {
      const [n, path] = id.split(':');
      const json = ctx.loader.json(`${n}/worldgen/template_pool/${path}.json`);
      const templates = [];
      for (const { element, weight } of json.elements) { const e = makeElement(element, ctx); for (let i = 0; i < weight; i++) templates.push(e); }
      p = { id, templates, fallback: ns(json.fallback ?? 'minecraft:empty'), maxSize: null };
    } catch (e) { if (!/ENOENT|no such file/i.test(String(e))) throw e; }
    cache.set(id, p);
    return p;
  };
}
function poolMaxSize(p) {
  if (p.maxSize === null) { let m = 0; for (const t of p.templates) if (t !== EMPTY) m = Math.max(m, t.bb([0, 0, 0], 0).ySpan); p.maxSize = m; }
  return p.maxSize;
}

// ---------------------------------------------------------------- pool aliases
function aliasLookup(bindings, pos, seed) {
  if (!bindings?.length) return id => id;
  const r = Legacy.fromSeed(seed).forkPositional().at(pos[0], pos[1], pos[2]);
  const map = new Map();
  const weighted = (list, w) => { let total = 0; for (const e of list) total += w(e); let s = r.nextIntBound(total); for (const e of list) { s -= w(e); if (s < 0) return e; } };
  const resolve = b => {
    const t = b.type.replace('minecraft:', '');
    if (t === 'direct') { if (!map.has(ns(b.alias))) map.set(ns(b.alias), ns(b.target)); }
    else if (t === 'random') { const e = weighted(b.targets, e => e.weight); if (!map.has(ns(b.alias))) map.set(ns(b.alias), ns(e.data)); }
    else if (t === 'random_group') { const g = weighted(b.groups, e => e.weight); for (const x of g.data) resolve(x); }
  };
  for (const b of bindings) resolve(b);
  return id => map.get(ns(id)) ?? ns(id);
}

// ---------------------------------------------------------------- pieces
export class JigsawPiece extends Piece {
  constructor(element, pos, gld, rot, bb, liquid) {
    super('minecraft:jigsaw', 0, bb);
    this.element = element; this.pos = pos; this.groundLevelDelta = gld; this.rot = rot; this.junctions = []; this.liquid = liquid;
  }
  move(dx, dy, dz) { super.move(dx, dy, dz); this.pos = [this.pos[0] + dx, this.pos[1] + dy, this.pos[2] + dz]; }
  extra() {
    const t = { PosX: this.pos[0], PosY: this.pos[1], PosZ: this.pos[2], ground_level_delta: this.groundLevelDelta, pool_element: this.element.json,
      rotation: ROT_NAMES[this.rot], junctions: this.junctions.map(j => ({ source_x: j.x, source_ground_y: j.groundY, source_z: j.z, delta_y: j.deltaY, dest_proj: j.proj })) };
    if (this.liquid !== 'apply_waterlogging') t.liquid_settings = this.liquid;
    return t;
  }
}

// Free space: integer cells of an outer box minus removed boxes (the VoxelShape the game maintains)
class Free {
  constructor(box) { this.box = box; this.holes = []; }
  fits(b) {
    const o = this.box;
    if (b.minX < o.minX || b.maxX > o.maxX || b.minY < o.minY || b.maxY > o.maxY || b.minZ < o.minZ || b.maxZ > o.maxZ) return false;
    for (const h of this.holes) if (h.intersects(b)) return false;
    return true;
  }
}

// HeightProvider.sample (constant / uniform; jigsaw start heights)
function sampleHeight(spec, r, ctx) {
  const anchor = a => (a.absolute !== undefined ? a.absolute : a.above_bottom !== undefined ? ctx.minY + a.above_bottom : ctx.maxY - 1 - a.below_top);
  if (spec.type === undefined || spec.type === 'minecraft:constant') return anchor(spec.value ?? spec);
  if (spec.type === 'minecraft:uniform') { const lo = anchor(spec.min_inclusive), hi = anchor(spec.max_inclusive); return lo > hi ? lo : randomBetweenInclusive(r, lo, hi); }
  throw new Error('height provider ' + spec.type);
}

// JigsawStructure.findGenerationPoint + JigsawPlacement.addPieces
export function jigsaw(ctx, def) {
  ctx.poolCache ??= new Map();
  const pool = createPools(ctx);
  const r = ctx.random;
  const height = sampleHeight(def.start_height, r, ctx);
  const position = [ctx.minX, height, ctx.minZ];
  const maxDepth = def.size;
  const md = typeof def.max_distance_from_center === 'number' ? { h: def.max_distance_from_center, v: def.max_distance_from_center }
    : { h: def.max_distance_from_center.horizontal, v: def.max_distance_from_center.vertical ?? 4064 };
  const pad = typeof def.dimension_padding === 'number' ? { bottom: def.dimension_padding, top: def.dimension_padding }
    : { bottom: def.dimension_padding?.bottom ?? 0, top: def.dimension_padding?.top ?? 0 };
  const liquid = def.liquid_settings ?? 'apply_waterlogging';
  const expansionHack = !!def.use_expansion_hack;
  const alias = aliasLookup(def.pool_aliases, position, ctx.seed);

  const centerRot = r.nextIntBound(4);
  const startPool = pool(alias(def.start_pool)) ?? pool(def.start_pool);
  const centerEl = startPool.templates.length ? startPool.templates[r.nextIntBound(startPool.templates.length)] : EMPTY;
  if (centerEl === EMPTY) return null;
  let anchored = position;
  if (def.start_jigsaw_name) {
    const j = centerEl.shuffledJigsaws(position, centerRot, r).find(j => j.name === ns(def.start_jigsaw_name));
    if (!j) return null;
    anchored = j.pos;
  }
  const local = [anchored[0] - position[0], anchored[1] - position[1], anchored[2] - position[2]];
  const adjusted = [position[0] - local[0], position[1] - local[1], position[2] - local[2]];
  const center = new JigsawPiece(centerEl, adjusted, centerEl.groundLevelDelta(), centerRot, centerEl.bb(adjusted, centerRot), liquid);
  const box = center.bb;
  const cx = (box.maxX + box.minX) / 2 | 0, cz = (box.maxZ + box.minZ) / 2 | 0;   // Java int division truncates
  let bottomY;
  if (!def.project_start_to_heightmap) bottomY = adjusted[1];
  else {
    if (!ctx.couldExistInColumn(cx, cz, ctx.minY, ctx.maxY - 1)) return null;
    bottomY = position[1] + ctx.firstFree(cx, cz, def.project_start_to_heightmap);
  }
  center.move(0, bottomY - (box.minY + center.groundLevelDelta), 0);
  if ((pad.bottom || pad.top) && (center.bb.minY < ctx.minY + pad.bottom || center.bb.maxY > ctx.maxY - 1 - pad.top)) return null;
  const centerY = bottomY + local[1];
  return {
    pos: [cx, centerY, cz],
    info: { start: centerEl.location ?? null },   // the start piece's template (locate.js: a village's variant, e.g. zombie)
    pieces: () => {
      const pieces = [center];
      if (maxDepth > 0) {
        const outer = new BB(cx - md.h, Math.max(centerY - md.v, ctx.minY + pad.bottom), cz - md.h,
          cx + md.h, Math.min(centerY + md.v + 1, ctx.maxY - pad.top) - 1, cz + md.h);
        const free = new Free(outer); free.holes.push(center.bb.copy());
        place(ctx, pool, alias, maxDepth, expansionHack, r, center, pieces, free, liquid);
      }
      return pieces;
    },
  };
}

function place(ctx, pool, alias, maxDepth, expansionHack, r, centerPiece, pieces, free, liquid) {
  // SequencedPriorityIterator: highest priority first, FIFO within a priority
  const queues = new Map(); let count = 0;
  const push = (st, prio) => { if (!queues.has(prio)) queues.set(prio, []); queues.get(prio).push(st); count++; };
  const pop = () => { let best = -Infinity; for (const [p, q] of queues) if (q.length && p > best) best = p; count--; return queues.get(best).shift(); };

  const tryPlacingChildren = (source, contextFree, depth) => {
    const sourceEl = source.element, sourceRigid = sourceEl.rigid, sourceBB = source.bb, sourceBoxY = sourceBB.minY;
    let sourceFree = null;
    outer:
    for (const sj of sourceEl.shuffledJigsaws(source.pos, source.rot, r)) {
      const dir = sj.front, sjPos = sj.pos;
      const tjPos = [sjPos[0] + STEP[dir][0], sjPos[1] + STEP[dir][1], sjPos[2] + STEP[dir][2]];
      const sjLocalY = sjPos[1] - sourceBoxY;
      let sjBaseHeight = null;
      const targetPool = pool(alias(sj.pool));
      if (!targetPool) continue;
      if (targetPool.templates.length === 0 && targetPool.id !== 'minecraft:empty') continue;
      const fallback = pool(targetPool.fallback);
      if (!fallback || (fallback.templates.length === 0 && fallback.id !== 'minecraft:empty')) continue;
      const inside = sourceBB.isInside(tjPos[0], tjPos[1], tjPos[2]);
      let childrenFree;
      if (inside) { if (!sourceFree) sourceFree = new Free(sourceBB.copy()); childrenFree = sourceFree; }
      else childrenFree = contextFree;
      const targets = [];
      if (depth !== maxDepth) targets.push(...shuffle(targetPool.templates.slice(), r));
      targets.push(...shuffle(fallback.templates.slice(), r));
      const prio = sj.placementPriority;
      for (const te of targets) {
        if (te === EMPTY) break;
        for (const trot of shuffledRotations(r)) {
          const tjs = te.shuffledJigsaws([0, 0, 0], trot, r);
          const hack = te.bb([0, 0, 0], trot);
          let expandTo = 0;
          if (expansionHack && hack.ySpan <= 16) {
            for (const tj of tjs) {
              const p = [tj.pos[0] + STEP[tj.front][0], tj.pos[1] + STEP[tj.front][1], tj.pos[2] + STEP[tj.front][2]];
              if (!hack.isInside(p[0], p[1], p[2])) continue;
              const cp = pool(alias(tj.pool));
              const cps = cp ? poolMaxSize(cp) : 0;
              const fb = cp ? pool(cp.fallback) : null;
              const fbs = fb ? poolMaxSize(fb) : 0;
              expandTo = Math.max(expandTo, Math.max(cps, fbs));
            }
          }
          for (const tj of tjs) {
            if (!(sj.front === OPPOSITE[tj.front] && (sj.rollable || sj.top === tj.top) && (tj.name === null || sj.target === tj.name))) continue;
            const tjLocal = tj.pos;
            const rawPos = [tjPos[0] - tjLocal[0], tjPos[1] - tjLocal[1], tjPos[2] - tjLocal[2]];
            const rawBB = te.bb(rawPos, trot);
            const rawY = rawBB.minY;
            const targetRigid = te.rigid;
            const tjLocalY = tjLocal[1];
            const deltaY = sjLocalY - tjLocalY + STEP[sj.front][1];
            let targetBoxY;
            if (sourceRigid && targetRigid) targetBoxY = sourceBoxY + deltaY;
            else {
              if (sjBaseHeight === null) sjBaseHeight = ctx.firstFree(sjPos[0], sjPos[2], 'WORLD_SURFACE_WG');
              targetBoxY = sjBaseHeight - tjLocalY;
            }
            const yOff = targetBoxY - rawY;
            const targetBB = rawBB.moved(0, yOff, 0);
            const targetPos = [rawPos[0], rawPos[1] + yOff, rawPos[2]];
            if (expandTo > 0) {
              const newSize = Math.max(expandTo + 1, targetBB.maxY - targetBB.minY);
              targetBB.encapsulatePos(targetBB.minX, targetBB.minY + newSize, targetBB.minZ);
            }
            if (!childrenFree.fits(targetBB)) continue;
            childrenFree.holes.push(targetBB.copy());
            const sgld = source.groundLevelDelta;
            const tgld = targetRigid ? sgld - deltaY : te.groundLevelDelta();
            const tp = new JigsawPiece(te, targetPos, tgld, trot, targetBB, liquid);
            let junctionY;
            if (sourceRigid) junctionY = sourceBoxY + sjLocalY;
            else if (targetRigid) junctionY = targetBoxY + tjLocalY;
            else {
              if (sjBaseHeight === null) sjBaseHeight = ctx.firstFree(sjPos[0], sjPos[2], 'WORLD_SURFACE_WG');
              junctionY = sjBaseHeight + (deltaY / 2 | 0);
            }
            source.junctions.push({ x: tjPos[0], groundY: junctionY - sjLocalY + sgld, z: tjPos[2], deltaY, proj: te.projection });
            tp.junctions.push({ x: sjPos[0], groundY: junctionY - tjLocalY + tgld, z: sjPos[2], deltaY: -deltaY, proj: sourceEl.projection });
            pieces.push(tp);
            if (depth + 1 <= maxDepth) push({ piece: tp, free: childrenFree, depth: depth + 1 }, prio);
            continue outer;
          }
        }
      }
    }
  };
  tryPlacingChildren(centerPiece, free, 0);
  while (count > 0) { const st = pop(); tryPlacingChildren(st.piece, st.free, st.depth); }
}

// ---------------------------------------------------------------- starts shared between workers
// A jigsaw start travels as plain data (structured clone): its pieces' boxes, positions, rotations and junctions, and each
// pool element's JSON; the receiving worker rebuilds the same pieces with its own elements (made from that JSON, as the
// pool made them). Anything unexpected on a piece throws: the start then isn't shared and each worker makes its own.
const PIECE_KEYS = new Set(['type', 'gd', 'bb', 'o', 'rotation', 'mirror', 'element', 'pos', 'groundLevelDelta', 'rot', 'junctions', 'liquid']);
const ELEMENT_KEYS = new Set(['json', 'projection', 'ctx', 'location', '_t', 'elements']);
const JUNCTION_KEYS = ['x', 'groundY', 'z', 'deltaY', 'proj'];
/** A jigsaw start ({structure, cx, cz, pieces, bb, set}) as plain data; throws if it holds anything this can't carry. */
export function wireJigsawStart(st) {
  if (st.extra !== undefined) throw new Error('jigsaw start: extra');
  const els = [], elIndex = new Map();
  const wireEl = el => {
    for (const k of Object.keys(el)) if (!ELEMENT_KEYS.has(k)) throw new Error('jigsaw element: ' + k);
    if (!(el instanceof SingleElement || el instanceof FeatureElement || el instanceof ListElement)) throw new Error('jigsaw element type');
    let i = elIndex.get(el);
    if (i === undefined) { i = els.length; els.push(el.json); elIndex.set(el, i); }
    return i;
  };
  const pieces = st.pieces.map(p => {
    if (!(p instanceof JigsawPiece) || p.type !== 'minecraft:jigsaw' || p.gd !== 0 || p.o !== null) throw new Error('jigsaw piece');
    for (const k of Object.keys(p)) if (!PIECE_KEYS.has(k)) throw new Error('jigsaw piece: ' + k);
    const junctions = p.junctions.map(j => {
      if (Object.keys(j).length !== JUNCTION_KEYS.length) throw new Error('jigsaw junction');
      return JUNCTION_KEYS.map(k => j[k]);
    });
    return { e: wireEl(p.element), pos: p.pos.slice(), gld: p.groundLevelDelta, rot: p.rot, bb: p.bb.toArray(), liquid: p.liquid, junctions };
  });
  return { structure: st.structure, cx: st.cx, cz: st.cz, set: st.set, bb: st.bb.toArray(), els, pieces };
}
/** The start wireJigsawStart(st) described, rebuilt; def from the receiving generator, elements made with ctx (templates). */
export function unwireJigsawStart(w, def, ctx) {
  const els = w.els.map(json => makeElement(json, ctx));
  const pieces = w.pieces.map(p => {
    const piece = new JigsawPiece(els[p.e], p.pos.slice(), p.gld, p.rot, BB.fromArray(p.bb), p.liquid);
    piece.junctions = p.junctions.map(j => ({ x: j[0], groundY: j[1], z: j[2], deltaY: j[3], proj: j[4] }));
    return piece;
  });
  return { structure: w.structure, cx: w.cx, cz: w.cz, pieces, bb: BB.fromArray(w.bb), def, extra: undefined, set: w.set };
}
