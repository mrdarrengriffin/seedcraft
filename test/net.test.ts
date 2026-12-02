// Refusing private, loopback and link-local targets (worker/net.ts). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isBlockedIP, isBlockedName, parseTarget, portAllowed, parseIPv6} from '../worker/net.ts';

test('private and special IPv4 ranges are refused', () => {
    for (const ip of ['127.0.0.1', '127.255.255.254', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
        '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1']) assert.equal(isBlockedIP(ip), true, ip);
});

test('public IPv4 is allowed', () => {
    for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '172.15.255.255', '192.169.0.1', '100.128.0.1', '209.222.115.40']) assert.equal(isBlockedIP(ip), false, ip);
});

test('IPv6: loopback, unique local, link-local, and private IPv4 inside IPv6 are refused', () => {
    for (const ip of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:192.168.1.1', '::ffff:c0a8:0101',
        '64:ff9b::10.0.0.1', '2002:c0a8:0101::1', '2001:db8::1']) assert.equal(isBlockedIP(ip), true, ip);
    for (const ip of ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8']) assert.equal(isBlockedIP(ip), false, ip);
    assert.deepEqual(parseIPv6('::ffff:1.2.3.4'), [0, 0, 0, 0, 0, 0xffff, 0x0102, 0x0304]);
    assert.equal(parseIPv6('1::2::3'), null);
});

test('names that are never public', () => {
    for (const h of ['localhost', 'foo.localhost', 'nas.local', 'printer', 'box.internal', 'router.lan', 'x.home.arpa', '127.0.0.1', '192.168.1.1']) assert.equal(isBlockedName(h), true, h);
    for (const h of ['mc.hypixel.net', 'play.cubecraft.net', '8.8.8.8']) assert.equal(isBlockedName(h), false, h);
});

test('addresses and ports', () => {
    assert.deepEqual(parseTarget('mc.hypixel.net'), {host: 'mc.hypixel.net', port: null});
    assert.deepEqual(parseTarget('Play.CubeCraft.net:25565'), {host: 'play.cubecraft.net', port: 25565});
    assert.deepEqual(parseTarget('[::1]:25565'), {host: '::1', port: 25565});
    assert.deepEqual(parseTarget('192.168.1.1'), {host: '192.168.1.1', port: null});
    assert.equal(parseTarget('bad host!'), null);
    assert.equal(parseTarget('a.b:notaport'), null);
    assert.equal(portAllowed(25565), true);
    assert.equal(portAllowed(80), false);
    assert.equal(portAllowed(22), false);
    assert.equal(portAllowed(65536), false);
});
