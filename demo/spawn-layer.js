// spawn-layer.js — the Explorer's "World spawn" map layer (ui.js checkbox #layerSpawn): the seed's world spawn, worked out as
// the Spawn tool does it (spawn-api.js SpawnWorker → spawn-worker.js → spawn.js), marked on the map and in 3D (markers.js).
// Overworld only. It follows the seed, the game version and the world type: all three are in the Explorer's world generator
// data (main.js genPack, which carries #type), so a new pack or seed asks the worker again.
//
// Two steps, as in the game: the climate search picks the spawn chunk (fast, from the world generator's data alone), then the
// chunks around it are generated in full (features and structures, so the structure templates must be in) and the first
// column a player can stand on is the spawn block, what the server writes to level.dat. Until that's done the marker is the
// chunk's, and says so. Checked against level.dat of the reference server worlds: tools/vtest/spawn-test.mjs --full.
import {SpawnWorker} from './spawn-api.js';
import {isLegacyWorldgen} from './vanilla/version.js';
import {setMarkers, showGroup} from './markers.js';
import {track, trackOnce, secondsBucket} from './track.js';

const app = () => globalThis.__app;
const box = document.getElementById('layerSpawn');
const store = {get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } }};
const fmt = v => (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-GB');
if (box) {
    box.checked = store.get('seedx-spawn') !== '0';   // on by default
    box.addEventListener('change', () => { store.set('seedx-spawn', box.checked ? '1' : '0'); track('Explorer spawn layer', {on: box.checked ? 'yes' : 'no'}); update(); });
}

let worker = null, sentPack = null, sentTemplates = false, want = '', result = null, seq = 0;
/** The spawn found for the current seed and data: {seed, pos: [x, y, z], chunk, fallback} or null (save-open.js compares). */
export const currentSpawn = () => result?.key === want ? result : null;

function goTo(x, z) { app()?.goto(x, z); }
function show(r) {
    if (!r) { setMarkers('spawn', []); return; }
    if (r.pos) {
        const [x, y, z] = r.pos;
        setMarkers('spawn', [{x: x + 0.5, y, z: z + 0.5, dim: 'overworld', seed: r.seed, kind: 'spawn', label: 'World spawn',
            tip: `World spawn: ${fmt(x)}, ${fmt(z)}\n` + (r.fallback ? `Y ${y}: no dry block near the spawn chunk, so the game's fallback spot` : `Y ${y}, the block a new world's server picks.`)
                + ` New players appear up to 10 blocks from it (the respawn_radius game rule); /setworldspawn moves it.`,
            onClick: () => goTo(x, z)}]);
    } else {
        const x0 = r.chunk[0] * 16, z0 = r.chunk[1] * 16;
        setMarkers('spawn', [{x: x0 + 8, y: 64, z: z0 + 8, dim: 'overworld', seed: r.seed, kind: 'spawn', label: 'World spawn', pending: true,
            tip: `World spawn: in the chunk from ${fmt(x0)}, ${fmt(z0)} to ${fmt(x0 + 15)}, ${fmt(z0 + 15)}\nThe game's spawn chunk. Working out the exact block…`,
            onClick: () => goTo(x0 + 8, z0 + 8)}]);
    }
}

async function update() {
    const a = app();
    const on = !!box?.checked, pack = a?.genPack;
    showGroup('spawn', on);
    // nothing to do: off, the stand-in world (no exact generator), or not in the overworld (the marker hides itself there)
    if (!on || !a?.exact || !pack || a.dimension !== 'overworld') return;
    // a superflat world: its spawn isn't worked out here (the port's spawn search is the noise worlds')
    if (pack.worldType === 'flat') { if (want !== 'flat') { want = 'flat'; result = null; setMarkers('spawn', []); } return; }
    // an older game version (before 26.3): its spawn search (Climate.findSpawnPosition) isn't ported yet
    if (isLegacyWorldgen(pack.version ?? '26.3')) { if (want !== 'legacy') { want = 'legacy'; result = null; setMarkers('spawn', []); } return; }
    const templates = (pack.templates ?? 0) >= 2, key = a.seed + '|' + (pack.worldType ?? 'normal') + '|' + (pack.biome ?? '') + '|' + (pack.code ?? '') + '|' + pack.version + '|' + (templates ? 2 : 0);
    if (key === want) return;
    want = key;
    const seed = a.seed, my = ++seq, t0 = performance.now();
    worker ??= new SpawnWorker();
    if (sentPack !== pack || sentTemplates !== templates) { worker.data(pack, templates); sentPack = pack; sentTemplates = templates; }
    try {
        const o = await worker.ask({op: 'origin', seed});
        if (my !== seq) return;
        result = {key, seed, chunk: [o.origin.cx, o.origin.cz]}; show(result);
        if (!templates) return;   // the exact block waits for the structure templates (update() runs again when they're in)
        const s = await worker.ask({op: 'spawn', seed});
        if (my !== seq) return;
        result = {key, seed, pos: s.spawn.pos, chunk: s.spawn.chunk, fallback: s.spawn.fallback}; show(result);
        trackOnce('Explorer spawn', {result: s.spawn.fallback ? 'fallback' : 'found', seconds: secondsBucket((performance.now() - t0) / 1000)});
        dispatchEvent(new CustomEvent('app-spawn', {detail: result}));
    } catch (e) {
        if (my !== seq) return;
        console.warn('world spawn', e);
        trackOnce('Explorer spawn', {result: 'failed'});
        want = '';   // tried again with the next change
    }
}
// the seed, data, dimension or world can change at any time (main.js has no event for each): a cheap look twice a second.
// The first answer waits a moment after the map's data is in, so the map's own workers start first.
let readyAt = 0;
setInterval(() => {
    const a = app();
    if (!a?.genPack) { readyAt = 0; return; }
    readyAt ||= performance.now();
    if (performance.now() - readyAt > 1500) update();
}, 500);
