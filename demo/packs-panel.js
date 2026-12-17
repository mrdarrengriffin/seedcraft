// packs-panel.js — "Data packs" in the Explorer's Game data section (ui.js #packBox, GitHub issue #29): the visitor adds
// world-generation data packs (zips, or a folder: one pack, or a datapacks folder of several), sees what each changes and
// whether Seedcraft can generate it, reorders and removes them. The packs in use are the link's #packs=<id>,<id> (load
// order, the last on top); changing them changes the link, and main.js starts again with the new world.
//
// Everything stays in the browser: packs are read here and kept in this browser's storage (pack-store.js), never uploaded.
import {packIdsOf} from './pack-ids.js';
import {track} from './track.js';

const $ = id => document.getElementById(id);
const app = () => globalThis.__app;
const ids = () => packIdsOf(new URLSearchParams(location.hash.slice(1)));

function status(text) { const el = $('packStatus'); if (!el) return; el.hidden = !text; el.textContent = text; }
function busy(on) { for (const id of ['packAdd', 'packAddDir', 'packSample']) if ($(id)) $(id).disabled = on; }

/** Use these packs (ids in load order): a new link, and main.js starts the new world. */
function use(list) {
    const q = new URLSearchParams(location.hash.slice(1));
    if (list.length) q.set('packs', list.join(',')); else q.delete('packs');
    status(list.length ? 'Starting the world with your data packs…' : 'Starting the world without data packs…');
    location.hash = q.toString();
}

/** What a pack changes, in a few words: its biomes and structures, else the files it has. */
function summary(pack) {
    // (a file may be in an overlay's folder: <overlay>/data/…; tags are left out: a biome tag isn't a biome)
    const biomes = new Set(), structures = new Set(); let terrain = false, layout = false;
    for (const n of pack.files.keys()) {
        const m = /^(?:[^/]+\/)?data\/([^/]+)\/(.+)\.json$/.exec(n); if (!m) continue;
        const [, ns, p] = m;
        if (ns !== 'minecraft' && p.startsWith('worldgen/biome/')) biomes.add(ns + ':' + p);
        else if (ns !== 'minecraft' && p.startsWith('worldgen/structure/')) structures.add(ns + ':' + p);
        else if (/^worldgen\/(noise_settings|density_function|noise)\//.test(p)) terrain = true;
        else if (/^(dimension|worldgen\/multi_noise_biome_source_parameter_list)\//.test(p)) layout = true;
    }
    const parts = [], changes = [];
    if (biomes.size) parts.push(`${biomes.size} biome${biomes.size === 1 ? '' : 's'}`);
    if (structures.size) parts.push(`${structures.size} structure${structures.size === 1 ? '' : 's'}`);
    if (terrain) changes.push('the terrain');
    if (layout) changes.push('where biomes go');
    const add = parts.length ? 'Adds ' + parts.join(' and ') : '', ch = changes.length ? 'changes ' + changes.join(' and ') : '';
    return add && ch ? `${add}; ${ch}` : add || (ch && ch[0].toUpperCase() + ch.slice(1)) || 'Changes world generation';
}

/** Read packs, check them against the game version in use, keep the good ones and put them on top of the list. */
async function add(sources, from) {
    busy(true); status('Reading your data pack…');
    try {
        const D = await import('./datapack.js'), S = await import('./pack-store.js');
        const version = app()?.genVersion ?? '26.3', added = [], refused = [], notes = [];
        for (const src of sources) {
            let pack;
            try { pack = await D.readPack(src.data, src.name); } catch (e) { refused.push(`${src.name}: ${e.message}`); continue; }
            const issues = D.checkPack(pack, version), errors = issues.filter(i => i.level === 'error');
            if (errors.length) { refused.push(`${pack.name}: ${errors.map(i => i.text).join(' ')}`); continue; }
            const id = await S.putPack(pack);
            added.push(id);
            for (const i of issues.filter(i => i.level === 'warn')) notes.push(`${pack.name}: ${i.text}`);
        }
        track('Explorer data pack', {result: added.length ? 'added' : 'refused', from, packs: String(sources.length)});
        if (refused.length && !added.length) { status(`Not added. ${refused.join(' ')}`); return; }
        if (refused.length || notes.length) {
            // say what happened before the page starts again (it keeps the note: sessionStorage, read once)
            try { sessionStorage.setItem('seedcraft-pack-note', [...refused.map(r => 'Not added: ' + r), ...notes].join(' ')); } catch { /* private mode */ }
        }
        use([...ids().filter(i => !added.includes(i)), ...added]);
    } catch (e) {
        status('That data pack couldn\'t be read: ' + (e?.message ?? e));
        console.warn('data pack', e);
    } finally { busy(false); }
}

/** A picked folder's files, one pack per pack.mcmeta in it (a datapacks folder holds several): [{name, data: Map}]. */
function packsFromFolder(list) {
    const files = [...list].map(f => ({path: (f.webkitRelativePath || f.name).replace(/\\/g, '/'), f}));
    const roots = files.filter(x => /(^|\/)pack\.mcmeta$/.test(x.path)).map(x => x.path.slice(0, -'pack.mcmeta'.length))
        .filter((r, i, all) => !all.some(o => o !== r && r.startsWith(o)));   // a pack inside another pack is that pack's
    return roots.map(root => ({
        name: root.replace(/\/$/, '').split('/').at(-1),
        data: (async () => {
            const m = new Map();
            for (const x of files) if (x.path.startsWith(root) && /^(pack\.mcmeta|([^/]+\/)?data\/)/.test(x.path.slice(root.length)))
                m.set(x.path.slice(root.length), new Uint8Array(await x.f.arrayBuffer()));
            return m;
        })(),
    }));
}

/** The list of packs in use, from the link, with what each changes and buttons to move or remove it. */
async function render() {
    const list = $('packList'); if (!list) return;
    const now = ids();
    list.replaceChildren();
    $('packUsing').hidden = !now.length;
    $('packUsing').textContent = now.length > 1 ? 'In use, the top one first (it wins where packs change the same thing):' : 'In use:';
    if (!now.length) return;
    const S = await import('./pack-store.js'), packs = await S.getPacks(now);
    // shown top first, as the game's pack screen does: the top one wins
    [...now].reverse().forEach((id, k) => {
        const i = now.length - 1 - k, p = packs[i];
        const li = document.createElement('li');
        const w = document.createElement('span'); w.className = 'who';
        w.textContent = p ? p.name : 'A data pack this browser hasn\'t got';
        w.title = p ? summary(p) : `This link uses a data pack (${id}) that isn't saved in this browser. Add it again, or remove it.`;
        const d = document.createElement('span'); d.className = 'where'; d.textContent = p ? summary(p) : 'missing';
        const btn = (text, label, fn, disabled = false) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = text; b.setAttribute('aria-label', label); b.disabled = disabled; b.addEventListener('click', fn); return b; };
        const name = p?.name ?? 'the missing pack';
        const move = dir => { const l = [...now], j = i + dir; [l[i], l[j]] = [l[j], l[i]]; use(l); };
        li.className = 'pack-card';
        const text = document.createElement('div'); text.className = 'pc-text'; text.append(w, d);
        const row = document.createElement('div'); row.className = 'pc-btns';
        if (now.length > 1) row.append(   // one pack: nothing to reorder
            btn('↑', `Move ${name} up`, () => move(1), i === now.length - 1),
            btn('↓', `Move ${name} down`, () => move(-1), i === 0));
        row.append(btn('Remove', `Stop using ${name}`, () => use(now.filter(x => x !== id))));
        li.append(text, row);
        list.append(li);
    });
    if (packs.some(p => !p)) status('This link uses a data pack this browser hasn\'t got, so the world is generated without it. Add the pack again (the same file gives the same link), or remove it.');
}

$('packAdd')?.addEventListener('click', () => $('packFile').click());
// Seedcraft's own sample pack (sample-pack.js), for trying packs without finding one first
$('packSample')?.addEventListener('click', async () => {
    const {samplePackFiles, SAMPLE_PACK_NAME} = await import('./sample-pack.js');
    add([{name: SAMPLE_PACK_NAME, data: samplePackFiles()}], 'sample');
});
// an older release's world: the link's packs aren't used (main.js withPacks), and the box says so
addEventListener('app-packs', () => {
    const v = app()?.packs?.skipped;
    if (v && ids().length) status(`Data packs are generated for 26.3 and 26.4 only, so this ${v} world is the game's own. Pick 26.3 or 26.4 under Version to use them.`);
});
$('packAddDir')?.addEventListener('click', () => $('packDir').click());
$('packFile')?.addEventListener('change', () => {
    const fs = [...($('packFile').files ?? [])]; $('packFile').value = '';
    if (fs.length) add(fs.map(f => ({name: f.name.replace(/\.zip$/i, ''), data: f})), 'zip');
});
$('packDir')?.addEventListener('change', async () => {
    const found = packsFromFolder($('packDir').files ?? []); $('packDir').value = '';
    if (!found.length) { status('There\'s no data pack in that folder (no pack.mcmeta). Pick the pack\'s own folder, or a world\'s datapacks folder.'); return; }
    add(await Promise.all(found.map(async f => ({name: f.name, data: await f.data}))), 'folder');
});

// a note from before the page started again (what was added, refused or made for another version)
{
    let note = null;
    try { note = sessionStorage.getItem('seedcraft-pack-note'); sessionStorage.removeItem('seedcraft-pack-note'); } catch { /* none */ }
    if (note) status(note);
}
render().catch(e => console.warn('data packs', e));
