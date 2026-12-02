// VarInt and packet framing for the server list ping (worker/ping.ts). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeVarInt, readVarInt, writeString, packet, handshake, statusRequest, pingPacket, takePackets, readString} from '../worker/ping.ts';

test('VarInt: the protocol documentation examples', () => {
    const cases: [number, number[]][] = [
        [0, [0x00]], [1, [0x01]], [2, [0x02]], [127, [0x7f]], [128, [0x80, 0x01]], [255, [0xff, 0x01]], [25565, [0xdd, 0xc7, 0x01]],
        [2097151, [0xff, 0xff, 0x7f]], [2147483647, [0xff, 0xff, 0xff, 0xff, 0x07]], [-1, [0xff, 0xff, 0xff, 0xff, 0x0f]], [-2147483648, [0x80, 0x80, 0x80, 0x80, 0x08]],
    ];
    for (const [n, bytes] of cases) {
        assert.deepEqual(writeVarInt(n), bytes, `write ${n}`);
        assert.deepEqual(readVarInt(new Uint8Array(bytes)), [n, bytes.length], `read ${n}`);
    }
});

test('VarInt: incomplete and over-long input', () => {
    assert.equal(readVarInt(new Uint8Array([0x80])), null);
    assert.equal(readVarInt(new Uint8Array([])), null);
    assert.throws(() => readVarInt(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x01])));
});

test('String: VarInt byte length then UTF-8', () => {
    assert.deepEqual(writeString('abc'), [3, 97, 98, 99]);
    assert.deepEqual(writeString('§'), [2, 0xc2, 0xa7]);
});

test('handshake, status request and ping bytes', () => {
    const h = handshake('localhost', 25565, 773);
    // [len][0x00][773 = 0x85 0x06][9 "localhost"][0x63 0xdd][0x01]
    assert.deepEqual([...h], [16, 0x00, 0x85, 0x06, 9, ...Buffer.from('localhost'), 0x63, 0xdd, 0x01]);
    assert.deepEqual([...handshake('a.b', 25565)].slice(2, 7), [0xff, 0xff, 0xff, 0xff, 0x0f], 'protocol -1');
    assert.deepEqual([...statusRequest()], [1, 0]);
    assert.deepEqual([...pingPacket(0x0102030405060708n)], [9, 1, 1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual([...packet(0x10, [1, 2])], [3, 0x10, 1, 2]);
});

test('takePackets splits a stream and keeps a partial packet', () => {
    const json = '{"description":"Hi §ethere","players":{"max":20,"online":1}}';
    const status = packet(0x00, writeString(json)), pong = pingPacket(42n);
    const all = new Uint8Array([...status, ...pong]);
    const one = takePackets(all.subarray(0, status.length + 3));
    assert.equal(one.packets.length, 1);
    assert.equal(one.packets[0].id, 0);
    assert.equal(readString(one.packets[0].data), json);
    assert.equal(one.rest.length, 3);
    const both = takePackets(all);
    assert.deepEqual(both.packets.map(p => p.id), [0, 1]);
    assert.equal(both.rest.length, 0);
    // a long answer: the length prefix itself spans several bytes
    const big = packet(0x00, writeString('x'.repeat(40000)));
    assert.equal(takePackets(big.subarray(0, 2)).packets.length, 0);
    assert.equal(readString(takePackets(big).packets[0].data).length, 40000);
});
