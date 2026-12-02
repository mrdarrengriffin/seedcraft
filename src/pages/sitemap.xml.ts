// /sitemap.xml, built from the tool registry: the landing page and every live tool. The build fails if a tool is live
// in src/data/tools.ts but has no page (src/pages/<slug>/index.astro).
import type {APIRoute} from 'astro';
import {TOOLS, SITE, toolUrl} from '../data/tools';

const pages = import.meta.glob('./*/index.astro');

export const GET: APIRoute = () => {
    const missing = TOOLS.filter(t => t.live && !pages[`./${t.slug}/index.astro`]);
    if (missing.length) throw new Error(`live in src/data/tools.ts but no src/pages/<slug>/index.astro: ${missing.map(t => t.slug).join(', ')}`);
    const urls: [string, number][] = [['/', 1.0], ...TOOLS.filter(t => t.live).map(t => [toolUrl(t), t.priority ?? 0.6] as [string, number])];
    const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...urls.map(([p, pr]) => `  <url><loc>${SITE}${p}</loc><priority>${pr.toFixed(1)}</priority></url>`), '</urlset>', ''].join('\n');
    return new Response(xml, {headers: {'Content-Type': 'application/xml; charset=utf-8'}});
};
