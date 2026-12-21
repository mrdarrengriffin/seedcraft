// save-open.js — "Open your world" in the Explorer's Game data section (ui.js #saveBox): the visitor picks a save (a folder with
// <input webkitdirectory>, or a .zip of one); save.js reads its level.dat, world_gen_settings.dat,
// player files and usercache.json, and the Explorer switches to that world (seed, version, world type), marks each player on the
// map (markers.js) and lists them with "Go to". Step 1 of GitHub issue #3; step 2, "Show my world's blocks" (save-blocks.js), is below.
//
// Everything stays in the browser: the files are read here and never sent anywhere. A version or world type change reloads
// the page (main.js starts again with the new #version / #type); what was read crosses that one reload in sessionStorage and
// is deleted as soon as it's read back.
import {setMarkers} from './markers.js';
import {flatParams, flatSpecOf} from './exact.js';
import {flatString, flatLinkSettings} from './flat-string.js';
import {track} from './track.js';
import {currentSpawn} from './spawn-layer.js';
import {packIdsOf} from './pack-ids.js';

const $ = id => document.getElementById(id);
const app = () => globalThis.__app;
const HANDOFF = 'seedcraft-open-save';
const DIMS = {overworld: 'Overworld', nether: 'Nether', end: 'The End'};
const TYPES = {normal: 'Default', large_biomes: 'Large Biomes', amplified: 'Amplified', single_biome: 'Single Biome', flat: 'Superflat'};
const fmt = v => (v < 0 ? '−' : '') + Math.abs(Math.floor(v)).toLocaleString('en-GB');
const label = b => b.replace(/^minecraft:/, '').split('_').map((w, i) => i ? w : w[0].toUpperCase() + w.slice(1)).join(' ');
const playersBucket = n => n === 0 ? '0' : n === 1 ? '1' : n <= 5 ? '2–5' : n <= 20 ? '6–20' : '21+';
/** The older releases the Explorer generates exactly (demo/vanilla/version.js EXACT_LEGACY_VERSIONS; the same list as
 *  src/data/versions.ts EXACT_VERSIONS): a save from one of them opens in its own version. */
const OLDER = ['26.2', '26.1.2', '26.1.1', '26.1', '1.21.11', '1.21.10', '1.21.9', '1.21.8', '1.21.7', '1.21.6', '1.21.5', '1.21.4', '1.21.3',
  '1.21.2', '1.21.1', '1.21', '1.20.6', '1.20.5', '1.20.4', '1.20.3', '1.20.2', '1.20.1', '1.20'];
/** The versions whose worlds the Explorer generates exactly: a save from another is shown as the version in use makes its seed. */
const exactVersion = v => /^26\.[34](\.\d+)?(-(pre|rc)-?\d+)?$/.test(v ?? '') || OLDER.includes(v);
const major = v => /^26\.[34]/.exec(v ?? '')?.[0] ?? null;

let save = null;   // what was read: save.js readSave()

function status(text) { const el = $('saveStatus'); el.hidden = !text; el.textContent = text; }
function busy(on) { for (const id of ['saveOpen', 'saveZipBtn']) $(id).disabled = on; }

// The folder picker is <input webkitdirectory>, everywhere. showDirectoryPicker() refuses "system" folders, and on Windows that
// includes everything under %APPDATA%, where .minecraft/saves is (Chrome: "contains system files"); a fallback after its
// refusal would come too late for the input's click (the visitor's gesture is used up). The input lists the folder's files
// (Chrome asks once whether to "upload" them: nothing is sent anywhere) and save.js reads only the few it needs.
function pickFolder() { $('saveDir').click(); }
async function read(files, from) {
    busy(true); status('Reading your world…');
    try {
        const S = await import('./save.js');
        const list = await files(), s = await S.readSave(list);
        await prepareBlocks(s, list.regions ?? []);
        await open(s, from);
    } catch (e) {
        const known = e?.name === 'SaveError' || e?.constructor?.name === 'SaveError' || e?.constructor?.name === 'SchematicError';
        status(known ? e.message : 'This world couldn\'t be read: ' + (e?.message ?? e));
        if (!known) console.warn('open save', e);
        track('Explorer open save', {result: /level\.dat in here/.test(e?.message ?? '') ? 'no level.dat' : 'unreadable', from});
    } finally { busy(false); }
}

/** The save's own data packs, read, checked and kept in this browser (pack-store.js): their ids in load order, and notes on
 *  any that can't be used (a mod's, say). The world's packs are its world: these replace whatever packs were in use. */
async function savePacks(s) {
    if (!s.packs?.length) return {ids: [], notes: []};
    status('Reading your world\'s data packs…');
    const D = await import('./datapack.js'), S = await import('./pack-store.js');
    const version = major(s.version) ?? app()?.genVersion ?? '26.3', ids = [], notes = [];
    for (const p of s.packs) {
        try {
            let src;
            if (p.zip) src = new Blob([await p.zip.bytes()]);
            else {
                const at = f => f.name.indexOf('datapacks/' + p.name + '/') + ('datapacks/' + p.name + '/').length;
                src = new Map(await Promise.all(p.files.map(async f => [f.name.slice(at(f)), await f.bytes()])));
            }
            const pack = await D.readPack(src, p.name), errors = D.checkPack(pack, version).filter(i => i.level === 'error');
            if (errors.length) { notes.push(`Data pack ${pack.name} isn't used: ${errors.map(i => i.text).join(' ')}`); continue; }
            ids.push(await S.putPack(pack));
        } catch (e) { notes.push(`Data pack ${p.name} couldn't be read: ${e?.message ?? e}`); }
    }
    return {ids, notes};
}

/** Switch the Explorer to the save's world, then mark its players. */
async function open(s, from) {
    const a = app();
    const params = new URLSearchParams(location.hash.slice(1));
    // its data packs: the link names them, so a change of packs starts the world again (main.js), as a new version does
    const {ids: packIds, notes: packNotes} = await savePacks(s);
    s.warnings.push(...packNotes);
    if (packIds.length) s.warnings.push(`Using ${packIds.length === 1 ? 'its data pack' : `its ${packIds.length} data packs`} (Game data → Data packs).`);
    const packsChange = packIds.join(',') !== packIdsOf(params).join(',');
    delete s.packs;   // (file handles: not for the handoff below)
    // the version: the save's own when the Explorer generates it (else the one in use, with a word about it)
    const curVersion = params.get('version') ?? 'release';
    // (an older release is the same world only when it's the version already open: "release" is 26.x)
    const sameGen = exactVersion(s.version) && (curVersion === s.version
        || (!!major(s.version) && major(s.version) === a.genVersion && /^(release|snapshot)$/.test(curVersion)));
    const version = !exactVersion(s.version) || sameGen ? null : s.version;
    // the world type, when it's one the Explorer makes
    const type = TYPES[s.worldType] ? s.worldType : 'normal', biome = type === 'single_biome' ? s.biome.replace(/^minecraft:/, '') : null;
    // superflat: the save's own layers, biome and structures (exact.js flatParams: &layers=…; the layers the world builds, up to
    // its height), and its Superflat string for the View panel's box (ui.js), which reads it after the reload
    const flat = type === 'flat' && s.flat ? flatParams({settings: flatLinkSettings(s.flat, {...s.flat, structures: s.flat.structure_overrides})}) : '';
    if (flat) try { sessionStorage.setItem('seedcraft-flat-string', JSON.stringify({text: flatString(s.flat), link: flat, from: 'save'})); } catch { /* private mode */ }
    const typeChanges = type !== (params.get('type') ?? 'normal') || (biome && biome !== (params.get('biome') ?? 'plains'))
        || (type === 'flat' && flat !== flatParams(flatSpecOf(params)));
    // where to look: the singleplayer player, else the first player in the Overworld (else anywhere), else the spawn
    const p = s.players.find(p => p.host && DIMS[p.dim]) ?? s.players.find(p => p.dim === 'overworld') ?? s.players.find(p => DIMS[p.dim]) ?? null;
    const at = p ?? (s.spawn ? {...s.spawn, dim: DIMS[s.spawn.dim] ? s.spawn.dim : 'overworld'} : {x: 0, z: 0, dim: 'overworld'});
    track('Explorer open save', {result: 'opened', from, players: playersBucket(s.players.length),
        version: !exactVersion(s.version) ? 'other' : version ? 'switched' : 'same', type: s.worldType});
    if (version || typeChanges || packsChange) {
        // main.js reloads for a new #version or #type; the save crosses that reload in this tab's sessionStorage (read once)
        try { sessionStorage.setItem(HANDOFF, JSON.stringify(s)); } catch { /* private mode: the markers are lost, the world still opens */ }
        const q = new URLSearchParams({seed: s.seed, x: String(Math.floor(at.x)), z: String(Math.floor(at.z))});
        if (at.dim !== 'overworld') q.set('dim', at.dim);
        if (version) q.set('version', version); else if (params.has('version')) q.set('version', params.get('version'));
        if (type !== 'normal') q.set('type', type);
        if (biome) q.set('biome', biome);
        if (packIds.length) q.set('packs', packIds.join(','));
        status('Opening your world…');
        location.hash = q.toString() + flat;
        return;
    }
    if (a.seed !== s.seed) a.setSeed(s.seed);
    if (DIMS[at.dim] && a.dimension !== at.dim) a.switchDimension(at.dim);
    a.goto(Math.floor(at.x), Math.floor(at.z));
    show(s);
}

/** The save's players on the map and in the list. */
function show(s, open = true) {
    save = s;
    // no name (no usercache.json): the start of the UUID, longer where two would read the same
    const short = new Map(); for (const p of s.players) short.set(p.uuid.slice(0, 8), (short.get(p.uuid.slice(0, 8)) ?? 0) + 1);
    const name = p => p.name ?? (p.host ? 'You' : p.uuid.slice(0, short.get(p.uuid.slice(0, 8)) > 1 ? 13 : 8));
    setMarkers('players', s.players.filter(p => DIMS[p.dim]).map(p => ({x: p.x, y: p.y, z: p.z, dim: p.dim, seed: s.seed, kind: 'player', label: name(p),
        tip: `${name(p)}${p.host ? ' (singleplayer)' : ''}\n${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)} in the ${DIMS[p.dim]}, from your save`, onClick: () => goTo(p)})));
    const words = [s.name ? `“${s.name}”` : 'Your world', `seed ${s.seed}`];
    if (s.version) words.push(s.version);
    if (s.worldType !== 'normal' && TYPES[s.worldType]) words.push(TYPES[s.worldType] + (s.biome ? ` (${label(s.biome)})` : ''));
    let text = words.join(' · ') + '.';
    if (s.version && !exactVersion(s.version)) text += ` The Explorer generates worlds exactly for every release from 1.20 to 26.4, so the map shows this seed as ${app()?.genVersion ?? 'the version in use'} makes it: it won't match a world saved in ${s.version}.`;
    if (!s.players.length) text += ' No players have joined it yet.';
    for (const w of s.warnings) text += ' ' + w;
    if (s.worldType === 'flat' && s.flat) text += ` Its Superflat string (also under View, World type): ${flatString(s.flat)}`;
    status(text);
    $('saveBlocksBox').hidden = !(blocks || s.regions); $('saveBlocks').disabled = !blocks; note();
    const sec = $('sec-data'); if (sec && open) sec.open = true;   // the list is in the Game data section
    const list = $('saveList'); list.replaceChildren();
    const row = (who, where, onGo, title) => {
        const li = document.createElement('li');
        const w = document.createElement('span'); w.className = 'who'; w.textContent = who; if (title) w.title = title;
        const d = document.createElement('span'); d.className = 'where'; d.textContent = where;
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Go to';
        b.setAttribute('aria-label', `Go to ${who}`);
        b.addEventListener('click', onGo);
        li.append(w, d, b); list.append(li);
    };
    if (s.spawn) {
        const sp = s.spawn, here = currentSpawn(), same = here?.pos && here.seed === s.seed && here.pos[0] === sp.x && here.pos[2] === sp.z;
        row('World spawn', `${fmt(sp.x)}, ${fmt(sp.z)}`, () => goTo(sp), same ? 'The same block the Explorer works out for this seed' : 'From your save');
    }
    for (const p of s.players) row(name(p) + (p.host ? ' (singleplayer)' : ''), DIMS[p.dim] ? `${fmt(p.x)}, ${fmt(p.z)}${p.dim !== 'overworld' ? ' · ' + DIMS[p.dim] : ''}` : p.dim, () => goTo(p), p.uuid);
}
function goTo(p) {
    const a = app(); if (!a || !save) return;
    if (a.seed !== save.seed) a.setSeed(save.seed);
    if (DIMS[p.dim] && a.dimension !== p.dim) a.switchDimension(p.dim);
    a.goto(Math.floor(p.x), Math.floor(p.z));
    track('Explorer open save', {result: 'go to'});
}

// ---- "Show my world's blocks" (save-blocks.js; issue #3, step 2): on by default, the save's own finished chunks over the generated ones.
// Only the region files' handles are kept; they're read when the view gets to them, here in the browser, for this tab only.
let blocks = null;   // the opened save's SaveBlocks (null: none, or its files didn't come through a reload)
async function prepareBlocks(s, regions) {
    app()?.setSaveBlocks?.(null); $('saveBlocks').checked = false; blocks = null;
    const {SaveBlocks} = await import('./save-blocks.js');
    const b = new SaveBlocks(regions, s.root);
    b.seed = s.seed; s.regions = b.regionCount;   // (the count crosses a reload; the files can't)
    // on by default: someone who opens their world wants to see it (untick to compare with the seed's own world)
    if (b.regionCount) { blocks = b; b.onChange = noteSoon; $('saveBlocks').checked = true; app()?.setSaveBlocks?.(b); }
}
let noteTimer = 0;
function noteSoon() { noteTimer ||= setTimeout(() => { noteTimer = 0; note(); }, 300); }
function note() {
    const el = $('saveBlocksNote'), a = app(); if (!el) return;
    const n = v => v.toLocaleString('en-GB');
    if (!blocks) el.textContent = save?.regions ? 'To show your world\'s blocks, open it again: the page reloaded to switch version or world type, and the files went with it.' : '';
    else if (!$('saveBlocks').checked) el.textContent = 'Off: the map and 3D view show the seed\'s own world.';
    else if (a && a.seed !== blocks.seed) el.textContent = 'Your world\'s blocks are shown over its own seed only.';
    else if (a && !blocks.has(a.dimension)) el.textContent = `Your save has no chunks in ${a.dimension === 'end' ? 'the End' : 'the ' + DIMS[a.dimension]}: it's generated from the seed.`;
    else {
        const k = blocks.shown(a?.dimension ?? 'overworld');
        el.textContent = k ? `${n(k)} of your world's chunks shown; the rest is generated from the seed.` : 'Your world\'s chunks appear as the 3D view, or the map zoomed in, reaches them.';
    }
}
$('saveBlocks')?.addEventListener('change', () => {
    const on = $('saveBlocks').checked && !!blocks;
    app()?.setSaveBlocks?.(on ? blocks : null);
    track('Explorer open save', {result: 'blocks', blocks: on ? 'on' : 'off'});
    note();
});

$('saveOpen')?.addEventListener('click', pickFolder);
$('saveZipBtn')?.addEventListener('click', () => $('saveZip').click());
$('saveDir')?.addEventListener('change', async () => {
    const list = $('saveDir').files; if (!list?.length) return;
    const {filesFromList} = await import('./save.js');
    const files = filesFromList(list); $('saveDir').value = '';
    read(async () => files, 'folder');
});
$('saveZip')?.addEventListener('change', async () => {
    const f = $('saveZip').files?.[0]; if (!f) return;
    $('saveZip').value = '';
    const {filesFromZip} = await import('./save.js');
    read(() => filesFromZip(f), 'zip');
});

// the list says whether the save's spawn is the one the Explorer works out (spawn-layer.js), once that's known
addEventListener('app-spawn', () => { if (save) show(save, false); });

// back from the reload a version or world type change made: the save's players again
{
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem(HANDOFF) ?? 'null'); sessionStorage.removeItem(HANDOFF); } catch { /* none */ }
    if (s?.seed) show(s);
}
