// node tools/icon-index.mjs [--check]
// Writes demo/icon-index.js: where each game icon the site shows sits inside Mojang's client jar, so a first visit can fetch
// just those bytes from Mojang with HTTP Range requests (demo/game-icons.js) instead of reading the jar's 3.5 MB table of
// contents first. NUMBERS ONLY: the jar's SHA-1, size and URL, the release's version-file URL, and per texture its local
// header offset, header length, compressed size, size and compression method. No image data is ever written here, and none is
// shipped: the visitor's browser reads the textures from Mojang.
//
// Which textures: every `item: '…'` in src/ (src/data/tools.ts, the GUI sprites in src/lib/native.ts, the block textures in
// src/lib/blocks.ts…), every data-item="…" written literally in src/ (.astro, .ts), EXTRA below (for tool pages' own content
// icons), and the icon of every item that takes an enchantment (resolved from the jar's data/minecraft/tags/item/enchantable/
// tags, written as `items`: item id → texture path, for the enchant-order page). FILES are other files (not textures) read
// the same way (the game font's JSON), written as `files`. Run it when the release changes or an icon is added
// (`npm run icons`); --check exits 1 if demo/icon-index.js is missing a wanted texture or names an older release.
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = 'demo/icon-index.js', T = 'assets/minecraft/textures/';
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
/** Textures tool pages may show as content (game-icons.js `loadGameIcons`); anything else still works, just slower. */
const EXTRA = ['item/map', 'item/compass_00', 'item/clock_00', 'item/recovery_compass_00', 'item/ender_pearl', 'item/emerald', 'item/diamond',
    'item/golden_apple', 'item/name_tag', 'item/writable_book', 'item/book', 'item/enchanted_book'];
/** Other files (full jar paths): the default font's providers (src/lib/native.ts builds the game font from them). */
const FILES = ['assets/minecraft/font/default.json', 'assets/minecraft/font/include/default.json'];
const TAGS = 'data/minecraft/tags/item/';

function wanted() {
    const out = new Set(EXTRA);
    const walk = d => { for (const e of fs.readdirSync(d, {withFileTypes: true})) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f);
        else if (/\.(astro|ts|js|mjs)$/.test(e.name)) {
            const s = fs.readFileSync(f, 'utf8');
            for (const m of s.matchAll(/\bitem:\s*'([a-z0-9_/]+)'/g)) out.add(m[1]);
            for (const m of s.matchAll(/data-item="([a-z0-9_/]+)"/g)) out.add(m[1]);
        }
    } };
    walk(path.join(root, 'src'));
    return [...out].sort();
}

const json = async u => { const r = await fetch(u, {cache: 'no-store'}); if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.json(); };
const rangeOf = url => async (a, b) => {
    const r = await fetch(url, {headers: {Range: `bytes=${a}-${b - 1}`}});
    if (r.status !== 206) throw new Error(`range read: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
};

async function listZip(read, size) {
    const tailLen = Math.min(size, 65557), tail = await read(size - tailLen, size), dv = new DataView(tail.buffer, tail.byteOffset);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('not a zip');
    const cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
    if (cdOff === 0xffffffff) throw new Error('zip64 jar: teach icon-index.mjs zip64');
    const cd = await read(cdOff, cdOff + cdSize), cv = new DataView(cd.buffer, cd.byteOffset), dec = new TextDecoder(), out = new Map();
    for (let p = 0; p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50;) {
        const nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true);
        out.set(dec.decode(cd.subarray(p + 46, p + 46 + nl)), {method: cv.getUint16(p + 10, true), csize: cv.getUint32(p + 20, true),
            size: cv.getUint32(p + 24, true), off: cv.getUint32(p + 42, true)});
        p += 46 + nl + xl + cl;
    }
    return out;
}

const manifest = await json(MANIFEST), release = manifest.latest.release, ver = manifest.versions.find(v => v.id === release);
const client = (await json(ver.url)).downloads.client;
const read = rangeOf(client.url), dir = await listZip(read, client.size);
const inflate = (await import('node:zlib')).inflateRawSync;
async function readFile(name) {
    const e = dir.get(name); if (!e) return null;
    const h = await read(e.off, e.off + 30), hv = new DataView(h.buffer, h.byteOffset), start = e.off + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
    const d = await read(start, start + e.csize);
    return e.method === 8 ? new Uint8Array(inflate(d)) : d;
}
/** Every item an enchantment can go on (the enchantable/* tags, references followed) → its icon's texture path, or null. */
async function enchantableItems() {
    const tags = new Map(), items = new Set();
    const tag = async id => {
        if (tags.has(id)) return tags.get(id);
        const b = await readFile(TAGS + id + '.json'), vals = b ? JSON.parse(new TextDecoder().decode(b)).values ?? [] : [];
        const out = [];
        tags.set(id, out);
        for (let v of vals) {
            if (typeof v === 'object') v = v.id;
            if (v.startsWith('#')) out.push(...await tag(v.slice(1).replace('minecraft:', '')));
            else out.push(v.replace('minecraft:', ''));
        }
        return out;
    };
    for (const n of dir.keys()) { const m = n.startsWith(TAGS + 'enchantable/') && /^data\/minecraft\/tags\/item\/(.+)\.json$/.exec(n); if (m) for (const i of await tag(m[1])) items.add(i); }
    const map = {};
    for (const id of [...items].sort()) {
        const tex = [`item/${id}`, `item/${id}_standby`, `item/${id}_00`, `block/${id}`].find(t => dir.has(T + t + '.png'));
        map[id] = tex ?? null;
    }
    return map;
}
const items = await enchantableItems();
const names = [...new Set([...wanted(), ...Object.values(items).filter(Boolean)])].sort();

if (process.argv.includes('--check')) {
    let idx = null;
    try { idx = (await import('file://' + path.join(root, OUT).replace(/\\/g, '/') + '?t=' + Date.now())).default; } catch { /* missing */ }
    const missing = [...names.filter(n => !idx?.entries?.[n]), ...FILES.filter(f => !idx?.files?.[f])];
    if (!idx || idx.sha1 !== client.sha1 || missing.length) {
        console.error(`${OUT} is out of date${idx?.sha1 !== client.sha1 ? ` (it indexes ${idx?.version ?? 'nothing'}, the latest release is ${release})` : ''}`
            + `${missing.length ? `; missing ${missing.join(', ')}` : ''}: run node tools/icon-index.mjs`);
        process.exit(1);
    }
    console.log(`icon-index: ${names.length} textures and ${FILES.length} files in ${release}, up to date`);
    process.exit(0);
}

const entryOf = async name => {
    const e = dir.get(name);
    if (!e) return null;
    if (e.method !== 0 && e.method !== 8) throw new Error(`${name}: compression method ${e.method}`);
    // the local header's own name and extra lengths (they can differ from the central directory's): read, so the client can
    // fetch exactly header + data
    const h = await read(e.off, e.off + 30), hv = new DataView(h.buffer, h.byteOffset);
    if (hv.getUint32(0, true) !== 0x04034b50) throw new Error(`${name}: bad local header`);
    return [e.off, 30 + hv.getUint16(26, true) + hv.getUint16(28, true), e.csize, e.size, e.method];
};
const entries = {}, files = {}, gone = [];
for (const n of names) { const v = await entryOf(T + n + '.png'); if (v) entries[n] = v; else gone.push(n); }
for (const f of FILES) { const v = await entryOf(f); if (v) files[f] = v; else gone.push(f); }
if (gone.length) { console.error(`Not in ${release}'s jar: ${gone.join(', ')}`); process.exit(1); }

const lines = o => Object.entries(o).map(([n, v]) => `        '${n}': ${Array.isArray(v) ? `[${v.join(', ')}]` : v === null ? 'null' : `'${v}'`},`).join('\n');
const src = `// demo/icon-index.js: written by tools/icon-index.mjs, do not edit. Where the site's game icons sit in Mojang's ${release} client jar:
// numbers only (offsets and sizes), never image data. demo/game-icons.js range-reads these bytes from Mojang in the visitor's
// browser, after checking that Mojang's manifest still names this jar as the latest release.
// entries: texture path → [local header offset, local header length, compressed size, size, method (0 stored, 8 deflate)]
// files: the same for other files, by their full path in the jar
// items: every item an enchantment can go on → its icon's texture path (null: no flat icon, e.g. the shield)
export default {
    version: '${release}',
    versionUrl: '${ver.url}',
    sha1: '${client.sha1}',
    size: ${client.size},
    url: '${client.url}',
    entries: {
${lines(entries)}
    },
    files: {
${lines(files)}
    },
    items: {
${lines(items)}
    },
};
`;
fs.writeFileSync(path.join(root, OUT), src);
const offs = Object.values(entries).map(v => v[0]).sort((a, b) => a - b);
console.log(`icon-index: ${names.length} textures, ${FILES.length} files, ${Object.keys(items).length} enchantable items in ${release} (${client.sha1.slice(0, 8)}), spanning ${((offs.at(-1) - offs[0]) / 1e6).toFixed(2)} MB of the jar`);
