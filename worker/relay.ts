// worker/relay.ts — the Server map's relay (GitHub issue #8): passes messages between a Minecraft server's Seedcraft plugin
// and the pages showing its world, so the server needs no open port, certificate or domain. Both sides connect out to
//   wss://<site>/api/relay/<link id>/host   the plugin (one per link)
//   wss://<site>/api/relay/<link id>/view   a page (up to MAX_VIEWERS)
// and each link is one Durable Object (RELAY in wrangler.jsonc), using WebSocket hibernation: while nothing is said, the
// object is evicted from memory and the connections stay open at no cost.
//
// Almost nothing is stored. The plugin proves the link is its own with a secret only it holds (the link id is a hash of it), and
// tells the relay a hash of the viewers' key; both are kept only on its open connection (a WebSocket attachment). A page
// sends the key once, over its connection (never in a URL, so never in a log). The one thing kept: when a link is revoked,
// a note that it was ("gone": why and when, no keys) for TOMBSTONE_MS, so a page opening it later is told the link was
// revoked or has expired rather than waiting as if the server were offline. An alarm deletes it.
//
// Who may view is the plugin's to decide (its access setting: a key, anyone with the link, or players who verify in game):
// the relay passes each page's sign-in to it and lets the page in, or not, as it answers. An older plugin that sends one
// key's hash with its sign-in ("kh") has the relay check that key itself, as before.
//
// Messages (text unless said):
//   plugin → relay   {"t":"host","s":<secret>,"auth":"plugin","v":<plugin version>}   first, to sign in
//                    (or {"t":"host","s","kh":<SHA-256 of the one key, hex>,"v"}: the relay checks that key)
//                    {"t":"admit","v":n[,"who":<player>][,"token":<a key for that page to keep>]}   lets page n in
//                    {"t":"deny","v":n,"code":4001|4003|4010|4013,"why"}  turns page n away (or ends its visit)
//                    {"t":"code","v":n,"code":<code>,"ttl":<s>}       page n is to show this code (/seedcraft verify)
//                    {"t":"revoke"[,"why":"expired"]}                  ends the link: every viewer is disconnected
//                    <n>:<json>                                        to viewer n, or to every viewer if n is 0
//                    binary: u32 viewer n (big-endian, 0 = all), then the bytes for that viewer
//   relay → plugin   {"t":"viewers","n":<count>}  {"t":"gone","v":<n>}  <n>:<json> a viewer's request
//                    {"t":"auth","v":n,"kh":<SHA-256 of the page's key, or "">,"verify":true|false[,"again":true]}
//                    a page signing in (again: one already in, asked about again after the plugin reconnected)
//   page → relay     {"t":"view"[,"k":<key>][,"verify":true]}  first; then requests {"t":"info"|"region"|"chunks"|"sums",…} only (read-only)
//   relay → page     {"t":"relay","host":true|false,"n":<its number>[,"who"][,"token"]}  {"t":"code","code","ttl"}
//                    and whatever the plugin sends it
// "ping" is answered "pong" by the runtime itself, without waking the object (keepalives from both sides).
//
// Close codes: 4001 the link was revoked, 4003 wrong key, 4004 the server isn't connected, 4008 too much, 4009 replaced,
// 4010 the link has expired, 4013 not allowed just now (the plugin's limits, e.g. only while that player is online).

export const MAX_VIEWERS = 16;
export const VIEW_MSG_MAX = 1024;            // a page's request: a few dozen bytes, or a batch of 16 chunks' coordinates
export const VIEW_PER_SECOND = 80;           // a page's messages a second (chunks go 16 to a request); a burst over this is dropped
export const HOST_PER_SECOND = 400;          // the plugin's messages a second (answers, players, block changes)
export const HOST_BYTES_PER_SECOND = 8 << 20;
const AUTH_MS = 10000;                       // a connection that hasn't signed in by then is closed
const CODE_MS_MAX = 300000;                  // (or, showing a code to verify with, once that code's time is up: at most this)
const MAX_PENDING = 16;
const DENY_CODES = new Set([4001, 4003, 4010, 4013]);
export const TOMBSTONE_MS = 30 * 86400000;   // how long a revoked link is remembered as revoked

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sha256(s: string): Promise<Uint8Array> { return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
/** The link id for a host secret: the first 16 bytes of its SHA-256, base64url (22 characters). The plugin does the same. */
export async function linkIdOf(secret: string): Promise<string> { return b64url((await sha256(secret)).slice(0, 16)); }
/** A key's hash as the plugin sends it: SHA-256, lower-case hex. */
export async function keyHashOf(key: string): Promise<string> { return [...await sha256(key)].map(x => x.toString(16).padStart(2, '0')).join(''); }
export const LINK_ID = /^[A-Za-z0-9_-]{22}$/;
export const REQUESTS = new Set(['info', 'region', 'chunks', 'sums']);

/** A plugin's text message: [viewer number, the JSON] for "<n>:<json>", or null for a control message (JSON). */
export function splitRouted(msg: string): [number, string] | null {
    const i = msg.indexOf(':');
    if (i < 1 || i > 6) return null;
    const n = Number(msg.slice(0, i));
    return Number.isInteger(n) && n >= 0 && /^\d+$/.test(msg.slice(0, i)) ? [n, msg.slice(i + 1)] : null;
}
/** A page's message, checked: a request the plugin answers (read-only), or its sign-in; else null. */
export function parseViewer(msg: unknown): {t: string; k?: string} | null {
    if (typeof msg !== 'string' || msg.length > VIEW_MSG_MAX) return null;
    let j: unknown; try { j = JSON.parse(msg); } catch { return null; }
    if (!j || typeof j !== 'object' || typeof (j as {t?: unknown}).t !== 'string') return null;
    const t = (j as {t: string}).t;
    if (t === 'view') {   // (a key, or none: then the plugin decides, by its access setting)
        const k = (j as {k?: unknown}).k;
        return k === undefined || (typeof k === 'string' && k.length <= 200) ? j as {t: string; k?: string} : null;
    }
    return REQUESTS.has(t) ? j as {t: string} : null;
}

/** A fixed-window counter: true while under the limit this second. */
export class Window {
    t = 0; n = 0; bytes = 0;
    take(now: number, limit: number, size = 0, byteLimit = Infinity): boolean {
        const s = Math.floor(now / 1000);
        if (s !== this.t) { this.t = s; this.n = 0; this.bytes = 0; }
        if (this.n >= limit || this.bytes + size > byteLimit) return false;
        this.n++; this.bytes += size; return true;
    }
}

type Role = 'host' | 'view';
interface Att { role: Role; id: string; at: number; ok?: boolean; n?: number; kh?: string; v?: string; plugin?: boolean; pending?: boolean; until?: number; who?: string }
interface Ws {
    send(m: string | ArrayBuffer | ArrayBufferView): void; close(code?: number, reason?: string): void;
    serializeAttachment(a: unknown): void; deserializeAttachment(): unknown;
}
interface Storage {
    get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<boolean>;
    deleteAll(): Promise<void>; setAlarm(at: number): Promise<void>;
}
interface State {
    acceptWebSocket(ws: unknown, tags?: string[]): void; getWebSockets(tag?: string): Ws[];
    setWebSocketAutoResponse?(pair: unknown): void; storage?: Storage;
}
/** A revoked link's note: why it ended ("revoked" or "expired") and when. */
interface Gone { why: 'revoked' | 'expired'; at: number }

const att = (ws: Ws) => (ws.deserializeAttachment() ?? {}) as Att;
const shut = (ws: Ws, code: number, why: string) => { try { ws.close(code, why); } catch { /* already closed */ } };
const say = (ws: Ws, m: string | ArrayBuffer | ArrayBufferView) => { try { ws.send(m); } catch { /* closing */ } };
const closeGone = (ws: Ws, why: Gone['why']) => shut(ws, why === 'expired' ? 4010 : 4001, why === 'expired' ? 'The link has expired' : 'The link was revoked');


export class Relay {
    private next = 0;
    private rates = new WeakMap<object, Window>();
    private state: State;
    constructor(state: State, _env: unknown) {
        this.state = state;
        try { state.setWebSocketAutoResponse?.(new WebSocketRequestResponsePair('ping', 'pong')); } catch { /* (tests) */ }
    }

    async fetch(req: Request): Promise<Response> {
        const m = new URL(req.url).pathname.match(/^\/api\/relay\/([A-Za-z0-9_-]{22})\/(host|view)$/);
        if (!m) return new Response('No such link.', {status: 404});
        const id = m[1], role = m[2] as Role;
        if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('A WebSocket is needed.', {status: 426});
        this.sweep();
        const all = this.state.getWebSockets();
        if (all.filter(w => !att(w).ok).length >= MAX_PENDING) return new Response('Busy.', {status: 429});
        if (role === 'view' && this.viewers().length >= MAX_VIEWERS) return new Response('Too many viewers on this link.', {status: 429});
        const pair = new WebSocketPair(), [client, server] = Object.values(pair);
        this.state.acceptWebSocket(server, [role]);
        (server as unknown as Ws).serializeAttachment({role, id, at: Date.now()} satisfies Att);
        return new Response(null, {status: 101, webSocket: client});
    }

    private viewers(): Ws[] { return this.state.getWebSockets('view').filter(w => att(w).ok); }
    private host(): Ws | undefined { return this.state.getWebSockets('host').find(w => att(w).ok); }
    /** Connections that never signed in are closed after AUTH_MS. */
    private sweep() {
        const now = Date.now();
        for (const w of this.state.getWebSockets()) { const a = att(w); if (!a.ok && now > (a.until ?? a.at + AUTH_MS)) shut(w, 4008, 'Too slow to sign in'); }
    }
    private number(): number {
        if (!this.next) for (const w of this.state.getWebSockets('view')) this.next = Math.max(this.next, att(w).n ?? 0);
        return ++this.next;
    }
    private rate(ws: Ws): Window { let r = this.rates.get(ws); if (!r) this.rates.set(ws, r = new Window()); return r; }
    private tellHost() { const h = this.host(); if (h) say(h, JSON.stringify({t: 'viewers', n: this.viewers().length})); }

    async webSocketMessage(ws: Ws, msg: string | ArrayBuffer): Promise<void> {
        const a = att(ws);
        if (a.role === 'host') return this.fromHost(ws, a, msg);
        return this.fromViewer(ws, a, msg);
    }

    private async fromHost(ws: Ws, a: Att, msg: string | ArrayBuffer) {
        const size = typeof msg === 'string' ? msg.length : msg.byteLength;
        if (!a.ok) {
            let j: {t?: unknown; s?: unknown; kh?: unknown; v?: unknown; auth?: unknown} | null = null;
            if (typeof msg === 'string' && msg.length < 1024) try { j = JSON.parse(msg); } catch { /* bad */ }
            const plugin = j?.auth === 'plugin', kh = plugin ? '' : j?.kh;
            if (j?.t !== 'host' || typeof j.s !== 'string' || j.s.length < 32 || (!plugin && (typeof kh !== 'string' || !/^[0-9a-f]{64}$/.test(kh)))) return shut(ws, 4003, 'Bad sign-in');
            if (await linkIdOf(j.s) !== a.id) return shut(ws, 4003, 'Not this link\'s server');
            for (const o of this.state.getWebSockets('host')) if (o !== ws) shut(o, 4009, 'Replaced by a new connection');
            if (await this.tomb()) await this.state.storage?.delete('gone');   // (signed in again: not revoked after all)
            ws.serializeAttachment({...a, ok: true, kh: kh as string, plugin, v: String(j.v ?? '').slice(0, 32)} satisfies Att);
            for (const v of this.state.getWebSockets('view')) {
                const va = att(v);
                if (va.pending) { if (plugin) say(ws, JSON.stringify({t: 'auth', v: va.n, kh: va.kh ?? '', verify: !va.kh})); else shut(v, 4004, 'The server reconnected'); continue; }
                if (!va.ok) continue;
                if (plugin) {   // (the plugin decides again: until it says otherwise they stay)
                    say(v, JSON.stringify({t: 'relay', host: true, n: va.n}));
                    say(ws, JSON.stringify({t: 'auth', v: va.n, kh: va.kh ?? '', verify: false, again: true}));
                } else if (va.kh !== kh) shut(v, 4003, 'The key changed');   // (a new key since they signed in: they're out)
                else say(v, JSON.stringify({t: 'relay', host: true, n: va.n}));
            }
            this.tellHost();
            return;
        }
        if (!this.rate(ws).take(Date.now(), HOST_PER_SECOND, size, HOST_BYTES_PER_SECOND)) return;   // (over the limit: dropped)
        if (typeof msg !== 'string') {
            if (msg.byteLength < 4) return;
            const n = new DataView(msg).getUint32(0), body = msg.slice(4);
            for (const v of this.viewers()) if (!n || att(v).n === n) say(v, body);
            return;
        }
        const routed = splitRouted(msg);
        if (routed) { const [n, body] = routed; for (const v of this.viewers()) if (!n || att(v).n === n) say(v, body); return; }
        let j: {t?: unknown; v?: unknown; code?: unknown; why?: unknown; who?: unknown; token?: unknown; ttl?: unknown} | null = null;
        try { j = JSON.parse(msg); } catch { /* ignored */ }
        if (j && (j.t === 'admit' || j.t === 'deny' || j.t === 'code') && a.plugin) {
            const v = this.state.getWebSockets('view').find(w => att(w).n === j.v && (att(w).ok || att(w).pending)); if (!v) return;
            const va = att(v);
            if (j.t === 'deny') return shut(v, DENY_CODES.has(j.code as number) ? j.code as number : 4003, String(j.why ?? 'Not allowed').slice(0, 120));
            if (j.t === 'code') {   // (shown on the page while it waits; it may wait as long as the code lasts)
                if (!va.pending || typeof j.code !== 'string' || !/^[A-Z0-9]{4,12}$/.test(j.code)) return;
                const ttl = Math.min(CODE_MS_MAX, Math.max(10000, Number(j.ttl) * 1000 || 120000));
                v.serializeAttachment({...va, until: Date.now() + ttl + 5000} satisfies Att);
                return say(v, JSON.stringify({t: 'code', code: j.code, ttl: ttl / 1000}));
            }
            const who = typeof j.who === 'string' ? j.who.slice(0, 32) : undefined, token = typeof j.token === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(j.token) ? j.token : undefined;
            const was = va.ok;
            v.serializeAttachment({...va, ok: true, pending: false, until: undefined, who, kh: token ? await keyHashOf(token) : va.kh} satisfies Att);
            if (!was || token || who) say(v, JSON.stringify({t: 'relay', host: true, n: va.n, ...(who ? {who} : {}), ...(token ? {token} : {})}));
            if (!was) this.tellHost();
            return;
        }
        if (j?.t === 'revoke') {
            const why = (j as {why?: unknown}).why === 'expired' ? 'expired' : 'revoked';
            try { await this.state.storage?.put('gone', {why, at: Date.now()} satisfies Gone); await this.state.storage?.setAlarm(Date.now() + TOMBSTONE_MS); }
            catch { /* (not kept: pages opening it later wait as if the server were offline) */ }
            for (const v of this.state.getWebSockets('view')) closeGone(v, why);
            shut(ws, 1000, 'Revoked');
        }
    }

    private async fromViewer(ws: Ws, a: Att, msg: string | ArrayBuffer) {
        if (!this.rate(ws).take(Date.now(), VIEW_PER_SECOND)) return;
        const j = parseViewer(msg);
        if (!j) return shut(ws, 4008, 'Not a request this relay passes on');
        if (!a.ok) {
            if (j.t !== 'view') return shut(ws, 4003, 'Sign in first');
            const h = this.host();
            if (!h) {
                const g = await this.tomb();
                return g ? closeGone(ws, g.why) : shut(ws, 4004, 'The server isn\'t connected');
            }
            const kh = j.k ? await keyHashOf(j.k) : '', ha = att(h);
            if (a.pending) return;   // (asked already: waiting for the plugin)
            const n = this.number();
            if (ha.plugin) {   // the plugin decides (admit, deny or a code to show)
                ws.serializeAttachment({...a, pending: true, n, kh} satisfies Att);
                say(h, JSON.stringify({t: 'auth', v: n, kh, verify: !j.k || !!(j as {verify?: unknown}).verify}));
                return;
            }
            if (kh !== ha.kh) return shut(ws, 4003, 'Wrong key');
            ws.serializeAttachment({...a, ok: true, n, kh} satisfies Att);
            say(ws, JSON.stringify({t: 'relay', host: true, n}));
            this.tellHost();
            return;
        }
        if (j.t === 'view') return;
        const h = this.host();
        if (!h) return say(ws, JSON.stringify({t: 'relay', host: false, n: a.n}));
        say(h, `${a.n}:${msg as string}`);
    }

    /** The link's note, if it was revoked (within TOMBSTONE_MS). */
    private async tomb(): Promise<Gone | undefined> {
        try { const g = await this.state.storage?.get<Gone>('gone'); return g && Date.now() - g.at < TOMBSTONE_MS ? g : undefined; } catch { return undefined; }
    }
    /** The alarm set when a link is revoked: its note goes. */
    async alarm(): Promise<void> { await this.state.storage?.deleteAll(); }

    async webSocketClose(ws: Ws, code: number, reason: string): Promise<void> { this.gone(ws); shut(ws, code === 1005 ? 1000 : code, reason); }
    async webSocketError(ws: Ws): Promise<void> { this.gone(ws); }
    private gone(ws: Ws) {
        const a = att(ws);
        if (a.pending && a.role === 'view') {   // (a page that was signing in: the plugin forgets its code)
            a.pending = false; try { ws.serializeAttachment(a); } catch { /* closed */ }
            const h = this.host(); if (h) say(h, JSON.stringify({t: 'gone', v: a.n}));
            return;
        }
        if (!a.ok) return;
        a.ok = false; try { ws.serializeAttachment(a); } catch { /* closed */ }
        if (a.role === 'host') { for (const v of this.viewers()) say(v, JSON.stringify({t: 'relay', host: false, n: att(v).n})); }
        else { const h = this.host(); if (h) { say(h, JSON.stringify({t: 'gone', v: a.n})); this.tellHost(); } }
    }
}
