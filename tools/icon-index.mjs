// node tools/icon-index.mjs [--check]
// Writes demo/icon-index.js: where each game icon the site shows sits inside Mojang's client jar, so a first visit can fetch
// just those bytes from Mojang with HTTP Range requests (demo/game-icons.js) instead of reading the jar's 3.5 MB table of
// contents first. NUMBERS ONLY: the jar's SHA-1, size and URL, the release's version-file URL, and per texture its local
// header offset, header length, compressed size, size and compression method. No image data is ever written here, and none is
// shipped: the visitor's browser reads the textures from Mojang.
//
// Which textures: every `item: '…'` in src/data/tools.ts, every data-item="…" written literally in src/ (.astro, .ts), and
// EXTRA below (for tool pages' own content icons). Run it when the release changes or an icon is added (`npm run icons`);
// --check exits 1 if demo/icon-index.js is missing a wanted texture or names an older release.
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = 'demo/icon-index.js', T = 'assets/minecraft/textures/';
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
/** Textures tool pages may show as content (game-icons.js `loadGameIcons`); anything else still works, just slower. */
const EXTRA = ['item/map', 'item/compass_00', 'item/clock_00', 'item/recovery_compass_00', 'item/ender_pearl', 'item/emerald', 'item/diamond',
    'item/golden_apple', 'item/name_tag', 'item/writable_book', 'item/book'];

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
const names = wanted();

if (process.argv.includes('--check')) {
    let idx = null;
    try { idx = (await import('file://' + path.join(root, OUT).replace(/\\/g, '/') + '?t=' + Date.now())).default; } catch { /* missing */ }
    const missing = names.filter(n => !idx?.entries?.[n]);
    if (!idx || idx.sha1 !== client.sha1 || missing.length) {
        console.error(`${OUT} is out of date${idx?.sha1 !== client.sha1 ? ` (it indexes ${idx?.version ?? 'nothing'}, the latest release is ${release})` : ''}`
            + `${missing.length ? `; missing ${missing.join(', ')}` : ''}: run node tools/icon-index.mjs`);
        process.exit(1);
    }
    console.log(`icon-index: ${names.length} textures in ${release}, up to date`);
    process.exit(0);
}

const read = rangeOf(client.url), dir = await listZip(read, client.size);
const entries = {}, gone = [];
for (const n of names) {
    const e = dir.get(T + n + '.png');
    if (!e) { gone.push(n); continue; }
    if (e.method !== 0 && e.method !== 8) throw new Error(`${n}: compression method ${e.method}`);
    // the local header's own name and extra lengths (they can differ from the central directory's): read, so the client can
    // fetch exactly header + data
    const h = await read(e.off, e.off + 30), hv = new DataView(h.buffer, h.byteOffset);
    if (hv.getUint32(0, true) !== 0x04034b50) throw new Error(`${n}: bad local header`);
    entries[n] = [e.off, 30 + hv.getUint16(26, true) + hv.getUint16(28, true), e.csize, e.size, e.method];
}
if (gone.length) { console.error(`Not in ${release}'s jar: ${gone.join(', ')}`); process.exit(1); }

const lines = Object.entries(entries).map(([n, v]) => `        '${n}': [${v.join(', ')}],`);
const src = `// demo/icon-index.js: written by tools/icon-index.mjs, do not edit. Where the site's game icons sit in Mojang's ${release} client jar:
// numbers only (offsets and sizes), never image data. demo/game-icons.js range-reads these bytes from Mojang in the visitor's
// browser, after checking that Mojang's manifest still names this jar as the latest release.
// entries: texture path → [local header offset, local header length, compressed size, size, method (0 stored, 8 deflate)]
export default {
    version: '${release}',
    versionUrl: '${ver.url}',
    sha1: '${client.sha1}',
    size: ${client.size},
    url: '${client.url}',
    entries: {
${lines.join('\n')}
    },
};
`;
fs.writeFileSync(path.join(root, OUT), src);
const offs = Object.values(entries).map(v => v[0]).sort((a, b) => a - b);
console.log(`icon-index: ${names.length} textures in ${release} (${client.sha1.slice(0, 8)}), spanning ${((offs.at(-1) - offs[0]) / 1e6).toFixed(2)} MB of the jar`);
