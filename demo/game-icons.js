// game-icons.js — the game's own item and block textures as icons across the site (the landing page's cards, the tools menu,
// tool pages), read in the visitor's browser and never shipped: no image of Mojang's is in the repo, the build, the Worker or
// the service worker's cache. Each <img data-icon="…" data-item="…"> first shows the project's own drawn icon (data-icon,
// gui-assets.js drawnIcon) and swaps to the game texture (data-item, e.g. "item/spyglass") when it arrives, in the same fixed box.
//
// The fastest source available, in order:
//   1. this browser's icon cache (IndexedDB "seedcraft-game-icons": a few KB, the icons ready to show), filled whenever icons
//      are read from anywhere below, and by the Explorer whenever it loads game data (rememberIcons);
//   2. the Explorer's game-data cache (IndexedDB "voxel-demo-gamefiles", jar.js), when the visitor has opened the Explorer but
//      the icon cache is empty (a visit before this file existed): one read of the whole record, once;
//   3. Mojang, with HTTP Range requests for just those textures' bytes. demo/icon-index.js (tools/icon-index.mjs: offsets and
//      sizes only) says where each sits in the latest release's jar, so no table of contents is read; the bytes are fetched
//      while Mojang's version manifest is checked, and used only if the manifest still names that jar. Otherwise (a new release,
//      or a texture the index lacks) the jar's table of contents is read first, as jar.js does;
//   4. otherwise the drawn icons stay.
// Mojang's files never pass through the service worker (other origin) and are never cached by HTTP (cache: 'no-store').
//
//   loadGameIcons(paths, onSome?) → Promise<{path: objectURL}>  paintGameIcons(root?) → Promise<{path: objectURL}>
//   gameIconUrl(path), gameIconMissing(path)  (synchronous: this page has it / the jar has no such texture)
//   rememberIcons(files)  (the Explorer: a Map of jar paths → bytes)
//   loadGameFiles(paths) → Promise<Map(full jar path → bytes)>  (other files, e.g. the font's JSON: INDEX.files, same sources)
// window fires 'game-icons' ({detail: {icons, source, ms}}) each time icons are painted.
import INDEX from './icon-index.js';
import {inflateRawSync} from './inflate.js';

const T = 'assets/minecraft/textures/';
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const ICON_DB = 'seedcraft-game-icons', ICON_STORE = 'icons';
const GAME_DB = 'voxel-demo-gamefiles', GAME_STORE = 'files';   // jar.js's cache (read only here)
/** At most this many range requests at once: nearby textures are merged (smallest gaps first) until there are this few. A
 *  browser opens at most 6 HTTP/1.1 connections to a host, and a new connection costs a TLS handshake: a few KB more beats
 *  queueing behind another request (the item textures sit within ~0.25 MB of each other). */
const MAX_REQUESTS = (() => { try { return Number(new URLSearchParams(location.search).get('gi-req')) || 4; } catch { return 4; } })();   // ?gi-req=n: testing

const urls = new Map();      // texture path → object URL, for this page
const pending = new Map();   // texture path → Promise<url | null>
const mark = n => { try { performance.mark('sc:icons-' + n); } catch { /* no User Timing */ } };

// testing: ?gi=mismatch pretends the index names another jar (the table-of-contents path); ?gi=nocache skips both caches;
// ?gi=off keeps the drawn icons
const TEST = (() => { try { return new URLSearchParams(location.search).get('gi') ?? ''; } catch { return ''; } })();

// ---- IndexedDB ------------------------------------------------------------------------------------------------------------
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
let iconDbP = null;
const iconDb = () => iconDbP ??= new Promise((res, rej) => {
    const r = indexedDB.open(ICON_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ICON_STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}).catch(() => null);
async function cachedIcons(paths) {
    const d = await iconDb(); if (!d) return new Map();
    const s = d.transaction(ICON_STORE).objectStore(ICON_STORE), out = new Map();
    await Promise.all(paths.map(p => req(s.get(p)).then(v => { if (v?.blob) out.set(p, v.blob); }, () => {})));
    return out;
}
async function storeIcons(blobs, from) {
    const d = await iconDb(); if (!d || !blobs.size) return;
    try {
        const t = d.transaction(ICON_STORE, 'readwrite'), s = t.objectStore(ICON_STORE);
        for (const [p, blob] of blobs) s.put({blob, from}, p);
        await new Promise(res => { t.oncomplete = t.onerror = t.onabort = res; });
    } catch { /* storage full or blocked: the next visit asks Mojang again */ }
}
/** The Explorer's cached game files, if any (without creating its database when there is none). */
async function explorerFiles() {
    try {
        if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === GAME_DB)) return null;
        const d = await new Promise((res, rej) => { const r = indexedDB.open(GAME_DB, 1); r.onupgradeneeded = () => { r.transaction.abort(); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        try {
            const s = d.transaction(GAME_STORE).objectStore(GAME_STORE), keys = await req(s.getAllKeys());
            const key = keys.find(k => String(k).startsWith(`mojang:${INDEX.sha1}:`)) ?? keys.find(k => String(k).startsWith('mojang:')) ?? keys[0];
            return key == null ? null : (await req(s.get(key)))?.files ?? null;
        } finally { d.close(); }
    } catch { return null; }
}

// ---- PNG → the icon -------------------------------------------------------------------------------------------------------
const png = bytes => new Blob([bytes], {type: 'image/png'});
/** Most textures are the icon as they are. Two kinds are cut: animated ones (a vertical strip of square frames: the first
 *  frame) and player skins under entity/player/ (the face, with the hat layer on top, 8x8). */
async function toIcon(path, bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 24 || dv.getUint32(0) !== 0x89504e47) return null;
    const w = dv.getUint32(16), h = dv.getUint32(20), skin = path.startsWith('entity/player/');
    if (!skin && h <= w) return png(bytes);
    const bmp = await createImageBitmap(png(bytes));
    const size = skin ? 8 : w, c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(size, size) : Object.assign(document.createElement('canvas'), {width: size, height: size});
    const x = c.getContext('2d');
    if (skin) { x.drawImage(bmp, 8, 8, 8, 8, 0, 0, 8, 8); x.drawImage(bmp, 40, 8, 8, 8, 0, 0, 8, 8); }
    else x.drawImage(bmp, 0, 0, w, w, 0, 0, w, w);
    bmp.close?.();
    return c.convertToBlob ? c.convertToBlob({type: 'image/png'}) : new Promise(res => c.toBlob(res, 'image/png'));
}
async function iconsFrom(getBytes, paths) {
    const out = new Map();
    await Promise.all(paths.map(async p => { const b = getBytes(p); if (b) { const blob = await toIcon(p, b).catch(() => null); if (blob) out.set(p, blob); } }));
    return out;
}

// ---- Mojang ---------------------------------------------------------------------------------------------------------------
/** A range read gives up after this long, so one stalled request can't keep every icon waiting on it for the whole visit
 *  (the caller asks again for what's missing). */
const RANGE_TIMEOUT = 15000;
const range = (url, a, b) => fetch(url, {headers: {Range: `bytes=${a}-${b - 1}`}, cache: 'no-store', signal: AbortSignal.timeout?.(RANGE_TIMEOUT)}).then(async r => {
    if (r.status !== 206) throw new Error(`Mojang range read failed (HTTP ${r.status})`);
    return new Uint8Array(await r.arrayBuffer());
});
/** Mojang's version manifest, once per page (the landing page's "Latest" line shares its request: globalThis.__scManifest).
 *  A failed read isn't kept: the next call asks again (one dropped request used to leave icons blank for the rest of the visit). */
let manifestP = null;
const manifest = () => manifestP ??= Promise.resolve(globalThis.__scManifest ?? fetch(MANIFEST, {cache: 'no-cache'}).then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(m => m ?? Promise.reject(new Error('No manifest')))
    .catch(e => { manifestP = null; globalThis.__scManifest = null; throw e; });
/** The latest release's client jar: {sha1, size, url}. Index-named when the manifest's release entry is the very version file
 *  the index was made from (content-addressed by its SHA-1, so it names the same jar): one request, not two. */
async function latestJar() {
    const m = await manifest(), id = m?.latest?.release, v = m?.versions?.find(x => x.id === id);
    if (!v) throw new Error('No release in the manifest');
    if (v.url === INDEX.versionUrl && TEST !== 'mismatch') return {sha1: INDEX.sha1, size: INDEX.size, url: INDEX.url};
    const c = (await (await fetch(v.url, {cache: 'no-cache'})).json()).downloads.client;
    return TEST === 'mismatch' ? {...c, sha1: c.sha1 + '-forced-mismatch'} : c;
}
/** Read entries [{path, off, hdr (null: unknown), csize, size, method}] with as few requests as the gaps allow. → Map(path → bytes)
 *  onGroup(files) as each request lands. A request that fails leaves its entries out (the caller can ask again for them); it
 *  throws only when every request fails. */
async function readEntries(url, entries, onGroup) {
    entries = [...entries].sort((a, b) => a.off - b.off);
    let groups = entries.map(e => ({start: e.off, end: e.off + (e.hdr ?? 30 + 256 + e.path.length) + e.csize, items: [e]}));
    while (groups.length > MAX_REQUESTS) {   // merge the two neighbours with the smallest gap
        let best = 0;
        for (let i = 1; i < groups.length - 1; i++) if (groups[i + 1].start - groups[i].end < groups[best + 1].start - groups[best].end) best = i;
        const a = groups[best], b = groups[best + 1];
        groups.splice(best, 2, {start: a.start, end: Math.max(a.end, b.end), items: [...a.items, ...b.items]});
    }
    const out = new Map();
    let failed = 0, error = null;
    await Promise.all(groups.map(async g => {
        try {
            const buf = await range(url, g.start, g.end), dv = new DataView(buf.buffer, buf.byteOffset), mine = new Map();
            for (const e of g.items) {
                const at = e.off - g.start;
                if (dv.getUint32(at, true) !== 0x04034b50) throw new Error('Bad local header for ' + e.path);
                const start = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true), data = buf.subarray(start, start + e.csize);
                if (data.length < e.csize) continue;
                mine.set(e.path, e.method === 8 ? inflateRawSync(data, e.size) : data.slice());
            }
            for (const [p, b] of mine) out.set(p, b);
            if (onGroup && mine.size) await onGroup(mine);
        } catch (e) { failed++; error ??= e; }
    }));
    if (failed && failed === groups.length) throw error;
    if (failed) console.warn(`game icons: ${failed} of ${groups.length} Mojang reads failed`, error);
    return {files: out, requests: groups.length, bytes: groups.reduce((s, g) => s + g.end - g.start, 0)};
}
/** A jar's table of contents (the end-of-central-directory record, then the directory itself: ~3.5 MB for 26.x). */
async function listJar({url, size}) {
    const tailLen = Math.min(size, 65557), tail = await range(url, size - tailLen, size), dv = new DataView(tail.buffer, tail.byteOffset);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Not a jar');
    let cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
    if (cdOff === 0xffffffff && e >= 20 && dv.getUint32(e - 20, true) === 0x07064b50) {   // zip64
        const z = Number(dv.getBigUint64(e - 20 + 8, true)), rec = await range(url, z, z + 56), rv = new DataView(rec.buffer, rec.byteOffset);
        cdSize = Number(rv.getBigUint64(40, true)); cdOff = Number(rv.getBigUint64(48, true));
    }
    const cd = await range(url, cdOff, cdOff + cdSize), cv = new DataView(cd.buffer, cd.byteOffset), dec = new TextDecoder(), out = new Map();
    for (let p = 0; p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50;) {
        const nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true), name = dec.decode(cd.subarray(p + 46, p + 46 + nl));
        out.set(name, {off: cv.getUint32(p + 42, true), csize: cv.getUint32(p + 20, true), size: cv.getUint32(p + 24, true), method: cv.getUint16(p + 10, true), hdr: null});
        p += 46 + nl + xl + cl;
    }
    return out;   // full jar path → entry
}
let tocP = null;   // one table of contents per page
/** Show the index's textures as soon as they arrive, while Mojang's manifest is still being checked (on a first visit its
 *  connection is often the slowest step). Safe: the jar's URL is content-addressed, so they are that jar's genuine textures;
 *  if the manifest then names a newer release, they're replaced from it, and only checked icons are kept in the cache.
 *  false: nothing shows until the check is done. */
const SHOW_BEFORE_CHECK = true;
/** Textures the current jar doesn't have (from its table of contents): asking again for them would never help. */
const absent = new Set();
/** onEarly(blobs): the index's textures before the manifest is checked; onGroup(blobs): checked textures as each read lands. */
async function fromMojang(paths, onEarly, onGroup) {
    const indexed = paths.filter(p => INDEX.entries[p]);
    // the index's bytes, fetched while the manifest is checked (the jar's URL names its content, so they're right for that jar)
    const spec = indexed.length ? readEntries(INDEX.url, indexed.map(p => { const [off, hdr, csize, size, method] = INDEX.entries[p]; return {path: p, off, hdr, csize, size, method}; })) : null;
    spec?.catch(() => {});
    let checked = null;
    if (SHOW_BEFORE_CHECK && spec && onEarly) spec.then(async r => { if (checked === null) { const b = await iconsFrom(p => r.files.get(p), indexed); if (checked !== 'other') onEarly(b); } }).catch(() => {});
    const jar = await latestJar();
    checked = jar.sha1 === INDEX.sha1 ? 'same' : 'other';
    let files = new Map(), how = 'index';
    if (jar.sha1 === INDEX.sha1 && spec) files = await spec.then(r => r.files, () => new Map());   // (failed reads: from the jar below)
    const rest = paths.filter(p => !files.has(p));
    if (rest.length) {   // a newer release than the index, or textures it doesn't list (or reads that failed): the jar's table of contents first
        how = files.size ? 'index+toc' : 'toc';
        try {
            const toc = await (tocP ??= listJar(jar).catch(e => { tocP = null; throw e; }));
            for (const p of rest) if (!toc.has(T + p + '.png')) absent.add(p);
            const got = await readEntries(jar.url, rest.filter(p => toc.has(T + p + '.png')).map(p => ({path: p, ...toc.get(T + p + '.png')})),
                onGroup && (async g => onGroup(await iconsFrom(p => g.get(p), [...g.keys()]))));
            for (const [p, b] of got.files) files.set(p, b);
        } catch (e) { if (!files.size) throw e; console.warn('game icons: Mojang', e); }   // keep what the index gave
    }
    return {blobs: await iconsFrom(p => files.get(p), paths), how, sha1: jar.sha1};
}

// ---- the public part ------------------------------------------------------------------------------------------------------
function publish(blobs, replace = false) {
    for (const [p, blob] of blobs) {
        if (urls.has(p)) { if (!replace) continue; URL.revokeObjectURL(urls.get(p)); }
        urls.set(p, URL.createObjectURL(blob));
    }
}
/** Paint every <img data-item> on the page with what this page has, and say so. */
function paintPage(info) {
    const imgs = [...document.querySelectorAll('img[data-item]')], icons = result(imgs.map(i => i.dataset.item));
    paint(imgs, icons);
    dispatchEvent(new CustomEvent('game-icons', {detail: {icons, ...info}}));
}
const result = paths => Object.fromEntries(paths.filter(p => urls.has(p)).map(p => [p, urls.get(p)]));

/** The game's textures for `paths` ('item/spyglass', 'block/…', 'entity/player/wide/steve'), as object URLs; those it can't get
 *  are left out (show the drawn icon). Resolves with {path: url}. onSome({path: url}) hands over icons as they arrive (from the
 *  caches, then each read from Mojang), for a long list that shouldn't wait for its slowest part; those URLs stay valid. */
export async function loadGameIcons(paths, onSome) {
    paths = [...new Set(paths)].filter(p => typeof p === 'string' && /^[a-z0-9_/]+$/.test(p));
    if (TEST === 'off' || !paths.length) return result(paths);
    const want = paths.filter(p => !urls.has(p) && !pending.has(p));
    if (want.length) {
        const some = list => { if (!onSome) return; const r = result(list); if (Object.keys(r).length) try { onSome(r); } catch { /* the caller's */ } };
        const job = (async () => {
            const t0 = performance.now();
            mark('start');
            let source = 'cache', left = want;
            if (TEST !== 'nocache' && TEST !== 'mismatch') {
                publish(await cachedIcons(left));
                left = left.filter(p => !urls.has(p));
                if (left.length) {   // the Explorer's game data, from before the icon cache existed
                    const files = await explorerFiles();
                    if (files) {
                        const all = [...new Set([...left, ...Object.keys(INDEX.entries)])], blobs = await iconsFrom(p => files.get(T + p + '.png'), all);
                        storeIcons(blobs, 'explorer'); publish(blobs); source = 'explorer-cache';
                        left = left.filter(p => !urls.has(p));
                    }
                }
                if (left.length < want.length) some(want);
            }
            if (left.length && typeof fetch === 'function') {
                const streamed = new Set();   // checked textures already handed over: kept as they are (their URLs are in use)
                try {
                    const {blobs, how, sha1} = await fromMojang(left, b => { publish(b); mark('shown'); paintPage({source: 'mojang-index-unchecked', ms: Math.round(performance.now() - t0)}); },
                        b => { publish(b, true); for (const p of b.keys()) streamed.add(p); some([...b.keys()]); });
                    storeIcons(blobs, sha1); publish(new Map([...blobs].filter(([p]) => !streamed.has(p))), how !== 'index'); source = 'mojang-' + how;
                } catch (e) { console.warn('game icons: Mojang', e); source = 'drawn'; }
            }
            mark('done');
            return {source, ms: Math.round(performance.now() - t0)};
        })();
        const done = job.catch(() => ({source: 'drawn', ms: 0})).then(info => { lastInfo = info; for (const p of want) pending.delete(p); });
        for (const p of want) pending.set(p, done);
    }
    await Promise.all(paths.map(p => pending.get(p)).filter(Boolean));
    return result(paths);
}
let lastInfo = {source: 'memory', ms: 0};

/** Swap every <img data-item> under `root` to its game texture once it's here (the drawn icon stays otherwise). */
export async function paintGameIcons(root = document) {
    const imgs = () => [...root.querySelectorAll('img[data-item]')];
    const icons = await loadGameIcons(imgs().map(i => i.dataset.item));
    await paint(imgs(), icons);
    dispatchEvent(new CustomEvent('game-icons', {detail: {icons, ...lastInfo}}));
    return icons;
}
/** Resolves once every <img> shows its game icon. */
function paint(imgs, icons) {
    const swaps = [];
    for (const img of imgs) {
        const u = icons[img.dataset.item];
        if (!u || img.getAttribute('src') === u) continue;
        img.dataset.game = '';
        // over a picture already there (drawn, or last time's copy still loading): once the new one has decoded, so the
        // <img> never shows blank in between
        if (!img.getAttribute('src')) { img.src = u; continue; }
        const next = new Image(), swap = () => { if (img.dataset.item && icons[img.dataset.item] === u) img.src = u; };
        next.src = u; swaps.push(next.decode().then(swap, swap));
    }
    return Promise.all(swaps);
}
/** The game texture's URL if this page already has it (synchronous; null otherwise). */
export const gameIconUrl = path => urls.get(path) ?? null;
/** True when the latest release's jar is known not to have this texture (asking again won't find it). */
export const gameIconMissing = path => absent.has(path);

/** The Explorer, whenever it has game files (a Map of jar paths → bytes): the site's icons from them, painted now and kept in
 *  the icon cache for every other page. */
export async function rememberIcons(files) {
    if (!files?.get || TEST === 'off') return;
    const inDoc = [...document.querySelectorAll('img[data-item]')].map(i => i.dataset.item);
    const all = [...new Set([...Object.keys(INDEX.entries), ...inDoc])].filter(p => !urls.has(p));
    const blobs = await iconsFrom(p => files.get(T + p + '.png'), all);
    if (!blobs.size) return;
    publish(blobs);
    storeIcons(blobs, 'explorer');
    const icons = result([...new Set([...inDoc, ...blobs.keys()])]);
    paint([...document.querySelectorAll('img[data-item]')], icons);
    dispatchEvent(new CustomEvent('game-icons', {detail: {icons, source: 'explorer', ms: 0}}));
}

/** Other game files by full jar path (not textures: e.g. 'assets/minecraft/font/include/default.json'), as bytes, from the same
 *  sources as the icons: this browser's icon cache, the Explorer's cache, or Mojang (INDEX.files, else the table of contents).
 *  Resolves with a Map of those it could get. */
export async function loadGameFiles(paths) {
    const out = new Map();
    paths = [...new Set(paths)].filter(p => typeof p === 'string' && /^[a-z0-9_/.-]+$/.test(p));
    if (TEST === 'off' || !paths.length) return out;
    const key = p => 'file:' + p;
    if (TEST !== 'nocache' && TEST !== 'mismatch') {
        const c = await cachedIcons(paths.map(key));
        for (const p of paths) { const b = c.get(key(p)); if (b) out.set(p, new Uint8Array(await b.arrayBuffer())); }
        let left = paths.filter(p => !out.has(p));
        if (left.length) { const files = await explorerFiles(); if (files) for (const p of left) { const b = files.get(p); if (b) out.set(p, b); } }
    }
    const left = paths.filter(p => !out.has(p));
    if (!left.length || typeof fetch !== 'function') return out;
    try {
        const jar = await latestJar(), got = new Map();
        const indexed = jar.sha1 === INDEX.sha1 ? left.filter(p => INDEX.files?.[p]) : [];
        if (indexed.length) for (const [p, b] of (await readEntries(INDEX.url, indexed.map(p => { const [off, hdr, csize, size, method] = INDEX.files[p]; return {path: p, off, hdr, csize, size, method}; }))).files) got.set(p, b);
        const rest = left.filter(p => !got.has(p));
        if (rest.length) {
            const toc = await (tocP ??= listJar(jar).catch(e => { tocP = null; throw e; }));
            for (const [p, b] of (await readEntries(jar.url, rest.filter(p => toc.has(p)).map(p => ({path: p, ...toc.get(p)})))).files) got.set(p, b);
        }
        for (const [p, b] of got) out.set(p, b);
        storeIcons(new Map([...got].map(([p, b]) => [key(p), new Blob([b])])), jar.sha1);
    } catch (e) { console.warn('game files: Mojang', e); }
    return out;
}
