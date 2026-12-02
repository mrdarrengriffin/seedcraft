// sw.js — the app shell (the page, its styles and its ~80 modules) from Cache Storage on repeat visits, so the page starts
// without waiting on the network: stale-while-revalidate, one whole generation of files at a time.
//
// Every same-origin GET (no Range requests, no attached data under /_blob/) is answered from the current generation, a
// cache filled as the page asks for files (a file it lacks comes from the network and joins it). After each page load, the
// files of the current generation are revalidated in the background (conditional requests: mostly 304s) into a new
// generation, which becomes current at the next page load, never during one: a page and its workers run one consistent set of
// modules, and a deploy shows up on the visit after the one that saw it. The game data (Mojang, IndexedDB) never passes here.
// Registered by demo/app.js on seedcraft.app (and locally with #sw; #nosw removes it), with scope / : it serves every page of the
// site the same way (the landing page, /explorer/, each tool at /<slug>/, Astro's /_astro/ files and the engine at /demo/). Server-side
// answers (Cloudflare Workers under /api/) are never cached here. Cached responses keep their headers, COOP/COEP included, so
// pages stay cross-origin isolated.
const PREFIX = 'seedcraft-shell-', DONE = '/__generation-complete', SWEEP_GAP = 30e3;
let current = null, lastSweep = 0, sweeping = null;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const genOf = name => Number(name.slice(PREFIX.length));
async function generations() { return (await caches.keys()).filter(n => n.startsWith(PREFIX)).sort((a, b) => genOf(a) - genOf(b)); }
/** At a page load: the newest complete generation (a finished sweep), else the newest one, else a new one. */
async function pickCurrent() {
    const names = await generations();
    let pick = null;
    for (const n of names) if (await (await caches.open(n)).match(DONE)) pick = n;
    current = pick ?? names[names.length - 1] ?? PREFIX + 1;
    for (const n of names) if (genOf(n) < genOf(current)) caches.delete(n);   // older ones are never read again
    return current;
}
const cacheable = r => r.ok && r.status === 200 && r.type === 'basic';

async function respond(req, navigation) {
    const name = navigation || !current ? await pickCurrent() : current, cache = await caches.open(name);
    const hit = await cache.match(req);
    if (hit) return hit;
    const r = await fetch(req);
    if (cacheable(r)) cache.put(req, r.clone()).catch(() => {});
    return r;
}
/** Revalidate every file of the current generation into the next one; it becomes current at the next page load. */
async function sweep() {
    const from = current, cache = await caches.open(from), reqs = (await cache.keys()).filter(r => new URL(r.url).pathname !== DONE);
    if (!reqs.length) return;
    const to = PREFIX + (genOf(from) + 1), next = await caches.open(to);
    let ok = true;
    await Promise.all(reqs.map(async q => {
        try { const r = await fetch(q.url, {cache: 'no-cache'}); if (cacheable(r)) await next.put(q.url, r); else ok = false; } catch { ok = false; }
    }));
    if (ok) await next.put(DONE, new Response('1')); else await caches.delete(to);   // offline or mid-deploy: try again next time
}

self.addEventListener('fetch', e => {
    const req = e.request, url = new URL(req.url);
    if (req.method !== 'GET' || url.origin !== location.origin || req.headers.has('range') || url.pathname.startsWith('/_blob/') || url.pathname.startsWith('/api/')
        || url.pathname === '/sw.js') return;
    const navigation = req.mode === 'navigate';
    e.respondWith(respond(req, navigation).catch(() => fetch(req)));
    if (navigation && Date.now() - lastSweep > SWEEP_GAP && !sweeping) {
        lastSweep = Date.now();
        // after the page has had its files (the sweep's requests would compete with the page's own)
        e.waitUntil(sweeping = new Promise(r => setTimeout(r, 15e3)).then(sweep).catch(() => {}).finally(() => { sweeping = null; }));
    }
});
