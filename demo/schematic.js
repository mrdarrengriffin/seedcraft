// schematic.js — read the files the Schematic viewer (/schematic/) opens, in the browser (and in Node for the tests):
//
//   Sponge .schem (v1, v2, v3)      WorldEdit, FAWE, Amulet…
//   Litematica .litematic            every region, placed in one box
//   structure .nbt                   structure blocks, data packs (also the game's own templates)
//   level.dat                        a world's key facts (seed, spawn, game mode, version, data packs, game rules)
//   region .mca, zipped world        the chunks around the player or the spawn
//
// Everything becomes one block volume: a palette of block-state keys ("minecraft:oak_stairs[facing=east,half=bottom]",
// index 0 is air) and a Uint16Array of palette indices, x fastest, then z, then y (Sponge's order).
//   openFiles([{name, size, bytes() -> Promise<Uint8Array>, slice?(a, b) -> Promise<Uint8Array>}]) -> Promise<Result>
// Result: {kind: 'blocks', format, name, size: [W, H, L], palette, blocks, origin, meta: [[label, value]], warnings, level?}
//      or {kind: 'level', format, name, level, warnings}
// Errors are thrown as SchematicError with a message meant for the visitor.
import {parseNBT} from './nbt.js';

export class SchematicError extends Error {}
const fail = msg => { throw new SchematicError(msg); };

/** The most block spaces a volume may have (a Uint16Array of this many is 96 MB): 256 × 384 × 512, or 400³ or so. */
export const MAX_CELLS = 48 * 1024 * 1024;
/** The tallest volume the viewer draws: the game's own world height. */
export const MAX_HEIGHT = 384;
/** Files bigger than this are refused before reading (zips are read entry by entry, so they may be bigger). */
export const MAX_FILE = 256 * 1024 * 1024;
/** A region or world: this many chunks each way around the player or the spawn. */
export const WORLD_CHUNKS = 8;

const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:structure_void']);
export const isAir = key => AIR.has(key) || AIR.has(nameOf(key));
export const nameOf = key => { const i = key.indexOf('['); return i < 0 ? key : key.slice(0, i); };

// ---- bytes --------------------------------------------------------------------------------------------------------------
const isGzip = b => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
const isZlib = b => b.length > 2 && b[0] === 0x78 && (b[0] * 256 + b[1]) % 31 === 0;
const isZip = b => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
async function pipe(bytes, format) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}
/** NBT from a file's bytes: gzip (most), zlib, or plain. */
export async function readNBT(bytes) {
    let raw = bytes;
    try {
        if (isGzip(bytes)) raw = await pipe(bytes, 'gzip');
        else if (isZlib(bytes)) raw = await pipe(bytes, 'deflate');
    } catch { fail('This file looks compressed, but it couldn\'t be unpacked. It may be damaged or cut short.'); }
    if (raw[0] !== 10) fail('This isn\'t an NBT file (the format schematics, structures and level.dat use).');
    try { return parseNBT(raw); }
    catch { fail('This NBT file is damaged or cut short, so it can\'t be read.'); }
}

// ---- palettes -----------------------------------------------------------------------------------------------------------
/** A block state's key from any palette entry: "minecraft:name[props]" text (Sponge), {Name, Properties} (structures,
 *  Litematica, chunks before 26.1), or 26.x chunks' plain "minecraft:name" / {"": name, prop: value…}. Properties sorted. */
export function paletteKey(e) {
    if (typeof e === 'string') return canonicalKey(e);
    let name = e?.Name ?? e?.[''] ?? e?.name ?? e?.id, P = e?.Properties ?? e?.properties;
    if (typeof name !== 'string') return 'minecraft:air';
    if (!P && e && e[''] !== undefined) { P = {}; for (const k of Object.keys(e)) if (k !== '') P[k] = e[k]; }
    const props = P ? Object.keys(P).sort().map(k => k + '=' + P[k]) : [];
    return withNs(name) + (props.length ? '[' + props.join(',') + ']' : '');
}
const withNs = n => (n.includes(':') ? n : 'minecraft:' + n).toLowerCase();
/** "oak_stairs[half=bottom,facing=east]" -> "minecraft:oak_stairs[facing=east,half=bottom]" */
export function canonicalKey(k) {
    k = k.trim();
    const i = k.indexOf('[');
    if (i < 0) return withNs(k);
    const props = k.slice(i + 1, k.lastIndexOf(']')).split(',').map(s => s.trim()).filter(Boolean).sort();
    return withNs(k.slice(0, i)) + (props.length ? '[' + props.join(',') + ']' : '');
}
class Palette {
    constructor() { this.keys = ['minecraft:air']; this.index = new Map([['minecraft:air', 0]]); }
    id(key) {
        if (AIR.has(nameOf(key))) return 0;
        let i = this.index.get(key);
        if (i === undefined) {
            i = this.keys.length;
            if (i > 65535) fail('This file has more than 65,535 different block states, more than the viewer can hold.');
            this.keys.push(key); this.index.set(key, i);
        }
        return i;
    }
}
function checkSize(W, H, L, what = 'This schematic') {
    if (!(W > 0 && H > 0 && L > 0)) fail(`${what} is empty (its size is ${W} × ${H} × ${L}).`);
    if (H > MAX_HEIGHT) fail(`${what} is ${H} blocks tall. The viewer shows up to ${MAX_HEIGHT}, the game's own world height.`);
    if (W * H * L > MAX_CELLS) fail(`${what} is ${W} × ${H} × ${L} blocks: ${(W * H * L / 1e6).toFixed(0)} million block spaces. The viewer handles up to about ${Math.round(MAX_CELLS / 1e6)} million (256 × 384 × 512, say), so it can't open this one in a browser tab.`);
}

// ---- bit-packed long arrays ---------------------------------------------------------------------------------------------
// BigInt64Array as little-endian 32-bit words: word 2k is long k's low half (the array is in the platform's order, and every
// browser and Node platform is little-endian), so bit p of the stream (long p >> 6, bit p & 63) is word p >> 5, bit p & 31.
const words = longs => new Uint32Array(longs.buffer, longs.byteOffset, longs.length * 2);
/** Entries packed across long boundaries (Litematica; chunks before 1.16). */
function unpackSpanning(longs, bits, count, out = new Uint32Array(count)) {
    const w = words(longs), mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1, n = w.length;
    for (let i = 0, p = 0; i < count; i++, p += bits) {
        const wi = p >>> 5, o = p & 31;
        if (wi >= n) break;
        let v = w[wi] >>> o;
        if (o + bits > 32 && wi + 1 < n) v |= w[wi + 1] << (32 - o);
        out[i] = v & mask;
    }
    return out;
}
/** Entries that never span two longs (chunks since 1.16): floor(64 / bits) a long. */
function unpackPadded(longs, bits, count, out = new Uint32Array(count)) {
    const w = words(longs), per = Math.floor(64 / bits), mask = (1 << bits) - 1, n = w.length;
    for (let i = 0; i < count; i++) {
        const p = Math.floor(i / per) * 64 + (i % per) * bits, wi = p >>> 5, o = p & 31;
        if (wi >= n) break;
        let v = w[wi] >>> o;
        if (o + bits > 32) v |= w[wi + 1] << (32 - o);
        out[i] = v & mask;
    }
    return out;
}

// ---- formats ------------------------------------------------------------------------------------------------------------
const num = v => typeof v === 'bigint' ? Number(v) : Number(v ?? 0);
const short = v => num(v) & 0xffff;   // Sponge's sizes are unsigned shorts
const dateOf = v => { const t = num(v); return t > 0 ? new Date(t).toISOString().slice(0, 10) : null; };

/** Sponge .schem, versions 1 to 3 (v3 nests everything under "Schematic", blocks under "Blocks"). */
function sponge(root, name) {
    const s = root.Schematic ?? root, v = num(s.Version) || 1;
    const W = short(s.Width), H = short(s.Height), L = short(s.Length);
    checkSize(W, H, L);
    const b = v >= 3 ? s.Blocks : s, pal = b?.Palette, data = v >= 3 ? b?.Data : s.BlockData;
    const palette = new Palette(), blocks = new Uint16Array(W * H * L), warnings = [];
    if (pal && data) {
        const map = new Uint16Array(Math.max(0, ...Object.values(pal).map(num)) + 1);
        for (const [k, i] of Object.entries(pal)) map[num(i)] = palette.id(canonicalKey(k));
        // varints, one per block, in x, z, y order
        let p = 0, i = 0;
        const n = W * H * L;
        while (i < n && p < data.length) {
            let val = 0, shift = 0, byte;
            do { byte = data[p++]; val |= (byte & 127) << shift; shift += 7; } while (byte & 128 && shift < 35);
            blocks[i++] = map[val] ?? 0;
        }
        if (i < n) warnings.push('The block data is shorter than the schematic\'s size; the rest is left empty.');
    } else warnings.push('This schematic holds no blocks.');
    const m = s.Metadata ?? {}, off = s.Offset;
    const meta = [['Format', `Sponge schematic v${v}`], ['Name', m.Name], ['Author', m.Author], ['Date', dateOf(m.Date)],
        ['Data version', dataVersionText(s.DataVersion)], ['Offset', off?.length === 3 ? [...off].join(', ') : null],
        ['Block entities', (b?.BlockEntities ?? s.TileEntities)?.length || null], ['Entities', s.Entities?.length || null]];
    return {kind: 'blocks', format: `Sponge schematic v${v}`, name: m.Name || name, size: [W, H, L], palette: palette.keys, blocks, origin: [0, 0, 0], meta, warnings};
}

/** Litematica: every region placed in one box (regions can have negative sizes: they grow from their position backwards). */
function litematic(root, name) {
    const regions = Object.entries(root.Regions ?? {});
    if (!regions.length) fail('This Litematica file has no regions.');
    const boxes = regions.map(([rname, r]) => {
        const pos = [num(r.Position?.x), num(r.Position?.y), num(r.Position?.z)], size = [num(r.Size?.x), num(r.Size?.y), num(r.Size?.z)];
        const min = pos.map((p, a) => size[a] < 0 ? p + size[a] + 1 : p), abs = size.map(Math.abs);
        return {rname, r, min, abs};
    });
    const lo = [0, 1, 2].map(a => Math.min(...boxes.map(b => b.min[a]))), hi = [0, 1, 2].map(a => Math.max(...boxes.map(b => b.min[a] + b.abs[a])));
    const [W, H, L] = [0, 1, 2].map(a => hi[a] - lo[a]);
    checkSize(W, H, L, regions.length > 1 ? 'Together, this file\'s regions' : 'This Litematica file');
    const palette = new Palette(), blocks = new Uint16Array(W * H * L);
    for (const {r, min, abs} of boxes) {
        const [rw, rh, rl] = abs, n = rw * rh * rl;
        if (!n) continue;
        const pal = (r.BlockStatePalette ?? []).map(e => palette.id(paletteKey(e)));
        if (!pal.length || !r.BlockStates) continue;
        const bits = Math.max(2, 32 - Math.clz32(pal.length - 1)), idx = unpackSpanning(r.BlockStates, bits, n);
        const [ox, oy, oz] = [min[0] - lo[0], min[1] - lo[1], min[2] - lo[2]];
        for (let y = 0, i = 0; y < rh; y++) for (let z = 0; z < rl; z++) {
            const row = ox + W * ((oz + z) + L * (oy + y));
            for (let x = 0; x < rw; x++, i++) { const s = pal[idx[i]] ?? 0; if (s) blocks[row + x] = s; }
        }
    }
    const m = root.Metadata ?? {};
    const meta = [['Format', `Litematica v${num(root.Version) || '?'}`], ['Name', m.Name], ['Author', m.Author], ['Description', m.Description || null],
        ['Created', dateOf(m.TimeCreated)], ['Data version', dataVersionText(root.MinecraftDataVersion)],
        ['Regions', regions.length > 1 ? `${regions.length}: ${regions.map(([n]) => n).join(', ')}` : regions[0][0]]];
    return {kind: 'blocks', format: 'Litematica', name: m.Name || name, size: [W, H, L], palette: palette.keys, blocks, origin: [0, 0, 0], meta, warnings: [],
        regions: boxes.map(b => ({name: b.rname, min: b.min.map((v, a) => v - lo[a]), size: b.abs}))};
}

/** A structure template (.nbt): blocks listed one by one; spaces not listed are structure void (left as they are). */
function structure(root, name) {
    const size = root.size ?? [];
    const [W, H, L] = [num(size[0]), num(size[1]), num(size[2])];
    checkSize(W, H, L, 'This structure');
    const list = root.palette ?? root.palettes?.[0] ?? [], palette = new Palette(), pal = list.map(e => palette.id(paletteKey(e)));
    const blocks = new Uint16Array(W * H * L);
    let outside = 0;
    for (const b of root.blocks ?? []) {
        const [x, y, z] = [num(b.pos?.[0]), num(b.pos?.[1]), num(b.pos?.[2])];
        if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= L) { outside++; continue; }
        blocks[x + W * (z + L * y)] = pal[num(b.state)] ?? 0;
    }
    const warnings = outside ? [`${outside} block${outside === 1 ? ' lies' : 's lie'} outside the structure's size and ${outside === 1 ? 'isn\'t' : 'aren\'t'} shown.`] : [];
    const meta = [['Format', 'Structure file (.nbt)'], ['Data version', dataVersionText(root.DataVersion)], ['Author', root.author ?? null],
        ['Palettes', root.palettes?.length > 1 ? `${root.palettes.length} (showing the first)` : null], ['Entities', root.entities?.length || null]];
    return {kind: 'blocks', format: 'Structure file', name, size: [W, H, L], palette: palette.keys, blocks, origin: [0, 0, 0], meta, warnings};
}

// ---- data versions --------------------------------------------------------------------------------------------------------
// Some releases' data versions (the game's own numbers), to name the version a file was saved in. In between: "or later".
const DATA_VERSIONS = [[1343, '1.12.2'], [1519, '1.13'], [1631, '1.13.2'], [1952, '1.14'], [1976, '1.14.4'], [2225, '1.15'], [2230, '1.15.2'],
    [2566, '1.16'], [2586, '1.16.5'], [2724, '1.17'], [2730, '1.17.1'], [2860, '1.18'], [2975, '1.18.2'], [3105, '1.19'], [3120, '1.19.2'],
    [3218, '1.19.3'], [3337, '1.19.4'], [3463, '1.20'], [3465, '1.20.1'], [3578, '1.20.2'], [3698, '1.20.3'], [3700, '1.20.4'], [3837, '1.20.5'],
    [3839, '1.20.6'], [3953, '1.21'], [3955, '1.21.1'], [4080, '1.21.2'], [4082, '1.21.3'], [4189, '1.21.4'], [4325, '1.21.5'], [5023, '26.3']];
export function dataVersionText(v) {
    const n = num(v);
    if (!n) return null;
    let best = null;
    for (const [d, name] of DATA_VERSIONS) if (d <= n) best = [d, name];
    if (!best) return `${n} (before 1.12.2)`;
    return best[0] === n ? `${n} (${best[1]})` : `${n} (${best[1]} or later)`;
}

// ---- level.dat (+ the 26.x world's data/minecraft/*.dat) ------------------------------------------------------------------
const GAME_MODES = ['Survival', 'Creative', 'Adventure', 'Spectator'];
const DIFFICULTY = ['Peaceful', 'Easy', 'Normal', 'Hard'];
// game rules: text before 26.1 ("true", "3"); since then numbers, 0 / 1 for the on/off ones (told apart by name)
const NUMERIC_RULE = /max|radius|percentage|delay|length|cramming|modifications|forks|speed|random_tick|spawn_chunk|chunk_radius|snow_accumulation|height|count|limit|ticks/i;
const ruleValue = (k, v) => typeof v === 'string' ? v : typeof v === 'bigint' ? v.toString() : (v === 0 || v === 1) && !NUMERIC_RULE.test(k) ? (v ? 'true' : 'false') : String(v);
/** The facts of a world: from level.dat, and (26.1+, where they moved out of it) world_gen_settings.dat and game_rules.dat. */
export function levelInfo(level, extra = {}) {
    const d = level.Data ?? level, wgs = extra.worldGen?.data ?? extra.worldGen ?? null, rules = extra.gameRules?.data ?? extra.gameRules ?? null;
    const seed = d.WorldGenSettings?.seed ?? wgs?.seed ?? d.RandomSeed ?? null;
    const sp = d.spawn?.pos, spawn = sp?.length === 3 ? [num(sp[0]), num(sp[1]), num(sp[2])]
        : d.SpawnX !== undefined ? [num(d.SpawnX), num(d.SpawnY), num(d.SpawnZ)] : null;
    const pp = d.Player?.Pos, player = pp?.length === 3 ? pp.map(v => Math.floor(num(v))) : null;
    const playerDim = d.Player?.Dimension;
    const diff = d.difficulty_settings?.difficulty ?? (d.Difficulty !== undefined ? DIFFICULTY[num(d.Difficulty)] : null);
    const hardcore = num(d.difficulty_settings?.hardcore ?? d.hardcore) === 1;
    const gameRules = d.GameRules ?? rules ?? null;
    return {
        name: d.LevelName ?? null,
        seed: seed === null ? null : BigInt.asIntN(64, BigInt(seed)).toString(),
        seedWhere: d.WorldGenSettings?.seed !== undefined || d.RandomSeed !== undefined ? 'level.dat' : wgs?.seed !== undefined ? 'world_gen_settings.dat' : null,
        spawn, spawnDimension: d.spawn?.dimension ?? null,
        player: player && (playerDim === undefined || playerDim === 0 || playerDim === 'minecraft:overworld') ? player : null,
        gameMode: d.GameType !== undefined ? GAME_MODES[num(d.GameType)] ?? String(d.GameType) : null,
        hardcore, difficulty: typeof diff === 'string' ? diff[0].toUpperCase() + diff.slice(1) : null,
        version: d.Version?.Name ?? null, snapshot: num(d.Version?.Snapshot) === 1, dataVersion: num(d.DataVersion ?? d.Version?.Id) || null,
        cheats: d.allowCommands !== undefined ? num(d.allowCommands) === 1 : null,
        lastPlayed: dateOf(d.LastPlayed), time: d.Time !== undefined ? num(d.Time) : null,
        dataPacks: {enabled: [...(d.DataPacks?.Enabled ?? [])].map(String), disabled: [...(d.DataPacks?.Disabled ?? [])].map(String)},
        features: [...(d.enabled_features ?? [])].map(String),
        structures: wgs?.generate_structures !== undefined ? num(wgs.generate_structures) === 1 : d.WorldGenSettings?.generate_features !== undefined ? num(d.WorldGenSettings.generate_features) === 1 : null,
        gameRules: gameRules ? Object.entries(gameRules).map(([k, v]) => [k.replace(/^minecraft:/, ''), ruleValue(k, v)]).sort((a, b) => a[0].localeCompare(b[0])) : null,
        gameRulesWhere: d.GameRules ? 'level.dat' : rules ? 'game_rules.dat' : null,
        modded: num(d.WasModded) === 1,
    };
}

// ---- region files (.mca) --------------------------------------------------------------------------------------------------
/** The chunks a region file holds: [{cx, cz, sector offset, sectors}] (local 0..31 + the region's position from its name). */
export function regionIndex(head, rx = 0, rz = 0) {
    const out = [];
    for (let i = 0; i < 1024; i++) {
        const o = i * 4, sector = head[o] << 16 | head[o + 1] << 8 | head[o + 2], count = head[o + 3];
        if (sector >= 2 && count) out.push({cx: rx * 32 + (i & 31), cz: rz * 32 + (i >> 5), sector, count});
    }
    return out;
}
/** A chunk's stored bytes (the sectors read from its offset): {comp, body}, or null if it's empty. comp & 128: the chunk is in
 *  its own c.<x>.<z>.mcc file next to the region (body is then that file, read by the caller). */
export function chunkPayload(b) {
    if (!b || b.length < 5) return null;
    const len = (b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]) >>> 0;
    if (len < 1) return null;
    return {comp: b[4], body: b.subarray(5, Math.min(b.length, 4 + len))};
}
/** A chunk's NBT from its payload: zlib (2, the default), gzip (1), uncompressed (3) or LZ4 (4). Other kinds: {unsupported}. */
export async function chunkNBT(comp, body) {
    let raw;
    if (comp === 2) raw = await pipe(body, 'deflate');
    else if (comp === 1) raw = await pipe(body, 'gzip');
    else if (comp === 3) raw = body;
    else if (comp === 4) raw = lz4Stream(body);
    else return {unsupported: comp & 128 ? 'external' : 'unknown'};
    return parseNBT(raw);
}
async function readChunkNBT(read, c) {
    const p = chunkPayload(await read(c.sector * 4096, (c.sector + c.count) * 4096));
    if (!p) return null;
    if (p.comp & 128) return {unsupported: 'external'};
    return chunkNBT(p.comp, p.body);
}
// ---- LZ4: the game's region-file-compression=lz4 writes each chunk as a stream of blocks, each with a 21-byte header: the
// magic "LZ4Block", a token (high nibble: 1 stored, 2 compressed), the compressed and the original length (little-endian
// ints) and a checksum (not checked here); a block with an original length of 0 ends the stream. Written from the formats'
// descriptions.
const LZ4_MAGIC = [0x4c, 0x5a, 0x34, 0x42, 0x6c, 0x6f, 0x63, 0x6b];
const le32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
export function lz4Stream(src) {
    const blocks = [];
    let p = 0, total = 0;
    while (p + 21 <= src.length) {
        for (let i = 0; i < 8; i++) if (src[p + i] !== LZ4_MAGIC[i]) throw new SchematicError('A chunk\'s LZ4 data is damaged.');
        const method = src[p + 8] & 0xf0, clen = le32(src, p + 9), olen = le32(src, p + 13);
        p += 21;
        if (!olen) break;
        blocks.push({method, s: p, e: p + clen, olen}); total += olen; p += clen;
    }
    const out = new Uint8Array(total);
    let d = 0;
    for (const b of blocks) {
        if (b.method === 0x10) out.set(src.subarray(b.s, b.e), d);
        else if (lz4Block(src, b.s, b.e, out, d) - d !== b.olen) throw new SchematicError('A chunk\'s LZ4 data is damaged.');
        d += b.olen;
    }
    return out;
}
/** One LZ4 block (src[s..e)) into dst from d; returns the end of what was written. */
export function lz4Block(src, s, e, dst, d) {
    while (s < e) {
        const tok = src[s++];
        let lit = tok >> 4;
        if (lit === 15) { let b; do { b = src[s++]; lit += b; } while (b === 255 && s < e); }
        dst.set(src.subarray(s, s + lit), d); s += lit; d += lit;
        if (s >= e) break;   // the last sequence has literals only
        const off = src[s] | src[s + 1] << 8; s += 2;
        let n = tok & 15;
        if (n === 15) { let b; do { b = src[s++]; n += b; } while (b === 255 && s < e); }
        n += 4;
        if (!off || off > d) throw new SchematicError('A chunk\'s LZ4 data is damaged.');
        for (let k = 0; k < n; k++, d++) dst[d] = dst[d - off];   // (copies may overlap themselves)
    }
    return d;
}
/** One chunk's sections as [{y0, keys, idx: Uint32Array(4096) | null (one state), bio}], any format from 1.13 to 26.x.
 *  bio (1.18+): {keys, idx: Uint32Array | null, full}: the section's biomes, per 4x4x4 quart (64), or per block (4096, full). */
export function chunkSections(nbt) {
    const dv = num(nbt.DataVersion), lvl = nbt.Level ?? nbt, out = [];
    for (const s of nbt.sections ?? lvl.Sections ?? []) {
        const bs = s.block_states, pal = bs ? bs.palette : s.Palette, data = bs ? bs.data : s.BlockStates;
        if (!pal?.length) { if (s.Blocks) out.legacy = true; continue; }
        const keys = pal.map(paletteKey), bio = sectionBiomes(s.biomes);
        if (keys.length === 1 || !data) { out.push({y0: num(s.Y) * 16, keys, idx: null, bio}); continue; }
        const bits = Math.max(4, 32 - Math.clz32(keys.length - 1));
        const idx = !bs && dv < 2527 ? unpackSpanning(data, bits, 4096) : unpackPadded(data, bits, 4096);
        out.push({y0: num(s.Y) * 16, keys, idx, bio});
    }
    return out;
}
function sectionBiomes(b) {
    if (!b?.palette?.length) return null;
    const keys = b.palette.map(e => withNs(typeof e === 'string' ? e : String(e?.Name ?? e?.[''] ?? 'minecraft:plains')));
    if (keys.length === 1 || !b.data) return {keys, idx: null, full: false};
    // (no minimum width, unlike block states) 4x4x4 quarts up to 26.3; 26.4 keeps every block's
    const bits = 32 - Math.clz32(keys.length - 1), full = b.data.length * Math.floor(64 / bits) >= 4096;
    return {keys, idx: unpackPadded(b.data, bits, full ? 4096 : 64), full};
}
/** The state of a chunk as the game saved it: "full" (finished, as players see it) or how far its generation got. */
export const chunkStatus = nbt => String(nbt.Status ?? nbt.Level?.Status ?? '').replace(/^minecraft:/, '');
/** The chunks around (x, z) from region files: read(name) gives a region's reader. Returns a block volume. */
async function worldVolume({regions, center, name, level, warnings}) {
    // the region files we have and the chunks in them
    const all = [];
    for (const r of regions) {
        const head = await r.read(0, 4096);
        for (const c of regionIndex(head, r.rx, r.rz)) all.push({...c, r});
    }
    if (!all.length) fail('There are no saved chunks in this region file.');
    let cc;
    if (center) cc = [Math.floor(center[0] / 16), Math.floor(center[2] / 16)];
    else { const sx = all.reduce((s, c) => s + c.cx, 0), sz = all.reduce((s, c) => s + c.cz, 0); cc = [Math.round(sx / all.length), Math.round(sz / all.length)]; }
    const near = c => Math.max(Math.abs(c.cx - cc[0]), Math.abs(c.cz - cc[1]));
    // the WORLD_CHUNKS x WORLD_CHUNKS square nearest the centre that has chunks in it
    const h = WORLD_CHUNKS >> 1;
    let pick = all.filter(c => c.cx >= cc[0] - h && c.cx < cc[0] + h && c.cz >= cc[1] - h && c.cz < cc[1] + h);
    if (!pick.length) {   // nothing saved there: centre on the nearest chunk that is
        const n = all.reduce((a, c) => near(c) < near(a) ? c : a);
        cc = [n.cx, n.cz];
        pick = all.filter(c => c.cx >= cc[0] - h && c.cx < cc[0] + h && c.cz >= cc[1] - h && c.cz < cc[1] + h);
    }
    const cx0 = Math.min(...pick.map(c => c.cx)), cz0 = Math.min(...pick.map(c => c.cz));
    const nx = Math.max(...pick.map(c => c.cx)) - cx0 + 1, nz = Math.max(...pick.map(c => c.cz)) - cz0 + 1;
    const chunks = [];
    let lz4 = 0, legacy = 0;
    for (const c of pick) {
        const nbt = await readChunkNBT(c.r.read, c);
        if (!nbt) continue;
        if (nbt.unsupported) { lz4++; continue; }
        const status = String(nbt.Status ?? nbt.Level?.Status ?? 'full').replace('minecraft:', '');
        if (status !== 'full' && status !== 'spawn' && status !== 'postprocessed' && status !== 'fullchunk') continue;   // half-generated edge chunks
        const secs = chunkSections(nbt);
        if (secs.legacy && !secs.length) { legacy++; continue; }
        chunks.push({cx: c.cx, cz: c.cz, secs});
    }
    if (lz4) warnings.push(`${lz4} chunk${lz4 === 1 ? ' is' : 's are'} stored in a way the viewer can't read (in a file of their own) and ${lz4 === 1 ? 'is' : 'are'} left out.`);
    if (legacy && !chunks.length) fail('This world was saved before 1.13, with numeric block IDs. The viewer reads worlds from 1.13 on: open it in a newer version of the game once to update it.');
    if (!chunks.length) fail('None of the chunks near the middle of this region are finished, so there is nothing to show.');
    // the height in use: the lowest and highest section with anything but air
    const palette = new Palette();
    let yMin = Infinity, yMax = -Infinity;
    for (const ch of chunks) for (const s of ch.secs) {
        s.ids = s.keys.map(k => palette.id(k));
        if (s.ids.some(i => i)) { yMin = Math.min(yMin, s.y0); yMax = Math.max(yMax, s.y0 + 15); }
    }
    if (yMin > yMax) fail('These chunks are all air.');
    if (yMax - yMin + 1 > MAX_HEIGHT) yMin = yMax - MAX_HEIGHT + 1;
    const W = nx * 16, L = nz * 16, H = yMax - yMin + 1;
    checkSize(W, H, L, 'This part of the world');
    const blocks = new Uint16Array(W * H * L);
    for (const ch of chunks) {
        const bx = (ch.cx - cx0) * 16, bz = (ch.cz - cz0) * 16;
        for (const s of ch.secs) {
            if (s.y0 + 15 < yMin || s.y0 > yMax) continue;
            for (let i = 0; i < 4096; i++) {
                const id = s.ids[s.idx ? s.idx[i] : 0] ?? 0;
                if (!id) continue;
                const y = s.y0 + (i >> 8) - yMin;
                if (y < 0 || y >= H) continue;
                blocks[(bx + (i & 15)) + W * ((bz + ((i >> 4) & 15)) + L * y)] = id;
            }
        }
    }
    const origin = [cx0 * 16, yMin, cz0 * 16];
    const meta = [['Format', level ? 'Minecraft world' : 'Region file (.mca)'], ['Chunks', `${chunks.length} (${nx} × ${nz}) around ${center ? `${center[0]}, ${center[2]}` : 'the middle of the saved area'}`],
        ['Blocks from', `${origin[0]}, ${origin[1]}, ${origin[2]}`], ['Blocks to', `${origin[0] + W - 1}, ${origin[1] + H - 1}, ${origin[2] + L - 1}`]];
    return {kind: 'blocks', format: level ? 'World' : 'Region file', name, size: [W, H, L], palette: palette.keys, blocks, origin, meta, warnings, world: true};
}

// ---- zip ----------------------------------------------------------------------------------------------------------------
/** The entries of a zip, read from its central directory: [{name, method, csize, size, offset}] + read(entry) -> bytes. */
export async function openZip(slice, size) {
    const tailLen = Math.min(size, 65557), tail = await slice(size - tailLen, size);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { e = i; break; }
    if (e < 0) fail('This zip file is damaged (its table of contents is missing).');
    const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let count = dv.getUint16(e + 10, true), cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
    if (cdOff === 0xffffffff || count === 0xffff) {   // zip64: the end record's locator sits just before it
        const loc = e - 20;
        if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
            const z64 = Number(dv.getBigUint64(loc + 8, true)), r = await slice(z64, z64 + 56), d2 = new DataView(r.buffer, r.byteOffset, r.byteLength);
            count = Number(d2.getBigUint64(32, true)); cdSize = Number(d2.getBigUint64(40, true)); cdOff = Number(d2.getBigUint64(48, true));
        }
    }
    const cd = await slice(cdOff, cdOff + cdSize), c = new DataView(cd.buffer, cd.byteOffset, cd.byteLength), dec = new TextDecoder(), entries = [];
    for (let p = 0, k = 0; k < count && p + 46 <= cd.length; k++) {
        if (c.getUint32(p, true) !== 0x02014b50) break;
        const method = c.getUint16(p + 10, true), nl = c.getUint16(p + 28, true), xl = c.getUint16(p + 30, true), cl = c.getUint16(p + 32, true);
        let csize = c.getUint32(p + 20, true), usize = c.getUint32(p + 24, true), offset = c.getUint32(p + 42, true);
        const name = dec.decode(cd.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/');
        for (let x = p + 46 + nl, xe = x + xl; x + 4 <= xe;) {   // zip64 sizes and offset
            const id = c.getUint16(x, true), len = c.getUint16(x + 2, true);
            if (id === 1) { let q = x + 4; if (usize === 0xffffffff) { usize = Number(c.getBigUint64(q, true)); q += 8; } if (csize === 0xffffffff) { csize = Number(c.getBigUint64(q, true)); q += 8; } if (offset === 0xffffffff) offset = Number(c.getBigUint64(q, true)); }
            x += 4 + len;
        }
        if (!name.endsWith('/')) entries.push({name, method, csize, size: usize, offset});
        p += 46 + nl + xl + cl;
    }
    const read = async ent => {
        const h = await slice(ent.offset, ent.offset + 30), hv = new DataView(h.buffer, h.byteOffset, h.byteLength);
        const start = ent.offset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true), raw = await slice(start, start + ent.csize);
        if (ent.method === 0) return raw;
        if (ent.method === 8) return pipe(raw, 'deflate-raw');
        fail(`This zip uses a compression method the browser can't unpack (${ent.method}).`);
    };
    return {entries, read};
}

// ---- opening files ------------------------------------------------------------------------------------------------------
const baseName = n => n.replace(/^.*[\\/]/, '');
const stem = n => baseName(n).replace(/\.[a-z0-9]+$/i, '');
const regionPos = n => { const m = /r\.(-?\d+)\.(-?\d+)\.mca$/i.exec(n); return m ? [+m[1], +m[2]] : null; };
const isOverworldRegion = n => /(^|\/)region\/r\.-?\d+\.-?\d+\.mca$/i.test(n) && !/(^|\/)DIM-?1\//i.test(n) && !/dimensions\/(?!minecraft\/overworld\/)/i.test(n);

/** A world from a set of files (a zip's entries or a folder's files): [{name (path), size, bytes(), slice(a, b)}]. */
async function openWorld(files, label) {
    const warnings = [];
    const levelF = files.filter(f => /(^|\/)level\.dat$/i.test(f.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    const root = levelF ? levelF.name.slice(0, -'level.dat'.length) : null;
    const inRoot = f => root === null || f.name.startsWith(root);
    let level = null;
    if (levelF) {
        const find = rel => files.find(f => f.name === root + rel);
        const nbt = await readNBT(await levelF.bytes());
        const wg = find('data/minecraft/world_gen_settings.dat'), gr = find('data/minecraft/game_rules.dat');
        level = levelInfo(nbt, {worldGen: await tryNBT(wg), gameRules: await tryNBT(gr)});
    }
    const regionFiles = files.filter(f => inRoot(f) && isOverworldRegion(f.name) && f.size >= 8192);
    if (!regionFiles.length) {
        if (level) return {kind: 'level', format: 'World', name: level.name ?? label, level, warnings: ['This world has no saved overworld chunks to show.']};
        fail('There\'s no level.dat or region file in here. Open a world\'s folder, a zipped world, a level.dat or a region (.mca) file.');
    }
    const center = level?.player ?? level?.spawn ?? null;
    // the region with the centre, else the biggest
    let regionsUsed = regionFiles;
    if (center) {
        const rx = Math.floor(center[0] / 512), rz = Math.floor(center[2] / 512);
        const near = regionFiles.filter(f => { const p = regionPos(f.name); return p && Math.abs(p[0] - rx) <= 1 && Math.abs(p[1] - rz) <= 1; });
        regionsUsed = near.length ? near : [regionFiles.reduce((a, f) => f.size > a.size ? f : a)];
    } else regionsUsed = [regionFiles.reduce((a, f) => f.size > a.size ? f : a)];
    const regions = regionsUsed.map(f => { const [rx, rz] = regionPos(f.name) ?? [0, 0]; return {rx, rz, read: f.slice}; });
    const vol = await worldVolume({regions, center: center && regionsUsed.some(f => { const p = regionPos(f.name); return p && p[0] === Math.floor(center[0] / 512) && p[1] === Math.floor(center[2] / 512); }) ? center : null,
        name: level?.name ?? label, level, warnings});
    if (level) { vol.level = level; vol.meta.unshift(['World', level.name]); }
    return vol;
}

/** Open what the visitor picked or dropped. files: [{name, size, bytes(), slice(a, b)}] (paths in name for a folder). */
export async function openFiles(files) {
    if (!files.length) fail('No file was given.');
    // a folder, or several files at once: a world (level.dat with its data/*.dat, region files)
    if (files.length > 1) {
        const lvl = files.find(f => /(^|\/)level\.dat$/i.test(f.name));
        if (lvl || files.some(f => /\.mca$/i.test(f.name))) {
            const hasRegion = files.some(f => isOverworldRegion(f.name) || /\.mca$/i.test(f.name));
            if (lvl && !hasRegion) return levelOnly(files, lvl);
            if (!files.some(f => isOverworldRegion(f.name))) {   // loose .mca files: treat them as the overworld's
                files = files.map(f => /\.mca$/i.test(f.name) ? {...f, name: 'region/' + baseName(f.name)} : f);
            }
            return openWorld(files, stem(lvl?.name.replace(/\/?level\.dat$/i, '') || files[0].name) || 'World');
        }
        files = [files[0]];
    }
    const f = files[0], name = baseName(f.name), ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
    if (ext === 'mca' || ext === 'mcr') {
        if (ext === 'mcr') fail('.mcr region files are from before 1.2 (2012). The viewer reads worlds from 1.13 on.');
        if (f.size < 8192) fail('This region file is empty: it has no chunks saved in it.');
        const [rx, rz] = regionPos(name) ?? [0, 0];
        return worldVolume({regions: [{rx, rz, read: f.slice}], center: null, name: stem(name), level: null, warnings: []});
    }
    const head = await f.slice(0, 4);
    if (isZip(head)) {
        const zip = await openZip(f.slice, f.size);
        const entries = zip.entries.map(e => ({name: e.name, size: e.size, bytes: () => zip.read(e), slice: memo(e, zip)}));
        // a zip of one schematic: open that
        const schem = entries.filter(e => /\.(schem|schematic|litematic|nbt)$/i.test(e.name));
        if (!entries.some(e => /(^|\/)level\.dat$/i.test(e.name) || /\.mca$/i.test(e.name)) && schem.length) {
            const one = schem[0];
            return openOne(one.name, await one.bytes());
        }
        return openWorld(entries, stem(name));
    }
    if (f.size > MAX_FILE) fail(`This file is ${(f.size / 1e6).toFixed(0)} MB. The viewer opens files up to ${MAX_FILE / 1048576} MB.`);
    return openOne(name, await f.bytes());
}
/** A side file's NBT, or null when it's missing or unreadable (the facts it holds are then shown as unknown). */
const tryNBT = async f => { if (!f) return null; try { return await readNBT(await f.bytes()); } catch { return null; } };
// a zip entry read once and kept, then sliced (region files are read in pieces)
function memo(e, zip) { let p = null; return async (a, b) => (await (p ??= zip.read(e))).subarray(a, b); }
async function levelOnly(files, lvl) {
    const root = lvl.name.slice(0, -'level.dat'.length), find = rel => files.find(f => f.name === root + rel || baseName(f.name) === baseName(rel));
    const wg = find('data/minecraft/world_gen_settings.dat'), gr = find('data/minecraft/game_rules.dat');
    const level = levelInfo(await readNBT(await lvl.bytes()), {worldGen: await tryNBT(wg), gameRules: await tryNBT(gr)});
    return {kind: 'level', format: 'level.dat', name: level.name ?? 'World', level, warnings: []};
}

/** One file's bytes, by its name and content. */
export async function openOne(name, bytes) {
    const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
    if (!bytes.length) fail('This file is empty.');
    if (ext === 'json' || bytes[0] === 0x7b) fail('This is a text (JSON) file, not a schematic. The viewer opens .schem, .litematic, .nbt, level.dat and .mca files.');
    const root = await readNBT(bytes), title = stem(name);
    if (root.Regions && (root.Metadata || root.MinecraftDataVersion !== undefined)) return litematic(root, title);
    if (root.Schematic || (root.Palette && root.BlockData) || (root.Version !== undefined && root.Width !== undefined && root.Blocks && !(root.Blocks instanceof Uint8Array))) return sponge(root, title);
    if (root.Blocks instanceof Uint8Array && root.Width !== undefined)
        fail('This is an old MCEdit .schematic file, with numeric block IDs from before 1.13. The viewer doesn\'t read those: open it in WorldEdit or Amulet on a newer version and save it as a .schem.');
    if (root.blocks && (root.palette || root.palettes) && root.size) return structure(root, title);
    if (root.Data && (root.Data.LevelName !== undefined || root.Data.Version || root.Data.DataVersion !== undefined)) {
        return {kind: 'level', format: 'level.dat', name: root.Data.LevelName ?? title, level: levelInfo(root), warnings: []};
    }
    if (root.data?.seed !== undefined && root.data?.dimensions) return {kind: 'level', format: 'world_gen_settings.dat', name: title, level: levelInfo({}, {worldGen: root}), warnings: []};
    if (root.Width !== undefined && root.Height !== undefined) return sponge(root, title);
    fail('This NBT file isn\'t a schematic, structure, Litematica file or level.dat the viewer knows.');
}

// ---- materials ----------------------------------------------------------------------------------------------------------
// states that are one item but two blocks: only one half counts
const SECOND_HALF = [[/_door$|^minecraft:(tall_grass|large_fern|sunflower|lilac|rose_bush|peony|pitcher_plant|tall_seagrass|small_dripleaf)$/, /(^|,|\[)half=upper(,|\])/],
    [/_bed$/, /(^|,|\[)part=head(,|\])/]];
const NOT_ITEMS = /^minecraft:(piston_head|moving_piston|bubble_column|fire|soul_fire|nether_portal|end_portal|end_gateway|frosted_ice)$/;
/** Count every block (by its name, all states together). → [{name, count, blocks}] by count, largest first. count: as items
 *  (a door's two halves, a bed's two parts count once; a double slab twice); blocks: the block spaces it fills. */
export function materials(vol) {
    const per = new Float64Array(vol.palette.length);
    const b = vol.blocks;
    for (let i = 0; i < b.length; i++) per[b[i]]++;
    const byName = new Map();
    vol.palette.forEach((key, i) => {
        if (!i || !per[i]) return;
        const name = nameOf(key);
        let e = byName.get(name);
        if (!e) byName.set(name, e = {name, count: 0, blocks: 0});
        e.blocks += per[i];
        if (NOT_ITEMS.test(name)) return;
        if (SECOND_HALF.some(([n, p]) => n.test(name) && p.test(key))) return;
        e.count += per[i] * (/_slab$/.test(name) && /type=double/.test(key) ? 2 : 1);
    });
    return [...byName.values()].sort((a, b) => b.count - a.count || b.blocks - a.blocks || a.name.localeCompare(b.name));
}
/** "minecraft:oak_stairs" -> "Oak stairs" */
export const displayName = name => { const s = nameOf(name).replace(/^minecraft:/, '').replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
/** "3 stacks + 12" (64 a stack) */
export function stacksText(n, size = 64) {
    const s = Math.floor(n / size), r = n % size;
    if (!s) return '';
    return `${s} stack${s === 1 ? '' : 's'}${r ? ` + ${r}` : ''}`;
}
/** The materials list as CSV. */
export function materialsCSV(list) {
    const q = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    return ['Block,ID,Count,Stacks of 64,Block spaces', ...list.map(m => [displayName(m.name), m.name, m.count, (m.count / 64).toFixed(2), m.blocks].map(q).join(','))].join('\r\n') + '\r\n';
}
