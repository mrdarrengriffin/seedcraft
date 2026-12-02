// node tools/sitemap.mjs [--check]
// Regenerates, from the tool registry (site/tools.js):
//   - sitemap.xml: the landing page and every live tool (/<slug>/), plus EXTRA pages below;
//   - the static tool grid in index.html (between its "tools" markers), so the grid is there without JavaScript.
// Run it after flipping a tool to `live: true` (or adding one). --check exits 1 if either file is out of date.
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath, pathToFileURL} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {TOOLS, SITE, toolUrl} = await import(pathToFileURL(path.join(root, 'site/tools.js')));
const {gridHtml} = await import(pathToFileURL(path.join(root, 'site/grid.js')));

// pages that aren't tools in the registry but belong in the sitemap: [path, priority]
const EXTRA = [];

const missing = TOOLS.filter(t => t.live && !fs.existsSync(path.join(root, t.slug, 'index.html')));
if (missing.length) { console.error(`live in site/tools.js but no /<slug>/index.html: ${missing.map(t => t.slug).join(', ')}`); process.exit(1); }

const pages = [['/', 1.0], ...TOOLS.filter(t => t.live).map(t => [toolUrl(t), t.priority ?? 0.6]), ...EXTRA];
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- written by tools/sitemap.mjs from site/tools.js: don't edit by hand -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(([p, pr]) => `  <url><loc>${SITE}${p}</loc><priority>${pr.toFixed(1)}</priority></url>`).join('\n')}
</urlset>
`;

const indexFile = path.join(root, 'index.html'), html = fs.readFileSync(indexFile, 'utf8'), nl = html.includes('\r\n') ? '\r\n' : '\n';
const re = /(<!-- tools: tools\/sitemap\.mjs -->\r?\n)[\s\S]*?(<!-- \/tools -->)/;
if (!re.test(html)) throw new Error('index.html has no tools markers');
const out = html.replace(re, (_, a, b) => a + gridHtml(nl) + nl + b);

const sitemapFile = path.join(root, 'sitemap.xml'), oldXml = fs.existsSync(sitemapFile) ? fs.readFileSync(sitemapFile, 'utf8') : '';
if (process.argv.includes('--check')) {
    const stale = [oldXml !== xml && 'sitemap.xml', out !== html && 'index.html'].filter(Boolean);
    if (stale.length) { console.error(`out of date: ${stale.join(', ')} (node tools/sitemap.mjs)`); process.exit(1); }
    console.log(`sitemap: ${pages.length} pages, up to date`);
} else {
    fs.writeFileSync(sitemapFile, xml); fs.writeFileSync(indexFile, out);
    console.log(`sitemap: ${pages.length} pages; index.html grid: ${TOOLS.length} tools`);
}
