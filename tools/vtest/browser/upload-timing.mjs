// node tools/vtest/browser/upload-timing.mjs <label> [view…] — GPU uploads and frame times while a view loads, in headless Chrome
// (GPU), on a first visit to the spot (the finished-chunk cache, far view included, is emptied first; the game data stays saved).
// For each view: load it and wait until it has settled (every chunk final, the far view complete, nothing queued, in flight or
// waiting to upload for 60 frames), then (zoom views) zoom out over 2 s and wait again. Prints, for each phase: the time to
// settle, frame intervals (p50 / p95 / max, frames over 50 ms), upload ms per frame (max, frames over the 4 ms budget) and each
// upload kind's count, mean, longest and count over 4 ms (__demo.stats.upl). Then the settled frame drawn with the clock frozen
// is saved as <OUT>/<label>-<view>.png, for a pixel comparison between two builds.
// env: BASE (default http://127.0.0.1:8961/explorer/), PORT (devtools, 9961), PROFILE (default %TEMP%/upload-timing; primed with
//      the game data on the first run), W/H (1400x850), OUT (screenshots, default .), KEEPCHUNKS=1 (a repeat visit instead)
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const env = (k, d) => process.env[k] ?? d, label = process.argv[2] ?? 'run';
const BASE = env('BASE', 'http://127.0.0.1:8961/explorer/'), PORT = Number(env('PORT', 9961)), W = Number(env('W', 1400)), H = Number(env('H', 850)), OUT = env('OUT', '.');
const VIEWS = {
    hero: {hash: 'seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7'},
    zoom: {hash: 'seed=20261130&x=150&z=30&dist=130&tilt=0.5&yaw=0.7', zoom: 1000},
    hills: {hash: 'seed=20261130&x=-900&z=700&dist=160&tilt=0.35&yaw=1.4'},
};
const names = process.argv.slice(3).length ? process.argv.slice(3) : ['hero', 'zoom'];
fs.mkdirSync(OUT, {recursive: true});
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${env('PROFILE', process.env.TEMP + '/upload-timing')}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
if (!ws) throw new Error('Chrome did not start on port ' + PORT);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(), errors = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
// in the page: every frame's interval and upload ms, until the view has settled (or max ms)
const RECORD = (max, min = 0, chunks = true) => `new Promise(res => { const d = __demo, t0 = performance.now(), dt = [], up = []; let last = 0, quiet = 0;
    const fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain;
    const f = now => { if (last) { dt.push(now - last); up.push(d.stats.uploadMs ?? 0); } last = now;
        const l = d.lod, idle = d.pool && d.pool.inflight === 0 && !d.stats.queued && !(d.uploadsQueued ?? 0) && (d.desired.length > 0 || !${chunks}) && d.desired.every(fin) && (!l || l.have >= l.want);
        quiet = idle ? quiet + 1 : 0;
        if ((quiet >= 60 && now - t0 > ${min}) || now - t0 > ${max}) { const s = [...dt].sort((a, b) => a - b), u = [...up].sort((a, b) => a - b), p = (a, q) => +a[Math.min(a.length - 1, Math.floor(a.length * q))].toFixed(1);
            res({settled: quiet >= 60 ? Math.round(now - t0 - dt.slice(-60).reduce((a, b) => a + b, 0)) : null, frames: dt.length, p50: p(s, .5), p95: p(s, .95), max: p(s, 1), over50: dt.filter(x => x > 50).length,
                why: quiet >= 60 ? null : {inflight: d.pool?.inflight, queued: d.stats.queued, uploads: d.uploadsQueued, fin: d.desired.filter(fin).length + '/' + d.desired.length, lod: l && l.have + '/' + l.want},
                upMax: p(u, 1), upOver: up.filter(x => x > 4).length, upl: Object.fromEntries(Object.entries(d.stats.upl ?? {}).map(([k, v]) => [k, {n: v.n, mean: +(v.ms / v.n).toFixed(2), max: +v.max.toFixed(1), over4: v.over}]))}); }
        else requestAnimationFrame(f); };
    requestAnimationFrame(f); })`;
const line = (name, r) => console.log(`${label} ${name}: settled ${r.settled ?? 'NO ' + JSON.stringify(r.why)} ms · ${r.frames} frames · interval p50 ${r.p50} p95 ${r.p95} max ${r.max} ms · ${r.over50} over 50 ms · upload/frame max ${r.upMax} ms, ${r.upOver} over 4 ms · `
    + Object.entries(r.upl).map(([k, v]) => `${k} ${v.n}× mean ${v.mean} max ${v.max} (${v.over4} over 4)`).join(' · '));
// the settled frame with the clock frozen at the same time on every run (sun, water, clouds and animated textures still), twice: the second must match the first
const shot = async name => {
    await ev(`(() => { const t = 1e7, raf = globalThis.__realRaf = requestAnimationFrame; globalThis.__realNow = performance.now; performance.now = () => t; globalThis.requestAnimationFrame = cb => raf(() => cb(t)); })()`); await sleep(2000);
    const a = await send('Page.captureScreenshot', {format: 'png'}); await sleep(400); const b = await send('Page.captureScreenshot', {format: 'png'});
    await ev(`performance.now = globalThis.__realNow; globalThis.requestAnimationFrame = globalThis.__realRaf`);
    fs.writeFileSync(`${OUT}/${label}-${name}.png`, Buffer.from(a.result.data, 'base64'));
    if (a.result.data !== b.result.data) fs.writeFileSync(`${OUT}/${label}-${name}-2.png`, Buffer.from(b.result.data, 'base64'));
    if (a.result.data !== b.result.data) console.log(`${label} ${name}: (the frozen frame changed between two screenshots)`);
};
try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
    // the game data saved (a first run fills the profile), then every measured load starts without finished chunks
    await send('Page.navigate', {url: BASE + '#' + VIEWS.hero.hash});
    for (let t = Date.now(); Date.now() - t < 240000 && !(await ev('!!globalThis.__app?.ready')); await sleep(500));
    await sleep(3000);
    for (const name of names) {
        const v = VIEWS[name];
        await send('Page.navigate', {url: new URL('/favicon.ico', BASE).href}); await sleep(500);
        if (process.env.KEEPCHUNKS !== '1') await ev(`new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })`);
        await send('Page.navigate', {url: BASE + '#' + v.hash});
        for (let t = Date.now(); Date.now() - t < 60000 && !(await ev('!!globalThis.__demo && !!globalThis.__app?.ready')); await sleep(100));
        const r = await ev(RECORD(240000)); line(name, r);
        if (v.zoom) {
            await ev(`(() => { for (const v of Object.values(__demo.stats.upl ?? {})) Object.assign(v, {n: 0, ms: 0, max: 0, over: 0}); })()`);
            // the zoom (2 s) runs while the frames are recorded
            await ev(`(() => { const c = __app.cam, d0 = c.dist, t0 = performance.now(); const f = now => { const t = Math.min(1, (now - t0) / 2000); c.dist = d0 * (${v.zoom} / d0) ** t; if (t < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
            const z = await ev(RECORD(120000, 2500, false)); line(name + ' out', z);
        }
        await shot(name);
    }
    if (errors.length) console.log('page errors:', errors);
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
process.exit(0);
