// site/site.js — the chrome every Seedcraft page shares: the top bar (wordmark linking to /, the tools menu, GitHub) and the
// footer (the disclaimer, open source, no ads). Import it as a module from any page:
//
//   <link rel="stylesheet" href="/site/site.css">
//   <script type="module" src="/site/site.js"></script>
//   <body data-tool="slime-chunks">            ← the tool's slug from site/tools.js (omit on pages that aren't tools)
//     <header class="site-bar surface" data-site-bar></header>      ← filled in here (an empty bar of the right height until then)
//     <main>…</main>
//     <footer class="site-foot" data-site-foot>…static disclaimer…</footer>   ← replaced here
//
// Missing placeholders are created. The wordmark is drawn in the project's own pixel font (demo/pixelfont.js's fallback glyphs),
// never the game's logo or its fonts, at a whole number of device pixels per font pixel so it stays crisp.
import {toolBySlug, REPO} from './tools.js';
import {toggleToolsMenu} from './menu.js';
import {installFallbackFont} from '../demo/pixelfont.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
export const NAME = 'Seedcraft';
export const DISCLAIMER = 'NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.';
export const GITHUB_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>';

// ---- the wordmark ------------------------------------------------------------------------------------------------------
const FAMILY = 'GuiFallback';   // the same family name the Explorer gives the project's pixel font
let fontReady = null;
const loadFont = () => fontReady ??= installFallbackFont(FAMILY).catch(() => false);
const drawn = new Map();   // canvas → [text, CSS px per font pixel, colour]

/** Draw `text` into `canvas` in the pixel font, `scale` CSS px per font pixel (rounded to whole device pixels). */
export async function drawWordmark(canvas, text = NAME, scale = 2, color = '#ffffff') {
    drawn.set(canvas, [text, scale, color]);
    if (!await loadFont()) return false;
    const dpr = devicePixelRatio || 1, f = Math.max(1, Math.round(scale * dpr)), x = canvas.getContext('2d'), font = `${8 * f}px ${FAMILY}`;
    x.font = font;
    const w = Math.ceil(x.measureText(text).width), h = 8 * f;
    canvas.width = w; canvas.height = h; canvas.style.width = (w / dpr) + 'px'; canvas.style.height = (h / dpr) + 'px';
    x.font = font; x.textBaseline = 'alphabetic'; x.fillStyle = color;
    x.fillText(text, 0, 7 * f);
    return true;
}
// redraw when the window moves to a screen with another pixel ratio, or the browser zooms
let dprQuery = null;
function watchDpr() {
    dprQuery?.removeEventListener('change', onDpr);
    dprQuery = matchMedia(`(resolution: ${devicePixelRatio}dppx)`); dprQuery.addEventListener('change', onDpr);
}
function onDpr() { for (const [c, a] of drawn) if (c.isConnected) drawWordmark(c, ...a); watchDpr(); }
watchDpr();

// ---- top bar -------------------------------------------------------------------------------------------------------------
function renderBar() {
    let bar = document.querySelector('[data-site-bar]');
    if (!bar) { bar = document.createElement('header'); bar.className = 'site-bar surface'; bar.dataset.siteBar = ''; document.body.prepend(bar); }
    const tool = toolBySlug(document.body.dataset.tool ?? '');
    bar.innerHTML = `<div class="wrap">
  <a class="site-brand" href="/" aria-label="${NAME}: all tools"><canvas aria-hidden="true" width="0" height="0"></canvas><span class="txt">${NAME}</span></a>
  ${tool ? `<span class="here">${esc(tool.name)}</span>` : ''}
  <span class="grow"></span>
  <button class="btn ghost" type="button" data-tools-menu aria-expanded="false" aria-haspopup="true"><span class="burger" aria-hidden="true"></span>Tools</button>
  <a class="btn ghost square" href="${REPO}" target="_blank" rel="noopener" aria-label="Source code on GitHub" title="Source code on GitHub">${GITHUB_SVG}</a>
</div>`;
    const brand = bar.querySelector('.site-brand');
    drawWordmark(brand.querySelector('canvas'), NAME, 2, '#ffffff').then(ok => { if (ok) brand.classList.add('drawn'); });
    const btn = bar.querySelector('[data-tools-menu]');
    btn.addEventListener('click', () => toggleToolsMenu(btn, {current: tool?.slug}));
}

// ---- footer --------------------------------------------------------------------------------------------------------------
function renderFoot() {
    let foot = document.querySelector('[data-site-foot]');
    if (!foot) { foot = document.createElement('footer'); foot.className = 'site-foot'; foot.dataset.siteFoot = ''; document.body.append(foot); }
    foot.innerHTML = `<div class="wrap">
  <p class="disclaimer">${DISCLAIMER}</p>
  <p>${NAME} is free and open source (MIT licence), with no ads and no sign-up. Game files are never hosted here: tools that need them read them in your browser, from Mojang's servers or your own copy.</p>
  <nav aria-label="Site">
    <a href="/">All tools</a><a href="/explorer/">Explorer</a><a href="${REPO}" target="_blank" rel="noopener">Source code on GitHub</a><a href="${REPO}/issues" target="_blank" rel="noopener">Report a problem</a>
  </nav>
</div>`;
}

renderBar();
renderFoot();
