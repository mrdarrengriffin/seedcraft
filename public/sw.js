// sw.js — the app shell (the page, its styles and its ~80 modules) from Cache Storage, one deploy at a time, and a new deploy
// at the very next page load.
//
// Each deploy has an id (dist/build.json, a hash of the whole build: integrations/build-id.mjs). At every page load the
// worker asks for it from the network, uncached (a few bytes; given up after a moment, offline or on a slow network). A new
// id starts a new generation, an empty cache named after it: the page and every file it then asks for come from the network
// (revalidated, so unchanged files are 304s from the browser's own cache) and are kept for the next visit. The same id
// serves everything from the generation's cache, without waiting on the network.
//
// A page and its module workers always run one deploy: each page (and each worker it starts) keeps the generation it loaded
// with, even after another tab has moved on to a newer one. The last two generations are kept for tabs still open on the older.
// Registered by demo/app.js and src/layouts/Site.astro on seedcraft.app (locally only with #sw; #nosw removes it), scope /.
// Server-side answers (/api/), attached data (/_blob/), Range requests and the game data (Mojang, IndexedDB) never pass here.
// Cached responses keep their headers, COOP/COEP included, so pages stay cross-origin isolated.
//
// Settling: for a minute or two after a deploy, Cloudflare's edge can answer some files from the new deploy and some from
// the old one (build.json was seen new while pages and modules were still old). A generation is therefore filled only once
// it has been known for SETTLE: until then its files come from the network (revalidated) and aren't kept, so the edge's
// leftovers can't be saved as the new deploy's and served until the next one (which only a hard refresh used to cure).
const PREFIX = 'seedcraft-shell2-', OLD_PREFIX = 'seedcraft-shell-', META = 'seedcraft-sw-meta', LAST = '/__current', BUILD = '/build.json', ID_WAIT = 2500;
const SETTLE = 5 * 60 * 1000;
const seen = new Map();   // generation → when this worker first met it (also in META, for a restarted worker)
let current = null;                  // the newest generation a page loaded with
const byClient = new Map();          // client id (page or worker) → its generation

async function remembered() {
    const r = await (await caches.open(META)).match(LAST).catch(() => null);
    return r ? r.text() : null;
}
async function remember(name) { await (await caches.open(META)).put(LAST, new Response(name)).catch(() => {}); }
/** Whether a generation has been known long enough (SETTLE) to keep its files. */
async function settled(name) {
    let t = seen.get(name);
    if (t === undefined) {
        const meta = await caches.open(META), key = '/__seen/' + name, r = await meta.match(key).catch(() => null);
        t = r ? Number(await r.text()) : Date.now();
        if (!r) await meta.put(key, new Response(String(t))).catch(() => {});
        seen.set(name, t);
    }
    return Date.now() - t >= SETTLE;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
    // generations of the older schemes go: numbered ones (refreshed in the background), and those filled without settling
    // (seedcraft-shell-*), which may hold another deploy's files
    for (const n of await caches.keys()) if (n.startsWith(OLD_PREFIX)) await caches.delete(n);
    await (await caches.open(META)).delete(LAST).catch(() => {});
    await self.clients.claim();
})()));

/** The deploy's id from the network, or null (offline, slow, or no build.json: a local build without it). */
async function deployId() {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ID_WAIT);
    try {
        const r = await fetch(BUILD, {cache: 'no-store', signal: ac.signal});
        if (!r.ok) return null;
        const id = String((await r.json()).id ?? '');
        return /^[0-9a-z]{6,64}$/i.test(id) ? id : null;
    } catch { return null; } finally { clearTimeout(t); }
}
/** At a page load: the deploy's generation (new if the id changed); offline, the last one. Older generations but one go. */
async function pickForPage() {
    const id = await deployId(), last = current ?? await remembered();
    const name = id ? PREFIX + id : last ?? PREFIX + 'local';
    if (name !== last) {
        current = name; remember(name);
        const keep = new Set([name, last]);
        for (const n of await caches.keys()) if (n.startsWith(PREFIX) && !keep.has(n)) caches.delete(n);
        settled(name);   // starts its settling time
    } else current = name;
    return name;
}
const cacheable = r => r.ok && r.status === 200 && r.type === 'basic';

async function respond(e, req, navigation) {
    let name;
    if (navigation) name = await pickForPage();
    else name = byClient.get(e.clientId) ?? current ?? (current = await remembered()) ?? await pickForPage();
    // the page's (or, for a worker script, its new worker's) generation from now on
    const own = navigation || req.destination === 'worker' || req.destination === 'sharedworker' ? e.resultingClientId : '';
    if (own) byClient.set(own, name);
    const cache = await caches.open(name), hit = await cache.match(req);
    if (hit) return hit;
    // a file this generation lacks comes from the network, revalidated (the browser's HTTP cache may hold an older deploy's
    // copy for a few minutes), never from another generation
    // (a page itself: as it is, since a navigation request can't be re-made with options; pages are sent max-age=0 anyway)
    const r = navigation ? await fetch(req) : await fetch(req, {cache: 'no-cache'});
    if (cacheable(r) && await settled(name)) cache.put(req, r.clone()).catch(() => {});
    return r;
}
// demo/main.js asks for this when its workers run other generator code than the page: every generation goes, so the reload
// that follows fetches one consistent set from the network
self.addEventListener('message', e => {
    if (e.data?.type !== 'reset-shell') return;
    e.waitUntil((async () => {
        for (const n of await caches.keys()) if (n.startsWith(PREFIX)) await caches.delete(n);
        current = null; byClient.clear(); seen.clear(); await caches.delete(META).catch(() => {});
        e.source?.postMessage?.({type: 'shell-reset'});
    })());
});

self.addEventListener('fetch', e => {
    const req = e.request, url = new URL(req.url);
    if (req.method !== 'GET' || url.origin !== location.origin || req.headers.has('range') || url.pathname.startsWith('/_blob/') || url.pathname.startsWith('/api/')
        || url.pathname === '/sw.js' || url.pathname === BUILD) return;
    const navigation = req.mode === 'navigate';
    e.respondWith(respond(e, req, navigation).catch(() => fetch(req)));
    // forget closed pages and workers now and then
    if (navigation && byClient.size > 50) e.waitUntil(self.clients.matchAll({includeUncontrolled: true, type: 'all'}).then(cs => {
        const live = new Set(cs.map(c => c.id)); for (const k of byClient.keys()) if (!live.has(k)) byClient.delete(k);
    }));
});
