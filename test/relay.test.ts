// The Server map's relay (worker/relay.ts): sign-in, keys, routing and limits, with stand-in sockets. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Relay, linkIdOf, keyHashOf, splitRouted, parseViewer, Window, LINK_ID, VIEW_PER_SECOND} from '../worker/relay.ts';

class Sock {
    sent: unknown[] = []; closed: [number, string] | null = null; att: unknown;
    tag: string;
    constructor(tag: string, att: object) { this.tag = tag; this.att = att; }
    send(m: unknown) { if (this.closed) throw new Error('closed'); this.sent.push(m); }
    close(code = 1000, why = '') { this.closed ??= [code, why]; }
    serializeAttachment(a: unknown) { this.att = structuredClone(a); }
    deserializeAttachment() { return this.att; }
    last() { return this.sent.at(-1); }
}
class Store extends Map<string, unknown> {
    alarm = 0;
    async get<T>(k: string) { return super.get(k) as T; }
    async put(k: string, v: unknown) { this.set(k, structuredClone(v)); }
    async deleteAll() { this.clear(); }
    async setAlarm(t: number) { this.alarm = t; }
}
function relay(storage = false) {
    const socks: Sock[] = [], store = new Store();
    const state = {acceptWebSocket() {}, getWebSockets: (tag?: string) => socks.filter(s => !s.closed && (!tag || s.tag === tag)), storage: storage ? store : undefined};
    return {r: new Relay(state as never, {}), socks, store, add(tag: 'host' | 'view', id: string) { const s = new Sock(tag, {role: tag, id, at: Date.now()}); socks.push(s); return s; }};
}
const SECRET = 'a'.repeat(43), KEY = 'k'.repeat(32);

test('a link id is the first 16 bytes of the secret\'s SHA-256, base64url, as the plugin makes it', async () => {
    const id = await linkIdOf('abc');
    assert.match(id, LINK_ID);
    assert.equal(id, 'ungWv48Bz-pBQUDeXa4iIw');   // SHA-256("abc") = ba7816bf8f01cfea414140de5dae2223…
    assert.equal(await keyHashOf('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('routed messages and page requests are parsed strictly', () => {
    assert.deepEqual(splitRouted('3:{"r":1}'), [3, '{"r":1}']);
    assert.deepEqual(splitRouted('0:{}'), [0, '{}']);
    assert.equal(splitRouted('{"t":"revoke"}'), null);
    assert.equal(splitRouted('-1:{}'), null);
    assert.deepEqual(parseViewer('{"t":"chunks","dim":"overworld","c":[1,2,-1],"r":5}')?.t, 'chunks');
    assert.equal(parseViewer('{"t":"setblock"}'), null);   // (read-only: only info, region and chunk pass)
    assert.equal(parseViewer('{"t":"view"}')?.t, 'view');   // (no key: the plugin decides)
    assert.equal(parseViewer('{"t":"view","k":5}'), null);
    assert.equal(parseViewer('x'.repeat(1100)), null);
    assert.equal(parseViewer(new ArrayBuffer(4)), null);
});

test('a fixed window counts messages and bytes per second', () => {
    const w = new Window();
    for (let i = 0; i < 3; i++) assert.equal(w.take(1000, 3), true);
    assert.equal(w.take(1500, 3), false);
    assert.equal(w.take(2000, 3), true);
    assert.equal(w.take(2000, 9, 10, 10), true);
    assert.equal(w.take(2000, 9, 1, 10), false);
});

test('host signs in with its secret; a page with the right key gets requests through and answers back', async () => {
    const id = await linkIdOf(SECRET), {r, add} = relay();
    const host = add('host', id);
    await r.webSocketMessage(host as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY), v: '0.2'}));
    assert.equal(host.closed, null);
    assert.deepEqual(JSON.parse(host.last() as string), {t: 'viewers', n: 0});
    const page = add('view', id);
    await r.webSocketMessage(page as never, JSON.stringify({t: 'view', k: KEY}));
    assert.deepEqual(JSON.parse(page.last() as string), {t: 'relay', host: true, n: 1});
    assert.deepEqual(JSON.parse(host.last() as string), {t: 'viewers', n: 1});
    await r.webSocketMessage(page as never, '{"t":"chunks","dim":"overworld","c":[0,0,-1],"r":7}');
    assert.equal(host.last(), '1:{"t":"chunks","dim":"overworld","c":[0,0,-1],"r":7}');
    await r.webSocketMessage(host as never, '1:{"r":7,"missing":true}');
    assert.equal(page.last(), '{"r":7,"missing":true}');
    const bin = new Uint8Array([0, 0, 0, 1, 9, 8, 7]).buffer;
    await r.webSocketMessage(host as never, bin);
    assert.deepEqual([...new Uint8Array(page.last() as ArrayBuffer)], [9, 8, 7]);
    await r.webSocketMessage(host as never, '0:{"t":"players"}');   // (0: every page)
    assert.equal(page.last(), '{"t":"players"}');
});

test('wrong secret, wrong key, no server and revoke all close the connection', async () => {
    const id = await linkIdOf(SECRET), {r, add} = relay();
    const thief = add('host', id);
    await r.webSocketMessage(thief as never, JSON.stringify({t: 'host', s: 'b'.repeat(43), kh: await keyHashOf(KEY)}));
    assert.equal(thief.closed?.[0], 4003);
    const early = add('view', id);
    await r.webSocketMessage(early as never, JSON.stringify({t: 'view', k: KEY}));
    assert.equal(early.closed?.[0], 4004);
    const host = add('host', id);
    await r.webSocketMessage(host as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY)}));
    const bad = add('view', id);
    await r.webSocketMessage(bad as never, JSON.stringify({t: 'view', k: 'nope'}));
    assert.equal(bad.closed?.[0], 4003);
    const page = add('view', id);
    await r.webSocketMessage(page as never, JSON.stringify({t: 'view', k: KEY}));
    await r.webSocketMessage(page as never, '{"t":"chunks","r":1}');
    await r.webSocketMessage(host as never, '{"t":"revoke"}');
    assert.equal(page.closed?.[0], 4001);
});

test('a page sending too much has the excess dropped', async () => {
    const id = await linkIdOf(SECRET), {r, add} = relay();
    const host = add('host', id);
    await r.webSocketMessage(host as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY)}));
    const page = add('view', id);
    await r.webSocketMessage(page as never, JSON.stringify({t: 'view', k: KEY}));
    const before = host.sent.length;
    for (let i = 0; i < VIEW_PER_SECOND * 2; i++) await r.webSocketMessage(page as never, `{"t":"chunks","r":${i}}`);
    assert.ok(host.sent.length - before < VIEW_PER_SECOND, `${host.sent.length - before} passed`);
});

test('a page stays signed in across the server reconnecting with the same key, and is told when it goes', async () => {
    const id = await linkIdOf(SECRET), {r, add} = relay();
    const h1 = add('host', id);
    await r.webSocketMessage(h1 as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY)}));
    const page = add('view', id);
    await r.webSocketMessage(page as never, JSON.stringify({t: 'view', k: KEY}));
    h1.close(1006); await r.webSocketClose(h1 as never, 1006, '');
    assert.deepEqual(JSON.parse(page.last() as string), {t: 'relay', host: false, n: 1});
    const h2 = add('host', id);
    await r.webSocketMessage(h2 as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY)}));
    assert.deepEqual(JSON.parse(page.last() as string), {t: 'relay', host: true, n: 1});
    assert.equal(page.closed, null);
});

test('a revoked link is remembered as revoked (or expired), so a page opening it later is told so, not left waiting', async () => {
    const id = await linkIdOf(SECRET), {r, add, store} = relay(true);
    const host = add('host', id);
    await r.webSocketMessage(host as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY)}));
    await r.webSocketMessage(host as never, '{"t":"revoke"}');
    assert.equal((await store.get<{why: string}>('gone')).why, 'revoked');
    assert.ok(store.alarm > Date.now());
    const later = add('view', id);
    await r.webSocketMessage(later as never, JSON.stringify({t: 'view', k: KEY}));
    assert.equal(later.closed?.[0], 4001);
    const h2 = add('host', id);
    await r.webSocketMessage(h2 as never, JSON.stringify({t: 'host', s: SECRET, kh: await keyHashOf(KEY)}));
    await r.webSocketMessage(h2 as never, '{"t":"revoke","why":"expired"}');
    const late = add('view', id);
    await r.webSocketMessage(late as never, JSON.stringify({t: 'view', k: KEY}));
    assert.equal(late.closed?.[0], 4010);
    await r.alarm();
    assert.equal(store.size, 0);
    const fresh = add('view', id);
    await r.webSocketMessage(fresh as never, JSON.stringify({t: 'view', k: KEY}));
    assert.equal(fresh.closed?.[0], 4004);   // (the note gone: offline, as for any link)
});

test('with a plugin that decides, a page\'s sign-in goes to it, and it admits, denies or gives a code to verify with', async () => {
    const id = await linkIdOf(SECRET), {r, add} = relay();
    const host = add('host', id);
    await r.webSocketMessage(host as never, JSON.stringify({t: 'host', s: SECRET, auth: 'plugin', v: '0.3'}));
    assert.equal(host.closed, null);
    const page = add('view', id);
    await r.webSocketMessage(page as never, JSON.stringify({t: 'view', k: KEY}));
    assert.deepEqual(JSON.parse(host.last() as string), {t: 'auth', v: 1, kh: await keyHashOf(KEY), verify: false});
    await r.webSocketMessage(page as never, '{"t":"chunks","r":1}');   // (not in yet: refused)
    assert.equal(page.closed?.[0], 4003);
    const p2 = add('view', id);
    await r.webSocketMessage(p2 as never, JSON.stringify({t: 'view'}));
    assert.deepEqual(JSON.parse(host.last() as string), {t: 'auth', v: 2, kh: '', verify: true});
    await r.webSocketMessage(host as never, JSON.stringify({t: 'code', v: 2, code: 'K7QP2X', ttl: 120}));
    assert.deepEqual(JSON.parse(p2.last() as string), {t: 'code', code: 'K7QP2X', ttl: 120});
    await r.webSocketMessage(host as never, JSON.stringify({t: 'admit', v: 2, who: 'Steve', token: 't'.repeat(24)}));
    assert.deepEqual(JSON.parse(p2.last() as string), {t: 'relay', host: true, n: 2, who: 'Steve', token: 't'.repeat(24)});
    await r.webSocketMessage(p2 as never, '{"t":"chunks","r":3}');
    assert.equal(host.last(), '2:{"t":"chunks","r":3}');
    // the plugin reconnects: every page in is asked about again, by the key it was given
    const h2 = add('host', id);
    await r.webSocketMessage(h2 as never, JSON.stringify({t: 'host', s: SECRET, auth: 'plugin'}));
    const kt = await keyHashOf('t'.repeat(24));
    assert.ok(h2.sent.map(m => JSON.parse(m as string)).some(m => m.t === 'auth' && m.v === 2 && m.again && m.kh === kt));
    await r.webSocketMessage(h2 as never, JSON.stringify({t: 'deny', v: 2, code: 4013, why: 'Only while you are online'}));
    assert.equal(p2.closed?.[0], 4013);
    const p3 = add('view', id);
    await r.webSocketMessage(p3 as never, JSON.stringify({t: 'view'}));
    await r.webSocketMessage(h2 as never, JSON.stringify({t: 'deny', v: 3, code: 9999}));
    assert.equal(p3.closed?.[0], 4003);   // (only the codes pages understand)
});
