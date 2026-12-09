// worker/index.ts — Seedcraft's only server-side code: three small JSON APIs under /api/. Everything else is static assets
// (wrangler.jsonc: run_worker_first ["/api/*"], so pages never invoke this Worker).
//
//   GET /api/player/<name or UUID>          UUID, name, skin (URL, classic/slim), cape            (Mojang, PlayerDB fallback)
//   GET /api/names/<UUID>                   the player's past names, newest first                 (Crafty.gg)
//   GET /api/server/<host[:port]>[?edition=bedrock]   Java server list ping over TCP (or Bedrock via mcstatus.io)
//   GET /api/blocked                         Mojang's blocklist of server-address hashes
//   GET /api/sound/note/<name>               one of the game's note block sounds (.ogg), passed through from Mojang
//   WS  /api/relay/<link id>/(host|view)     the Server map's relay between a server's plugin and its pages (relay.ts)
//
// Each answer is cached at the edge with the Cache API (and sent with Cache-Control), and lookups that reach Mojang or a
// server are rate-limited per IP (the LIMIT_* bindings in wrangler.jsonc, with an in-memory fallback). Server lookups only
// reach public addresses on ports 1024–65535: private, loopback and link-local addresses (and names that resolve to them)
// are refused. Textures are never fetched or proxied here: the page loads them from textures.minecraft.net itself.
// The one exception is /api/sound: Mojang's sound server (resources.download.minecraft.net) sends no CORS headers, so the
// note block music maker can't read it from the page. This passes the note block sounds only (note/<name>, looked up in
// the latest release's asset index) through from Mojang, unchanged; nothing is stored in the repository.
import {mojangUuid, mojangProfile, playerDb, crafthead, HttpError, NAME, UUID, undash, type Player} from './mojang.ts';
import {parseTarget, portAllowed, isBlockedName, isBlockedIP, resolveSrv, resolveAddresses, parseIPv4} from './net.ts';
import {javaPing} from './ping.ts';
import {craftyNames, type PastName} from './names.ts';
import {componentToPlain} from '../src/lib/mctext.ts';
import {LINK_ID} from './relay.ts';
export {Relay} from './relay.ts';

interface RateLimit { limit(o: {key: string}): Promise<{success: boolean}> }
interface Relays { idFromName(name: string): unknown; get(id: unknown): {fetch(r: Request): Promise<Response>} }
export interface Env { ASSETS: {fetch(r: Request | string): Promise<Response>}; LIMIT_API?: RateLimit; LIMIT_PING?: RateLimit; CRAFTY_TOKEN?: string; RELAY?: Relays }
interface Ctx { waitUntil(p: Promise<unknown>): void }

const UA = 'Seedcraft (+https://seedcraft.app)';
const MIN = 60;

// ---- responses ----
const BASE_HEADERS = {
    'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'strict-origin-when-cross-origin',
};
function json(body: unknown, status = 200, maxAge = 0): Response {
    return new Response(JSON.stringify(body), {status, headers: {...BASE_HEADERS, 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store'}});
}
const fail = (status: number, error: string, message: string, maxAge = 0) => json({error, message}, status, maxAge);

// ---- the edge cache (Cache API; a no-op on *.workers.dev, live on the custom domain) ----
const cacheKey = (origin: string, key: string) => new Request(`${origin}/__cache/${key}`);
async function cached<T>(origin: string, key: string): Promise<T | undefined> {
    const r = await caches.default.match(cacheKey(origin, key)).catch(() => undefined);
    return r ? await r.json() as T : undefined;
}
function store(ctx: Ctx, origin: string, key: string, value: unknown, seconds: number) {
    const r = new Response(JSON.stringify(value), {headers: {'content-type': 'application/json', 'cache-control': `public, s-maxage=${seconds}, max-age=${seconds}`}});
    ctx.waitUntil(caches.default.put(cacheKey(origin, key), r).catch(() => {}));
}

// ---- rate limits: the Rate Limiting binding when configured, else a per-isolate fallback ----
const memory = new Map<string, {n: number; reset: number}>();
async function allowed(binding: RateLimit | undefined, key: string, perMinute: number): Promise<boolean> {
    if (binding) { try { return (await binding.limit({key})).success; } catch { /* fall through */ } }
    const now = Date.now(), e = memory.get(key);
    if (!e || e.reset < now) { if (memory.size > 5000) memory.clear(); memory.set(key, {n: 1, reset: now + 60e3}); return true; }
    return ++e.n <= perMinute;
}
const tooMany = () => new Response(JSON.stringify({error: 'rate_limited', message: 'Too many lookups. Wait a minute and try again.'}),
    {status: 429, headers: {...BASE_HEADERS, 'cache-control': 'no-store', 'retry-after': '60'}});

// ---- /api/player/<name-or-uuid> ----
async function player(q: string, ip: string, origin: string, env: Env, ctx: Ctx): Promise<Response> {
    q = decodeURIComponent(q).trim();
    const isUuid = UUID.test(q);
    if (!isUuid && !NAME.test(q)) return fail(400, 'bad_name', 'That isn\'t a Java player name (3–16 letters, digits or _) or a UUID.', 3600);
    let uuid = isUuid ? undash(q) : undefined;
    if (!uuid) {
        const hit = await cached<{id: string | null}>(origin, `uuid/${q.toLowerCase()}`);
        if (hit) uuid = hit.id ?? '';
    }
    const done = (p: Player | null) => p ? json({...p, fetchedAt: new Date().toISOString()}, 200, 5 * MIN)
        : fail(404, 'not_found', isUuid ? 'No player has that UUID.' : `No Java player is called ${q}.`, 5 * MIN);
    if (uuid === '') return done(null);
    if (uuid) { const p = await cached<Player | {missing: true}>(origin, `profile/${uuid}`); if (p) return done('missing' in p ? null : p); }
    if (!await allowed(env.LIMIT_API, `p:${ip}`, 30)) return tooMany();
    try {
        let p: Player | null = null;
        try {
            if (!uuid) {
                const u = await mojangUuid(q);
                // a name can move to another account, so the name → UUID link is kept a day; a missing name only 10 minutes
                store(ctx, origin, `uuid/${q.toLowerCase()}`, {id: u?.id ?? null}, u ? 24 * 60 * MIN : 10 * MIN);
                if (!u) return done(null);
                uuid = u.id;
            }
            p = await mojangProfile(uuid);
        } catch {
            // Mojang refuses or limits Cloudflare's shared addresses (or failed): PlayerDB instead, and Crafthead if that fails too
            const fallback = uuid ?? q;
            p = await playerDb(fallback).catch(() => crafthead(fallback));
            if (p && !uuid) store(ctx, origin, `uuid/${q.toLowerCase()}`, {id: p.rawId}, 24 * 60 * MIN);
            uuid = p?.rawId ?? uuid;
        }
        if (uuid) store(ctx, origin, `profile/${uuid}`, p ?? {missing: true}, 10 * MIN);   // skins and capes change: 10 minutes
        return done(p);
    } catch (e) {
        return fail(e instanceof HttpError && e.status === 429 ? 503 : 502, 'upstream', 'Mojang didn\'t answer. Try again in a minute.');
    }
}

// ---- /api/names/<uuid> ----
// Asked for by the player page after the lookup, so a slow or failed history never holds the rest up. Kept a day.
async function names(q: string, ip: string, origin: string, env: Env, ctx: Ctx): Promise<Response> {
    q = decodeURIComponent(q).trim();
    if (!UUID.test(q)) return fail(400, 'bad_uuid', 'That isn’t a player UUID.', 3600);
    const uuid = undash(q), key = `names/${uuid}`;
    const hit = await cached<{names: PastName[] | null}>(origin, key);
    if (hit) return json({...hit, source: 'crafty'}, 200, 60 * MIN);
    if (!await allowed(env.LIMIT_API, `n:${ip}`, 30)) return tooMany();
    try {
        const list = await craftyNames(uuid, env.CRAFTY_TOKEN || undefined);
        store(ctx, origin, key, {names: list}, 24 * 60 * MIN);
        return json({names: list, source: 'crafty'}, 200, 60 * MIN);
    } catch {
        return fail(502, 'upstream', 'The name history service didn’t answer. Try again later.');
    }
}

// ---- /api/server/<host[:port]> ----
interface ServerStatus {
    online: boolean; edition: 'java' | 'bedrock'; host: string; port: number; srv: string | null; ip: string | null;
    version: {name: string; protocol: number | null} | null; players: {online: number; max: number; sample: {name: string; id: string}[]} | null;
    motd: {raw: unknown; text: string} | null; favicon: string | null; latency: number | null;
    enforcesSecureChat?: boolean; error?: string; fetchedAt: string;
    /** Set when the answer came from mcstatus.io rather than our own ping. */
    via?: string;
}

async function server(q: string, edition: 'java' | 'bedrock', ip: string, origin: string, env: Env, ctx: Ctx): Promise<Response> {
    const t = parseTarget(q);
    if (!t) return fail(400, 'bad_address', 'That isn\'t a server address.', 3600);
    if (t.port !== null && !portAllowed(t.port)) return fail(400, 'bad_port', 'Only ports 1024 to 65535 can be checked.', 3600);
    if (isBlockedName(t.host)) return fail(403, 'private_address', 'Private, local and reserved addresses can\'t be checked from here.', 3600);
    const key = `server/${edition}/${t.host}:${t.port ?? ''}`;
    const hit = await cached<ServerStatus>(origin, key);
    if (hit) return json(hit, 200, MIN);
    if (!await allowed(env.LIMIT_PING, `s:${ip}`, 12)) return tooMany();

    const base = {edition, host: t.host, srv: null, ip: null, version: null, players: null, motd: null, favicon: null, latency: null};
    let out: ServerStatus;
    try {
        if (edition === 'bedrock') out = await bedrock(t.host, t.port ?? 19132);
        else {
            let target = {host: t.host, port: t.port ?? 25565}, srv: string | null = null;
            if (t.port === null && !parseIPv4(t.host) && !t.host.includes(':')) {   // like the game: SRV only when no port was given
                const s = await resolveSrv(t.host);
                if (s) {
                    if (!portAllowed(s.port) || isBlockedName(s.host)) return fail(403, 'private_address', 'That address points somewhere that can\'t be checked from here.', 3600);
                    target = {host: s.host, port: s.port}; srv = `${s.host}:${s.port}`;
                }
            }
            const addrs = await resolveAddresses(target.host);
            if (!addrs.length) out = {...base, online: false, port: target.port, srv, error: 'That address doesn\'t exist (no DNS record).', fetchedAt: ''};
            else if (addrs.some(isBlockedIP)) return fail(403, 'private_address', 'That address points to a private or local network, which can\'t be checked from here.', 3600);
            else {
                const ipAddr = addrs.find(a => parseIPv4(a)) ?? addrs[0];
                try {
                    const {status: s, latency} = await javaPing(ipAddr, target.port, target.host);
                    const ver = s.version as {name?: unknown; protocol?: unknown} | undefined, pl = s.players as {online?: unknown; max?: unknown; sample?: unknown} | undefined;
                    const fav = typeof s.favicon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/.test(s.favicon) && s.favicon.length < 200_000 ? s.favicon.replace(/\s/g, '') : null;
                    out = {
                        ...base, online: true, port: target.port, srv, ip: ipAddr, latency,
                        version: ver ? {name: String(ver.name ?? ''), protocol: typeof ver.protocol === 'number' ? ver.protocol : null} : null,
                        players: pl ? {online: Number(pl.online) || 0, max: Number(pl.max) || 0,
                            sample: Array.isArray(pl.sample) ? pl.sample.slice(0, 12).filter(x => x && typeof x.name === 'string').map(x => ({name: String(x.name).slice(0, 64), id: String(x.id ?? '')})) : []} : null,
                        motd: {raw: s.description ?? '', text: componentToPlain(s.description ?? '')},
                        favicon: fav, enforcesSecureChat: typeof s.enforcesSecureChat === 'boolean' ? s.enforcesSecureChat : undefined, fetchedAt: '',
                    };
                } catch (e) {
                    out = {...base, online: false, port: target.port, srv, ip: ipAddr, error: e instanceof Error && /timed out/.test(e.message) ? 'No answer (timed out).' : 'The server didn\'t answer.', fetchedAt: ''};
                    // Workers can't open sockets into Cloudflare's own address ranges, and many big networks (Hypixel and others
                    // behind Cloudflare Spectrum or TCPShield) live there: ask mcstatus.io before calling the server offline.
                    const alt = await javaViaMcstatus(t.host, t.port ?? 25565).catch(() => null);
                    if (alt?.online) out = {...alt, srv: srv ?? alt.srv, ip: ipAddr};
                }
            }
        }
    } catch (e) {
        if (e instanceof HttpError && e.status === 403) return fail(403, 'private_address', 'That address points to a private or local network, which can\'t be checked from here.', 3600);
        return fail(502, 'upstream', 'The lookup failed. Try again in a minute.');
    }
    out.fetchedAt = new Date().toISOString();
    store(ctx, origin, key, out, MIN);
    return json(out, 200, MIN);
}

/** Java status from mcstatus.io: the fallback when our own ping can't reach the server. The address was checked already. */
async function javaViaMcstatus(host: string, port: number): Promise<ServerStatus> {
    const r = await fetch(`https://api.mcstatus.io/v2/status/java/${encodeURIComponent(host)}:${port}`, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(8000)});
    if (!r.ok) throw new HttpError(502, `mcstatus.io answered ${r.status}`);
    const j = await r.json() as {online: boolean; ip_address?: string; srv_record?: {host?: string; port?: number} | null; icon?: string | null;
        version?: {name_raw?: string; name_clean?: string; protocol?: number}; players?: {online?: number; max?: number; list?: {uuid?: string; name_clean?: string}[]};
        motd?: {raw?: string; clean?: string}};
    const fav = typeof j.icon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(j.icon) && j.icon.length < 200_000 ? j.icon : null;
    return {
        online: !!j.online, edition: 'java', host, port, srv: j.srv_record?.host ? `${j.srv_record.host}:${j.srv_record.port ?? port}` : null,
        ip: j.ip_address ?? null, latency: null, favicon: fav,
        version: j.version ? {name: j.version.name_raw ?? j.version.name_clean ?? '', protocol: j.version.protocol ?? null} : null,
        players: j.players ? {online: j.players.online ?? 0, max: j.players.max ?? 0,
            sample: (j.players.list ?? []).slice(0, 12).map(x => ({name: String(x.name_clean ?? '').slice(0, 64), id: String(x.uuid ?? '')}))} : null,
        motd: j.motd ? {raw: j.motd.raw ?? '', text: j.motd.clean ?? ''} : null, fetchedAt: '', via: 'mcstatus.io',
    };
}

async function bedrock(host: string, port: number): Promise<ServerStatus> {
    const addrs = await resolveAddresses(host);
    if (addrs.some(isBlockedIP)) throw new HttpError(403, 'private');
    const r = await fetch(`https://api.mcstatus.io/v2/status/bedrock/${encodeURIComponent(host)}:${port}`, {headers: {'user-agent': UA, accept: 'application/json'}, signal: AbortSignal.timeout(8000)});
    if (!r.ok) throw new HttpError(502, `mcstatus.io answered ${r.status}`);
    const j = await r.json() as {online: boolean; ip_address?: string; version?: {name?: string; protocol?: number}; players?: {online?: number; max?: number}; motd?: {raw?: string; clean?: string}};
    return {
        online: !!j.online, edition: 'bedrock', host, port, srv: null, ip: j.ip_address ?? null, latency: null, favicon: null,
        version: j.version ? {name: j.version.name ?? '', protocol: j.version.protocol ?? null} : null,
        players: j.players ? {online: j.players.online ?? 0, max: j.players.max ?? 0, sample: []} : null,
        motd: j.motd ? {raw: j.motd.raw ?? '', text: j.motd.clean ?? ''} : null, fetchedAt: '',
        ...(j.online ? {} : {error: 'The server didn\'t answer.'}),
    };
}

// ---- /api/blocked ----
const MIRROR = 'https://raw.githubusercontent.com/sudofox/mojang-blocklist/master/data/current.txt';
async function blocked(ip: string, origin: string, env: Env, ctx: Ctx): Promise<Response> {
    const hit = await cached<{hashes: string[]}>(origin, 'blocked');
    if (hit) return json(hit, 200, 5 * MIN);
    if (!await allowed(env.LIMIT_API, `b:${ip}`, 30)) return tooMany();
    // Mojang's session server has refused this Worker's requests at times (the same request from elsewhere works): the last
    // good list is kept for a week and served, marked stale, while it does; the error says what Mojang answered
    let status = 0, why = '', text = '';
    try {
        const r = await fetch('https://sessionserver.mojang.com/blockedservers', {headers: {'user-agent': UA, accept: 'text/plain'}, signal: AbortSignal.timeout(6000)});
        status = r.status;
        if (r.ok) text = await r.text();
    } catch (e) { why = (e as Error).name || 'fetch failed'; }
    let hashes = text.split(/\s+/).map(s => s.toLowerCase()).filter(s => /^[0-9a-f]{40}$/.test(s)), source = 'mojang';
    if (!hashes.length) {
        // Mojang refuses Cloudflare's addresses (HTTP 403): the same list from a public mirror that copies it from Mojang
        // every hour (github.com/sudofox/mojang-blocklist; identical to Mojang's when checked)
        try {
            const r = await fetch(MIRROR, {headers: {'user-agent': UA}, signal: AbortSignal.timeout(6000)});
            if (r.ok) { hashes = (await r.text()).split(/\s+/).map(s => s.toLowerCase()).filter(s => /^[0-9a-f]{40}$/.test(s)); source = 'mirror'; }
        } catch { /* the stale copy below, else the error */ }
    }
    if (!hashes.length) {
        const upstream = why || `HTTP ${status}${status === 200 ? ', no hashes' : ''}`;
        const last = await cached<{hashes: string[]}>(origin, 'blocked-last');
        if (last) return json({...last, stale: true, upstream}, 200, MIN);
        return json({error: 'upstream', message: 'Mojang\'s blocklist didn\'t load. Try again in a minute.', upstream}, 502);
    }
    const out = {count: hashes.length, hashes, fetchedAt: new Date().toISOString(), source};
    store(ctx, origin, 'blocked', out, 5 * MIN);
    store(ctx, origin, 'blocked-last', out, 7 * 24 * 60 * MIN);
    return json(out, 200, 5 * MIN);
}

// ---- /api/sound/note/<name>: a note block sound, from the latest release's asset index ----
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
async function noteSound(name: string, req: Request, origin: string, ctx: Ctx): Promise<Response> {
    const hit = await caches.default.match(req).catch(() => undefined);
    if (hit) return hit;
    let hash = await cached<string>(origin, `sound:${name}`);
    if (!hash) {
        const get = async (u: string) => { const r = await fetch(u, {headers: {'user-agent': UA}}); if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<any>; };
        const manifest = await get(MANIFEST), release = manifest.latest?.release;
        const v = manifest.versions?.find((x: {id: string}) => x.id === release);
        if (!v) return fail(502, 'upstream', 'Could not read the version list.');
        const index = await get((await get(v.url)).assetIndex.url);
        hash = index.objects?.[`minecraft/sounds/${name}.ogg`]?.hash as string | undefined;
        if (!hash || !/^[0-9a-f]{40}$/.test(hash)) return fail(404, 'no_such_sound', 'No such note block sound.', 60 * MIN);
        store(ctx, origin, `sound:${name}`, hash, 24 * 60 * MIN);
    }
    const up = await fetch(`https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`, {headers: {'user-agent': UA}});
    if (!up.ok || !up.body) return fail(502, 'upstream', 'Could not fetch the sound.');
    const len = Number(up.headers.get('content-length') ?? 0);
    if (len > 2e6) return fail(502, 'upstream', 'That sound is too big.');
    const res = new Response(up.body, {headers: {'content-type': 'audio/ogg', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
        'cache-control': 'public, max-age=604800, s-maxage=604800', ...(len ? {'content-length': String(len)} : {})}});
    ctx.waitUntil(caches.default.put(req, res.clone()).catch(() => {}));
    return res;
}

export default {
    async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
        const url = new URL(req.url), path = url.pathname;
        if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
        if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'method', 'Only GET.');
        const ip = req.headers.get('cf-connecting-ip') ?? 'local';
        // the Server map's relay: a WebSocket to the link's Durable Object (one per link, named by its id). New connections are
        // limited per IP (a page or plugin reconnecting after a drop makes a few a minute)
        const relay = path.match(/^\/api\/relay\/([^/]+)\/(host|view)$/);
        if (relay) {
            if (!env.RELAY) return fail(503, 'no_relay', 'The relay isn\'t available here.');
            if (!LINK_ID.test(relay[1])) return fail(404, 'no_such_link', 'No such link.');
            if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return fail(426, 'websocket', 'Connect with a WebSocket.');
            if (!await allowed(env.LIMIT_API, `relay:${ip}`, 30)) return tooMany();
            return env.RELAY.get(env.RELAY.idFromName(relay[1])).fetch(req);
        }
        if (!await allowed(env.LIMIT_API, `all:${ip}`, 120)) return tooMany();
        let m: RegExpMatchArray | null;
        try {
            if ((m = path.match(/^\/api\/player\/([^/]+)\/?$/))) return await player(m[1], ip, url.origin, env, ctx);
            if ((m = path.match(/^\/api\/names\/([^/]+)\/?$/))) return await names(m[1], ip, url.origin, env, ctx);
            if ((m = path.match(/^\/api\/server\/([^/]+)\/?$/))) return await server(m[1], url.searchParams.get('edition') === 'bedrock' ? 'bedrock' : 'java', ip, url.origin, env, ctx);
            if (path === '/api/blocked' || path === '/api/blocked/') return await blocked(ip, url.origin, env, ctx);
            if ((m = path.match(/^\/api\/sound\/(note\/[a-z0-9_]{1,32})$/))) return await noteSound(m[1], new Request(url.origin + path), url.origin, ctx);
        } catch {
            return fail(500, 'error', 'Something went wrong. Try again in a minute.');
        }
        return fail(404, 'no_such_api', 'No such API.');
    },
};
