// node tools/jar-index.mjs [--check]
// Writes demo/jar-index.js: which parts of a client jar's table of contents (its central directory) list the files the
// Explorer reads (demo/jar.js WANTED), so a first visit reads ~1 MB of it in parallel ranges instead of all ~3.7 MB in one.
// NUMBERS ONLY: per jar (the latest release, and the release the exact generator was first written against) its SHA-1, size,
// the central directory's offset and size, and the byte ranges [offset, length] of the runs of directory records to read;
// plus a fingerprint of WANTED (jar.js reads the whole directory when its WANTED has changed since). No file names, no game data.
// Run it after `npm run icons` (WANTED includes the site's icons) and when the release changes; --check exits 1 if stale.
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
import {WANTED, wantedFingerprint} from '../demo/jar.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.join(root, 'demo/jar-index.js');
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const EXTRA_VERSIONS = ['26.3'];   // kept as well: visitors with an older saved choice (main.js EXACT_SHA1)
const GAP = 4096;                  // records closer than this are read in one range

const range = async (url, a, b) => { const r = await fetch(url, {headers: {Range: `bytes=${a}-${b - 1}`}}); if (r.status !== 206) throw new Error('HTTP ' + r.status); return new Uint8Array(await r.arrayBuffer()); };
async function indexOf(id, manifest) {
    const v = manifest.versions.find(x => x.id === id); if (!v) throw new Error('no version ' + id);
    const c = (await (await fetch(v.url)).json()).downloads.client, size = c.size;
    const tail = await range(c.url, size - 65557, size), dv = new DataView(tail.buffer);
    let e = -1; for (let i = tail.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    const cdSize = dv.getUint32(e + 12, true), cdOff = dv.getUint32(e + 16, true);
    const cd = await range(c.url, cdOff, cdOff + cdSize), cv = new DataView(cd.buffer), dec = new TextDecoder();
    const runs = []; let n = 0, cur = null;
    for (let p = 0; p < cd.length;) {
        if (cv.getUint32(p, true) !== 0x02014b50) throw new Error('bad directory record');
        const len = 46 + cv.getUint16(p + 28, true) + cv.getUint16(p + 30, true) + cv.getUint16(p + 32, true);
        const name = dec.decode(cd.subarray(p + 46, p + 46 + cv.getUint16(p + 28, true)));
        if (WANTED.some(re => re.test(name))) { n++; if (cur && p - cur[1] <= GAP) cur[1] = p + len; else runs.push(cur = [p, p + len]); }
        p += len;
    }
    return {id, sha1: c.sha1, size, cdOff, cdSize, files: n, runs: runs.map(([a, b]) => [cdOff + a, b - a])};
}
const manifest = await (await fetch(MANIFEST)).json();
const ids = [...new Set([manifest.latest.release, ...EXTRA_VERSIONS])];
const jars = []; for (const id of ids) jars.push(await indexOf(id, manifest));
const body = `// demo/jar-index.js: written by tools/jar-index.mjs, do not edit. Where the records of the files demo/jar.js reads sit in the
// table of contents (central directory) of Mojang's client jars: numbers only (offsets and lengths), never names or game data.
// wanted: the fingerprint of jar.js WANTED these runs were made for (a different one: the whole directory is read, as before)
// jars: SHA-1 → {size, cd: [offset, size], runs: [[offset, length], …]} (version ${jars.map(j => j.id).join(', ')})
export default {
    wanted: ${wantedFingerprint()},
    jars: {
${jars.map(j => `        '${j.sha1}': {size: ${j.size}, cd: [${j.cdOff}, ${j.cdSize}], runs: ${JSON.stringify(j.runs)}},   // ${j.id}: ${j.files} files, ${(j.runs.reduce((s, r) => s + r[1], 0) / 1e6).toFixed(2)} of ${(j.cdSize / 1e6).toFixed(2)} MB`).join('\n')}
    },
};
`;
if (process.argv.includes('--check')) {
    const old = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (old.replace(/\r/g, '') !== body) { console.error('jar-index: demo/jar-index.js is stale (node tools/jar-index.mjs)'); process.exit(1); }
    console.log('jar-index: up to date');
} else {
    fs.writeFileSync(OUT, body);
    for (const j of jars) console.log(`jar-index: ${j.id} (${j.sha1.slice(0, 8)}): ${j.files} files in ${j.runs.length} runs, ${(j.runs.reduce((s, r) => s + r[1], 0) / 1e6).toFixed(2)} of ${(j.cdSize / 1e6).toFixed(2)} MB`);
}
