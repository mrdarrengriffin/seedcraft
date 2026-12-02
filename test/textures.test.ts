// The textures profile property → skin, model, cape (worker/mojang.ts). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeTextures, dash, undash, UUID, NAME} from '../worker/mojang.ts';

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');

test('classic skin and a cape; http links become https', () => {
    const v = b64({timestamp: 1, profileId: '069a79f444e94726a5befca90e38aaf5', profileName: 'Notch', textures: {
        SKIN: {url: 'http://textures.minecraft.net/texture/292009a4925b58f02c77dadc3ecef07ea4c7472f64e0fdc32ce5522489362680'},
        CAPE: {url: 'http://textures.minecraft.net/texture/2340c0e03dd24a11b15a8b33c2a7e9e32abb2051b2481d0ba7defd635ca7a933'}}});
    const t = decodeTextures(v);
    assert.deepEqual(t.skin, {url: 'https://textures.minecraft.net/texture/292009a4925b58f02c77dadc3ecef07ea4c7472f64e0fdc32ce5522489362680', model: 'classic'});
    assert.equal(t.cape?.url, 'https://textures.minecraft.net/texture/2340c0e03dd24a11b15a8b33c2a7e9e32abb2051b2481d0ba7defd635ca7a933');
});

test('slim model, no cape', () => {
    const t = decodeTextures(b64({textures: {SKIN: {url: 'https://textures.minecraft.net/texture/abc', metadata: {model: 'slim'}}}}));
    assert.equal(t.skin?.model, 'slim');
    assert.equal(t.cape, null);
});

test('no textures: a default skin', () => {
    assert.deepEqual(decodeTextures(b64({textures: {}})), {skin: null, cape: null});
});

test('a profile name with non-ASCII bytes survives the base64 decode', () => {
    const t = decodeTextures(b64({profileName: 'Zoë', textures: {SKIN: {url: 'http://textures.minecraft.net/texture/ü'}}}));
    assert.equal(t.skin?.url, 'https://textures.minecraft.net/texture/ü');
});

test('UUIDs and names', () => {
    assert.equal(dash('069a79f444e94726a5befca90e38aaf5'), '069a79f4-44e9-4726-a5be-fca90e38aaf5');
    assert.equal(undash('069A79F4-44E9-4726-A5BE-FCA90E38AAF5'), '069a79f444e94726a5befca90e38aaf5');
    assert.ok(UUID.test('069a79f4-44e9-4726-a5be-fca90e38aaf5') && UUID.test('069a79f444e94726a5befca90e38aaf5'));
    assert.ok(NAME.test('jeb_') && !NAME.test('no spaces') && !NAME.test('waytoolongname_12345'));
});
