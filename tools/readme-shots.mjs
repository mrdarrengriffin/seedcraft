// node tools/readme-shots.mjs [name …] — the README's pictures, docs/<name>.webp, from a production build: the hero (the
// Explorer's 3D view of the village), the lush cave in fly mode and the home page's tool grid. Headless Chrome opens each page
// with the same link and window size every time, waits until every chunk in view is final (or the grid's icons are in) and
// saves a WebP of the window (or of the grid).
//
//   npm run build && python serve.py 8770 --prod      (in another terminal)
//   node tools/readme-shots.mjs                       all of them
//   node tools/readme-shots.mjs caves                 just this one
//   REPEAT=2 node tools/readme-shots.mjs caves        make it twice, each from scratch, and count the pixels that differ
//
// Repeatable (#82): the world generator gives the same blocks for the same decoration order, but where neighbouring chunks'
// features overlap (the lush cave's moss, clay and cave vines; trees and ore blobs at chunk borders) the result depends on
// which chunk is decorated first, as it does in the game, and the Explorer's order is whichever worker is free first. So:
//   - #fixedorder: the conductor decorates in one order made from the view alone (conductor.js fixedOrder);
//   - the chunk cache (IndexedDB exact-chunks) is emptied before each load, but stays on: a relight or mesh job whose worker
//     no longer holds the chunk reads it back from there. With #nochunkcache that worker would make the chunk again on its
//     own, decorated in another order, and a few chunks would still come out differently.
// Measured on the caves view, three loads each: 44-50% of the pixels differ without #fixedorder, 0.03-0.08% with it (none
// by more than 48 in a channel: animation, not blocks).
//
// Needs Chrome (CHROME) and the network the first time (the pages read the game's data from Mojang in the browser; it is kept
// in PROFILE). Heavy (WebGL): one at a time.
// env: BASE (http://127.0.0.1:8770), PORT (devtools, 9587), PROFILE (Chrome profile, %TEMP%/seedcraft-readme-chrome),
//      OUT (docs), REPEAT (1), QUALITY (WebP, 0.85)
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8770'), PORT = Number(env('PORT', 9587)), OUT = path.resolve(root, env('OUT', 'docs'));
const PROFILE = env('PROFILE', path.join(os.tmpdir(), 'seedcraft-readme-chrome')), REPEAT = Math.max(1, Number(env('REPEAT', 1)));
const QUALITY = Number(env('QUALITY', 0.85)), CHROME = env('CHROME', 'C:/Program Files/Google/Chrome/Application/chrome.exe');

// url: the page; width × height (CSS px) at scale; clip: an element to save instead of the window; ready: true once it's drawn
// (polled, then `settle` ms). The README links and alt text describe these views: keep them in step.
// The Explorer: every chunk in view final and the far view complete; its side panel closed (as a visitor who closed it sees
// the page: the 3D view is what the picture is about) and no "New" badge on What's new (it comes and goes with releases).
const EXPLORER_READY = `globalThis.__demo?.desired?.length > 0 && __demo.desired.every(k => __demo.chunks.has(k) && !__demo.chunks.get(k).terrain)
    && (!__demo.lod || __demo.lod.have >= __demo.lod.want)`;
const EXPLORER_PREP = `indexedDB.deleteDatabase('exact-chunks'); localStorage.setItem('seedx-panel', '0')`, EXPLORER_ACT = `document.documentElement.classList.remove('wn-unseen')`;
const SHOTS = {
    hero: {url: '/explorer/#seed=20261130&x=150&z=30&dist=150&tilt=1.15&yaw=3.6&fixedorder', width: 1280, height: 720, scale: 1.25,
        prep: EXPLORER_PREP, act: EXPLORER_ACT, ready: EXPLORER_READY, settle: 8000, timeout: 900000},
    // underground: no far view (it can't be seen from here)
    caves: {url: '/explorer/#seed=20261130&fly=-952,-33,104&far=0&fixedorder', width: 1280, height: 720, scale: 1.25,
        prep: EXPLORER_PREP, act: EXPLORER_ACT, ready: EXPLORER_READY, settle: 5000, timeout: 600000},
    // three columns, 1600 px wide; without the "New" / "Updated" tags (they go a few days after each release)
    tools: {url: '/', width: 1000, height: 1000, scale: 1.6, clip: '#tools',
        act: `document.head.insertAdjacentHTML('beforeend', '<style>#tools .tag.new { display: none !important }</style>')`,
        ready: `[...document.querySelectorAll('#tools img[data-item]')].every(i => i.complete && i.naturalWidth > 0 && /^blob:/.test(i.src))`, settle: 1500},
};

const want = process.argv.slice(2), todo = want.length ? want : Object.keys(SHOTS);
for (const n of todo) if (!SHOTS[n]) throw new Error(`no such picture: ${n} (${Object.keys(SHOTS).join(', ')})`);
fs.mkdirSync(OUT, {recursive: true});

// ---- Chrome over the DevTools protocol ----
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${PROFILE}`, 'about:blank']);
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
if (!ws) { chrome.kill(); throw new Error('Chrome did not start'); }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => { const r = await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? e); return r.result?.result?.value; };

let failed = 0;
try {
    await send('Page.enable'); await send('Runtime.enable');
    for (const name of todo) {
        const s = SHOTS[name], shots = [];
        try {
            for (let k = 0; k < REPEAT; k++) {
                const t0 = Date.now();
                shots.push(await shot(s));
                console.log(`${name.padEnd(6)} ${REPEAT > 1 ? `run ${k + 1}  ` : ''}${((Date.now() - t0) / 1000).toFixed(0)} s`);
            }
            if (REPEAT > 1) for (let k = 1; k < REPEAT; k++) {
                const d = await diff(shots[0], shots[k]);
                console.log(`${name.padEnd(6)} run 1 vs run ${k + 1}: ${d.n} of ${d.total} pixels differ (${(100 * d.n / d.total).toFixed(3)}%), ${d.big} by more than 48 in a channel`);
                fs.writeFileSync(path.join(OUT, `${name}.run${k + 1}.png`), Buffer.from(shots[k], 'base64'));
            }
            const webp = await ev(`(async () => {
                const im = new Image(); im.src = 'data:image/png;base64,${shots[0]}'; await im.decode();
                const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0);
                const u = c.toDataURL('image/webp', ${QUALITY}); return u.slice(u.indexOf(',') + 1); })()`);
            const buf = Buffer.from(webp, 'base64');
            fs.writeFileSync(path.join(OUT, `${name}.webp`), buf);
            if (REPEAT > 1) fs.writeFileSync(path.join(OUT, `${name}.run1.png`), Buffer.from(shots[0], 'base64'));
            console.log(`${name.padEnd(6)} docs/${name}.webp ${Math.round(buf.length / 1024)} KB`);
        } catch (e) { failed++; console.log(`${name.padEnd(6)} FAILED: ${e.message}`); }
    }

    /** The page, fresh: a PNG (base64) of the window or of `clip`. */
    async function shot(s) {
        await send('Emulation.setDeviceMetricsOverride', {width: s.width, height: s.height, deviceScaleFactor: s.scale ?? 1, mobile: false});
        await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
        const pre = s.prep ? (await send('Page.addScriptToEvaluateOnNewDocument', {source: `try { ${s.prep} } catch {}`})).result.identifier : null;
        await send('Page.navigate', {url: BASE + s.url});
        for (const t1 = Date.now(); Date.now() - t1 < 30000; await sleep(200)) if (await ev(`document.readyState === 'complete'`).catch(() => false)) break;
        if (pre) await send('Page.removeScriptToEvaluateOnNewDocument', {identifier: pre});
        await sleep(1500);
        if (s.act) await ev(s.act);
        let ok = false;
        const limit = s.timeout ?? 180000;
        for (const t1 = Date.now(); Date.now() - t1 < limit; await sleep(500)) if (await ev(`!!(${s.ready})`).catch(() => false)) { ok = true; break; }
        if (!ok) throw new Error('not ready after ' + limit / 1000 + ' s');
        await ev(`(document.activeElement?.blur?.(), document.fonts.ready.then(() => 1))`);
        await sleep(s.settle ?? 1500);
        let clip;
        if (s.clip) {
            const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(s.clip)}); e.scrollIntoView({block: 'start'});
                const b = e.getBoundingClientRect(); return {x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height}; })()`);
            clip = {...r, height: r.height + 16, scale: 1};   // (and the cards' bottom edges)
            await sleep(300);
        }
        return (await send('Page.captureScreenshot', {format: 'png', ...(clip ? {clip, captureBeyondViewport: true} : {})})).result.data;
    }

    /** Pixels that differ between two PNGs of the same size. */
    async function diff(a, b) {
        await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
        return ev(`(async () => {
            const load = async d => { const im = new Image(); im.src = 'data:image/png;base64,' + d; await im.decode();
                const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
                return x.getImageData(0, 0, c.width, c.height).data; };
            const p = await load(${JSON.stringify(a)}), q = await load(${JSON.stringify(b)});
            let n = 0, big = 0;
            for (let i = 0; i < p.length; i += 4) { const m = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])); if (m) n++; if (m > 48) big++; }
            return {n, big, total: p.length / 4}; })()`);
    }
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
process.exit(failed ? 1 : 0);
