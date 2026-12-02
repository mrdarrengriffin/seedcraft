// The game's blocklist candidates and their SHA-1 (src/lib/blocked.ts). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blockCandidates, sha1Hex, checkBlocked} from '../src/lib/blocked.ts';

test('host names: the name, then *. wildcards down to the top-level domain', () => {
    assert.deepEqual(blockCandidates('Play.Example.NET.'), ['play.example.net', '*.play.example.net', '*.example.net', '*.net']);
    assert.deepEqual(blockCandidates('localhost'), ['localhost', '*.localhost']);
});

test('IPv4: the address, then a.b.c.*, a.b.*, a.*', () => {
    assert.deepEqual(blockCandidates('192.0.2.10'), ['192.0.2.10', '192.0.2.*', '192.0.*', '192.*']);
});

test('SHA-1 hex (WebCrypto)', async () => {
    assert.equal(await sha1Hex('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
    assert.equal(await sha1Hex(''), 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
});

test('a wildcard hash blocks every subdomain', async () => {
    const list = new Set([await sha1Hex('*.example.net')]);
    assert.equal((await checkBlocked('mc.example.net', list)).blocked, true);
    assert.equal((await checkBlocked('example.net', list)).blocked, true, '*.example.net also covers the bare name');
    assert.equal((await checkBlocked('example.org', list)).blocked, false);
    const r = await checkBlocked('a.b.example.net', list);
    assert.deepEqual(r.rows.filter(x => x.blocked).map(x => x.pattern), ['*.example.net']);
});
