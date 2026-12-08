// Minecraft 26.3 overworld multi-noise biome source (MultiNoiseBiomeSource + Climate.RTree), block-exact.
//
//   import { createBiomeSource } from './biomes.js';
//   const bs = createBiomeSource(gen);               // gen = terrain.js createGenerator(...)
//   bs.getNoiseBiome(qx, qy, qz)                     // point path (BiomeSource.createResolver; /locate, carver biome)
//   bs.chunkBiomes(cx, cz)                           // what ProtoChunk stores: Uint8Array of biome ids, see below
//   bs.storedBiome(qx, qy, qz)                       // stored chunk biome at a quart (chunk fill path, memoised per chunk)
//   bs.biomeAt(x, y, z)                              // BiomeManager.getBiome: fuzzy-zoomed stored biome (what rules/features see)
//   bs.names[id]                                     // id → "minecraft:plains"
//
// Climate parameter points come from the game's own datagen report (biome-parameters.js, ParameterList order).
// Chunk biomes (ChunkGenerator.doCreateBiomes) sample the six climate router functions as a bulk volume
// (4×96×4 quarts, step 4); the point path samples them one by one. Both quantise as (long)(value * 10000F).
// RTree: built exactly like Climate.RTree (19 children, stable sorts, same bucketing/cost) and searched with the
// game's "last result" seed candidate, so equal-distance ties resolve the same way for the same query order.

import { SamplerContext, makeVolume, prepareMany } from './density.js';
import { setMemoPoint } from './noise.js';
import { BIOMES as OW_BIOMES, ALL_BIOMES as OW_ALL_BIOMES, INTERVALS as OW_INTERVALS, ENTRIES as OW_ENTRIES, PATCHES as OW_PATCHES } from './biome-parameters.js';
import { atLeast } from './version.js';

// Parameter tables: { BIOMES, INTERVALS, ENTRIES } (see biome-parameters.js). The overworld's comes from the datagen report;
// the nether preset (MultiNoiseBiomeSourceParameterList.Preset.NETHER, datagen report biome_parameters/minecraft/nether.json)
// is five points, in ParameterList order.
const OVERWORLD_TABLE = { BIOMES: OW_BIOMES, INTERVALS: OW_INTERVALS, ENTRIES: OW_ENTRIES };
const owTables = new Map([['26.3', OVERWORLD_TABLE]]);
/** The overworld preset's parameter table of a game version (26.4: + ice_caves; dripstone/sulfur caves' humidity narrowed).
 *  Biome ids are indices into its BIOMES: the 26.3 biomes keep their ids, later versions' new biomes come after them. */
export function overworldTable(version = '26.3') {
  const v = Object.keys(OW_PATCHES).filter(k => atLeast(version, k)).sort((a, b) => (atLeast(a, b) ? 1 : -1)).at(-1) ?? '26.3';
  let t = owTables.get(v);
  if (!t) {
    const p = OW_PATCHES[v], ENTRIES = OW_ENTRIES.slice(0, p.length * 8);
    for (let i = ENTRIES.length; i < p.length * 8; i++) ENTRIES.push(0);
    for (const [i, e] of Object.entries(p.entries)) for (let k = 0; k < 8; k++) ENTRIES[+i * 8 + k] = e[k];
    let n = 0; for (let i = 0; i < ENTRIES.length; i += 8) n = Math.max(n, ENTRIES[i] + 1);
    owTables.set(v, t = { BIOMES: OW_ALL_BIOMES.slice(0, n), INTERVALS: OW_INTERVALS, ENTRIES });
  }
  return t;
}
/** Every overworld biome of every supported version (page biome ids, legends). */
export const ALL_OVERWORLD_BIOMES = OW_ALL_BIOMES;
function pointTable(list) {   // [[biome, temperature, humidity, continentalness, erosion, depth, weirdness, offset]] (all points)
  const q = v => Math.trunc(Math.fround(Math.fround(v) * 10000));
  const BIOMES = [], INTERVALS = [], ENTRIES = [], iv = new Map();
  const ivx = v => { const k = q(v); if (!iv.has(k)) { iv.set(k, INTERVALS.length / 2); INTERVALS.push(k, k); } return iv.get(k); };
  for (const [b, ...p] of list) { if (!BIOMES.includes(b)) BIOMES.push(b); ENTRIES.push(BIOMES.indexOf(b), ...p.slice(0, 6).map(ivx), q(p[6])); }
  return { BIOMES, INTERVALS, ENTRIES };
}
export const NETHER_TABLE = pointTable([
  ['minecraft:nether_wastes', 0, 0, 0, 0, 0, 0, 0],
  ['minecraft:soul_sand_valley', 0, -0.5, 0, 0, 0, 0, 0],
  ['minecraft:crimson_forest', 0.4, 0, 0, 0, 0, 0, 0],
  ['minecraft:warped_forest', 0, 0.5, 0, 0, 0, 0, 0.375],
  ['minecraft:basalt_deltas', -0.5, 0, 0, 0, 0, 0, 0.175],
]);
// TheEndBiomeSource's possible biomes, in its collectPossibleBiomes order
export const END_BIOMES = ['minecraft:the_end', 'minecraft:end_highlands', 'minecraft:end_midlands', 'minecraft:small_end_islands', 'minecraft:end_barrens'];

const quant = v => Math.trunc(Math.fround(v * 10000));
const sq = v => v * v;
function pdist(min, max, t) { const above = t - max, below = min - t; return above > 0 ? above : Math.max(below, 0); }

// ---------------------------------------------------------------- Climate.RTree
// Node: { min: Float64Array(7), max: Float64Array(7), children?: Node[], value?: biome id }
function makeLeaf(e, { INTERVALS, ENTRIES }) {
  const min = new Float64Array(7), max = new Float64Array(7);
  for (let d = 0; d < 6; d++) { const i = ENTRIES[e + 1 + d]; min[d] = INTERVALS[i * 2]; max[d] = INTERVALS[i * 2 + 1]; }
  min[6] = max[6] = ENTRIES[e + 7];
  return { min, max, value: ENTRIES[e], children: null };
}
function makeSubTree(children) {
  const min = new Float64Array(7).fill(Infinity), max = new Float64Array(7).fill(-Infinity);
  for (const c of children) for (let d = 0; d < 7; d++) { if (c.min[d] < min[d]) min[d] = c.min[d]; if (c.max[d] > max[d]) max[d] = c.max[d]; }
  return { min, max, value: -1, children };
}
const center = (n, d) => Math.trunc((n.min[d] + n.max[d]) / 2);   // Java long division
// the centres of a node, worked out once (sortNodes compares them a few million times while the tree is built)
const centers = n => { let c = n._c; if (!c) { c = n._c = new Float64Array(7); for (let d = 0; d < 7; d++) c[d] = center(n, d); } return c; };
function sortNodes(nodes, dim, absolute) {
  for (const n of nodes) { const c = centers(n), k = n._k ??= new Float64Array(7); for (let i = 0; i < 7; i++) { const v = c[(dim + i) % 7]; k[i] = absolute ? Math.abs(v) : v; } }
  nodes.sort((a, b) => { const ka = a._k, kb = b._k; for (let i = 0; i < 7; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1; return 0; });
}
function bucketize(nodes, per) {
  const expected = Math.trunc(Math.pow(per, Math.floor(Math.log(nodes.length - 0.01) / Math.log(per))));
  const buckets = []; let cur = [];
  for (const n of nodes) { cur.push(n); if (cur.length >= expected) { buckets.push(makeSubTree(cur)); cur = []; } }
  if (cur.length) buckets.push(makeSubTree(cur));
  return buckets;
}
function cost(n) { let r = 0; for (let d = 0; d < 7; d++) r += Math.abs(n.max[d] - n.min[d]); return r; }
function build(children, per) {
  if (children.length === 1) return children[0];
  if (children.length <= per) {
    const mag = new Map();
    for (const c of children) { let t = 0; const cc = centers(c); for (let d = 0; d < 7; d++) t += Math.abs(cc[d]); mag.set(c, t); }
    children.sort((a, b) => mag.get(a) - mag.get(b));
    return makeSubTree(children);
  }
  let minCost = Infinity, minDim = -1, minBuckets = null;
  for (let d = 0; d < 7; d++) {
    sortNodes(children, d, false);
    const buckets = bucketize(children, per);
    let total = 0; for (const b of buckets) total += cost(b);
    if (minCost > total) { minCost = total; minDim = d; minBuckets = buckets; }
  }
  sortNodes(minBuckets, minDim, true);
  return makeSubTree(minBuckets.map(b => build(b.children.slice(), per)));
}
function nodeDist(n, t) {
  let s = 0;
  for (let i = 0; i < 7; i++) s += sq(pdist(n.min[i], n.max[i], t[i]));
  return s;
}
function searchNode(node, t, candidate) {
  if (!node.children) return node;
  let minD = candidate === null ? Infinity : nodeDist(candidate, t), best = candidate;
  for (const child of node.children) {
    const cd = nodeDist(child, t);
    if (minD > cd) {
      const leaf = searchNode(child, t, best);
      const ld = child === leaf ? cd : nodeDist(leaf, t);
      if (minD > ld) { minD = ld; best = leaf; }
    }
  }
  return best;
}

const roots = new Map();   // per parameter table
function root(T) {
  let r = roots.get(T);
  if (!r) {
    const leaves = [];
    for (let e = 0; e < T.ENTRIES.length; e += 8) leaves.push(makeLeaf(e, T));
    roots.set(T, r = build(leaves, 19));
  }
  return r;
}

// The same tree flattened into typed arrays (node i: bounds BMIN/BMAX[i*7..], children CH[CS[i]..CS[i+1]), biome VAL[i]
// for leaves (-1 for inner nodes)); flatSearch is searchNode over it — same visiting order and arithmetic.
const flats = new Map();
// ex: 1 in 26.4, whose Climate.Parameter.distance treats max as exclusive (target - max + 1 above it)
function flatTree(T, ex = 0) {
  if (flats.has(T) && flats.get(T)[ex]) return flats.get(T)[ex];
  const nodes = [];
  (function number(n) { n._i = nodes.length; nodes.push(n); if (n.children) n.children.forEach(number); })(root(T));
  const N = nodes.length, BMIN = new Float64Array(N * 7), BMAX = new Float64Array(N * 7), VAL = new Int32Array(N), CS = new Int32Array(N + 1);
  const CH = [];
  nodes.forEach((n, i) => {
    for (let d = 0; d < 7; d++) { BMIN[i * 7 + d] = n.min[d]; BMAX[i * 7 + d] = n.max[d]; }
    VAL[i] = n.children ? -1 : n.value;
    CS[i] = CH.length; if (n.children) for (const c of n.children) CH.push(c._i);
  });
  CS[N] = CH.length;
  const D6 = new Float64Array(N);   // the offset term of flatDist (the target's offset is always 0)
  for (let i = 0; i < N; i++) { const above = 0 - BMAX[i * 7 + 6] + ex, below = BMIN[i * 7 + 6] - 0, p = above > 0 ? above : Math.max(below, 0); D6[i] = p * p; }
  const flat = { BMIN, BMAX, VAL, CS, CH: Int32Array.from(CH), EX: ex, D6 };
  if (!flats.has(T)) flats.set(T, []);
  flats.get(T)[ex] = flat;
  return flat;
}
/** The overworld biome tree of a game version, flattened, in one buffer (a SharedArrayBuffer where the page is cross-origin
 *  isolated): built once by one worker and handed to the others (adoptFlatTree), which then skip building it (~60 ms each). */
export function sharedFlatTree(version = '26.3') {
  const T = overworldTable(version), ex = atLeast(version, '26.4') ? 1 : 0, F = flatTree(T, ex);
  if (F.shared) return F.shared;
  const N = F.VAL.length, M = F.CH.length, bytes = 8 * 15 * N + 4 * (2 * N + 1 + M);
  const buf = typeof SharedArrayBuffer === 'function' && globalThis.crossOriginIsolated ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes);
  const v = treeViews(buf, N, M);
  v.BMIN.set(F.BMIN); v.BMAX.set(F.BMAX); v.D6.set(F.D6); v.VAL.set(F.VAL); v.CS.set(F.CS); v.CH.set(F.CH);
  return F.shared = { version, N, M, buf };
}
function treeViews(buf, N, M) {
  let o = 0; const f64 = n => { const a = new Float64Array(buf, o, n); o += 8 * n; return a; }, i32 = n => { const a = new Int32Array(buf, o, n); o += 4 * n; return a; };
  return { BMIN: f64(N * 7), BMAX: f64(N * 7), D6: f64(N), VAL: i32(N), CS: i32(N + 1), CH: i32(M) };
}
/** Use a tree another worker built (sharedFlatTree's result), unless this one has it already. */
export function adoptFlatTree(d) {
  const T = overworldTable(d.version), ex = atLeast(d.version, '26.4') ? 1 : 0;
  if (flats.get(T)?.[ex]) return;
  const v = treeViews(d.buf, d.N, d.M);
  if (!flats.has(T)) flats.set(T, []);
  flats.get(T)[ex] = { ...v, EX: ex, shared: d };
}
function flatDist(F, i, t) {
  const mn = F.BMIN, mx = F.BMAX, o = i * 7, ex = F.EX;
  let s = 0;
  for (let d = 0; d < 7; d++) {
    const td = t[d], above = td - mx[o + d] + ex, below = mn[o + d] - td, p = above > 0 ? above : Math.max(below, 0);
    s += p * p;
  }
  return s;
}
// flatDist, stopping once the sum reaches `bound` (then any value >= bound comes back). The terms are squares of integers
// (quantized parameters), so every partial sum is exact and the comparisons against the bound decide exactly as the full
// sum would. The 7th parameter (offset) is 0 in every target: its term is a per-node constant (D6).
function flatDistB(F, i, t, bound) {
  const mn = F.BMIN, mx = F.BMAX, o = i * 7, ex = F.EX;
  let s = F.D6[i];
  for (let d = 0; d < 6; d++) {
    const td = t[d], above = td - mx[o + d] + ex, below = mn[o + d] - td, p = above > 0 ? above : below > 0 ? below : 0;
    s += p * p;
    if (s >= bound) return s;
  }
  return s;
}
function flatSearch(F, node, t, candidate) {
  if (F.VAL[node] >= 0) return node;
  sBest = candidate; sD = candidate < 0 ? Infinity : flatDistB(F, candidate, t, Infinity);
  searchIn(F, node, t);
  return sBest;
}
// The game's RTree search (Climate.RTree.Node.search with lastResult), with the best leaf and its distance carried down
// instead of worked out again at every level: a child is searched only if it could hold something strictly nearer, and a leaf
// replaces the best only if strictly nearer, so the leaf found is the game's (ties included).
let sBest = -1, sD = Infinity;
function searchIn(F, node, t) {
  const CH = F.CH, VAL = F.VAL;
  for (let k = F.CS[node], e = F.CS[node + 1]; k < e; k++) {
    const child = CH[k], cd = flatDistB(F, child, t, sD);
    if (sD > cd) {
      if (VAL[child] >= 0) { sD = cd; sBest = child; }
      else searchIn(F, child, t);
    }
  }
}

// ---------------------------------------------------------------- BiomeManager zoom seed: sha256(long LE) first 8 bytes LE
function sha256(bytes) {
  const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152,
    0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb,
    0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c,
    0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = bytes.length, total = Math.ceil((len + 9) / 64) * 64, m = new Uint8Array(total);
  m.set(bytes); m[len] = 0x80; const bits = len * 8;
  m[total - 4] = bits >>> 24; m[total - 3] = bits >>> 16; m[total - 2] = bits >>> 8; m[total - 1] = bits;
  const W = new Uint32Array(64), rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = (m[o + i * 4] << 24) | (m[o + i * 4 + 1] << 16) | (m[o + i * 4 + 2] << 8) | m[o + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rot(W[i - 15], 7) ^ rot(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rot(W[i - 2], 17) ^ rot(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = W[i - 16] + s0 + W[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) { out[i * 4] = H[i] >>> 24; out[i * 4 + 1] = H[i] >>> 16; out[i * 4 + 2] = H[i] >>> 8; out[i * 4 + 3] = H[i]; }
  return out;
}
export function obfuscateSeed(seed) {
  const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt.asIntN(64, BigInt(seed)), true);
  return new DataView(sha256(b).buffer).getBigInt64(0, true);
}
// LinearCongruentialGenerator.next(rval, c) = rval * (rval * 6364136223846793005 + 1442695040888963407) + c  (BigInt, 64-bit wrap)
const M64 = (1n << 64n) - 1n;
const lcg = (r, c) => BigInt.asIntN(64, (r * ((r * 6364136223846793005n + 1442695040888963407n) & M64) + c) & M64);
function fiddle(r) { return (Number(((r >> 24n) % 1024n + 1024n) % 1024n) / 1024.0 - 0.5) * 0.9; }

// ---------------------------------------------------------------- biome source
// source: 'multi_noise' with a parameter table (overworld default, NETHER_TABLE), or 'the_end' (TheEndBiomeSource).
export function createBiomeSource(gen, { cacheChunks = 4096, source = 'multi_noise', table = overworldTable(gen.version), fixed = null } = {}) {
  const end = source === 'the_end';
  const BIOMES = end ? END_BIOMES : table.BIOMES;
  // FixedBiomeSource (world preset single_biome_surface): one biome everywhere, the same noise terrain. Its id in this table.
  const FIXED = fixed ? BIOMES.indexOf(fixed.replace(/^(?!minecraft:)/, 'minecraft:')) : -1;
  if (fixed && FIXED < 0) throw new Error('fixed biome not in the overworld table: ' + fixed);
  const r = gen.router;
  const fns = [r.temperature, r.vegetation, r.continents, r.erosion, r.depth, r.ridges].map(f => f.sampler);
  const minY = gen.minY, height = gen.height, qMinY = minY >> 2, qH = height >> 2;
  const zoomSeed = obfuscateSeed(gen.seed);
  const target = new Float64Array(7);
  const F = end ? null : flatTree(table, atLeast(gen.version ?? '26.3', '26.4') ? 1 : 0);
  const pointCtx = new SamplerContext({ caches: true });
  let last = -1;   // Climate.RTree.lastResult (ThreadLocal in the game), a flat node index
  const find = () => { last = flatSearch(F, 0, target, last); return F.VAL[last]; };
  // TheEndBiomeSource.getNoiseBiome: the_end within 64 chunks of the origin, else by erosion (= end/islands) at the
  // chunk centre (point sample, also on the chunk path: it has no createResolverForChunk of its own)
  const erosion = fns[3];
  function endBiomeId(ctx, qx, qy, qz) {
    const cx = qx >> 2, cz = qz >> 2;
    if (cx * cx + cz * cz <= 4096) return 0;
    const h = erosion.sampleValue(ctx, (cx * 2 + 1) * 8, qy << 2, (cz * 2 + 1) * 8);
    return h > 0.25 ? 1 : h >= -0.0625 ? 2 : h < -0.21875 ? 3 : 4;
  }

  // point path: Climate.Sampler.sample → sampleValue per function (uncached context)
  function getNoiseBiomeId(qx, qy, qz) {
    if (FIXED >= 0) return FIXED;
    const x = qx << 2, y = qy << 2, z = qz << 2;
    if (end) return endBiomeId(new SamplerContext(), qx, qy, qz);
    // one caching context for the six: their shared parts (the shift noises; continents, erosion and ridges again inside
    // depth) are worked out once per point. A cache cell only answers for the same x, y, z, so the values are the same.
    const ctx = pointCtx;
    for (let i = 0; i < 6; i++) target[i] = quant(fns[i].sampleValue(ctx, x, y, z));
    target[6] = 0;
    return find();
  }

  // The RTree search with a second candidate: hint, a leaf found for a neighbouring point (the 2D map's pixel above). Same
  // leaf as find() (ties included): distances are integers, so with the hint's distance d below lastResult's, searching for
  // anything at distance ≤ d (bound d + 1, nothing taken as found) visits the nearest leaves in the same order as find()
  // does, and find() can't stop at lastResult (it is farther than d, so not the nearest). Only the pruning is tighter.
  function findHinted(hint) {
    const dh = flatDistB(F, hint, target, Infinity), dl = last < 0 ? Infinity : flatDistB(F, last, target, dh + 1);
    if (dl <= dh) { last = flatSearch(F, 0, target, last); return last; }
    sBest = -1; sD = dh + 1; searchIn(F, 0, target);
    return last = sBest;
  }
  /** getNoiseBiomeId at n quarts (QX, QY, QZ) into out, in that order (the same RTree query sequence as n calls). The climate
   *  noises are worked out in one batch per noise first (density.js prepareMany; bit-identical values). stride: the points
   *  are rows of that width (a map tile): the result above each point is a second search candidate (findHinted). */
  function biomeIdsMany(QX, QY, QZ, n, out, stride = 0, leavesOut = null, hints = null) {
    if (FIXED >= 0 || end) { for (let p = 0; p < n; p++) out[p] = getNoiseBiomeId(QX[p], QY[p], QZ[p]); return out; }
    const X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    for (let p = 0; p < n; p++) { X[p] = QX[p] << 2; Y[p] = QY[p] << 2; Z[p] = QZ[p] << 2; }
    const { stacks, values } = prepareMany(fns, X, Y, Z, n), leaves = leavesOut ?? (stride ? new Int32Array(n) : null), VAL = F.VAL;
    try {
      for (let p = 0; p < n; p++) {
        setMemoPoint(p);
        const x = X[p], y = Y[p], z = Z[p];
        for (let i = 0; i < 6; i++) { const v = values[i]; target[i] = quant(v ? v[p] : fns[i].sampleValue(pointCtx, x, y, z)); }
        target[6] = 0;
        const h = hints ? hints[p] : stride && p >= stride ? leaves[p - stride] : -1;
        const leaf = h >= 0 ? findHinted(h) : (last = flatSearch(F, 0, target, last));
        if (leaves) leaves[p] = leaf;
        out[p] = VAL[leaf];
      }
    } finally { setMemoPoint(-1); for (const s of stacks) s.forget(); }
    return out;
  }

  // chunk path: ChunkGenerator.doCreateBiomes → createResolverForChunk (bulk volume) → fillBiomesFromNoise
  // Returns Uint8Array(4 * qH * 4) of biome ids indexed ((qy - qMinY) * 4 + (qz & 3)) * 4 + (qx & 3) (section storage order),
  // filled in the game's order (section by section, x → y → z) so RTree tie-breaking follows the same query sequence.
  const chunkCache = new Map();
  function chunkBiomes(cx, cz) {
    const key = cx * 4194304 + cz;
    let out = chunkCache.get(key);
    if (out) return out;
    if (FIXED >= 0) {
      out = new Uint8Array(16 * qH).fill(FIXED);
      if (chunkCache.size >= cacheChunks) chunkCache.delete(chunkCache.keys().next().value);
      chunkCache.set(key, out);
      return out;
    }
    if (end) {
      out = new Uint8Array(16 * qH);
      const ctx = new SamplerContext({ caches: true });
      for (let sy = 0; sy < qH; sy += 4) for (let x = 0; x < 4; x++) for (let y = sy; y < sy + 4; y++) for (let z = 0; z < 4; z++)
        out[(y * 4 + z) * 4 + x] = endBiomeId(ctx, (cx << 2) + x, qMinY + y, (cz << 2) + z);
      ctx.close();
      if (chunkCache.size >= cacheChunks) chunkCache.delete(chunkCache.keys().next().value);
      chunkCache.set(key, out);
      return out;
    }
    const vol = makeVolume(4, qH, 4, cx << 4, qMinY << 2, cz << 4, 4, 4, 4);
    const ctx = new SamplerContext({ caches: true });
    const bufs = fns.map(f => { const b = new Float32Array(vol.size); f.sampleVolume(ctx, b, vol); return b; });
    ctx.close();
    out = new Uint8Array(vol.size);
    for (let sy = 0; sy < qH; sy += 4) for (let x = 0; x < 4; x++) for (let y = sy; y < sy + 4; y++) for (let z = 0; z < 4; z++) {
      const i = y + (x + z * 4) * qH;
      for (let k = 0; k < 6; k++) target[k] = quant(bufs[k][i]);
      target[6] = 0;
      out[(y * 4 + z) * 4 + x] = find();
    }
    if (chunkCache.size >= cacheChunks) chunkCache.delete(chunkCache.keys().next().value);
    chunkCache.set(key, out);
    fresh?.push([cx, cz, out]);
    return out;
  }
  // Stored biomes made elsewhere (another worker: exact.js shares them through the page) and the ones made here since asked.
  let fresh = null;
  function putChunkBiomes(cx, cz, arr) {
    const key = cx * 4194304 + cz;
    if (chunkCache.has(key)) return;
    if (chunkCache.size >= cacheChunks) chunkCache.delete(chunkCache.keys().next().value);
    chunkCache.set(key, arr);
  }
  function takeFreshBiomes() { const f = fresh ?? []; fresh = []; return f; }
  function storedBiomeId(qx, qy, qz) {
    const q = Math.min(Math.max(qy, qMinY), qMinY + qH - 1);   // ChunkAccess.getNoiseBiome clamps y
    return chunkBiomes(qx >> 2, qz >> 2)[((q - qMinY) * 4 + (qz & 3)) * 4 + (qx & 3)];
  }
  // The three fiddles of a corner quart depend only on (seed, corner): memoised per quart column for y in the world range.
  const fiddleCols = new Map(), FY0 = qMinY - 2, FYN = qH + 4;
  // the fiddled distance sums z, y, x (BiomeManager ≤ 26.3) or x, y, z (26.4 CachedChunkBiomeResolver) — rounding decides ties
  const xyzSum = atLeast(gen.version ?? '26.3', '26.4');
  let FC = null, FO = 0;   // fiddles() result: FC[FO..FO+2]
  const spare = new Float64Array(3);
  function fiddles(qx, qy, qz) {
    const k = qx * 16777216 + qz;
    let col = fiddleCols.get(k);
    if (!col) { if (fiddleCols.size > 65536) fiddleCols.clear(); fiddleCols.set(k, col = new Float64Array(FYN * 3).fill(NaN)); }
    const iy = qy - FY0;
    if (iy < 0 || iy >= FYN) { fiddleTriple(qx, qy, qz, spare, 0); FC = spare; FO = 0; return; }
    if (Number.isNaN(col[iy * 3])) fiddleTriple(qx, qy, qz, col, iy * 3);
    FC = col; FO = iy * 3;
  }
  function fiddleTriple(x, y, z, out, o) {
    const X = BigInt(x), Y = BigInt(y), Z = BigInt(z);
    let r = lcg(zoomSeed, X); r = lcg(r, Y); r = lcg(r, Z); r = lcg(r, X); r = lcg(r, Y); r = lcg(r, Z);
    out[o] = fiddle(r); r = lcg(r, zoomSeed); out[o + 1] = fiddle(r); r = lcg(r, zoomSeed); out[o + 2] = fiddle(r);
  }
  // BiomeManager.getBiome(x, y, z) over a quart-biome getter (stored chunk biomes by default)
  function zoomed(x, y, z, getter = storedBiomeId) {
    const ax = x - 2, ay = y - 2, az = z - 2, px = ax >> 2, py = ay >> 2, pz = az >> 2;
    const fx = (ax & 3) / 4.0, fy = (ay & 3) / 4.0, fz = (az & 3) / 4.0;
    let minI = 0, minD = Infinity;
    for (let i = 0; i < 8; i++) {
      const xe = (i & 4) === 0, ye = (i & 2) === 0, ze = (i & 1) === 0;
      fiddles(xe ? px : px + 1, ye ? py : py + 1, ze ? pz : pz + 1);
      const dx = xe ? fx : fx - 1.0, dy = ye ? fy : fy - 1.0, dz = ze ? fz : fz - 1.0;
      const d = xyzSum ? sq(dx + FC[FO]) + sq(dy + FC[FO + 1]) + sq(dz + FC[FO + 2]) : sq(dz + FC[FO + 2]) + sq(dy + FC[FO + 1]) + sq(dx + FC[FO]);
      if (minD > d) { minI = i; minD = d; }
    }
    return getter((minI & 4) === 0 ? px : px + 1, (minI & 2) === 0 ? py : py + 1, (minI & 1) === 0 ? pz : pz + 1);
  }

  // Fast BiomeManager.getBiome over stored biomes for blocks of one chunk (what material rules ask ~70k times per chunk).
  // Same arithmetic as zoomed(); the 6×6 quart columns a chunk's blocks can reach are resolved once (fiddle columns
  // eagerly, neighbour chunk biomes lazily — in the same order zoomed() would compute them, so RTree lastResult
  // tie-breaking is unchanged). `excludes(x, z, words)`: true when none of the four quart columns block column (x, z)
  // can resolve to contains a biome from the bitset `words` (only columns whose chunk is already loaded count).
  const NW = (BIOMES.length + 31) >> 5;
  function chunkZoom(cx, cz) {
    const qx0 = (cx << 2) - 1, qz0 = (cz << 2) - 1, yLo = qMinY - 1, yHi = qMinY + qH - 1;
    const fcols = new Array(36), bcols = new Array(36).fill(null), boffs = new Int32Array(36), presence = new Int32Array(36 * NW);
    const loaded = new Uint8Array(36);
    for (let iz = 0; iz < 6; iz++) for (let ix = 0; ix < 6; ix++) {
      const qx = qx0 + ix, qz = qz0 + iz, k = qx * 16777216 + qz;
      let col = fiddleCols.get(k);
      if (!col) { if (fiddleCols.size > 65536) fiddleCols.clear(); fiddleCols.set(k, col = new Float64Array(FYN * 3).fill(NaN)); }
      fcols[iz * 6 + ix] = col;
      boffs[iz * 6 + ix] = (qz & 3) * 4 + (qx & 3);
      const ck = (qx >> 2) * 4194304 + (qz >> 2), arr = chunkCache.get(ck);
      if (arr) load(iz * 6 + ix, arr);
    }
    function load(c, arr) {
      bcols[c] = arr; loaded[c] = 1;
      const o = boffs[c];
      for (let q = 0; q < qH; q++) { const b = arr[q * 16 + o]; presence[c * NW + (b >> 5)] |= 1 << (b & 31); }
    }
    function corner(c, ix, iz, qy) {
      let arr = bcols[c];
      if (arr === null) { arr = chunkBiomes((qx0 + ix) >> 2, (qz0 + iz) >> 2); load(c, arr); }
      const q = qy < qMinY ? qMinY : qy > qMinY + qH - 1 ? qMinY + qH - 1 : qy;
      return arr[(q - qMinY) * 16 + boffs[c]];
    }
    function idAt(x, y, z) {
      const ax = x - 2, ay = y - 2, az = z - 2, px = ax >> 2, py = ay >> 2, pz = az >> 2;
      const ix = px - qx0, iz = pz - qz0;
      if (py < yLo || py > yHi || ix < 0 || ix > 4 || iz < 0 || iz > 4) return zoomed(x, y, z);
      const fx = (ax & 3) / 4.0, fy = (ay & 3) / 4.0, fz = (az & 3) / 4.0;
      let minI = 0, minD = Infinity;
      for (let i = 0; i < 8; i++) {
        const xe = (i & 4) === 0, ye = (i & 2) === 0, ze = (i & 1) === 0;
        const col = fcols[(ze ? iz : iz + 1) * 6 + (xe ? ix : ix + 1)], qy = ye ? py : py + 1, o = (qy - FY0) * 3;
        if (col[o] !== col[o]) fiddleTriple(xe ? px : px + 1, qy, ze ? pz : pz + 1, col, o);
        const dx = xe ? fx : fx - 1.0, dy = ye ? fy : fy - 1.0, dz = ze ? fz : fz - 1.0;
        const d = xyzSum ? sq(dx + col[o]) + sq(dy + col[o + 1]) + sq(dz + col[o + 2]) : sq(dz + col[o + 2]) + sq(dy + col[o + 1]) + sq(dx + col[o]);
        if (minD > d) { minI = i; minD = d; }
      }
      const cxi = (minI & 4) === 0 ? ix : ix + 1, czi = (minI & 1) === 0 ? iz : iz + 1;
      return corner(czi * 6 + cxi, cxi, czi, (minI & 2) === 0 ? py : py + 1);
    }
    function excludes(x, z, words) {
      const ix = ((x - 2) >> 2) - qx0, iz = ((z - 2) >> 2) - qz0;
      if (ix < 0 || ix > 4 || iz < 0 || iz > 4) return false;
      for (let j = 0; j < 4; j++) {
        const c = (iz + (j >> 1)) * 6 + ix + (j & 1);
        if (!loaded[c]) return false;
        for (let w = 0; w < NW; w++) if (presence[c * NW + w] & words[w]) return false;
      }
      return true;
    }
    return { idAt, excludes };
  }
  function biomeWords(set) {   // set: Uint8Array flags per biome id → bitset for chunkZoom.excludes
    const w = new Int32Array(NW);
    for (let b = 0; b < set.length; b++) if (set[b]) w[b >> 5] |= 1 << (b & 31);
    return w;
  }

  const names = BIOMES, ids = new Map(BIOMES.map((n, i) => [n, i]));
  return {
    names, ids, zoomSeed, qMinY, qH,
    fixedId: FIXED >= 0 ? FIXED : null,   // a FixedBiomeSource's one biome (its possibleBiomes), else null
    getNoiseBiomeId, biomeIdsMany, chunkBiomes, storedBiomeId, chunkZoom, biomeWords, putChunkBiomes, takeFreshBiomes,
    getNoiseBiome: (qx, qy, qz) => names[getNoiseBiomeId(qx, qy, qz)],
    storedBiome: (qx, qy, qz) => names[storedBiomeId(qx, qy, qz)],
    biomeIdAt: (x, y, z, getter) => zoomed(x, y, z, getter),
    biomeAt: (x, y, z) => names[zoomed(x, y, z)],
    // biomeAt using the point path (BiomeManager.withDifferentSource(createUncachedResolver), used by carver top-material fix-up)
    biomeIdAtUncached: (x, y, z) => zoomed(x, y, z, getNoiseBiomeId),
  };
}
