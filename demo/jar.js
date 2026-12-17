// jar.js — read the files we need out of the game's client jar: straight from Mojang's CDN with
// HTTP Range requests (only the bytes we need), or from the visitor's own copy of the jar.
// Nothing of Mojang's is shipped with this project; the browser fetches it from Mojang (or reads
// the visitor's file) and keeps the extracted files in IndexedDB for the next visit.

import {ENTITY_TEXTURE_RE} from './entities.js';
import {inflateRawSync} from './inflate.js';
import ICON_INDEX from './icon-index.js';
import JAR_INDEX from './jar-index.js';

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const DB = 'voxel-demo-gamefiles', STORE = 'files', CACHE_VERSION = 6;

/** The parts of the jar the demo reads. Everything else (sounds, code, languages…) is never downloaded. */
export const WANTED = [
    /^assets\/minecraft\/textures\/block\/[^/]+\.png(\.mcmeta)?$/,
    /^assets\/minecraft\/textures\/colormap\/(grass|foliage|dry_foliage)\.png$/,
    // older versions' block textures (legacy-assets.js): 1.6–1.12, 1.5, and before that one atlas and the colour maps
    /^assets\/minecraft\/textures\/blocks\/[^/]+\.png(\.mcmeta)?$/, /^textures\/blocks\/[^/]+\.png$/, /^terrain\.png$/, /^misc\/(grass|foliage)color\.png$/,
    // older versions' block textures (legacy-assets.js): 1.6–1.12, 1.5, and the single atlas and colour maps before that
    /^assets\/minecraft\/textures\/blocks\/[^/]+\.png(\.mcmeta)?$/, /^textures\/blocks\/[^/]+\.png$/, /^terrain\.png$/, /^misc\/(grass|foliage)color\.png$/,
    /^assets\/minecraft\/textures\/environment\/clouds\.png$/,   // the sky's cloud layer (main.js)
    ENTITY_TEXTURE_RE,   // block entities drawn by Java code in the game (chests, banners, skulls…)
    /^assets\/minecraft\/blockstates\/[^/]+\.json$/,
    /^assets\/minecraft\/models\/block\/[^/]+\.json$/,
    // every structure template: structure pieces (demo/vanilla/structures) and template features (fossils, wells…) of the exact world
    /^data\/minecraft\/structure\/.+\.nbt$/,
    /^data\/minecraft\/worldgen\/(template_pool|processor_list)\/.+\.json$/,
    // the exact 26.x world generator (demo/vanilla): noise settings, density functions, noises, biomes, material rules,
    // carvers — and the feature / structure definitions and tags the later stages read
    /^data\/minecraft\/worldgen\/[^/]+\/.+\.json$/,
    /^data\/minecraft\/tags\/(block|fluid|worldgen\/[^/]+)\/.+\.json$/,
    // the interface (ui.js / gui-assets.js) dresses itself in the game's own GUI: widget sprites with their nine-slice
    // .mcmeta, the hotbar and XP bar, slots, tooltips, menu backgrounds, a few item icons, and the bitmap font
    /^assets\/minecraft\/textures\/gui\/sprites\/(widget|tooltip|popup)\/[^/]+\.png(\.mcmeta)?$/,
    /^assets\/minecraft\/textures\/gui\/sprites\/hud\/(hotbar|hotbar_selection|experience_bar_background|experience_bar_progress)\.png$/,
    /^assets\/minecraft\/textures\/gui\/sprites\/container\/slot(_highlight_back|_highlight_front)?\.png(\.mcmeta)?$/,
    /^assets\/minecraft\/textures\/gui\/(menu_background|menu_list_background|inworld_menu_background|header_separator|footer_separator|tab_header_background)\.png$/,
    /^assets\/minecraft\/textures\/gui\/container\/generic_54\.png$/,
    new RegExp('^assets/minecraft/textures/item/(' + ['map', 'filled_map', 'spyglass', 'elytra', 'feather', 'compass_16', 'recovery_compass_16', 'name_tag', 'painting', 'chest_minecart',
        'comparator', 'writable_book', 'written_book', 'knowledge_book', 'book', 'bell', 'crossbow_standby', 'brush', 'flint_and_steel', 'snowball', 'oak_boat', 'heart_of_the_sea',
        'bone', 'cauldron', 'totem_of_undying', 'ender_eye', 'echo_shard', 'emerald', 'clock_00', 'bundle', 'sniffer_egg', 'trial_key', 'campfire', 'nautilus_shell', 'prismarine_shard'].join('|') + ')\\.png$'),
    // the site's game icons (game-icons.js; the tools menu, the landing page's cards): kept with the rest, so other pages find them
    new RegExp('^assets/minecraft/textures/(' + Object.keys(ICON_INDEX.entries).join('|') + ')\\.png$'),
    /^assets\/minecraft\/textures\/map\/decorations\/[a-z_]+\.png$/,   // the explorer-map markers: villages, mansions, monuments…
    /^assets\/minecraft\/font\/(default|include\/default|include\/space)\.json$/,
    /^assets\/minecraft\/textures\/font\/(ascii|accented|nonlatin_european)\.png$/,
];

/** A fingerprint of WANTED (jar-index.js was made for one: its table-of-contents ranges list exactly these files). */
export function wantedFingerprint() {
    let h = 0x811c9dc5;
    for (const ch of WANTED.map(r => r.source).join('|')) h =Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return h;
}

// ---- IndexedDB -------------------------------------------------------------------------------
let dbp = null;
function db() {   // opened once per page
    return dbp ??= new Promise((res, rej) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); };
    });
}
async function cacheGet(key) {
    try { const d = await db(); return await new Promise(res => { const r = d.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => res(r.result ?? null); r.onerror = () => res(null); }); }
    catch { return null; }
}
async function cachePut(key, value) {
    try { const d = await db(); await new Promise(res => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(value, key); t.oncomplete = t.onerror = res; }); }
    catch { /* storage full or blocked: works, just slower next time */ }
}
async function cacheDelete(key) {
    try { const d = await db(); await new Promise(res => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(key); t.oncomplete = t.onerror = res; }); }
    catch { /* nothing to free */ }
}
export async function cachedVersions() {
    try { const d = await db(); return await new Promise(res => { const r = d.transaction(STORE).objectStore(STORE).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); }); }
    catch { return []; }
}

// ---- zip reading ----------------------------------------------------------------------------
async function inflateRaw(bytes) {
    const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
}

/** One deflated entry: small ones (most of them: JSON, models) inline, which is several times faster than a stream each. */
async function inflateEntry(data, size) {
    if (size < 256 * 1024) try { const out = inflateRawSync(data, size); if (out.length === size) return out.byteLength === out.buffer.byteLength ? out : out.slice(); } catch { /* the stream decides */ }
    return inflateRaw(data);
}

/** A jar entry's name in today's layout: before 1.21 the data folders were plural (data/minecraft/structures/,
 *  tags/blocks/, tags/fluids/). Read under their 1.21 names, so every later step finds them where it looks. */
const modernName = n => (n.startsWith('data/minecraft/')
    ? n.replace(/^data\/minecraft\/structures\//, 'data/minecraft/structure/').replace(/^data\/minecraft\/tags\/(block|fluid)s\//, 'data/minecraft/tags/$1/') : n);

/** Find the central directory (the zip's table of contents, at the end of the file) and list it. */
async function listZip(readRange, size, sha1 = null) {
    // a jar jar-index.js knows (its URL names these exact bytes): only the runs of directory records that list WANTED files,
    // ~1 MB in parallel ranges instead of the whole ~3.7 MB directory after a read of its end; anything unexpected: as before
    const hint = sha1 && JAR_INDEX.wanted === wantedFingerprint() ? JAR_INDEX.jars[sha1] : null;
    if (hint && hint.size === size) {
        try {
            const dec = new TextDecoder(), parts = await Promise.all(hint.runs.map(([o, n]) => readRange(o, o + n)));
            const out = [];
            parts.forEach((cd, k) => {
                if (cd.length !== hint.runs[k][1]) throw new Error('short read');
                const cv = new DataView(cd.buffer, cd.byteOffset);
                let p = 0;
                while (p < cd.length) {
                    if (p + 46 > cd.length || cv.getUint32(p, true) !== 0x02014b50) throw new Error('not a directory record');
                    const nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true);
                    out.push({name: modernName(dec.decode(cd.subarray(p + 46, p + 46 + nl))), method: cv.getUint16(p + 10, true), csize: cv.getUint32(p + 20, true),
                        size: cv.getUint32(p + 24, true), off: cv.getUint32(p + 42, true)});
                    p += 46 + nl + xl + cl;
                }
                if (p !== cd.length) throw new Error('record past the run');
            });
            return {entries: out, cdBytes: hint.runs.reduce((s, r) => s + r[1], 0), indexed: true};
        } catch (e) { console.warn('jar index: reading the whole table of contents', e?.message ?? e); }
    }
    const tailLen = Math.min(size, 65557), tail = await readRange(size - tailLen, size), dv = new DataView(tail.buffer, tail.byteOffset);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Not a zip/jar file');
    let cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
    if (cdOff === 0xffffffff && e >= 20 && dv.getUint32(e - 20, true) === 0x07064b50) {    // zip64
        const z64 = Number(dv.getBigUint64(e - 20 + 8, true)), rec = await readRange(z64, z64 + 56), rv = new DataView(rec.buffer, rec.byteOffset);
        cdSize = Number(rv.getBigUint64(40, true)); cdOff = Number(rv.getBigUint64(48, true));
    }
    const cd = await readRange(cdOff, cdOff + cdSize), cv = new DataView(cd.buffer, cd.byteOffset), dec = new TextDecoder(), out = [];
    for (let p = 0; p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50;) {
        const nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true);
        out.push({name: modernName(dec.decode(cd.subarray(p + 46, p + 46 + nl))), method: cv.getUint16(p + 10, true), csize: cv.getUint32(p + 20, true),
            size: cv.getUint32(p + 24, true), off: cv.getUint32(p + 42, true)});
        p += 46 + nl + xl + cl;
    }
    return {entries: out, cdBytes: cdSize};
}

/** Read many entries with as few requests as possible: entries close together in the file are
 *  fetched as one range (the textures, models and structures each sit in contiguous runs). */
async function readEntries(readRange, entries, onProgress) {
    entries = [...entries].sort((a, b) => a.off - b.off);
    const groups = [];
    for (const e of entries) {
        const end = e.off + 30 + e.name.length + 256 + e.csize;   // local header + name + slack for its extra field
        const g = groups[groups.length - 1];
        if (g && e.off - g.end < 48 * 1024 && end - g.start < 4 * 1024 * 1024) { g.items.push(e); g.end = Math.max(g.end, end); }
        else groups.push({start: e.off, end, items: [e]});
    }
    const files = new Map(), total = groups.reduce((s, g) => s + g.end - g.start, 0);
    let loaded = 0, next = 0;
    const one = async g => {
        const buf = await readRange(g.start, g.end), dv = new DataView(buf.buffer, buf.byteOffset);
        loaded += buf.length; onProgress?.(loaded, total);
        let slice = performance.now();
        for (const e of g.items) {
            // the inline inflates are synchronous: a breather every ~10 ms keeps the page (the map being drawn) responsive
            if (performance.now() - slice > 10) { await new Promise(r => setTimeout(r, 0)); slice = performance.now(); }
            const at = e.off - g.start;
            if (dv.getUint32(at, true) !== 0x04034b50) throw new Error('Bad local header for ' + e.name);
            const start = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true);
            let data = buf.subarray(start, start + e.csize);
            if (data.length < e.csize) data = (await readRange(e.off, e.off + start - at + e.csize)).subarray(start - at);
            files.set(e.name, e.method === 8 ? await inflateEntry(data, e.size) : data.slice());
        }
    };
    const workers = Array.from({length: 6}, async () => { while (next < groups.length) await one(groups[next++]); });
    await Promise.all(workers);
    return {files, requests: groups.length, bytes: total};
}

/** Every file of a zip (a File or Blob: a data pack, say) whose name passes match, as Map name → bytes. */
export async function readZip(blob, match = () => true, onProgress) {
    const readRange = async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer());
    const {entries} = await listZip(readRange, blob.size);
    return (await readEntries(readRange, entries.filter(e => !e.name.endsWith('/') && match(e.name)), onProgress)).files;
}

/** The files the 2D map needs (the world generator's data): read first, handed to onEarly before the rest arrives. */
export const EARLY = /^(data\/minecraft\/(worldgen|tags)\/|assets\/minecraft\/textures\/(map\/decorations|item)\/)/;   // + the map's structure icons (a few KB)
/** Structure templates: read right after EARLY (onEarly is called again with them), for the map's structure icons and boxes. */
export const STRUCTURES = /^data\/minecraft\/structure\//;
/** The structure templates a structure's start needs (its position and biome check; not its pieces): every jigsaw
 *  structure's start pool, and the small template-based structures (ruined portals, shipwrecks, igloos, ocean ruins, fossils,
 *  end cities, wells). files: the EARLY files (worldgen JSON). → {has(jar path)}. */
const START_DIRS = /^data\/minecraft\/structure\/(ruined_portal|shipwreck|igloo|underwater_ruin|nether_fossils|fossil|end_city|desert_well)\//;
export function startTemplateNames(files) {
    const dec = new TextDecoder(), json = n => { try { return JSON.parse(dec.decode(files.get(n))); } catch { return null; } };
    const id = (l, kind, ext) => { const [ns, p] = l.includes(':') ? l.split(':') : ['minecraft', l]; return `data/${ns}/${kind}/${p}.${ext}`; };
    const out = new Set();
    const walk = e => { if (!e || typeof e !== 'object') return; if (typeof e.location === 'string') out.add(id(e.location, 'structure', 'nbt')); for (const x of e.elements ?? []) walk(x); };
    for (const n of files.keys()) {
        if (!/^data\/minecraft\/worldgen\/structure\/[^/]+\.json$/.test(n)) continue;
        const st = json(n);
        if (st?.type !== 'minecraft:jigsaw' || typeof st.start_pool !== 'string') continue;
        for (const e of json(id(st.start_pool, 'worldgen/template_pool', 'json'))?.elements ?? []) walk(e.element);
    }
    return {has: n => out.has(n) || START_DIRS.test(n), size: out.size};
}
/** Load the demo's game files. source: {file} (the visitor's own jar) or {} (Mojang's latest release).
 *  Returns {files: Map(name -> Uint8Array), version, source, stats, key} (key: where IndexedDB keeps them).
 *  onEarly(files, version, key, stage): the world generator's data (EARLY, stage 'worldgen') as soon as it is read, before
 *  the rest; then again with the templates structure starts need added ('starts'), and with every structure template ('structures'). */
/** A Mojang file read with HTTP Range requests: (a, b) → bytes a..b-1.
 *  cache:'no-store': Chrome's HTTP cache mishandles repeated range reads of one URL. Only a Range header of the form
 *  bytes=a-b is sent, which needs no CORS preflight (a suffix range, bytes=-n, would). */
const rangeReader = url => async (a, b) => {
    const r = await fetch(url, {headers: {Range: `bytes=${a}-${b - 1}`}, cache: 'no-store'});
    if (r.status !== 206) throw new Error(`Mojang range read failed (HTTP ${r.status})`);
    return new Uint8Array(await r.arrayBuffer());
};
/** Mojang's URL of a client jar, by its SHA-1 (content-addressed: the URL names exactly these bytes). */
const mark = n => { try { performance.mark('sc:' + n); } catch { /* no User Timing */ } };   // load timings (load-timing.mjs)
const jarUrl = sha1 => `https://piston-data.mojang.com/v1/objects/${sha1}/client.jar`;
/** The client jar the latest release most likely is: the one icon-index.js was made from (`npm run icons` reads the latest
 *  release; a stale guess cost a first visit ~4.4 MB of another jar, read alongside the real one). Only a guess, checked
 *  against Mojang's own version file before anything read with it is used. */
export const LIKELY_RELEASE = {sha1: ICON_INDEX.sha1, size: ICON_INDEX.size};
/** A first visit, before anything is known: Mojang's manifest is asked for, and meanwhile the jar the latest release most
 *  likely is gets read: its table of contents and world generator data. Only bytes: loadGameFiles uses them if, and only if,
 *  Mojang's version file names that very jar (same URL, hash and size); else they're dropped. Saves the manifest's and
 *  version file's round trips (the manifest server is slow to answer) on the way to the first map. loadGameFiles works the
 *  same without it. */
let pre = null;
export function prefetchRelease({sha1, size} = LIKELY_RELEASE) {
    if (pre) return;
    const url = jarUrl(sha1);
    pre = {sha1, size, url, manifest: fetch(MANIFEST, {cache: 'no-store'}).then(r => r.json())};
    pre.toc = listZip(rangeReader(url), size, sha1);
    pre.early = pre.toc.then(({entries}) => readEntries(rangeReader(url), entries.filter(e => EARLY.test(e.name) && WANTED.some(re => re.test(e.name)))));
    for (const k of ['manifest', 'toc', 'early']) pre[k].catch(() => {});
}
/** index.html calls this first thing: prefetchRelease() on a first visit (this site has stored nothing in this browser) to a
 *  plain link, so Mojang is asked while the page's code is still loading. */
export function prefetchFirstVisit() {
    try {
        const h = new URLSearchParams(location.hash.slice(1));
        if (['version', 'data', 'procedural', 'approx'].some(k => h.has(k)) || globalThis.claude?.use) return;
        if (Object.keys(localStorage).some(k => k.startsWith('seedx-') || k.startsWith('voxel-demo-'))) return;
        prefetchRelease();
    } catch { /* storage blocked: the page asks Mojang itself */ }
}
export async function loadGameFiles({file = null, onProgress = () => {}, wantVersion = 'release', onEarly = null} = {}) {
    let readRange, size, key, version, tocP = null, spec = null, jarSha1 = null;
    if (file) {
        size = file.size; version = file.name.replace(/\.jar$/i, ''); key = `file:${file.name}:${file.size}:v${CACHE_VERSION}`;
        readRange = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
    } else {
        onProgress('Asking Mojang for the latest release…');
        const p = pre; pre = null;   // a prefetch serves one load
        const manifest = await (p?.manifest.catch(() => null) ?? null) ?? await (await fetch(MANIFEST, {cache: 'no-store'})).json();
        version = wantVersion === 'snapshot' ? manifest.latest.snapshot : wantVersion === 'release' ? manifest.latest.release : String(wantVersion);
        const entry = findVersion(manifest, version);
        if (!entry) throw new Error(`Mojang lists no version ${version}`);
        version = entry.id;
        mark('manifest');
        const client = (await (await fetch(entry.url, {cache: 'no-store'})).json()).downloads.client;
        mark('versionjson');
        size = client.size; key = `mojang:${client.sha1}:v${CACHE_VERSION}`;
        readRange = rangeReader(client.url); jarSha1 = client.sha1;
        if (p && client.url === p.url && client.sha1 === p.sha1 && client.size === p.size && await p.toc.then(() => true, () => false)) { spec = p; tocP = p.toc; }
    }
    const t0 = performance.now();
    // the table of contents is read while the cache is looked at (a few round trips sooner; this is only called without a full cache)
    tocP ??= listZip(readRange, size, jarSha1); tocP.catch(() => {});
    let cached = await cacheGet(key);
    if (!cached) {   // saved by an older version of this page (another CACHE_VERSION): top it up rather than start over
        const olds = Array.from({length: CACHE_VERSION - 1}, (_, i) => key.replace(/:v\d+$/, ':v' + (CACHE_VERSION - 1 - i)));
        const got = await Promise.all(olds.map(cacheGet)), i = got.findIndex(Boolean);
        if (i >= 0) { cached = got[i]; cacheDelete(olds[i]); }
    }
    if (cached && isComplete(cached.files)) { onProgress(`Read ${version} from this browser's cache`); return {files: cached.files, version, source: 'cache', stats: cached.stats, key}; }
    onProgress(`Reading the ${version} jar's table of contents…`);
    const {entries, cdBytes} = await tocP;
    mark('toc');
    // a cache from an older version of this page: fetch only what it lacks
    const want = entries.filter(e => WANTED.some(re => re.test(e.name)) && !cached?.files.has(e.name));
    if (cached) {
        const {files} = await readEntries(readRange, want, (l, t) => onProgress(`Adding ${want.length} files to the cached ${version} data… ${(l / 1e6).toFixed(1)} / ${(t / 1e6).toFixed(1)} MB`));
        for (const [n, b] of files) cached.files.set(n, b);
        cachePut(key, cached);
        return {files: cached.files, version, source: 'cache', stats: cached.stats, key};
    }
    // the world generator's data first (~0.4 MB, one run of the jar), alone on the line: the 2D map starts drawing while the
    // rest (models, textures, structure templates) downloads
    // then the structure templates in two runs: first the few that structure starts need (jigsaw start pools, the small
    // template structures: ~0.5 MB), so the map's structure icons can start; then the rest (~4 MB, the pieces) before the textures
    const isEarly = e => EARLY.test(e.name), isStruct = e => STRUCTURES.test(e.name);
    const early = want.filter(isEarly), structs = want.filter(isStruct), rest = want.filter(e => !isEarly(e) && !isStruct(e));
    onProgress(`Reading the world generator's data from the ${version} jar…`);
    // the prefetched world generator data: the same entries (nothing cached, the same jar)
    const r1 = spec ? await spec.early.catch(() => readEntries(readRange, early)) : await readEntries(readRange, early);
    mark('early');
    if (onEarly) try { onEarly(r1.files, version, key, 'worldgen'); } catch (e) { console.warn('early game data', e); }
    const firstNames = startTemplateNames(r1.files), first = structs.filter(e => firstNames.has(e.name)), later = structs.filter(e => !firstNames.has(e.name));
    const r1a = await readEntries(readRange, first);
    const soFar = new Map([...r1.files, ...r1a.files]);
    mark('starts');
    if (onEarly) try { onEarly(soFar, version, key, 'starts'); } catch (e) { console.warn('early game data', e); }
    const r1b = await readEntries(readRange, later);
    for (const [n, b] of r1b.files) soFar.set(n, b);
    if (onEarly) try { onEarly(soFar, version, key, 'structures'); } catch (e) { console.warn('early game data', e); }
    const r2 = await readEntries(readRange, rest, (l, t) => onProgress(`Reading ${want.length} files from the ${version} jar… ${(l / 1e6).toFixed(1)} / ${(t / 1e6).toFixed(1)} MB`));
    const files = new Map([...soFar, ...r2.files]), requests = r1.requests + r1a.requests + r1b.requests + r2.requests, bytes = r1.bytes + r1a.bytes + r1b.bytes + r2.bytes;
    const stats = {jarBytes: size, readBytes: bytes + cdBytes + 65557, requests: requests + 2, files: files.size, ms: Math.round(performance.now() - t0)};
    cachePut(key, {files, stats});
    return {files, version, source: file ? 'file' : 'mojang', stats, key};
}
const COMPLETE_MARKS = ['assets/minecraft/textures/entity/chest/normal.png', 'assets/minecraft/textures/environment/clouds.png', 'data/minecraft/worldgen/noise_settings/overworld.json', 'data/minecraft/tags/worldgen/biome/is_overworld.json',
    'data/minecraft/structure/ancient_city/city_center/city_center_1.nbt', 'assets/minecraft/font/include/default.json',
    'assets/minecraft/textures/map/decorations/plains_village.png', 'assets/minecraft/textures/item/campfire.png'];   // the map's structure icons
/** Whether cached game files include everything this version of the page reads (older caches lack the entity textures,
 *  the worldgen data of the exact generator, or the GUI sprites and font). */
export function isComplete(files) { return COMPLETE_MARKS.every(m => files?.has(m)); }
/** Whether the files hold what the exact (vanilla 26.x) world generator needs. */
/** Whether the files hold a world generator's data: 26.3 and later (final_density in its own file), or 1.19 – 26.2 (the noise
 *  router inside the noise settings; configured features). exact.js unsupportedWorldgen says which of them are generated exactly. */
export function hasWorldgen(files) {
    return !!files?.has('data/minecraft/worldgen/noise_settings/overworld.json') && (!!files?.has('data/minecraft/worldgen/density_function/overworld/final_density.json')
        || !!files?.has('data/minecraft/worldgen/configured_feature/ore_iron.json'));
}

/** Game files saved by an earlier visit (no network at all). */
export async function loadCachedFiles(key) { const c = await cacheGet(key); return c ? {files: c.files, stats: c.stats} : null; }

// ---- a game-data bundle attached to the page (the artifact's asset store) ----------------------
// The files the demo extracts (~5 MB raw, ~1.4 MB gzipped), packed as one JSON text asset:
// {format, version, gzipBase64}, where the gzip holds a 4-byte header length, a JSON list of
// [name, length] pairs, then the files back to back.
const pipeBytes = (bytes, t) => new Response(new Blob([bytes]).stream().pipeThrough(t)).arrayBuffer().then(b => new Uint8Array(b));
export async function packBundle(files, meta = {}) {
    const names = [...files.keys()].filter(n => WANTED.some(re => re.test(n)));
    const header = new TextEncoder().encode(JSON.stringify(names.map(n => [n, files.get(n).length])));
    const total = 4 + header.length + names.reduce((s, n) => s + files.get(n).length, 0), buf = new Uint8Array(total);
    new DataView(buf.buffer).setUint32(0, header.length); buf.set(header, 4);
    let at = 4 + header.length; for (const n of names) { buf.set(files.get(n), at); at += files.get(n).length; }
    const gz = await pipeBytes(buf, new CompressionStream('gzip'));
    let b64 = ''; for (let i = 0; i < gz.length; i += 0x8000) b64 += String.fromCharCode.apply(null, gz.subarray(i, i + 0x8000));
    return new Blob([JSON.stringify({format: 'voxel-demo-gamedata', v: 1, version: String(meta.version ?? ''), files: names.length, gzipBase64: btoa(b64)})], {type: 'application/json'});
}
/** Load a bundle by its asset id (served at /_blob/<id>); cached in IndexedDB like a jar. */
export async function loadBundle(id, onProgress = () => {}) {
    if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('Not an asset id');
    const key = `bundle:${id}:v${CACHE_VERSION}`, cached = await cacheGet(key);
    if (cached) return {files: cached.files, version: cached.version, source: 'cache'};
    onProgress('Downloading the game data attached to this page…');
    const r = await fetch('/_blob/' + id);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (j?.format !== 'voxel-demo-gamedata' || typeof j.gzipBase64 !== 'string') throw new Error('That asset is not a game-data bundle');
    const bin = atob(j.gzipBase64), gz = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) gz[i] = bin.charCodeAt(i);
    const buf = await pipeBytes(gz, new DecompressionStream('gzip')), hl = new DataView(buf.buffer).getUint32(0);
    const list = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + hl))), files = new Map();
    let at = 4 + hl;
    for (const [name, len] of list) { if (typeof name === 'string' && WANTED.some(re => re.test(name))) files.set(name, buf.slice(at, at + len)); at += len; }
    const version = String(j.version ?? '').slice(0, 40);
    cachePut(key, {files, version});
    return {files, version, source: 'bundle'};
}

// ---- a few files from a version's jar (the site's tool pages) ------------------------------------
/** Read only the files whose names pass `match` (a RegExp) from a version's client jar, with the same Range reads as above,
 *  and keep them in IndexedDB under their own key (`tag` names the set: 'pick:<tag>:<sha1>', never read by the Explorer).
 *  version: 'release', 'snapshot' or a version id. → {files: Map(name -> Uint8Array), version, source: 'cache' | 'mojang'}.
 *  Used by the enchant-order tool (the enchantment definitions and their tags), which needs ~100 KB, not the Explorer's set. */
/** A version in Mojang's list. Saves (and links) can name a release with a trailing ".0" ("26.3.0") that the list calls "26.3". */
function findVersion(manifest, id) {
    return manifest.versions.find(v => v.id === id) ?? (/^\d+\.\d+\.0$/.test(id) ? manifest.versions.find(v => v.id === id.slice(0, -2)) : undefined);
}
export async function readJarFiles({version = 'release', match, tag, onProgress = () => {}} = {}) {
    if (!(match instanceof RegExp) || !/^[a-z0-9_-]+$/.test(tag ?? '')) throw new Error('readJarFiles: match (RegExp) and tag ([a-z0-9_-]) needed');
    onProgress('Asking Mojang for the version list…');
    const manifest = await (await fetch(MANIFEST, {cache: 'no-store'})).json();
    const id = version === 'snapshot' ? manifest.latest.snapshot : version === 'release' ? manifest.latest.release : String(version);
    const entry = findVersion(manifest, id);
    if (!entry) throw new Error(`Mojang lists no version ${id}`);
    const client = (await (await fetch(entry.url, {cache: 'no-store'})).json()).downloads?.client;
    if (!client) throw new Error(`Mojang has no client jar for ${id}`);
    const key = `pick:${tag}:${client.sha1}:v${CACHE_VERSION}`, cached = await cacheGet(key);
    if (cached?.files) return {files: cached.files, version: id, source: 'cache'};
    onProgress(`Reading the ${id} jar's table of contents…`);
    const read = rangeReader(client.url), {entries} = await listZip(read, client.size);
    const want = entries.filter(e => match.test(e.name) && !e.name.endsWith('/'));
    const {files} = await readEntries(read, want, (l, t) => onProgress(`Reading ${want.length} files from the ${id} jar… ${(l / 1e3).toFixed(0)} / ${(t / 1e3).toFixed(0)} KB`));
    cachePut(key, {files});
    return {files, version: id, source: 'mojang'};
}
