// Chunk store + WorldGenRegion-like accessor for the decoration step.
//
// A chunk record holds the chunk's block ids (Uint16Array, own copy of the no-features chunk), six heightmaps (first free y
// per column, Java Heightmap.Types order) and the post-processing marks:
//   0 WORLD_SURFACE_WG, 2 OCEAN_FLOOR_WG   frozen at the end of the TERRAIN step (ProtoChunk only updates the heightmaps of
//                                           its persisted status, which is TERRAIN/FEATURES = the four "final" maps)
//   1 WORLD_SURFACE, 3 OCEAN_FLOOR, 4 MOTION_BLOCKING, 5 MOTION_BLOCKING_NO_LEAVES   primed after TERRAIN, updated live
// Region = the view a chunk's decoration gets: reads anywhere (the game only allows the 3×3), writes only inside the 3×3
// around the centre chunk (WorldGenRegion.ensureCanWrite), heightmap upkeep like Heightmap.update, post-process marks.

import { DecoRandom, withGaussian } from './rand.js';
import { Xoroshiro } from '../random.js';
import { STATES } from '../surface.js';

export const HM = { WORLD_SURFACE_WG: 0, WORLD_SURFACE: 1, OCEAN_FLOOR_WG: 2, OCEAN_FLOOR: 3, MOTION_BLOCKING: 4, MOTION_BLOCKING_NO_LEAVES: 5 };

// Memory: a record's blocks are a full Uint16Array (196 KB) only while hot (the `hot` most recently used records, or any record
// touched since the last idle()); idle() packs the others (sections above the top non-air one dropped, a palette and 8-bit
// indices when ≤ 256 states) and chunk() unpacks on access. At most `cacheChunks` records are kept: finished ones are
// dropped first (least recently used), then the least recently used others — onEvict(rec) lets the caller note those.
export function createWorld(cg, B, { cacheChunks = 4096, beardifier = null, hot = 1 << 30, onEvict = null } = {}) {
  const minY = cg.gen.minY, height = cg.gen.height, maxY = minY + height;
  const biomes = cg.biomes;
  const chunks = new Map();
  const key = (cx, cz) => cx * 4194304 + cz;

  // per-state heightmap predicate bits: 1 not air, 2 blocks motion (tag), 4 motion blocking (tag | fluid), 8 no leaves
  const hmBits = [];
  const motionTag = B.tag('minecraft:blocks_motion_in_heightmap'), noLeavesTag = B.tag('minecraft:blocks_motion_in_heightmap_no_leaves');
  function bits(id) {
    let b = hmBits[id];
    if (b === undefined) {
      const fluid = B.fluid(id) !== 0;
      b = (B.isAir(id) ? 0 : 1) | (motionTag(id) ? 2 : 0) | (motionTag(id) || fluid ? 4 : 0) | (noLeavesTag(id) || fluid ? 8 : 0);
      hmBits[id] = b;
    }
    return b;
  }
  // which predicate bit each heightmap type uses
  const TYPE_BIT = [1, 1, 2, 2, 4, 8];

  function newRecord(cx, cz) {
    const c = cg.generateChunkNoFeatures(cx, cz, beardifier ? { keepChunk: false, beardifier: beardifier(cx, cz) } : { keepChunk: false });
    return recordOf(cx, cz, c.blocks, c.heightmap);
  }
  /** A chunk record from a no-features chunk's blocks and WORLD_SURFACE_WG heightmap (the six heightmaps primed from them). */
  function recordOf(cx, cz, blocks, wsHeight) {
    const c = { heightmap: wsHeight };
    const rec = { cx, cz, blocks, packed: null, t: 0, hm: new Int32Array(256 * 6), post: [], decorated: false, final: null };
    for (let i = 0; i < 256; i++) {
      const x = i & 15, z = i >> 4;
      const found = [0, 0, 0, 0, 0, 0];
      let left = 6;
      // everything above WORLD_SURFACE_WG (first non-air + 1) is air: start the scan there
      for (let y = Math.min(c.heightmap[i], maxY) - 1; y >= minY && left > 0; y--) {
        const b = bits(blocks[((y - minY) * 16 + z) * 16 + x]);
        for (let t = 0; t < 6; t++) if (!found[t] && (b & TYPE_BIT[t])) { found[t] = 1; rec.hm[t * 256 + i] = y + 1; left--; }
      }
      for (let t = 0; t < 6; t++) if (!found[t]) rec.hm[t * 256 + i] = minY;
    }
    return rec;
  }
  let clock = 0;
  function chunk(cx, cz) {
    const k = key(cx, cz);
    let r = chunks.get(k);
    if (!r) {
      r = newRecord(cx, cz);
      chunks.set(k, r);
      if (chunks.size > cacheChunks) evict();
    } else if (r.blocks === null) unpack(r);
    r.t = ++clock;
    return r;
  }
  // Records owned by someone else (the page's shared proto-chunk store, exact.js): put() lends one to this world for a job,
  // take() hands it back (the world forgets it; nothing is evicted or packed meanwhile: jobs put at most a 3�3).
  function put(r) { r.t = ++clock; chunks.set(key(r.cx, r.cz), r); }
  function take(cx, cz) { const k = key(cx, cz), r = chunks.get(k); chunks.delete(k); return r; }
  function peek(cx, cz) { const r = chunks.get(key(cx, cz)); if (r && r.blocks === null) unpack(r); return r; }
  function evict() {
    // A chunk is final once all 9 decorations around it ran; no decoration reads or writes it after that (decorations only
    // touch their own 3×3), so finished records go first. Beyond that the least recently used records are dropped and
    // reported (their pending feature writes are lost; the decorator rebuilds such chunks in isolation if asked for them).
    const target = Math.floor(cacheChunks * 0.75);
    const byAge = [...chunks.values()].sort((a, b) => (b.final ? 1 : 0) - (a.final ? 1 : 0) || a.t - b.t);
    for (const r of byAge) {
      if (chunks.size <= target) break;
      if (r.t === clock) continue;   // the record being created / used right now
      chunks.delete(key(r.cx, r.cz));
      if (onEvict) onEvict(r);
    }
  }
  // pack every record outside the `hot` most recently used ones
  function idle() {
    let n = 0;
    for (const r of chunks.values()) if (r.blocks !== null) n++;
    if (n <= hot) return;
    const live = [...chunks.values()].filter(r => r.blocks !== null).sort((a, b) => b.t - a.t);
    for (let i = hot; i < live.length; i++) pack(live[i]);
  }
  // packed record: one entry per section up to the top non-air one, each a palette + 4-bit (≤ 16 states), 8-bit (≤ 256) or raw
  let palIndex = new Int32Array(0);
  function pack(r) {
    const b = r.blocks;
    let top = (height >> 4) - 1;
    for (; top >= 0; top--) { let any = false; for (let i = top * 4096, e = i + 4096; i < e; i++) if (b[i] !== 0) { any = true; break; } if (any) break; }
    if (palIndex.length < STATES.names.length) palIndex = new Int32Array(STATES.names.length + 256).fill(-1);
    const secs = [];
    for (let sct = 0; sct <= top; sct++) {
      const o = sct * 4096, pal = [];
      let raw = false;
      for (let i = o; i < o + 4096; i++) { const v = b[i]; if (palIndex[v] < 0) { palIndex[v] = pal.length; pal.push(v); if (pal.length > 256) { raw = true; break; } } }
      let data;
      if (raw) data = b.slice(o, o + 4096);
      else if (pal.length <= 16) { data = new Uint8Array(2048); for (let i = 0; i < 4096; i += 2) data[i >> 1] = palIndex[b[o + i]] | (palIndex[b[o + i + 1]] << 4); }
      else { data = new Uint8Array(4096); for (let i = 0; i < 4096; i++) data[i] = palIndex[b[o + i]]; }
      for (const v of pal) palIndex[v] = -1;
      secs.push({ pal: raw ? null : Uint16Array.from(pal), data });
    }
    r.packed = secs;
    r.blocks = null;
  }
  function unpack(r) {
    const b = new Uint16Array(height * 256), secs = r.packed;
    for (let sct = 0; sct < secs.length; sct++) {
      const { pal, data } = secs[sct], o = sct * 4096;
      if (pal === null) b.set(data, o);
      else if (data.length === 2048) for (let i = 0; i < 4096; i += 2) { const v = data[i >> 1]; b[o + i] = pal[v & 15]; b[o + i + 1] = pal[v >> 4]; }
      else for (let i = 0; i < 4096; i++) b[o + i] = pal[data[i]];
    }
    r.blocks = b; r.packed = null;
  }

  const regionRandomFactory = cg.gen.density.posRandom.fromHashOf('minecraft:worldgen_region_random').forkPositional();

  // ---- Region (WorldGenRegion) centred on chunk (ccx, ccz)
  function region(ccx, ccz) {
    const grid = new Array(25);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) grid[(dz + 2) * 5 + dx + 2] = null;
    const get = (cx, cz) => {
      const dx = cx - ccx, dz = cz - ccz;
      if (dx >= -2 && dx <= 2 && dz >= -2 && dz <= 2) {
        const i = (dz + 2) * 5 + dx + 2;
        return grid[i] ?? (grid[i] = chunk(cx, cz));
      }
      return chunk(cx, cz);
    };
    const rnd = withGaussian(regionRandomFactory.at(ccx << 4, 0, ccz << 4));
    const L = {
      cx: ccx, cz: ccz, minY, maxY, height, B,
      seaLevel: cg.gen.seaLevel,
      chunkAt: get,
      getBlock(x, y, z) {
        if (y < minY || y >= maxY) return 0;   // AIR (void air outside the world reads as air for features)
        return get(x >> 4, z >> 4).blocks[((y - minY) * 16 + (z & 15)) * 16 + (x & 15)];
      },
      isOutsideBuildHeight: y => y < minY || y >= maxY,
      isInsideBuildHeight: y => y >= minY && y < maxY,
      canWrite(x, y, z) { const dx = (x >> 4) - ccx, dz = (z >> 4) - ccz; return dx >= -1 && dx <= 1 && dz >= -1 && dz <= 1; },
      // WorldGenRegion.setBlock(pos, state, flags): returns false outside the 3×3 write zone
      setBlock(x, y, z, id, flags = 3) {
        const dx = (x >> 4) - ccx, dz = (z >> 4) - ccz;
        if (dx < -1 || dx > 1 || dz < -1 || dz > 1) return false;
        if (y < minY || y >= maxY) return true;   // ProtoChunk.setBlockState: void air, still "success" for the region
        const c = get(x >> 4, z >> 4);
        setInChunk(c, x & 15, y, z & 15, id);
        if ((flags & 16) === 0) {
          const n = B.blockName(id);
          if (n === 'minecraft:brown_mushroom' || n === 'minecraft:red_mushroom') markPost(x, y, z);
          else if (n === 'minecraft:magma_block' || n === 'minecraft:soul_sand') markPost(x, y + 1, z);
        }
        return true;
      },
      // section.setBlockState without heightmaps/post-processing (OreFeature via BulkSectionAccess)
      setBlockRaw(x, y, z, id) {
        if (y < minY || y >= maxY) return;
        const c = get(x >> 4, z >> 4);
        c.blocks[((y - minY) * 16 + (z & 15)) * 16 + (x & 15)] = id;
      },
      getHeight(type, x, z) { return get(x >> 4, z >> 4).hm[type * 256 + (z & 15) * 16 + (x & 15)]; },
      biomeId: (x, y, z) => biomes.biomeIdAt(x, y, z),
      biomeName: (x, y, z) => biomes.names[biomes.biomeIdAt(x, y, z)],
      random: () => rnd,
      rawBrightness: (x, y, z) => 0,   // light is not computed during decoration (see survive.js / NOTES)
      markPost,
    };
    function markPost(x, y, z) {
      if (y < minY || y >= maxY) return;
      get(x >> 4, z >> 4).post.push((y - minY) * 256 + (z & 15) * 16 + (x & 15));
    }
    return L;
  }

  // ProtoChunk.setBlockState: AIR into an all-air section is a no-op; heightmaps 1,3,4,5 updated (Heightmap.update)
  function setInChunk(c, x, y, z, id) {
    const blocks = c.blocks, yi = y - minY, i = (yi * 16 + z) * 16 + x;
    if (id === 0 && blocks[i] === 0) return;
    blocks[i] = id;
    const b = bits(id), col = z * 16 + x;
    for (let t = 1; t < 6; t += (t === 1 ? 2 : 1)) {
      const hi = t * 256 + col, first = c.hm[hi];
      if (y <= first - 2) continue;
      const bit = TYPE_BIT[t];
      if (b & bit) { if (y >= first) c.hm[hi] = y + 1; }
      else if (first - 1 === y) {
        let yy = y - 1;
        for (; yy >= minY; yy--) if (bits(blocks[((yy - minY) * 16 + z) * 16 + x]) & bit) break;
        c.hm[hi] = yy + 1;
      }
    }
  }

  return { chunk, peek, put, take, recordOf, newRecord, region, chunks, minY, maxY, height, bits, setInChunk, idle };
}

export { DecoRandom, Xoroshiro };
