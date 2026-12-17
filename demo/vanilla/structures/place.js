// Structure block placement (decoration stage): StructureStart.placeInChunk for template-based pieces
// (jigsaw pool elements, igloos, shipwrecks, ocean ruins, ruined portals) with StructureTemplate.placeInWorld + processors.
//
//   const placer = createPlacer(sg, B);            // sg = createStructureGenerator(...), B = features/blocks.js createBlocks(loader)
//   placer.placeStep(world, cx, cz, step)           // one GenerationStep.Decoration (e.g. 'surface_structures'), in registry order
//   placer.placeAll(world, cx, cz)                  // every step, no features in between (for testing)
//   world: { get(x,y,z) → state string, set(x,y,z,state), height(type,x,z) → first free y, minY, ySize }
//          (makeChunkWorld(chunk, B) adapts a surface.js chunk; writes outside the chunk are dropped like WorldGenRegion's)
import { BB, transformPos, templateBB, M_NONE, posRandom, shuffle, DecorationRandom, ALL_STRUCTURES } from './util.js';
import { PieceWriter } from './piecewriter.js';
import { createStructureShapes } from './shapes.js';
import './mineshaft-place.js';
import './scattered-place.js';
import './stronghold-place.js';
import './monument-place.js';
import './fortress-place.js';
import { desertPyramidAfterPlace } from './scattered-place.js';
import { canonical, transformState, blockOf, parseState, stateString } from './blockstate.js';
import { JigsawPiece } from './jigsaw.js';
import { Legacy, getSeed } from '../random.js';
import { STATES, getBlock, setBlock } from '../surface.js';
import { LOOT } from '../loot-hook.js';
import { resPath, registryIds } from '../ids.js';

const f32 = Math.fround;
export const STEPS = ['raw_generation', 'lakes', 'local_modifications', 'underground_structures', 'surface_structures', 'strongholds',
  'underground_ores', 'underground_decoration', 'fluid_springs', 'vegetal_decoration', 'top_layer_modification'];

// BlackstoneReplaceProcessor (nether ruined portals): stone family → blackstone family, keeping facing / half / slab type
const BLACKSTONE_MAP = Object.fromEntries([
  ['cobblestone', 'blackstone'], ['mossy_cobblestone', 'blackstone'], ['stone', 'polished_blackstone'], ['stone_bricks', 'polished_blackstone_bricks'],
  ['mossy_stone_bricks', 'polished_blackstone_bricks'], ['cobblestone_stairs', 'blackstone_stairs'], ['mossy_cobblestone_stairs', 'blackstone_stairs'],
  ['stone_stairs', 'polished_blackstone_stairs'], ['stone_brick_stairs', 'polished_blackstone_brick_stairs'], ['mossy_stone_brick_stairs', 'polished_blackstone_brick_stairs'],
  ['cobblestone_slab', 'blackstone_slab'], ['mossy_cobblestone_slab', 'blackstone_slab'], ['smooth_stone_slab', 'polished_blackstone_slab'], ['stone_slab', 'polished_blackstone_slab'],
  ['stone_brick_slab', 'polished_blackstone_brick_slab'], ['mossy_stone_brick_slab', 'polished_blackstone_brick_slab'], ['stone_brick_wall', 'polished_blackstone_brick_wall'],
  ['mossy_stone_brick_wall', 'polished_blackstone_brick_wall'], ['cobblestone_wall', 'blackstone_wall'], ['mossy_cobblestone_wall', 'blackstone_wall'],
  ['chiseled_stone_bricks', 'chiseled_polished_blackstone'], ['cracked_stone_bricks', 'cracked_polished_blackstone_bricks'], ['iron_bars', 'iron_chain'],
].map(([a, b]) => ['minecraft:' + a, 'minecraft:' + b]));
const BLACKSTONE_REPLACE = { process(world, info) {
  const to = BLACKSTONE_MAP[blockOf(info.state)];
  if (!to) return info;
  const { props } = parseState(info.state), keep = {};
  for (const k of ['facing', 'half', 'type']) if (props[k] !== undefined) keep[k] = props[k];
  return { pos: info.pos, state: canonical(stateString(to, keep)), nbt: info.nbt };
} };

// ---------------------------------------------------------------- world adapters over surface.js chunks
// makeRegionWorld: a WorldGenRegion-like view centred on chunk (cx, cz): reads/writes go to lookup(cx', cz') chunks within
// `radius` (writes further out are dropped, reads give air); columns without a loaded chunk fall back to the noise-column
// heightmap sg.baseHeight (the game reads the neighbours' carved WG heightmaps there).
export function makeRegionWorld(lookup, cx, cz, B, sg = null, radius = 1) {
  const chunkAt = (x, z) => { const ax = x >> 4, az = z >> 4; return Math.abs(ax - cx) <= radius && Math.abs(az - cz) <= radius ? lookup(ax, az) : null; };
  const center = lookup(cx, cz);
  const w = {
    cx, cz, minY: center.minY, ySize: center.height,
    outside: null,   // optional (x, y, z) → state for positions without a chunk (finishChunk's shape updates)
    get(x, y, z) {
      const c = chunkAt(x, z);
      if (!c) return this.outside ? this.outside(x, y, z) : 'minecraft:air';
      return STATES.names[getBlock(c, x & 15, y, z & 15)];
    },
    set(x, y, z, s) {
      const c = chunkAt(x, z);
      if (!c) return;
      const id = STATES.id(s);
      // ProtoChunk.setBlockState only skips exactly minecraft:air in an all-air section; cave_air/void_air are still written
      // (surface.js setBlock skips every air-like state), and air-like blocks over air never change the WORLD_SURFACE_WG heightmap.
      if (STATES.air[id] && s !== 'minecraft:air' && y >= c.minY && y < c.minY + c.height) {
        const i = ((y - c.minY) * 16 + (z & 15)) * 16 + (x & 15);
        if (STATES.air[c.blocks[i]]) { c.blocks[i] = id; return; }
      }
      setBlock(c, x & 15, y, z & 15, id);
    },
    // WORLD_SURFACE_WG / OCEAN_FLOOR_WG as the decoration stage sees them: frozen at the end of the terrain stage (in 26.x the
    // chunk's persisted status during decoration is TERRAIN, whose heightmapsAfter() are the final types only)
    height(type, x, z) {
      const c = chunkAt(x, z);
      if (!c) return sg ? sg.baseHeight(x, z, type) : this.minY;
      if (type === 'MOTION_BLOCKING_NO_LEAVES') {   // live (final heightmaps are maintained during decoration)
        for (let y = c.minY + c.height - 1; y >= c.minY; y--) {
          const id = getBlock(c, x & 15, y, z & 15);
          if ((B.solid(id) && !B.is(id, 'cobweb') && !B.is(id, 'bamboo_sapling') || B.fluid(id) !== 0) && !/_leaves$/.test(B.blockName(id))) return y + 1;
        }
        return c.minY;
      }
      const f = freezeWorldgenHeightmaps(c, B);
      return (type === 'OCEAN_FLOOR_WG' ? f.of : f.ws)[(z & 15) * 16 + (x & 15)];
    },
  };
  return w;
}
// Snapshot of the chunk's worldgen heightmaps; call right after terrain (before any structure/feature writes to the chunk).
export function freezeWorldgenHeightmaps(c, B) {
  if (c.wgHeightmaps) return c.wgHeightmaps;
  const ws = Int32Array.from(c.hm), of = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let h = c.minY;
    for (let y = c.minY + c.height - 1; y >= c.minY; y--) { const id = getBlock(c, i & 15, y, i >> 4); if (B.solid(id) && !B.is(id, 'cobweb') && !B.is(id, 'bamboo_sapling')) { h = y + 1; break; } }
    of[i] = h;
  }
  return (c.wgHeightmaps = { ws, of });
}
// makeChunkWorld: a single chunk (no neighbours loaded)
export function makeChunkWorld(chunk, B, sg = null) { return makeRegionWorld((x, z) => (x === chunk.cx && z === chunk.cz ? chunk : null), chunk.cx, chunk.cz, B, sg, 0); }

export function createPlacer(sg, B) {
  const tags = sg.tags;
  const isAirS = s => B.isAir(STATES.id(s));
  const fluidS = s => B.fluid(STATES.id(s));   // 1 water source, 2 flowing water, 3 lava source, 4 flowing lava
  const blockTag = id => { const set = tags.block(id.replace(/^#/, '')); return s => set.has(blockOf(s)); };

  // ---- templates: palette blocks in the game's order (full-cube blocks, other blocks, block entities; each by y, x, z)
  const tplCache = new Map();
  function template(id) {
    let t = tplCache.get(id);
    if (t) return t;
    const nbt = sg.templates(id);
    const palettes = nbt.palettes ?? (nbt.palette?.length ? [nbt.palette] : []);
    const lists = palettes.map(pal => {
      const states = pal.map(canonical);
      const full = [], other = [], be = [];
      for (const b of nbt.blocks ?? []) {
        const s = states[b.state], info = { pos: b.pos.map(Number), state: s, nbt: b.nbt ?? null };
        if (info.nbt) be.push(info); else if (B.fullCollision(STATES.id(s))) full.push(info); else other.push(info);
      }
      const cmp = (a, b) => a.pos[1] - b.pos[1] || a.pos[0] - b.pos[0] || a.pos[2] - b.pos[2];
      return [...full.sort(cmp), ...other.sort(cmp), ...be.sort(cmp)];
    });
    t = { id, size: [...(nbt.size ?? [0, 0, 0])].map(Number), lists };
    tplCache.set(id, t);
    return t;
  }

  // ---- processors
  const procCache = new Map();
  function processorList(spec) {
    if (typeof spec === 'string') {
      let l = procCache.get(spec);
      if (!l) { const [ns, p] = spec.split(':'); l = sg.loader.json(`${ns}/worldgen/processor_list/${p}.json`).processors.map(compileProcessor); procCache.set(spec, l); }
      return l;
    }
    return (spec.processors ?? spec).map(compileProcessor);
  }
  function ruleTest(t) {
    switch (t.predicate_type.replace('minecraft:', '')) {
      case 'always_true': return () => true;
      case 'block_match': { const b = t.block; return s => blockOf(s) === b; }
      case 'blockstate_match': { const c = canonical(t.block_state); return s => s === c; }
      case 'tag_match': { const f = blockTag(t.tag); return s => f(s); }
      case 'random_block_match': { const b = t.block, p = f32(t.probability); return (s, r) => blockOf(s) === b && r.nextFloat() < p; }
      case 'random_blockstate_match': { const c = canonical(t.block_state), p = f32(t.probability); return (s, r) => s === c && r.nextFloat() < p; }
      default: throw new Error('rule test ' + t.predicate_type);
    }
  }
  const clampedLerp = (t, a, b) => (t < 0 ? a : t > 1 ? b : a + t * (b - a));
  function posTest(t) {
    if (!t) return () => true;
    switch (t.predicate_type.replace('minecraft:', '')) {
      case 'always_true': return () => true;
      case 'linear_pos': {
        const lo = f32(t.min_chance ?? 0), hi = f32(t.max_chance ?? 0), d0 = t.min_dist ?? 0, d1 = t.max_dist ?? 0;
        return (tp, wp, ref, r) => { const d = Math.abs(wp[0] - ref[0]) + Math.abs(wp[1] - ref[1]) + Math.abs(wp[2] - ref[2]);
          const rnd = r.nextFloat(); return rnd <= f32(clampedLerp(f32((d - d0) / (d1 - d0)), lo, hi)); };
      }
      case 'axis_aligned_linear_pos': {
        const lo = f32(t.min_chance ?? 0), hi = f32(t.max_chance ?? 0), d0 = t.min_dist ?? 0, d1 = t.max_dist ?? 0, ax = { x: 0, y: 1, z: 2 }[t.axis ?? 'y'];
        return (tp, wp, ref, r) => { const d = Math.abs(wp[ax] - ref[ax]); const rnd = r.nextFloat(); return rnd <= f32(clampedLerp(f32((d - d0) / (d1 - d0)), lo, hi)); };
      }
      default: throw new Error('pos test ' + t.predicate_type);
    }
  }
  function compileProcessor(p) {
    const type = p.processor_type.replace('minecraft:', '');
    switch (type) {
      case 'rule': {
        const rules = p.rules.map(r => ({ input: ruleTest(r.input_predicate), loc: ruleTest(r.location_predicate), pos: posTest(r.position_predicate),
          out: canonical(r.output_state), loot: r.block_entity_modifier?.type?.endsWith('append_loot') ? r.block_entity_modifier.loot_table : null }));
        return { process(world, info, tplPos, ref) {
          const r = posRandom(info.pos[0], info.pos[1], info.pos[2]);
          for (const rule of rules) {
            if (rule.input(info.state, r) && rule.loc(world.get(info.pos[0], info.pos[1], info.pos[2]), r) && rule.pos(tplPos, info.pos, ref, r)) {
              let nbt = info.nbt;
              if (rule.loot) { nbt = { ...(nbt ?? {}), LootTable: rule.loot }; nbt.LootTableSeed = r.nextLong(); }   // AppendLoot (the seed: reported only)
              return { pos: info.pos, state: rule.out, nbt };
            }
          }
          return info;
        } };
      }
      case 'block_rot': {
        const integrity = f32(p.integrity), rottable = p.rottable_blocks ? blockTag(typeof p.rottable_blocks === 'string' ? p.rottable_blocks : '') : null;
        return { process(world, info) {
          const r = posRandom(info.pos[0], info.pos[1], info.pos[2]);
          return (!rottable || rottable(info.state)) && !(r.nextFloat() <= integrity) ? null : info;
        } };
      }
      case 'block_ignore': { const set = new Set(p.blocks.map(b => canonical(b)).map(blockOf)); return { process: (w, info) => (set.has(blockOf(info.state)) ? null : info) }; }
      case 'protected_blocks': { const f = blockTag(p.value); return { process: (world, info) => (f(world.get(info.pos[0], info.pos[1], info.pos[2])) ? null : info) }; }
      case 'gravity': {
        const hm = p.heightmap ?? 'WORLD_SURFACE_WG', off = p.offset ?? 0;
        return { process: (world, info, tplPos) => ({ pos: [info.pos[0], world.height(hm, info.pos[0], info.pos[2]) + off + tplPos[1], info.pos[2]], state: info.state, nbt: info.nbt }) };
      }
      case 'capped': {
        const del = compileProcessor(p.delegate), limit = p.limit;
        return { entire: true, finalize(world, position, ref, originals, processed) {
          if (!processed.length) return processed;
          const r = Legacy.fromSeed(sg.seed).forkPositional().at(position[0], position[1], position[2]);
          const max = Math.min(typeof limit === 'number' ? limit : limit.type?.endsWith('uniform') ? r.nextIntBound(limit.max_inclusive - limit.min_inclusive + 1) + limit.min_inclusive : limit.value, processed.length);
          if (max < 1) return processed;
          const idx = shuffle(processed.map((_, i) => i), r);
          let replaced = 0;
          for (const i of idx) {
            if (replaced >= max) break;
            const alt = del.process(world, processed[i], originals[i].pos, ref);
            if (alt && (alt.state !== processed[i].state || alt.nbt !== processed[i].nbt)) { replaced++; processed[i] = alt; }
          }
          return processed;
        } };
      }
      case 'jigsaw_replacement': return JIGSAW_REPLACEMENT;
      case 'nop': return { process: (w, i) => i };
      case 'blackstone_replace': return BLACKSTONE_REPLACE;
      default: return { unsupported: type, process: (w, i) => i };
    }
  }
  const IGNORE_STRUCTURE_BLOCK = { process: (w, i) => (blockOf(i.state) === 'minecraft:structure_block' ? null : i) };
  const IGNORE_STRUCTURE_AND_AIR = { process: (w, i) => { const b = blockOf(i.state); return b === 'minecraft:structure_block' || b === 'minecraft:air' ? null : i; } };
  const JIGSAW_REPLACEMENT = { process(w, i) {
    if (blockOf(i.state) !== 'minecraft:jigsaw' || !i.nbt) return i;
    const s = canonical(i.nbt.final_state ?? 'minecraft:air');
    return blockOf(s) === 'minecraft:structure_void' ? null : { pos: i.pos, state: s, nbt: null };
  } };
  const GRAVITY_TERRAIN = compileProcessor({ processor_type: 'minecraft:gravity', heightmap: 'WORLD_SURFACE_WG', offset: -1 });

  // the blocks whose entity is a RandomizableContainer (StructureTemplate.placeInWorld gives each a LootTableSeed from the piece's
  // random): chests of every kind but the ender chest (copper ones too: the camps' secret chest is oxidized copper), barrels,
  // dispensers, droppers, hoppers, crafters, decorated pots and shulker boxes
  const LOOT_CONTAINERS = /:((?:trapped_|[a-z_]*copper_)?chest|barrel|dispenser|dropper|hopper|crafter|decorated_pot|[a-z_]*shulker_box)$/;
  // ---- StructureTemplate.placeInWorld (+ processBlockInfos). settings: {rotation, mirror, pivot, bb, processors, waterlog, palettePos}
  function placeTemplate(world, tpl, position, ref, st) {
    if (!tpl.lists.length) return false;
    const list = tpl.lists.length > 1 ? tpl.lists[posRandom(position[0], position[1], position[2]).nextIntBound(tpl.lists.length)] : tpl.lists[0];
    if (!list.length || tpl.size[0] < 1 || tpl.size[1] < 1 || tpl.size[2] < 1) return false;
    const procs = st.processors, bb = st.bb, entire = procs.some(p => p.entire), placed = [];
    const originals = [], processed = [];
    for (const b of list) {
      const p = transformPos(b.pos[0], b.pos[1], b.pos[2], st.mirror, st.rotation, st.pivot[0], st.pivot[2]);
      p[0] += position[0]; p[1] += position[1]; p[2] += position[2];
      if (!entire && bb && !bb.isInside(p[0], p[1], p[2])) continue;
      let info = { pos: p, state: b.state, nbt: b.nbt };
      for (const pr of procs) { if (!pr.process) continue; info = pr.process(world, info, b.pos, ref); if (!info) break; }
      if (info) { processed.push(info); originals.push(b); }
    }
    let out = processed;
    for (const pr of procs) if (pr.finalize) out = pr.finalize(world, position, ref, originals, out);
    for (const info of out) {
      const [x, y, z] = info.pos;
      if (bb && !bb.isInside(x, y, z)) continue;
      let s = transformState(info.state, st.mirror, st.rotation);
      if (st.waterlog && s.includes('waterlogged=false')) {
        const prev = fluidS(world.get(x, y, z));
        if (prev === 1) s = s.replace('waterlogged=false', 'waterlogged=true');   // LiquidBlockContainer.placeLiquid with a water source
      }
      world.set(x, y, z, s);
      placed.push(x, y, z);
      if (info.nbt && st.random && LOOT_CONTAINERS.test(blockOf(s))) {   // RandomizableContainer: LootTableSeed
        const seed = st.random.nextLong();
        if (LOOT.on && info.nbt.LootTable) LOOT.on({ kind: 'template', x, y, z, seed, table: info.nbt.LootTable, block: blockOf(s), template: tpl.id });   // reporting only
      } else if (LOOT.on && info.nbt?.LootTableSeed !== undefined) LOOT.on({ kind: 'brushable', x, y, z, seed: info.nbt.LootTableSeed, table: info.nbt.LootTable, block: blockOf(s), template: tpl.id });
    }
    if (st.knownShape === false && placed.length) shapeUpdates(world, placed);
    return true;
  }
  // knownShape=false (TemplateStructurePiece): updateShapeAtEdge over the placed voxels, then updateFromNeighbourShapes per block.
  // Needs world.shapes = { updateShape(L, id, x, y, z, dir, neighbourId), updateShapeAtEdge(L, flags, shape, sx, sy, sz, x0, y0, z0) }
  // (the features stage's block-shape model; see features/shapes.js).
  const SHAPE_ORDER = [4, 5, 2, 3, 0, 1], D6 = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
  function shapeUpdates(world, placed) {
    const L = world.shapeLevel ??= { getBlock: (x, y, z) => STATES.id(world.get(x, y, z)), setBlock: (x, y, z, id) => { world.set(x, y, z, STATES.names[id]); return true; },
      rawBrightness: () => 0 };   // no light yet while decorating (crops on structure farms fail canSurvive)
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < placed.length; i += 3) { x0 = Math.min(x0, placed[i]); y0 = Math.min(y0, placed[i + 1]); z0 = Math.min(z0, placed[i + 2]); x1 = Math.max(x1, placed[i]); y1 = Math.max(y1, placed[i + 1]); z1 = Math.max(z1, placed[i + 2]); }
    const sx = x1 - x0 + 1, sy = y1 - y0 + 1, sz = z1 - z0 + 1, shape = new Uint8Array(sx * sy * sz);
    for (let i = 0; i < placed.length; i += 3) shape[((placed[i] - x0) * sy + (placed[i + 1] - y0)) * sz + (placed[i + 2] - z0)] = 1;
    const SH = world.structShapes ??= createStructureShapes(B, tags, world.shapes ?? null);
    SH.updateShapeAtEdge(L, 2, shape, sx, sy, sz, x0, y0, z0);
    for (let i = 0; i < placed.length; i += 3) {
      const x = placed[i], y = placed[i + 1], z = placed[i + 2], s = L.getBlock(x, y, z);
      let n = s;
      for (const d of SHAPE_ORDER) n = SH.updateShape(L, n, x, y, z, d, L.getBlock(x + D6[d][0], y + D6[d][1], z + D6[d][2]));
      if (n !== s) L.setBlock(x, y, z, n);
    }
  }

  // ---- pieces
  // world.placeFeature(placedFeatureId, [x, y, z], random) — optional hook into the features stage for feature_pool_elements
  // (village trees/flowers/hay piles, ancient-city sculk, camp trees); PlacedFeature.place with the decoration random.
  function placeJigsawElement(world, el, pos, ref, rot, chunkBB, liquid, random) {
    if (el.empty) return true;
    if (el.elements) { for (const e of el.elements) if (!placeJigsawElement(world, e, pos, ref, rot, chunkBB, liquid, random)) return false; return true; }
    if (!el.location) return world.placeFeature ? world.placeFeature(el.json.feature, pos, random) !== false : true;
    const legacy = el.json.element_type === 'minecraft:legacy_single_pool_element';
    const procs = [];
    if (!legacy) procs.push(IGNORE_STRUCTURE_BLOCK);
    procs.push(JIGSAW_REPLACEMENT);
    procs.push(...processorList(el.json.processors ?? { processors: [] }));
    if (el.projection === 'terrain_matching') procs.push(GRAVITY_TERRAIN);
    if (legacy) procs.push(IGNORE_STRUCTURE_AND_AIR);
    const waterlog = (el.json.override_liquid_settings ?? liquid) === 'apply_waterlogging';
    return placeTemplate(world, template(el.location), pos, ref, { rotation: rot, mirror: M_NONE, pivot: [0, 0, 0], bb: chunkBB, processors: procs, waterlog, random });
  }

  // block predicates for code-built pieces
  const FALLING = /:(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|[a-z_]+_concrete_powder|anvil|chipped_anvil|damaged_anvil|dragon_egg)$/;
  const mineshaftBlocking = tags.biomeSet('#minecraft:mineshaft_blocking');
  function makeEnv(world) {
    const id = s => STATES.id(s);
    return {
      world, postProcess: new Set(),
      isAir: s => B.isAir(id(s)), liquid: s => B.liquid(id(s)), solidRender: s => B.solidRender(id(s)),
      sturdy: (s, dir) => B.sturdy(id(s), dir, 0), sturdyCenter: (s, dir) => B.sturdy(id(s), dir, 1), falling: s => FALLING.test(blockOf(s)),
      biomeAt: (x, y, z) => (world.biomeAt ? world.biomeAt(x, y, z) : sg.biomeAt(x >> 2, y >> 2, z >> 2)),
      mineshaftBlocking: b => mineshaftBlocking.has(b),
      seed: sg.seed, seaLevel: sg.seaLevel,
      // WorldGenRegion.getRandom(): positional "minecraft:worldgen_region_random" at the centre chunk's origin
      regionRandom: world.cx === undefined ? null : sg.generator.density.posRandom.fromHashOf('minecraft:worldgen_region_random').forkPositional().at(world.cx << 4, 0, world.cz << 4),
    };
  }
  function postProcess(world, piece, chunkBB, ref, random, env) {
    if (piece.place) { piece.place(new PieceWriter(piece, env, chunkBB), random); return true; }
    if (piece instanceof JigsawPiece) return placeJigsawElement(world, piece.element, piece.pos, ref, piece.rot, chunkBB, piece.liquid, random);
    piece.placeRandom = random;
    const fn = PIECE_PLACERS[piece.type];
    if (fn) return fn(world, piece, chunkBB, ref, random);
    return false;
  }

  // TemplateStructurePiece.postProcess: place, then data markers (structure blocks in DATA mode) and jigsaw final states
  function placeTemplatePiece(world, p, chunkBB, ref, procs, waterlog, tpos = p.tpos, onMarker = null) {
    const st = { rotation: p.rot, mirror: p.mirrorT, pivot: p.pivot, bb: chunkBB, processors: procs, waterlog, knownShape: false, random: p.placeRandom };
    const tpl = template(p.templateId);
    if (!placeTemplate(world, tpl, tpos, ref, st)) return false;
    const list = tpl.lists.length > 1 ? tpl.lists[posRandom(tpos[0], tpos[1], tpos[2]).nextIntBound(tpl.lists.length)] : tpl.lists[0];
    const at = b => { const q = transformPos(b.pos[0], b.pos[1], b.pos[2], p.mirrorT, p.rot, p.pivot[0], p.pivot[2]); return [q[0] + tpos[0], q[1] + tpos[1], q[2] + tpos[2]]; };
    for (const b of list) {
      const name = blockOf(b.state);
      if (name === 'minecraft:structure_block' && b.nbt && (b.nbt.mode ?? '') === 'DATA' && onMarker) {
        const q = at(b); if (chunkBB.isInside(q[0], q[1], q[2])) onMarker(b.nbt.metadata ?? '', q);
      }
    }
    for (const b of list) {
      if (blockOf(b.state) !== 'minecraft:jigsaw' || !b.nbt) continue;
      const q = at(b); if (chunkBB.isInside(q[0], q[1], q[2])) world.set(q[0], q[1], q[2], canonical(b.nbt.final_state ?? 'minecraft:air'));
    }
    return true;
  }
  // Data markers (this chunk's, as StructureTemplate.filterBlocks keeps them) that give a container its loot seed with the
  // piece's random (setBlockEntityLootTable / setLootTable): the chest 'below' the marker when one is there, or 'at' it (an ocean
  // ruin's marker places the chest itself)
  const SHIPWRECK_LOOT = { map_chest: 'minecraft:chests/shipwreck_map', treasure_chest: 'minecraft:chests/shipwreck_treasure', supply_chest: 'minecraft:chests/shipwreck_supply' };
  function markerLoot(handler, w, chunkBB, p, lootOf) {
    return (m, q) => {
      if (handler) handler(m, q);
      const l = lootOf(m), random = p.placeRandom;
      if (!l || !random) return;
      const y = l[0] === 'below' ? q[1] - 1 : q[1];
      if (!LOOT_CONTAINERS.test(blockOf(w.get(q[0], y, q[2])))) return;
      const seed = random.nextLong();
      if (LOOT.on) LOOT.on({ kind: 'marker', x: q[0], y, z: q[2], seed, table: l[1], piece: p });   // reporting only
    };
  }
  const PIECE_PLACERS = {
    'minecraft:iglu': (w, p, bb, ref) => {
      const id = p.templateId, off = { 'minecraft:igloo/top': [0, 0, 0], 'minecraft:igloo/middle': [2, -3, 4], 'minecraft:igloo/bottom': [0, -3, -2] }[id];
      const rel = (x, y, z) => transformPos(x, y, z, M_NONE, p.rot, p.pivot[0], p.pivot[2]);
      const e = rel(3 - off[0], 0, -off[2]);
      const h = w.height('WORLD_SURFACE_WG', p.tpos[0] + e[0], p.tpos[2] + e[2]);
      const tpos = [p.tpos[0], p.tpos[1] + h - 90 - 1, p.tpos[2]];
      placeTemplatePiece(w, p, bb, ref, [IGNORE_STRUCTURE_BLOCK], false, tpos, markerLoot((m, q) => { if (m === 'chest') w.set(q[0], q[1], q[2], 'minecraft:air'); },
        w, bb, p, m => m === 'chest' ? ['below', 'minecraft:chests/igloo_chest'] : null));
      if (id === 'minecraft:igloo/top') {
        const t = rel(3, 0, 5), tx = tpos[0] + t[0], ty = tpos[1] + t[1], tz = tpos[2] + t[2];
        const below = w.get(tx, ty - 1, tz);
        if (!isAirS(below) && blockOf(below) !== 'minecraft:ladder' && bb.isInside(tx, ty, tz)) w.set(tx, ty, tz, 'minecraft:snow_block');
      }
      return true;
    },
    'minecraft:rupo': (w, p, chunkBB, ref, random) => placeRuinedPortal(w, p, chunkBB, ref, random),
    // EndCityPiece: template (OW: keep air) + data markers; 'Chest…' rolls the chest below's loot seed (shulkers / elytra frames are entities)
    'minecraft:ecp': (w, p, chunkBB, ref, random) => placeTemplatePiece(w, p, chunkBB, ref, [p.overwrite ? IGNORE_STRUCTURE_BLOCK : IGNORE_STRUCTURE_AND_AIR], true, p.tpos,
      (m, q) => { if (m.startsWith('Chest') && chunkBB.isInside(q[0], q[1] - 1, q[2]) && random) { const seed = random.nextLong(); if (LOOT.on) LOOT.on({ kind: 'marker', x: q[0], y: q[1] - 1, z: q[2], seed, table: 'minecraft:chests/end_city_treasure', piece: p }); } }),
    // NetherFossilPiece: the whole fossil (chunk box grown to the template box), then maybe a dried ghast on its floor
    'minecraft:nefos': (w, p, chunkBB, ref) => {
      const fbb = templateBB(p.tpos, p.rot, p.pivot, p.mirrorT, p.size), bb = chunkBB.copy().encapsulate(fbb);
      placeTemplatePiece(w, p, bb, ref, [IGNORE_STRUCTURE_AND_AIR], true);
      const c = fbb.center(), r = Legacy.fromSeed(sg.seed).forkPositional().at(c[0], c[1], c[2]);
      if (r.nextFloat() < 0.5) {
        const x = fbb.minX + r.nextIntBound(fbb.xSpan), y = fbb.minY, z = fbb.minZ + r.nextIntBound(fbb.zSpan);
        if (isAirS(w.get(x, y, z)) && bb.isInside(x, y, z)) w.set(x, y, z, canonical('minecraft:dried_ghast[facing=' + ['north', 'east', 'south', 'west'][r.nextIntBound(4)] + ']'));
      }
      return true;
    },
    'minecraft:wmp': (w, p, bb, ref, random) => {   // WoodlandMansionPiece: chests / mob markers
      const DIRS = ['north', 'east', 'south', 'west'], rotd = d => DIRS[(DIRS.indexOf(d) + p.rot) & 3];
      placeTemplatePiece(w, p, bb, ref, [IGNORE_STRUCTURE_BLOCK], true, p.tpos, (m, q) => {
        if (m.startsWith('Chest')) {
          if (!bb.isInside(q[0], q[1], q[2]) || blockOf(w.get(q[0], q[1], q[2])) === 'minecraft:chest') return;
          const f = { ChestWest: 'west', ChestEast: 'east', ChestSouth: 'south', ChestNorth: 'north' }[m];
          w.set(q[0], q[1], q[2], 'minecraft:chest[facing=' + (f ? rotd(f) : 'north') + ',type=single,waterlogged=false]');
          if (random) { const seed = random.nextLong(); if (LOOT.on) LOOT.on({ kind: 'marker', x: q[0], y: q[1], z: q[2], seed, table: 'minecraft:chests/woodland_mansion', piece: p }); }
        } else if (m === 'Mage' || m === 'Warrior') w.set(q[0], q[1], q[2], 'minecraft:air');
        else if (m === 'Group of Allays') { const n = w.env?.regionRandom ? w.env.regionRandom.nextIntBound(3) + 1 : 1; if (n > 0) w.set(q[0], q[1], q[2], 'minecraft:air'); }
      });
      return true;
    },
    'minecraft:shipwreck': (w, p, bb, ref, random) => {
      if (!p.heightAdjusted && !p.tooBig()) {
        const type = p.isBeached ? 'WORLD_SURFACE_WG' : 'OCEAN_FLOOR_WG';
        let minY = w.minY + w.ySize, mean = 0;
        const sx = p.size[0], sz = p.size[2];
        for (let z = p.tpos[2]; z <= p.tpos[2] + sz - 1; z++) for (let x = p.tpos[0]; x <= p.tpos[0] + sx - 1; x++) {
          const h = w.height(type, x, z); mean += h; minY = Math.min(minY, h);
        }
        mean = mean / (sx * sz) | 0;
        // beached: calculateBeachedPosition uses the decoration random
        p.tpos[1] = p.isBeached ? minY - (p.size[1] / 2 | 0) - (random ? random.nextIntBound(3) : 0) : mean;
        p.heightAdjusted = true;
      }
      placeTemplatePiece(w, p, bb, ref, [IGNORE_STRUCTURE_AND_AIR], true, p.tpos, markerLoot(null, w, bb, p, m => SHIPWRECK_LOOT[m] ? ['below', SHIPWRECK_LOOT[m]] : null));
      return true;
    },
    'minecraft:orp': (w, p, bb, ref) => {
      const h = w.height('OCEAN_FLOOR_WG', p.tpos[0], p.tpos[2]);
      let tpos = [p.tpos[0], h, p.tpos[2]];
      const c = transformPos(p.size[0] - 1, 0, p.size[2] - 1, M_NONE, p.rot, 0, 0); c[0] += tpos[0]; c[2] += tpos[2];
      // OceanRuinPiece.getHeight
      let minY = 512, area = 0; const topY = tpos[1] - 1;
      for (let z = Math.min(tpos[2], c[2]); z <= Math.max(tpos[2], c[2]); z++) for (let x = Math.min(tpos[0], c[0]); x <= Math.max(tpos[0], c[0]); x++) {
        let fy = tpos[1] - 1;
        for (;;) { const s = w.get(x, fy, z); if (!(isAirS(s) || fluidS(s) === 1 || fluidS(s) === 2 || /:(blue_|packed_|frosted_)?ice$/.test(blockOf(s))) || fy <= w.minY + 1) break; fy--; }
        minY = Math.min(minY, fy);
        if (fy < topY - 2) area++;
      }
      const width = Math.abs(tpos[0] - c[0]);
      if (topY - minY > 2 && area > width - 2) tpos = [tpos[0], minY + 1, tpos[2]];
      const cold = p.biomeType === 'cold';
      const archy = compileProcessor({ processor_type: 'minecraft:capped', limit: 5, delegate: { processor_type: 'minecraft:rule', rules: [{
        input_predicate: { predicate_type: 'minecraft:block_match', block: cold ? 'minecraft:gravel' : 'minecraft:sand' }, location_predicate: { predicate_type: 'minecraft:always_true' },
        output_state: cold ? 'minecraft:suspicious_gravel' : 'minecraft:suspicious_sand', block_entity_modifier: { type: 'minecraft:append_loot', loot_table: cold ? 'minecraft:archaeology/ocean_ruin_cold' : 'minecraft:archaeology/ocean_ruin_warm' } }] } });
      const procs = [{ process: (world, info) => (posRandom(info.pos[0], info.pos[1], info.pos[2]).nextFloat() <= p.integrity ? info : null) }, IGNORE_STRUCTURE_AND_AIR, archy];
      placeTemplatePiece(w, p, bb, ref, procs, true, tpos, markerLoot((m, q) => {
        if (m === 'chest') w.set(q[0], q[1], q[2], 'minecraft:chest[facing=north,type=single,waterlogged=' + (fluidS(w.get(q[0], q[1], q[2])) === 1 || fluidS(w.get(q[0], q[1], q[2])) === 2) + ']');
        else if (m === 'drowned') w.set(q[0], q[1], q[2], q[1] > sg.seaLevel ? 'minecraft:air' : 'minecraft:water[level=0]');
      }, w, bb, p, m => m === 'chest' ? ['at', p.isLarge ? 'minecraft:chests/underwater_ruin_big' : 'minecraft:chests/underwater_ruin_small'] : null));
      return true;
    },
  };


  // ---- ruined portals (RuinedPortalPiece): placed whole by the chunk containing the box centre, then netherrack spread
  const FEATURES_CANNOT_REPLACE = blockTag('#minecraft:features_cannot_replace');
  function blockAge(mossiness) {
    const m = f32(mossiness), stairsDir = ['north', 'east', 'south', 'west'], halves = ['top', 'bottom'];
    const randomStairs = (r, name) => { const d = stairsDir[r.nextIntBound(4)], h = halves[r.nextIntBound(2)]; return canonical(name + '[facing=' + d + ',half=' + h + ']'); };
    const pick = (r, non, mossy) => (r.nextFloat() < m ? mossy[r.nextIntBound(mossy.length)] : non[r.nextIntBound(non.length)]);
    const withPropsOf = (name, s) => canonical(name + (s.includes('[') ? s.slice(s.indexOf('[')) : ''));
    const stairs = blockTag('#minecraft:stairs'), slabs = blockTag('#minecraft:slabs'), walls = blockTag('#minecraft:walls');
    return { process(world, info) {
      const r = posRandom(info.pos[0], info.pos[1], info.pos[2]), s = info.state, b = blockOf(s);
      let n = null;
      if (b === 'minecraft:stone_bricks' || b === 'minecraft:stone' || b === 'minecraft:chiseled_stone_bricks') {
        if (!(r.nextFloat() >= 0.5)) {
          const non = ['minecraft:cracked_stone_bricks', randomStairs(r, 'minecraft:stone_brick_stairs')];
          const mossy = ['minecraft:mossy_stone_bricks', randomStairs(r, 'minecraft:mossy_stone_brick_stairs')];
          n = canonical(pick(r, non, mossy));
        }
      } else if (stairs(s)) {
        if (!(r.nextFloat() >= 0.5)) n = canonical(pick(r, ['minecraft:stone_slab', 'minecraft:stone_brick_slab'], [withPropsOf('minecraft:mossy_stone_brick_stairs', s), 'minecraft:mossy_stone_brick_slab']));
      } else if (slabs(s)) { if (r.nextFloat() < m) n = withPropsOf('minecraft:mossy_stone_brick_slab', s); }
      else if (walls(s)) { if (r.nextFloat() < m) n = withPropsOf('minecraft:mossy_stone_brick_wall', s); }
      else if (b === 'minecraft:obsidian') { if (r.nextFloat() < f32(0.15)) n = 'minecraft:crying_obsidian'; }
      return n ? { pos: info.pos, state: n, nbt: info.nbt } : info;
    } };
  }
  function placeRuinedPortal(w, p, chunkBB, ref, random) {
    const box = templateBB(p.tpos, p.rot, p.pivot, p.mirrorT, p.size), c = box.center();
    if (!chunkBB.isInside(c[0], c[1], c[2])) return false;
    const bb = chunkBB.copy().encapsulate(box), props = p.props, vp = p.placement;
    const rule = (src, out, prob) => ({ input_predicate: prob === undefined ? { predicate_type: 'minecraft:block_match', block: src } : { predicate_type: 'minecraft:random_block_match', block: src, probability: prob },
      location_predicate: { predicate_type: 'minecraft:always_true' }, output_state: out });
    const rules = [rule('minecraft:gold_block', 'minecraft:air', 0.3),
      vp === 'on_ocean_floor' ? rule('minecraft:lava', 'minecraft:magma_block') : props.cold ? rule('minecraft:lava', 'minecraft:netherrack') : rule('minecraft:lava', 'minecraft:magma_block', 0.2)];
    if (!props.cold) rules.push(rule('minecraft:netherrack', 'minecraft:magma_block', 0.07));
    const procs = [props.airPocket ? IGNORE_STRUCTURE_BLOCK : IGNORE_STRUCTURE_AND_AIR, compileProcessor({ processor_type: 'minecraft:rule', rules }), blockAge(props.mossiness),
      { process: (world, info) => (FEATURES_CANNOT_REPLACE(world.get(info.pos[0], info.pos[1], info.pos[2])) ? null : info) },
      { process: (world, info) => (blockOf(world.get(info.pos[0], info.pos[1], info.pos[2])) === 'minecraft:lava' && !B.fullCollision(STATES.id(info.state)) ? { pos: info.pos, state: 'minecraft:lava[level=0]', nbt: info.nbt } : info) }];
    if (props.replaceWithBlackstone) procs.push(BLACKSTONE_REPLACE);
    placeTemplate(w, template(p.templateId), p.tpos, ref, { rotation: p.rot, mirror: p.mirrorT, pivot: p.pivot, bb, processors: procs, waterlog: true, knownShape: false, random });
    if (!random) return true;
    const pb = p.bb;
    const canReplace = s => { const b = blockOf(s); return b !== 'minecraft:air' && b !== 'minecraft:obsidian' && !FEATURES_CANNOT_REPLACE(s) && (vp === 'in_nether' || b !== 'minecraft:lava'); };
    const placeNR = (x, y, z) => { if (!canReplace(w.get(x, y, z))) return; w.set(x, y, z, !props.cold && random.nextFloat() < f32(0.07) ? 'minecraft:magma_block' : 'minecraft:netherrack'); };
    const leavesAbove = (x, y, z) => { if (random.nextFloat() < 0.5 && blockOf(w.get(x, y, z)) === 'minecraft:netherrack' && isAirS(w.get(x, y + 1, z))) w.set(x, y + 1, z, canonical('minecraft:jungle_leaves[persistent=true]')); };
    const drip = (x, y, z) => { placeNR(x, y, z); let cap = 8; while (cap > 0 && random.nextFloat() < 0.5) { y--; cap--; placeNR(x, y, z); } };
    const follow = vp === 'on_land_surface' || vp === 'on_ocean_floor';
    const [cx, , cz] = pb.center();
    const prob = [1, 1, 1, 1, 1, 1, 1, 0.9, 0.9, 0.8, 0.7, 0.6, 0.4, 0.2].map(f32), maxD = prob.length;
    const avgW = (pb.xSpan + pb.zSpan) / 2 | 0, adj = random.nextIntBound(Math.max(1, 8 - (avgW / 2 | 0)));
    const hm = vp === 'on_ocean_floor' ? 'OCEAN_FLOOR_WG' : 'WORLD_SURFACE_WG';
    for (let x = cx - maxD; x <= cx + maxD; x++) for (let z = cz - maxD; z <= cz + maxD; z++) {
      const d = Math.max(0, Math.abs(x - cx) + Math.abs(z - cz) + adj);
      if (d < maxD && random.nextDouble() < prob[d]) {
        const sy = w.height(hm, x, z) - 1, y = follow ? sy : Math.min(pb.minY, sy);
        if (Math.abs(y - pb.minY) <= 3 && canReplace(w.get(x, y, z))) { placeNR(x, y, z); if (props.overgrown) leavesAbove(x, y, z); drip(x, y - 1, z); }
      }
    }
    for (let x = pb.minX + 1; x < pb.maxX; x++) for (let z = pb.minZ + 1; z < pb.maxZ; z++) if (blockOf(w.get(x, pb.minY, z)) === 'minecraft:netherrack') drip(x, pb.minY - 1, z);
    if (props.vines || props.overgrown) {
      for (let z = pb.minZ; z <= pb.maxZ; z++) for (let y = pb.minY; y <= pb.maxY; y++) for (let x = pb.minX; x <= pb.maxX; x++) {
        if (props.vines) {
          const s = w.get(x, y, z);
          if (!isAirS(s) && blockOf(s) !== 'minecraft:vine') {
            const dir = ['north', 'east', 'south', 'west'][random.nextIntBound(4)], d = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] }[dir];
            if (isAirS(w.get(x + d[0], y, z + d[1])) && B.fullCollision(STATES.id(s))) {
              const opp = { north: 'south', south: 'north', east: 'west', west: 'east' }[dir];
              w.set(x + d[0], y, z + d[1], canonical('minecraft:vine[' + opp + '=true]'));
            }
          }
        }
        if (props.overgrown) leavesAbove(x, y, z);
      }
    }
    return true;
  }

  // ---- StructureStart.placeInChunk for every start referencing the chunk, per decoration step in structure-registry order
  // structures of a step in registry (identifier) order: their index seeds the decoration random (setFeatureSeed(seed, index, step))
  const byStep = new Map();
  function structuresInStep(step) {
    // (a structure an older version doesn't have isn't in its registry: it takes no index)
    if (sg.loader.legacyData) {
      const def = id => { try { return sg.loader.json(`minecraft/worldgen/structure/${id.slice(10)}.json`); } catch { return null; } };
      if (!byStep.has(step)) byStep.set(step, ALL_STRUCTURES.filter(id => { const d = def(id); return d && (d.step ?? 'surface_structures') === step; }));
    }
    // a data pack's own structures too, all in registry (identifier) order
    if (!byStep.has(step)) byStep.set(step, (registryIds(sg.loader, 'worldgen/structure') ?? ALL_STRUCTURES).filter(id => (sg.loader.json(resPath(id, 'worldgen/structure')).step ?? 'surface_structures') === step));
    return byStep.get(step);
  }
  // world.decoration: { random: DecorationRandom, seed } shared by the chunk's steps (create with decorationFor(cx, cz))
  function decorationFor(cx, cz) { const random = new DecorationRandom(); return { random, seed: random.setDecorationSeed(sg.seed, cx << 4, cz << 4) }; }
  function placeStep(world, cx, cz, step, deco = world.decoration ?? (world.decoration = decorationFor(cx, cz))) {
    const refs = sg.referencesForChunk(cx, cz), stepIndex = STEPS.indexOf(step);
    const chunkBB = new BB(cx << 4, world.minY, cz << 4, (cx << 4) + 15, world.minY + world.ySize - 1, (cz << 4) + 15);
    const env = world.env ?? (world.env = makeEnv(world));
    let placed = 0;
    structuresInStep(step).forEach((id, index) => {
      deco.random.setFeatureSeed(deco.seed, index, stepIndex);
      for (const st of refs.get(id) ?? []) {
        if (LOOT.on) LOOT.start = st;   // reporting only (loot-hook.js)
        const c = st.pieces[0].bb.center(), ref = [c[0], st.pieces[0].bb.minY, c[2]];
        for (const p of st.pieces) if (p.bb.intersects(chunkBB) && postProcess(world, p, chunkBB, ref, deco.random, env) !== false) placed++;
        if (st.def.type === 'minecraft:desert_pyramid') desertPyramidAfterPlace(world, st, chunkBB, sg.seed);
        if (st.def.type === 'minecraft:woodland_mansion') {   // WoodlandMansionStructure.afterPlace: cobblestone under the footprint
          const y0 = st.bb.minY;
          for (let x = chunkBB.minX; x <= chunkBB.maxX; x++) for (let z = chunkBB.minZ; z <= chunkBB.maxZ; z++) {
            if (env.isAir(world.get(x, y0, z)) || !st.bb.isInside(x, y0, z) || !st.pieces.some(q => q.bb.isInside(x, y0, z))) continue;
            for (let y = y0 - 1; y > world.minY; y--) { const s = world.get(x, y, z); if (!env.isAir(s) && !env.liquid(s)) break; world.set(x, y, z, 'minecraft:cobblestone'); }
          }
        }
      }
    });
    LOOT.start = null;
    return placed;
  }
  // Chunk post-processing of marked blocks (fences/bars/torches/ladders; Block.updateFromNeighbourShapes when the chunk becomes full)
  function finishChunk(world) {
    const env = world.env; if (!env) return;
    for (const k of env.postProcess) { const [x, y, z] = k.split(',').map(Number); const s = world.get(x, y, z); const n = updateShape(world, env, s, x, y, z); if (n !== s) world.set(x, y, z, n); }
    env.postProcess.clear();
  }
  const H = [['north', 0, -1, 'south'], ['east', 1, 0, 'west'], ['south', 0, 1, 'north'], ['west', -1, 0, 'east']];
  const DIRI = { north: 2, south: 3, west: 4, east: 5 };
  function updateShape(world, env, s, x, y, z) {
    const name = blockOf(s);
    if (/_fence$/.test(name) || name === 'minecraft:iron_bars') {
      const wooden = /_fence$/.test(name) && name !== 'minecraft:nether_brick_fence';
      const { props } = parseState(s);
      for (const [d, dx, dz, opp] of H) {
        const n = world.get(x + dx, y, z + dz), nn = blockOf(n);
        let c;
        if (name === 'minecraft:iron_bars') c = nn === 'minecraft:iron_bars' || /glass_pane$/.test(nn) || /_wall$/.test(nn) || (!/leaves$|^minecraft:(barrier|carved_pumpkin|jack_o_lantern|melon|pumpkin)$|shulker_box$/.test(nn) && env.sturdy(n, DIRI[opp]));
        else c = (/_fence$/.test(nn) && (nn !== 'minecraft:nether_brick_fence') === wooden) || (/_fence_gate$/.test(nn) && (parseState(n).props.facing === 'east' || parseState(n).props.facing === 'west') === (d === 'north' || d === 'south'))
          || (!/leaves$|^minecraft:(barrier|carved_pumpkin|jack_o_lantern|melon|pumpkin)$|shulker_box$/.test(nn) && env.sturdy(n, DIRI[opp]));
        props[d] = String(!!c);
      }
      return stateString(name, props);
    }
    if (name === 'minecraft:wall_torch' || name === 'minecraft:ladder') {
      const f = parseState(s).props.facing, [dx, dz] = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[f];
      return env.sturdy(world.get(x + dx, y, z + dz), DIRI[f]) ? s : 'minecraft:air';
    }
    if (name === 'minecraft:torch') return env.sturdyCenter(world.get(x, y - 1, z), 1) ? s : 'minecraft:air';
    return s;
  }
  function placeAll(world, cx, cz) { let n = 0; for (const s of STEPS) n += placeStep(world, cx, cz, s); finishChunk(world); return n; }
  return { placeStep, placeAll, finishChunk, decorationFor, template, placeTemplate, processorList };
}
