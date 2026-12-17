// save.js — read a Minecraft: Java Edition save in the browser (and in Node, for the tests): the seed, version, world type,
// world spawn and every player's position. Only a handful of small files are read; nothing is uploaded or kept.
//
//   import {readSave, filesFromList, filesFromZip} from '/demo/save.js';
//   const save = await readSave(filesFromList(input.files));   // <input webkitdirectory>; or await filesFromZip(file)
//   save → {name, seed, version, dataVersion, worldType, biome, typeFrom, spawn: {x, y, z, dim}, players: [{uuid, name, x, y, z,
//           dim, host}], dataPacks, packs: [{name, zip: file} | {name, files: [file]}] (its own, load order), modded, warnings}
//
// Where a save keeps them (26.1 moved most of level.dat out into data/minecraft/*.dat; behaviour read from the game, written
// here from scratch):
//   level.dat                               Data.Version.Name, Data.spawn {pos [x, y, z], dimension} (older: SpawnX/Y/Z),
//                                           Data.singleplayer_uuid (26.1+: the singleplayer player's file in players/data/);
//                                           before 26.1 also Data.WorldGenSettings (seed, dimensions) and Data.Player
//   data/minecraft/world_gen_settings.dat   26.1+: data.seed and data.dimensions (the overworld's generator: its noise
//                                           settings, "minecraft:large_biomes" / "minecraft:amplified", or a fixed biome source)
//   players/data/<uuid>.dat                 26.1+ (before: playerdata/<uuid>.dat): Pos [x, y, z] (doubles), Dimension
//   datapacks/*/data/minecraft/dimension/overworld.json   a data pack's own overworld (e.g. a single biome)
//   usercache.json                          a server's names for UUIDs (next to the world folder): [{name, uuid}]
import {readNBT, openZip} from './schematic.js';

export class SaveError extends Error {}
const fail = msg => { throw new SaveError(msg); };
const num = v => typeof v === 'bigint' ? Number(v) : Number(v ?? 0);
/** At most this many player files are read (a big server's folder can hold thousands). */
export const MAX_PLAYERS = 200;
// folders inside a world (or a server's folder) that hold chunks, stats or logs: never needed, so their files are passed over
const SKIP_DIRS = new Set(['region', 'entities', 'poi', 'DIM-1', 'DIM1', 'dimensions', 'advancements', 'stats', 'logs', 'libraries', 'versions', 'crash-reports']);

/** The dimension of a saved id: 'overworld' | 'nether' | 'end' | the id itself (a data pack's). Old saves use 0 / -1 / 1. */
export function dimOf(v) {
    if (v === undefined || v === null) return 'overworld';
    if (typeof v === 'number') return v === -1 ? 'nether' : v === 1 ? 'end' : 'overworld';
    const s = String(v);
    return s === 'minecraft:overworld' ? 'overworld' : s === 'minecraft:the_nether' ? 'nether' : s === 'minecraft:the_end' ? 'end' : s;
}
/** A UUID from the game's four ints (UUIDUtil), as text with dashes. */
export function uuidOf(ints) {
    if (!ints || ints.length !== 4) return null;
    const hex = Array.from(ints, v => (v >>> 0).toString(16).padStart(8, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
/** A superflat world's stored settings (NBT or JSON: booleans may be bytes) as plain flat_level_generator_preset settings. */
function flatOf(s) {
    const id = v => String(v ?? '').replace(/^(?!minecraft:)(?=.)/, 'minecraft:');
    const out = {layers: [].concat(s.layers ?? []).map(l => ({block: id(l.block), height: Math.max(0, Number(l.height) | 0)})).filter(l => l.block && l.height),
        biome: id(s.biome ?? 'plains'), features: Number(s.features) === 1 || s.features === true, lakes: Number(s.lakes) === 1 || s.lakes === true};
    if (s.structure_overrides !== undefined) out.structure_overrides = [].concat(s.structure_overrides).map(String).filter(v => !v.startsWith('#')).map(id);
    return out;
}
/** The overworld generator's world type: {worldType: 'normal' | 'large_biomes' | 'amplified' | 'single_biome' | 'flat' | 'other', biome, flat}. */
export function worldTypeOf(gen) {
    if (!gen) return null;
    const settings = String(gen.settings ?? '');
    // superflat: its settings as the game stores them (layers bottom up, biome, structure_overrides, features, lakes)
    if (String(gen.type ?? '') === 'minecraft:flat') return {worldType: 'flat', flat: flatOf(gen.settings ?? {})};
    if (gen.type && String(gen.type) !== 'minecraft:noise') return {worldType: 'other', detail: String(gen.type)};   // debug
    if (gen.biome_source?.type === 'minecraft:fixed') return {worldType: 'single_biome', biome: String(gen.biome_source.biome ?? 'minecraft:plains')};
    if (gen.biome_source?.type && gen.biome_source.type !== 'minecraft:multi_noise') return {worldType: 'other', detail: String(gen.biome_source.type)};
    if (gen.biome_source?.preset && gen.biome_source.preset !== 'minecraft:overworld') return {worldType: 'other', detail: String(gen.biome_source.preset)};
    if (settings === 'minecraft:overworld' || settings === '') return {worldType: 'normal'};
    if (settings === 'minecraft:large_biomes' || settings === 'minecraft:amplified') return {worldType: settings.slice(10)};
    return {worldType: 'other', detail: typeof gen.settings === 'string' ? settings : 'custom noise settings'};
}

// ---- the files of a save: [{name: path with '/', size, bytes() → Promise<Uint8Array>}] -------------------------------------
/** The files of <input type=file webkitdirectory> (or several picked files). */
export function filesFromList(list) {
    // a world folder can hold thousands of region files: only the paths are looked at, and only the wanted files are read
    // region files are kept as handles only (out.regions): save-blocks.js reads their headers and chunks when the view needs them
    const out = [];
    out.regions = [];
    for (const f of list) {
        const name = (f.webkitRelativePath || f.name).replace(/\\/g, '/'), r = regionFileOf(name);
        if (r) { out.regions.push({...r, name, size: f.size, slice: async (a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer())}); continue; }
        if ((!PACK_FILE.test(name) && name.split('/').slice(1, -1).some(d => SKIP_DIRS.has(d))) || !wanted(name)) continue;   // (not the picked folder's own name; a pack's own folders may be named anything)
        out.push({name, size: f.size, bytes: async () => new Uint8Array(await f.arrayBuffer())});
    }
    return out;
}
// a region file (r.<x>.<z>.mca) or a chunk stored on its own (c.<x>.<z>.mcc): 26.1+ keeps each dimension's under
// dimensions/minecraft/<dimension>/region, older worlds the Overworld's in region and the others' in DIM-1 / DIM1
const REGION = /^(.*?)(?:(DIM-1|DIM1)\/|dimensions\/minecraft\/(overworld|the_nether|the_end)\/)?region\/(r|c)\.(-?\d+)\.(-?\d+)\.(mca|mcc)$/;
const DIM_DIRS = {'DIM-1': 'nether', DIM1: 'end', overworld: 'overworld', the_nether: 'nether', the_end: 'end'};
/** {root: the world folder's path with '/', dim, kind: 'r' | 'c', x, z} for a region or chunk file's path, else null. */
export function regionFileOf(path) {
    const m = REGION.exec(path);
    if (!m || (m[4] === 'r') !== (m[7] === 'mca')) return null;
    return {root: m[1], dim: DIM_DIRS[m[2] ?? m[3]] ?? 'overworld', kind: m[4], x: Number(m[5]), z: Number(m[6])};
}
/** A zipped world (read from its table of contents; only the entries needed are unpacked). blob: a File or Blob. */
export async function filesFromZip(blob) {
    const slice = async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer());
    const head = await slice(0, 4);
    if (!(head[0] === 0x50 && head[1] === 0x4b)) fail('This file isn\'t a .zip. Pick a world\'s folder, or a zip of one.');
    const zip = await openZip(slice, blob.size);
    const out = zip.entries.filter(e => wanted(e.name)).map(e => ({name: e.name, size: e.size, bytes: () => zip.read(e)}));
    // a zipped region file is unpacked whole the first time the view needs a chunk in it (a compressed entry can't be read in part)
    out.regions = [];
    for (const e of zip.entries) { const r = regionFileOf(e.name); if (r) out.regions.push({...r, name: e.name, size: e.size, whole: () => zip.read(e)}); }
    return out;
}
// a world's data packs (datapacks/<pack>/… or datapacks/<pack>.zip): the files world generation reads, and each pack.mcmeta
const PACK_FILE = /(^|\/)datapacks\/([^/]+\.zip|[^/]+\/(pack\.mcmeta|([^/]+\/)?data\/[^/]+\/(worldgen|tags|dimension|dimension_type|structure)\/.+))$/i;
/** Whether a path is one of the files a save's facts are in. */
function wanted(path) {
    const p = path.replace(/\\/g, '/');
    return /(^|\/)level\.dat$/.test(p) || /(^|\/)usercache\.json$/.test(p) || /(^|\/)data\/minecraft\/world_gen_settings\.dat$/.test(p)
        || /(^|\/)(players\/data|playerdata)\/[0-9a-f-]{36}\.dat$/i.test(p) || PACK_FILE.test(p);
}

// ---- reading ------------------------------------------------------------------------------------------------------------------
const tryNBT = async f => { if (!f) return null; try { return await readNBT(await f.bytes()); } catch { return null; } };
const posOf = p => p && p.length === 3 ? p.map(v => num(v)) : null;

/** Read a save from its files (see filesFromList / filesFromZip). Throws SaveError for the visitor. */
export async function readSave(files) {
    // the world is the folder with the shallowest level.dat (a server's folder holds world/level.dat)
    const levelF = files.filter(f => /(^|\/)level\.dat$/.test(f.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    if (!levelF) fail('There\'s no level.dat in here. Pick the world\'s own folder (inside .minecraft/saves), a server\'s world folder, or a zip of one.');
    const root = levelF.name.slice(0, -'level.dat'.length), at = rel => files.find(f => f.name === root + rel);
    const level = await readNBT(await levelF.bytes()).catch(() => fail('This level.dat couldn\'t be read: it may be damaged.'));
    const D = level.Data ?? fail('This level.dat has no world data in it.');
    const warnings = [];

    // seed and world type: 26.1+ in world_gen_settings.dat, before that in level.dat
    const wgs = (await tryNBT(at('data/minecraft/world_gen_settings.dat')))?.data ?? null;
    const settings = wgs ?? D.WorldGenSettings ?? null;
    const rawSeed = settings?.seed ?? D.RandomSeed;
    if (rawSeed === undefined) fail('This save doesn\'t say its seed (no world_gen_settings.dat, and none in level.dat).');
    const seed = BigInt.asIntN(64, BigInt(rawSeed)).toString();
    let type = worldTypeOf(settings?.dimensions?.['minecraft:overworld']?.generator) ?? {worldType: 'normal'}, typeFrom = settings ? (wgs ? 'world_gen_settings.dat' : 'level.dat') : null;
    // a data pack's own overworld (how a Single Biome world can be made on a server) wins, as it does in the game
    const packDims = files.filter(f => f.name.startsWith(root + 'datapacks/') && /\/data\/minecraft\/dimension\/overworld\.json$/.test(f.name));
    for (const f of packDims) {
        try { const t = worldTypeOf(JSON.parse(new TextDecoder().decode(await f.bytes())).generator); if (t) { type = t; typeFrom = 'data pack'; } } catch { /* not JSON: ignored */ }
    }
    const dataPacks = [...(D.DataPacks?.Enabled ?? [])].map(String).filter(p => p !== 'vanilla' && !p.startsWith('minecraft:') && !/^(fabric|bundle|trade_rebalance|minecart_improvements|redstone_experiments)$/.test(p));
    // its own packs (datapacks/<name> or <name>.zip), in the game's load order: those level.dat enables, then any it lists
    // nowhere (the game enables a new one on top when it next loads the world); a pack it disables stays off
    const packDir = root + 'datapacks/', inDir = new Set(files.filter(f => f.name.startsWith(packDir)).map(f => f.name.slice(packDir.length).split('/')[0]));
    const listed = new Set([...(D.DataPacks?.Enabled ?? []), ...(D.DataPacks?.Disabled ?? [])].map(String));
    const packNames = [...[...(D.DataPacks?.Enabled ?? [])].map(String).filter(p => p.startsWith('file/')).map(p => p.slice(5)),
        ...[...inDir].sort().filter(n => !listed.has('file/' + n))];
    const packs = packNames.filter(n => inDir.has(n)).map(n => /\.zip$/i.test(n)
        ? {name: n.replace(/\.zip$/i, ''), zip: files.find(f => f.name === packDir + n)}
        : {name: n, files: files.filter(f => f.name.startsWith(packDir + n + '/'))});
    const missing = packNames.filter(n => !inDir.has(n));
    if (missing.length) warnings.push(`This world enables data pack${missing.length === 1 ? '' : 's'} that ${missing.length === 1 ? 'isn\'t' : 'aren\'t'} in its datapacks folder (${missing.join(', ')}), so the map can't use ${missing.length === 1 ? 'it' : 'them'}.`);
    else if (dataPacks.length && !packs.length) warnings.push('This world uses data packs. The map shows the game\'s own world generation, which they may change.');
    if (type.worldType === 'other') warnings.push(`This world's generator (${type.detail}) isn't one the Explorer makes, so the map shows a default world for its seed.`);

    const sp = D.spawn?.pos, spawnPos = sp?.length === 3 ? [num(sp[0]), num(sp[1]), num(sp[2])] : D.SpawnX !== undefined ? [num(D.SpawnX), num(D.SpawnY), num(D.SpawnZ)] : null;
    const spawn = spawnPos ? {x: spawnPos[0], y: spawnPos[1], z: spawnPos[2], dim: dimOf(D.spawn?.dimension)} : null;

    // players: the singleplayer player (26.1+: named by singleplayer_uuid; before: Data.Player) and everyone in the player folder
    const players = new Map(), host = uuidOf(D.singleplayer_uuid);
    const add = (uuid, tag, isHost) => {
        const p = posOf(tag?.Pos);
        if (!p || players.has(uuid)) return;
        players.set(uuid, {uuid, name: null, x: p[0], y: p[1], z: p[2], dim: dimOf(tag.Dimension), host: isHost});
    };
    if (D.Player) add(uuidOf(D.Player.UUID) ?? 'singleplayer', D.Player, true);
    const playerFiles = files.filter(f => f.name.startsWith(root) && /(^|\/)(players\/data|playerdata)\/[0-9a-f-]{36}\.dat$/i.test(f.name.slice(root.length)));
    // newest layout first (a world upgraded to 26.1 may keep an old copy), the host first
    playerFiles.sort((a, b) => Number(/playerdata\//.test(a.name)) - Number(/playerdata\//.test(b.name)) || Number(!a.name.includes(host ?? '!')) - Number(!b.name.includes(host ?? '!')));
    if (playerFiles.length > MAX_PLAYERS) warnings.push(`This world has ${playerFiles.length} players; the first ${MAX_PLAYERS} are shown.`);
    for (const f of playerFiles.slice(0, MAX_PLAYERS)) {
        const uuid = /([0-9a-f-]{36})\.dat$/i.exec(f.name)[1].toLowerCase();
        add(uuid, await tryNBT(f), uuid === host);
    }
    // names: a server's usercache.json (the nearest one to the world folder)
    const cache = files.filter(f => /(^|\/)usercache\.json$/.test(f.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    if (cache) {
        try {
            const list = JSON.parse(new TextDecoder().decode(await cache.bytes()));
            for (const e of Array.isArray(list) ? list : []) { const p = players.get(String(e?.uuid ?? '').toLowerCase()); if (p && typeof e.name === 'string') p.name = e.name.slice(0, 32); }
        } catch { /* unreadable: UUIDs stand in */ }
    }
    const list = [...players.values()].sort((a, b) => Number(b.host) - Number(a.host) || (a.name ?? a.uuid).localeCompare(b.name ?? b.uuid));
    return {
        name: typeof D.LevelName === 'string' ? D.LevelName : null, root,
        seed, version: D.Version?.Name ? String(D.Version.Name) : null, snapshot: num(D.Version?.Snapshot) === 1, dataVersion: num(D.DataVersion ?? D.Version?.Id) || null,
        worldType: type.worldType, biome: type.biome ?? null, flat: type.flat ?? null, typeFrom, spawn, players: list, dataPacks: dataPacks.length > 0, packs, modded: num(D.WasModded) === 1, warnings,
    };
}
