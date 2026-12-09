// /sitemap.xml, built from the tool registry: the landing page, every live tool, each structure finder page and What's new. The build fails if a tool is live
// in src/data/tools.ts but has no page (src/pages/<slug>/index.astro).
// <lastmod> is the date of the last commit that touched the page's own files (git, at build time); without git history (a
// shallow clone keeps one commit) that's the newest commit's date, and without git at all, the build's date.
import type {APIRoute} from 'astro';
import {execFileSync} from 'node:child_process';
import {TOOLS, SITE, toolUrl} from '../data/tools';
import {STRUCTURES, structureUrl} from '../data/structures';

const pages = import.meta.glob('./*/index.astro');

const toolBySlugLive = (slug: string) => TOOLS.some(t => t.slug === slug && t.live);

const today = new Date().toISOString().slice(0, 10);
const lastmod = (files: string[]) => {
    try {
        const d = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...files.map(f => `:(literal)${f}`)], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : today;
    } catch { return today; }
};
// what a page is made of: its own page file(s), plus the text every tool page shares (src/data/help.ts)
const HELP = 'src/data/help.ts';
const filesOf = (slug: string) => slug === 'explorer' ? ['src/pages/explorer', 'demo/ui.js', 'demo/app.js'] : [`src/pages/${slug}`, HELP];

export const GET: APIRoute = () => {
    const missing = TOOLS.filter(t => t.live && !pages[`./${t.slug}/index.astro`]);
    if (missing.length) throw new Error(`live in src/data/tools.ts but no src/pages/<slug>/index.astro: ${missing.map(t => t.slug).join(', ')}`);
    const urls: [string, number, string][] = [['/', 1.0, lastmod(['src/pages/index.astro', 'src/data/tools.ts'])],
        ...TOOLS.filter(t => t.live).map(t => [toolUrl(t), t.priority ?? 0.6, lastmod(filesOf(t.slug))] as [string, number, string])];
    // the structure finders' own pages (src/pages/finder/[structure].astro), after /finder/ itself
    if (toolBySlugLive('finder')) {
        const d = lastmod(['src/pages/finder/[structure].astro', 'src/data/structures.ts']);
        urls.push(...STRUCTURES.map(s => [structureUrl(s), 0.5, d] as [string, number, string]));
    }
    urls.push(['/whats-new/', 0.4, lastmod(['src/pages/whats-new', 'src/data/releases.ts'])]);
    const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urls.map(([p, pr, d]) => `  <url><loc>${SITE}${p}</loc><lastmod>${d}</lastmod><priority>${pr.toFixed(1)}</priority></url>`), '</urlset>', ''].join('\n');
    return new Response(xml, {headers: {'Content-Type': 'application/xml; charset=utf-8'}});
};
