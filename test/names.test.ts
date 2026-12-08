// Past names from Crafty's player answer (worker/names.ts). Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCraftyNames} from '../worker/names.ts';

const uuid = 'ec70bcaf702f4bb8b48d276fa52a780c';
const answer = (usernames: unknown[], id = 'ec70bcaf-702f-4bb8-b48d-276fa52a780c') => ({success: true, data: {uuid: id, username: 'Dream', usernames}});

test('newest name first, the first name (no date) last', () => {
    const names = parseCraftyNames(answer([
        {username: 'DeltaNinja', changed_at: '2012-01-10T01:00:00.000+01:00', hidden: false},
        {username: 'Firstname', changed_at: null, hidden: false},
        {username: 'Dream', changed_at: '2023-08-06T23:31:18.381+02:00', hidden: false},
    ]), uuid);
    assert.deepEqual(names, [
        {name: 'Dream', since: '2023-08-06T21:31:18.381Z'},
        {name: 'DeltaNinja', since: '2012-01-10T00:00:00.000Z'},
        {name: 'Firstname', since: null},
    ]);
});

test('names the player has hidden are left out', () => {
    const names = parseCraftyNames(answer([{username: 'Dream', changed_at: null, hidden: false}, {username: 'Secret', changed_at: '2020-01-01T00:00:00Z', hidden: true}]), uuid);
    assert.deepEqual(names?.map(n => n.name), ['Dream']);
});

test('another player, a malformed answer or a non-name is refused', () => {
    assert.equal(parseCraftyNames(answer([], '61699b2e-d327-4a01-9f1e-0ea8c3f06bc6'), uuid), null);
    assert.equal(parseCraftyNames({success: false}, uuid), null);
    assert.equal(parseCraftyNames(null, uuid), null);
    assert.deepEqual(parseCraftyNames(answer([{username: '<script>', changed_at: null}]), uuid), []);
});
