// site/menu.js — the tools menu: every tool from site/tools.js, grouped by category, in a popover under a button.
// Used by the top bar of every site page (site.js) and by the Explorer's top bar (demo/ui.js imports it on first click).
// Its styles are here, not in site.css, so the Explorer gets them too; they use the tokens both stylesheets define.
import {CATEGORIES, TOOLS, toolUrl} from './tools.js';
import {drawnIcon} from '../demo/gui-assets.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const CSS = `
.tools-menu { position: fixed; z-index: 30; width: min(560px, calc(100vw - 16px)); max-height: calc(100vh - var(--top, 56px) - 8px);
  max-height: calc(100dvh - var(--top, 56px) - 8px); overflow-y: auto; overscroll-behavior: contain; padding: var(--s2);
  background: var(--surface-solid, #111317); border: 1px solid var(--border-strong); border-radius: var(--radius);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); font: 400 13px / 20px var(--font); color: var(--text); }
.tools-menu .tm-home { display: flex; align-items: center; gap: var(--s2); height: var(--h); padding: 0 var(--s2); margin-bottom: var(--s1);
  border-radius: var(--radius); color: var(--text-strong); font-weight: 600; text-decoration: none; }
.tools-menu .tm-cols { display: grid; grid-template-columns: 1fr; gap: var(--s2) var(--s4); }
@media (min-width: 560px) { .tools-menu .tm-cols { grid-template-columns: 1fr 1fr; } }
.tools-menu section { min-width: 0; }
.tools-menu h3 { margin: var(--s2) var(--s2) var(--s1); font: 600 12px / 16px var(--font); color: var(--text-muted); text-transform: none; }
.tools-menu ul { list-style: none; margin: 0; padding: 0; }
.tools-menu li > * { display: flex; align-items: center; gap: var(--s2); min-height: var(--h); padding: 0 var(--s2); border-radius: var(--radius);
  color: var(--text); text-decoration: none; }
.tools-menu a:hover, .tools-menu a:focus-visible { background: var(--surface-hover); color: var(--text-strong); }
.tools-menu a[aria-current="page"] { color: var(--focus); }
.tools-menu .soon { color: var(--text-muted); }
.tools-menu .soon .icon { opacity: 0.5; filter: grayscale(0.6); }
.tools-menu .soon em { margin-left: auto; font: 600 11px / 16px var(--font); font-style: normal; color: var(--text-muted); }
.tools-menu .icon { width: 16px; height: 16px; flex: none; image-rendering: pixelated; }
`;

let menu = null, opener = null;
const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeToolsMenu(true); } };
const onDown = e => { if (menu && !menu.contains(e.target) && !opener?.contains(e.target)) closeToolsMenu(); };
const onResize = () => closeToolsMenu();

function build(current) {
    if (!document.getElementById('tools-menu-css')) document.head.insertAdjacentHTML('beforeend', `<style id="tools-menu-css">${CSS}</style>`);
    const here = current ?? location.pathname.split('/')[1];
    const item = t => t.live
        ? `<li><a href="${toolUrl(t)}"${t.slug === here ? ' aria-current="page"' : ''}><img class="icon" alt="" src="${drawnIcon(t.icon)}">${esc(t.name)}</a></li>`
        : `<li><span class="soon"><img class="icon" alt="" src="${drawnIcon(t.icon)}">${esc(t.name)}<em>Coming soon</em></span></li>`;
    const el = document.createElement('nav');
    el.className = 'tools-menu'; el.id = 'tools-menu'; el.setAttribute('aria-label', 'Seedcraft tools');
    el.innerHTML = `<a class="tm-home" href="/"><img class="icon" alt="" src="${drawnIcon('map')}">All tools</a><div class="tm-cols">${CATEGORIES.map(c =>
        `<section><h3>${esc(c.name)}</h3><ul>${TOOLS.filter(t => t.category === c.id).map(item).join('')}</ul></section>`).join('')}</div>`;
    return el;
}

/** Open the menu under `button` (closing it if it is already open there). `current`: the slug of the page it's on. */
export function toggleToolsMenu(button, {current} = {}) {
    if (menu && opener === button) { closeToolsMenu(); return; }
    closeToolsMenu();
    opener = button; menu = build(current);
    document.body.append(menu);
    const r = button.getBoundingClientRect(), top = Math.round(r.bottom + 4), w = menu.offsetWidth;
    menu.style.setProperty('--top', top + 'px');
    menu.style.top = top + 'px';
    menu.style.left = Math.round(Math.max(8, Math.min(r.left, innerWidth - w - 8))) + 'px';
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', 'tools-menu');
    addEventListener('keydown', onKey, true); addEventListener('pointerdown', onDown, true); addEventListener('resize', onResize);
    menu.querySelector('a')?.focus({preventScroll: true});
}

export function closeToolsMenu(refocus = false) {
    if (!menu) return;
    menu.remove(); menu = null;
    opener?.setAttribute('aria-expanded', 'false');
    if (refocus) opener?.focus();
    removeEventListener('keydown', onKey, true); removeEventListener('pointerdown', onDown, true); removeEventListener('resize', onResize);
}
