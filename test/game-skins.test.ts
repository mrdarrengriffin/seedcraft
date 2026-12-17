// The default skin the game gives a player with no skin of their own (issue #78). The 26.4 client's DefaultPlayerSkin.get
// is DEFAULT_SKINS[Math.floorMod(uuid.hashCode(), 18)], over the table slim alex…zuri then wide alex…zuri. The expected
// indices below were printed by Java itself (java.util.UUID.hashCode and Math.floorMod), one UUID per table entry plus the
// edge cases; the same check over 200,000 random UUIDs found no difference.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultFor, DEFAULT_IDS} from '../src/lib/game-skins.ts';

const JAVA: [string, number][] = [
    ['069a79f4-44e9-4726-a5be-fca90e38aaf5', 0],
    ['00000000-0000-0000-0000-000000000000', 0],
    ['ffffffff-ffff-ffff-ffff-ffffffffffff', 0],
    ['853c80ef-3c37-49fd-aa49-938b674adae6', 1],
    ['32e6f60b-98dd-a34f-a546-128d4d74ad63', 2],
    ['e6b198d0-e2b3-2005-ea53-afe3e1895ead', 3],
    ['b96e43e4-bd65-2d75-c96d-265ce328fdeb', 4],
    ['ed85009e-cc2d-db89-199c-bb80b430a964', 5],
    ['6464e646-3c60-c892-454b-992642a465a8', 6],
    ['51bb14ed-c9f7-1a1e-4e8d-4387edcc258f', 7],
    ['a28088c5-8a91-d787-70e2-eb24aebeeb94', 8],
    ['e97f5fc7-b9b1-45b7-a204-f9be32ba9041', 9],
    ['fe3ddc0f-8aee-afd2-20b2-d1c0d98dafdf', 10],
    ['7fbe55a6-35de-7bf1-ece2-f9b66530bc2e', 11],
    ['dd9a581f-a6a6-479f-0591-4bf5592d65f1', 12],
    ['ab68733e-3b57-46df-9cb3-905812a6cff2', 13],
    ['d6e4a9c4-1ee7-f4ef-706c-c7f236f62423', 14],
    ['88b6e86c-fc85-6f68-45bb-981d41865afe', 15],
    ['77b8305b-b827-dfe9-857e-83da199b6856', 16],
    ['6a2a632a-4b61-cdd5-7821-940c25873d14', 17],
];

test('the table is in the game\'s order: slim then wide, alphabetical, Steve classic at 15', () => {
    assert.equal(DEFAULT_IDS.length, 18);
    assert.equal(DEFAULT_IDS[0], 'slim/alex');
    assert.equal(DEFAULT_IDS[6], 'slim/steve');
    assert.equal(DEFAULT_IDS[9], 'wide/alex');
    assert.equal(DEFAULT_IDS[15], 'wide/steve');
});

test('defaultFor matches Java\'s floorMod(uuid.hashCode(), 18), with or without dashes, any case', () => {
    for (const [uuid, i] of JAVA) {
        for (const form of [uuid, uuid.replace(/-/g, ''), uuid.toUpperCase()]) assert.equal(defaultFor(form), DEFAULT_IDS[i], form);
    }
});
