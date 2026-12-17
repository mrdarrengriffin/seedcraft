// node tools/og-cards.mjs [slug …] — the social cards (Open Graph / Twitter images) for each live tool: public/og/<slug>.jpg,
// 1200×630 JPEGs in the same design as public/og.jpg. For each tool, headless Chrome opens the tool's own page on a production
// build with an example state (a seed, a player name, a server, a schematic…), waits for its result, and screenshots its main
// content; then it composes the card as a page (the screenshot on the left, fading into a dark panel with the project's icon,
// "Seedcraft" in its own pixel font, the tool's name, its blurb from src/data/tools.ts and seedcraft.app/<slug>) at 2×,
// halves it and saves it as a JPEG of at most ~150 KB. Each card's alt text goes in src/data/og-cards.json, which
// src/layouts/Site.astro (and the Explorer's head) read: a tool listed there gets its card as og:image and twitter:image.
//
//   npm run build && python serve.py 8770 --prod      (in another terminal)
//   node tools/og-cards.mjs                           every live tool
//   node tools/og-cards.mjs skin finder               just these
//
// Needs Chrome (CHROME, default C:/Program Files/Google/Chrome/Application/chrome.exe) and the network: the pages read the
// game's data from Mojang in the browser (kept in PROFILE, so only the first run downloads it), and /api/* requests (player,
// server, blocklist) are answered by seedcraft.app's own API, since serve.py has no Worker (the blocklist straight from Mojang
// if that fails). Heavy (WebGL): one at a time.
// env: BASE (http://127.0.0.1:8770), PORT (devtools, 9586), PROFILE (Chrome profile, %TEMP%/seedcraft-og-chrome),
//      API (https://seedcraft.app), OUT (public/og), RAW=<dir> (also save each page screenshot there), MAXKB (150)
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8770'), PORT = Number(env('PORT', 9586)), API = env('API', 'https://seedcraft.app');
const PROFILE = env('PROFILE', path.join(os.tmpdir(), 'seedcraft-og-chrome')), OUT = path.resolve(root, env('OUT', 'public/og'));
const RAW = process.env.RAW, MAXKB = Number(env('MAXKB', 150));
const CHROME = env('CHROME', 'C:/Program Files/Google/Chrome/Application/chrome.exe');
// the card (CSS px of 1200×630): the page's picture fills FRAME_W×FRAME_H from the left; the dark panel starts at PANEL_X and
// the text at TEXT_X
const FRAME_W = 800, FRAME_H = 630, PANEL_X = 560, TEXT_X = 640;
const SEEN_W = 610;   // the part of the picture left clear of the panel: the focus element is framed to fit it

// ---- the tools, from the registry (src/data/tools.ts is TypeScript: read its entries' fields as text) ----
const reg = fs.readFileSync(path.join(root, 'src/data/tools.ts'), 'utf8');
const str = (block, k) => { const m = block.match(new RegExp(`\\b${k}: '((?:[^'\\\\]|\\\\.)*)'`)); return m ? m[1].replace(/\\'/g, "'") : null; };
const TOOLS = reg.slice(reg.indexOf('export const TOOLS')).split(/\n\s*\{slug: /).slice(1).map(b => ({
    slug: b.match(/^'([^']+)'/)[1], name: str(b, 'name'), blurb: str(b, 'blurb'), live: /\blive: true\b/.test(b)})).filter(t => t.live);

// ---- what each tool's picture shows ----
// url: the page and its example state; act: a script run once the page has loaded (it may wait: `until(() => …)` and
// `sleep(ms)` are there; a click, say); ready: an expression that is true once the result is drawn (polled; then `settle` ms);
// focus: the element framed, from its top (or from the top of `from`), at its width plus a margin, so the window's `width`
// (CSS px, default 740) sets how large the page's text is. full: the window itself instead. alt: what the picture shows.
const $ = s => `document.querySelector(${JSON.stringify(s)})`;
const shown = s => `(e => !!e && !e.hidden && e.offsetParent !== null)(${$(s)})`;
const click = s => `await until(() => ${$(s)} && !${$(s)}.disabled); ${$(s)}.click();`;
const SHOTS = {
    explorer: {url: '/explorer/#seed=20261130&x=150&z=30&dist=150&tilt=1.15&yaw=3.6', width: 1240, height: 1000, full: true, key: 'F1',
        ready: `globalThis.__demo?.desired?.length > 0 && __demo.desired.every(k => __demo.chunks.has(k) && !__demo.chunks.get(k).terrain)`, settle: 3000,
        alt: "the Explorer's 3D view of a plains village by the sea"},
    'seed-finder': {url: '/seed-finder/', act: click('#go'), ready: `${$('#stop')}.disabled === false`, settle: 12000,
        focus: 'main', from: '[aria-labelledby=h-search]',
        alt: 'the seed finder searching for a village at spawn'},
    finder: {url: '/finder/village/#seed=20261130', focus: '#finder', ready: `/found in/.test(${$('#finder')}.innerText)`,
        alt: 'the village finder listing the nearest villages in a seed'},
    'slime-chunks': {url: '/slime-chunks/#seed=20261130', focus: 'main', from: '[aria-labelledby=map-h]', settle: 3000,
        alt: 'a map of the slime chunks around the centre of a seed'},
    spawn: {url: '/spawn/#seed=20261130', focus: 'main', from: '.seedbar', settle: 6000, alt: "a seed's world spawn on a map of the land around it"},
    speedrun: {url: '/speedrun/', act: click('#find'), ready: shown('#result'), settle: 4000, focus: 'main', from: '[aria-labelledby=practice-h]',
        alt: 'a practice seed with its route to the stronghold'},
    'seed-cracker': {url: '/seed-cracker/', act: click('#example') + click('#run'), ready: shown('#resultsPanel') + ` && !${shown('#cancel')}`, settle: 2000,
        focus: 'main', from: '[aria-labelledby=runTitle]', alt: 'the seed cracker with the world seed it found from structures, a dungeon and a bedrock patch seen in game'},
    loot: {url: '/loot/#seed=20261130&x=150&z=30', ready: shown('#results'), settle: 4000, focus: 'main', from: '[aria-label="Seed and area"]',
        alt: 'the chests near a spot in a seed and what is in them'},
    player: {url: '/player/MrDarrenGriffin', ready: shown('#result'), settle: 4000, focus: 'main', from: '#form', alt: "a player's UUID, skin and cape"},
    skin: {url: '/skin/#name=MrDarrenGriffin', settle: 4000, focus: 'main', from: '.source', alt: "a player's skin in 3D with the viewer's options"},
    server: {url: '/server/demo.mcstatus.io', ready: shown('#result'), settle: 3000, focus: 'main', from: '#form',
        alt: "a server's status: its MOTD, version and player count"},
    blocked: {url: '/blocked/#q=play.example.net', ready: shown('#out'), focus: 'main', from: '#form',
        alt: 'a server address checked against the blocklist'},
    motd: {url: '/motd/', focus: 'main', from: '.editor', alt: 'a MOTD with colours and formatting, and its preview in the server list'},
    'nether-portal': {url: '/nether-portal/', act: click('#example'), settle: 2000, focus: 'main', from: '[aria-labelledby=convTitle]',
        alt: 'Overworld and Nether portals with their coordinates and links'},
    'enchant-order': {url: '/enchant-order/#item=netherite_sword&e=sharpness.5,looting.3,unbreaking.3,mending.1,sweeping_edge.3,fire_aspect.2',
        settle: 3000, focus: 'main', from: '[aria-labelledby=pickTitle]', alt: 'the cheapest order to put six enchantments on a sword'},
    circles: {url: '/circles/#s=sphere&w=21', settle: 2000, focus: 'main', from: '.controls', alt: 'a block-by-block plan of a sphere, layer by layer'},
    noteblock: {url: '/noteblock/', settle: 3000, focus: 'main', from: '[aria-labelledby=gridTitle]', alt: 'the grid of a note block tune in the editor'},
    versions: {url: '/versions/', ready: `document.querySelectorAll('main li, main tr').length > 10`, settle: 2000, focus: 'main', from: '.panel',
        alt: 'the list of Java Edition releases and snapshots'},
    schematic: {url: '/schematic/#example=village/plains/houses/plains_temple_3', ready: shown('#viewer'), settle: 6000, focus: 'main', from: '#viewer',
        alt: 'a village temple from the game, in 3D'},
};

const want = process.argv.slice(2);
const todo = want.length ? want.map(s => TOOLS.find(t => t.slug === s) ?? (() => { throw new Error(`not a live tool: ${s}`); })()) : TOOLS;
for (const t of todo) if (!SHOTS[t.slug]) throw new Error(`no picture set up for ${t.slug}: add it to SHOTS in tools/og-cards.mjs`);
fs.mkdirSync(OUT, {recursive: true}); if (RAW) fs.mkdirSync(RAW, {recursive: true});

// ---- Chrome over the DevTools protocol ----
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', `--user-data-dir=${PROFILE}`, 'about:blank']);
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
if (!ws) { chrome.kill(); throw new Error('Chrome did not start'); }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(), handlers = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method) handlers.get(m.method)?.(m.params); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => { const r = await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? e); return r.result?.result?.value; };

// /api/* → seedcraft.app's API (serve.py has no Worker)
handlers.set('Fetch.requestPaused', async p => {
    const u = new URL(p.request.url);
    try {
        let r = await fetch(API + u.pathname + u.search, {headers: {'user-agent': 'seedcraft-og-cards'}});
        if (!r.ok && u.pathname.startsWith('/api/blocked')) {   // the Worker's answer, made here (when its own fetch from Mojang fails)
            const hashes = (await (await fetch('https://sessionserver.mojang.com/blockedservers')).text()).split(/\s+/).map(s => s.toLowerCase()).filter(s => /^[0-9a-f]{40}$/.test(s));
            r = new Response(JSON.stringify({count: hashes.length, hashes, fetchedAt: new Date().toISOString()}), {headers: {'content-type': 'application/json'}});
        }
        const body = Buffer.from(await r.arrayBuffer());
        const headers = [...r.headers].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding)$/i.test(k)).map(([name, value]) => ({name, value}));
        await send('Fetch.fulfillRequest', {requestId: p.requestId, responseCode: r.status, responseHeaders: headers, body: body.toString('base64')});
    } catch { await send('Fetch.failRequest', {requestId: p.requestId, errorReason: 'Failed'}); }
});

// src/data/og-cards.json: {slug: alt text} for the cards made (Site.astro uses a tool's card when it's listed here)
const ALTS = path.join(root, 'src/data/og-cards.json'), DEFAULT_OUT = path.resolve(root, 'public/og');
const alts = fs.existsSync(ALTS) ? JSON.parse(fs.readFileSync(ALTS, 'utf8')) : {};
const failed = [];
try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Fetch.enable', {patterns: [{urlPattern: `${BASE}/api/*`, requestStage: 'Request'}]});
    const iconSvg = fs.readFileSync(path.join(root, 'public/brand-mark.svg'), 'utf8');
    for (const t of todo) {
        const t0 = Date.now();
        try {
            const shot = await pageShot(t, SHOTS[t.slug]);
            const kb = await compose(t, shot);
            console.log(`${t.slug.padEnd(14)} ${kb} KB  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
        } catch (e) { failed.push(t.slug); console.log(`${t.slug.padEnd(14)} FAILED: ${e.message}`); }
    }

    /** The tool's page, framed: a PNG (base64) at 2× of the frame, aspect FRAME_W:FRAME_H. */
    async function pageShot(t, s) {
        const W = s.width ?? 740, H = s.height ?? 1000;
        await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 2, mobile: false});
        await send('Page.navigate', {url: 'about:blank'}); await sleep(200);
        await send('Page.navigate', {url: BASE + s.url});
        for (const t1 = Date.now(); Date.now() - t1 < 30000; await sleep(200)) if (await ev(`document.readyState === 'complete'`).catch(() => false)) break;
        await sleep(1500);
        await ev(`document.head.insertAdjacentHTML('beforeend', '<style>.site-bar, .site-foot { display: none !important }</style>')`);   // the top bar and footer: the card has its own
        if (s.act) await ev(`(async () => { const sleep = ms => new Promise(r => setTimeout(r, ms));
            const until = async (f, ms = 180000) => { for (const t = Date.now(); !f(); await sleep(250)) if (Date.now() - t > ms) throw new Error('timed out'); };
            ${s.act} })()`);
        const ready = s.ready ?? 'true', limit = s.timeout ?? 180000;
        let ok = false;
        for (const t1 = Date.now(); Date.now() - t1 < limit; await sleep(500)) if (await ev(`!!(${ready})`).catch(() => false)) { ok = true; break; }
        if (!ok) throw new Error('not ready after ' + limit / 1000 + ' s');
        if (s.key) for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {type, key: s.key, code: s.key, windowsVirtualKeyCode: s.key === 'F1' ? 112 : 0});
        await ev(`(document.activeElement?.blur?.(), document.fonts.ready.then(() => 1))`);
        await sleep(s.settle ?? 1500);
        // the frame, in CSS px of the window: x, y and width (the height follows from the card's aspect). A screenshot of the
        // window at 2× (Chrome's clipped captures beyond the window come out at 1×), cropped when the card is composed.
        let frame;
        if (s.full) frame = {x: 0, y: 0, w: W};
        else {
            const r = await ev(`(() => { const e = ${$(s.focus)}, top = ${s.from ? $(s.from) : 'e'}; top.scrollIntoView({block: 'start'});
                const b = e.getBoundingClientRect(); return {x: b.left, y: top.getBoundingClientRect().top, w: b.width}; })()`);
            const pad = s.pad ?? 16;
            frame = {x: r.x - pad, y: r.y - pad, w: (r.w + 2 * pad) * FRAME_W / SEEN_W};
        }
        await sleep(300);
        const png = (await send('Page.captureScreenshot', {format: 'png'})).result.data;
        if (RAW) fs.writeFileSync(path.join(RAW, `${t.slug}.png`), Buffer.from(png, 'base64'));
        return {png, frame, W};
    }

    /** The card: compose at 2×, halve, JPEG under MAXKB. Returns its size in KB. */
    async function compose(t, {png, frame, W}) {
        await send('Emulation.setDeviceMetricsOverride', {width: 1200, height: 630, deviceScaleFactor: 2, mobile: false});
        await send('Page.navigate', {url: BASE + '/robots.txt'}); await sleep(300);
        const html = cardHtml(t, iconSvg, frame, W);
        await ev(`(() => { document.open(); document.write(${JSON.stringify(html)}); document.close(); })()`);
        await ev(`(async () => {
            document.getElementById('shot').src = 'data:image/png;base64,' + ${JSON.stringify(png)};
            const m = await import('/demo/pixelfont.js'); await m.installFallbackFont('SeedcraftPixel');
            await document.fonts.ready; await document.getElementById('shot').decode();
            fit(); return 1; })()`);
        await sleep(200);
        const big = (await send('Page.captureScreenshot', {format: 'png'})).result.data;
        const jpeg = await ev(`(async () => {
            const im = new Image(); im.src = 'data:image/png;base64,${big}'; await im.decode();
            const c = document.createElement('canvas'); c.width = 1200; c.height = 630;
            const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, 1200, 630);
            let q = 0.9, url;
            for (; q > 0.4; q -= 0.04) { url = c.toDataURL('image/jpeg', q); if (url.length * 0.75 <= ${MAXKB} * 1024) break; }
            return url.slice(url.indexOf(',') + 1); })()`);
        const buf = Buffer.from(jpeg, 'base64');
        fs.writeFileSync(path.join(OUT, `${t.slug}.jpg`), buf);
        const a = SHOTS[t.slug].alt;
        alts[t.slug] = `${a[0].toUpperCase() + a.slice(1)}, beside the Seedcraft icon and name, the title ${t.name} and the line: ${t.blurb[0].toLowerCase() + t.blurb.slice(1)}`;
        return Math.round(buf.length / 1024);
    }
    if (OUT === DEFAULT_OUT) {
        const sorted = Object.fromEntries(TOOLS.filter(t => alts[t.slug] && fs.existsSync(path.join(OUT, `${t.slug}.jpg`))).map(t => [t.slug, alts[t.slug]]));
        fs.writeFileSync(ALTS, JSON.stringify(sorted, null, 2) + '\n');
    }
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
if (failed.length) { console.log('failed:', failed.join(' ')); process.exit(1); }
process.exit(0);

// ---- the card's layout (CSS px of the 1200×630 card) ----
function cardHtml(t, iconSvg, frame, W) {
    const k = FRAME_W / frame.w;   // CSS px of the card per CSS px of the page
    const esc = s => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
    return `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #0d1117; }
    body { position: relative; font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; color: #fff; }
    #frame { position: absolute; left: 0; top: 0; width: ${FRAME_W}px; height: ${FRAME_H}px; overflow: hidden;
        -webkit-mask-image: linear-gradient(90deg, #000 0, #000 ${FRAME_W - 200}px, transparent ${FRAME_W}px); }
    #shot { position: absolute; left: ${-frame.x * k}px; top: ${-frame.y * k}px; width: ${W * k}px; display: block; }
    #panel { position: absolute; inset: 0 0 0 ${PANEL_X}px;
        background: linear-gradient(90deg, rgba(13,17,23,0) 0, rgba(13,17,23,.82) 90px, rgba(13,17,23,.96) 200px, #0d1117 100%); }
    #text { position: absolute; left: ${TEXT_X}px; right: 48px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; }
    .brand { display: flex; align-items: center; gap: 18px; margin-bottom: 34px; }
    .brand svg { width: 64px; height: 64px; display: block; filter: drop-shadow(0 2px 6px rgba(0,0,0,.5)); }
    .brand .wm { font: 32px SeedcraftPixel; line-height: 32px; height: 32px; color: #fff; text-shadow: 4px 4px 0 #3f3f3f; white-space: nowrap; }
    h1 { margin: 0 0 18px; font-size: 54px; line-height: 1.08; font-weight: 700; letter-spacing: -0.5px; text-wrap: balance; }
    p { margin: 0 0 30px; font-size: 27px; line-height: 1.32; color: #d7dde5; text-wrap: pretty; }
    .url { font-size: 25px; font-weight: 600; color: #5fd35f; }
    </style></head><body>
    <div id="frame"><img id="shot" alt=""></div>
    <div id="panel"></div>
    <div id="text">
      <div class="brand">${iconSvg.replace('<svg ', '<svg aria-hidden="true" ')}<span class="wm">Seedcraft</span></div>
      <h1>${esc(t.name)}</h1>
      <p>${esc(t.blurb)}</p>
      <div class="url">seedcraft.app/${esc(t.slug)}</div>
    </div>
    <script>
    // shrink the headline and the blurb (in steps) until the text column fits the card with a margin
    function fit() {
      const text = document.getElementById('text'), h1 = text.querySelector('h1'), p = text.querySelector('p');
      for (let k = 0; k < 12 && text.scrollHeight > 630 - 2 * 40; k++) {
        h1.style.fontSize = (54 - 3 * Math.min(k, 4)) + 'px'; p.style.fontSize = (27 - Math.max(0, k - 4)) + 'px';
      }
    }
    </script></body></html>`;
}
