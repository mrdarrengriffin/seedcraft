// node tools/modulepreload.mjs [--check]
// Writes the <link rel="modulepreload"> list in src/pages/explorer/index.astro (between its "modulepreload" markers): every module the
// page imports statically from demo/app.js, and main.js (imported by app.js once the interface is up), so the browser fetches
// the whole module graph at once instead of level by level (~6 round trips on a first visit). A stale list is harmless (a
// module it misses is fetched as before), but run this after adding or removing imports; --check exits 1 if the page is out of
// date. The hrefs are absolute (/demo/…): the engine is served as-is at /demo/ (integrations/passthrough.mjs).
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'src/pages/explorer/index.astro';
// static imports only (import … from '…', import '…', export … from '…'); dynamic import() is what the page defers on purpose
const IMPORT = /^\s*(?:import|export)\s*(?:[\w*{}\s,$]+\s*from\s*)?['"](\.{1,2}\/[^'"]+\.js)['"]/gm;
const seen = new Set();
const walk = f => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const m of fs.readFileSync(f, 'utf8').matchAll(IMPORT)) walk(path.resolve(path.dirname(f), m[1]));
};
walk(path.join(root, 'demo/app.js'));
walk(path.join(root, 'demo/main.js'));
const rel = f => path.relative(root, f).split(path.sep).join('/');
const list = [...seen].map(rel).filter(f => f !== 'demo/app.js').sort();
const href = f => '/' + f;
const file = path.join(root, PAGE), html = fs.readFileSync(file, 'utf8');
const re = /(<!-- modulepreload: tools\/modulepreload\.mjs -->\r?\n)(?:[\s\S]*?\r?\n)?(<!-- \/modulepreload -->)/, nl = html.includes('\r\n') ? '\r\n' : '\n';
if (!re.test(html)) throw new Error(`${PAGE} has no modulepreload markers`);
const out = html.replace(re, `$1${list.map(f => `<link rel="modulepreload" href="${href(f)}">` + nl).join('')}$2`);
if (process.argv.includes('--check')) {
    if (out !== html) { console.error(`${PAGE}: the modulepreload list is out of date (node tools/modulepreload.mjs)`); process.exit(1); }
    console.log(`modulepreload: ${list.length} modules, up to date`);
} else { fs.writeFileSync(file, out); console.log(`modulepreload: ${list.length} modules`); }
