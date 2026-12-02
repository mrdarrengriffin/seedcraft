// site/grid.js — the landing page's tool grid as HTML, from site/tools.js. Pure (no DOM), so the same markup is written into
// index.html by tools/sitemap.mjs (it is there without JavaScript, for search engines) and redrawn by site/home.js (so the page
// is never out of step with the registry). Icons are <img data-icon> filled in by home.js (demo/gui-assets.js drawnIcon).
import {CATEGORIES, TOOLS, toolUrl} from './tools.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const icon = name => `<img class="icon" data-icon="${esc(name)}" alt="">`;

export function card(t) {
    const body = `${icon(t.icon)}<span class="name">${esc(t.name)}${t.live ? '' : ' <span class="tag">Coming soon</span>'}</span><span class="blurb">${esc(t.blurb)}</span>`;
    return t.live ? `<a class="card${t.slug === 'explorer' ? ' feature' : ''}" href="${toolUrl(t)}">${body}</a>` : `<div class="card soon">${body}</div>`;
}

/** Every category: its heading and its cards, live tools first (in registry order). */
export function gridHtml(nl = '\n') {
    return CATEGORIES.map(c => {
        const tools = TOOLS.filter(t => t.category === c.id).sort((a, b) => Number(b.live) - Number(a.live));
        return `<section class="cat" aria-labelledby="cat-${c.id}"><header>${icon(c.icon)}<div><h2 id="cat-${c.id}">${esc(c.name)}</h2><p>${esc(c.blurb)}</p></div></header><div class="grid">${nl}`
            + tools.map(card).join(nl) + `${nl}</div></section>`;
    }).join(nl);
}
