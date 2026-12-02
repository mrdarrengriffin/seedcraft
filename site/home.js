// site/home.js — the landing page (/): the hero's wordmark, the search box, the "Latest" badge and the tool grid.
import {drawWordmark} from './site.js';
import {gridHtml} from './grid.js';
import {interpret, best} from './search.js';
import {toolBySlug, toolUrl} from './tools.js';
import {drawnIcon} from '../demo/gui-assets.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const paintIcons = (root = document) => { for (const img of root.querySelectorAll('img[data-icon]')) img.src = drawnIcon(img.dataset.icon); };

// ---- the wordmark: 4 CSS px per font pixel on phones, 6 on wider screens ----------------------------------------------------
const title = $('heroTitle'), wide = matchMedia('(min-width: 720px)');
const drawTitle = () => drawWordmark(title.querySelector('canvas'), 'Seedcraft', wide.matches ? 6 : 4, '#ffffff').then(ok => { if (ok) title.classList.add('drawn'); });
wide.addEventListener('change', drawTitle);
drawTitle();

// ---- the tool grid (the static copy in index.html may be older than site/tools.js) ------------------------------------------
$('cats').innerHTML = gridHtml();
paintIcons();

// ---- search: a seed, a player, a server or a tool ---------------------------------------------------------------------------
const form = $('search'), input = $('q'), list = $('qOptions');
let options = [], active = -1;

function render() {
    options = interpret(input.value);
    const go = best(options);
    active = go ? options.indexOf(go) : -1;
    list.innerHTML = options.map((o, i) => `<li role="option" id="qo${i}" data-i="${i}" aria-selected="${i === active}"${o.enabled ? '' : ' aria-disabled="true"'}>`
        + `<img class="icon" alt="" src="${drawnIcon(o.icon ?? 'map')}"><span class="o-text"><span class="o-label">${esc(o.label)}</span><span class="o-detail">${esc(o.detail)}</span></span></li>`).join('');
    show(options.length > 0 && document.activeElement === input);
}
function show(on) {
    list.hidden = !on; input.setAttribute('aria-expanded', String(on));
    if (on && active >= 0) input.setAttribute('aria-activedescendant', 'qo' + active); else input.removeAttribute('aria-activedescendant');
}
function move(d) {
    const n = options.length;
    if (!n) return;
    for (let k = 1; k <= n; k++) { const i = (active + d * k + n * k) % n; if (options[i].enabled) { active = i; break; } }
    for (const li of list.children) li.setAttribute('aria-selected', String(+li.dataset.i === active));
    show(true);
}
const open = o => { if (o?.enabled && o.href) location.href = o.href; };

input.addEventListener('input', render);
input.addEventListener('focus', () => { if (input.value.trim()) render(); });
input.addEventListener('blur', () => setTimeout(() => show(false), 150));
input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape') show(false);
});
list.addEventListener('pointerdown', e => e.preventDefault());   // keep the focus in the box
list.addEventListener('click', e => { const li = e.target.closest('li'); if (li) open(options[+li.dataset.i]); });
form.addEventListener('submit', e => {
    e.preventDefault();
    if (!options.length) render();
    open(options[active]?.enabled ? options[active] : best(options));
});
for (const b of document.querySelectorAll('[data-try]')) b.addEventListener('click', () => { input.value = b.dataset.try; input.focus(); render(); });
// ?q=… (the WebSite SearchAction in the page's JSON-LD): fill the box and show what it means
const q = new URLSearchParams(location.search).get('q');
if (q) { input.value = q; input.focus(); render(); }

// ---- "Latest: 26.3", live from Mojang's version manifest (it allows browser requests) ------------------------------------
const latest = $('latest');
fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(m => {
    const {release, snapshot} = m.latest ?? {};
    if (!release) throw new Error('no release');
    latest.querySelector('b').textContent = release;
    latest.dataset.state = 'ok';
    latest.title = snapshot && snapshot !== release ? `Latest release ${release} · latest snapshot ${snapshot}` : `Latest release ${release}`;
    const versions = toolBySlug('versions');
    if (versions?.live) { latest.href = toolUrl(versions); latest.removeAttribute('target'); }
}).catch(() => { latest.hidden = true; });
