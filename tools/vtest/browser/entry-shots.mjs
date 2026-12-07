// node tools/vtest/browser/entry-shots.mjs <label> — the way into 3D, as a visitor does it, in headless Chrome (GPU): the 2D map at
// dist 3200 over the hero view (seed 20261130, x 150 z 30), drawn; then a zoom in to dist 130 over 2 s (the camera, as the wheel
// moves it), then a screenshot every SHOT ms and a line per shot: time since the zoom began, mode (2d / 3d), the loading banner,
// exact chunks near the target and in the view. Stops when every chunk in the view is final (+2 s) or after MAX ms.
// env: BASE (default http://127.0.0.1:8790/explorer/), PORT (devtools, 9581), PROFILE (Chrome profile, keeps the game data),
//      W/H (1400x850), DSF, MOBILE=1, CPU (throttling factor), OUT (screenshot directory), SHOT (ms, 500), MAX (ms, 90000),
//      EXTRA (appended to the link, e.g. '&workers=4'), CLEARCHUNKS=1 (forget the finished-chunk cache first: a first visit to the spot), PREWAIT (ms on the map before zooming, 4000)
//      KEEPCACHE=1: keep the HTTP cache (the page's modules as a repeat visitor has them; a local server under load can take
//      tens of seconds over the ~100 module requests of 8 starting workers, which no CDN visitor sees)
//      LINK=1: open the 3D link itself (dist 130) instead, times from navigation; FLY=1 the same for a fly view (fly=-36,-2,0,0.6,-0.1)
// Also prints the first exact chunk and the first final chunk on the GPU, and the longest frame (rAF interval, ms) per shot.
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8790/explorer/'), PORT = Number(env('PORT', 9581)), W = Number(env('W', 1400)), H = Number(env('H', 850));
const DSF = Number(env('DSF', 1)), MOBILE = env('MOBILE', '0') === '1', CPU = Number(env('CPU', 1)), OUT = env('OUT', '.'), SHOT = Number(env('SHOT', 500)), MAX = Number(env('MAX', 90000));
const PROFILE = env('PROFILE', process.env.TEMP + '/seedcraft-genspeed-timing');
fs.mkdirSync(OUT, {recursive: true});
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
try {
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); if (process.env.KEEPCACHE !== '1') await send('Network.clearBrowserCache');   // the page's code as it is now (KEEPCACHE=1: a repeat visit's HTTP cache)
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: DSF, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    if (process.env.CLEARCHUNKS === '1') {
        await send('Page.navigate', {url: new URL('/favicon.ico', BASE).href}); await sleep(500);
        await ev(`new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })`);
    }
    const LINK = process.env.LINK === '1' || process.env.FLY === '1';
    // frame intervals (worst per shot) from the first frame on
    await send('Page.addScriptToEvaluateOnNewDocument', {source: `(() => { globalThis.__zoom0 = 0; globalThis.__worst = 0; let last = 0; const raf = requestAnimationFrame.bind(globalThis);
        const f = t => { if (last) globalThis.__worst = Math.max(globalThis.__worst, t - last); last = t; raf(f); }; raf(f); })();`});
    if (LINK) {
        if (CPU > 1) await send('Emulation.setCPUThrottlingRate', {rate: CPU});
        await send('Page.navigate', {url: BASE + (process.env.FLY === '1' ? '#seed=20261130&fly=-36,-2,0,0.6,-0.1' : '#seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7') + (process.env.EXTRA ?? '')});
        for (let t = Date.now(); Date.now() - t < 20000; await sleep(100)) if (await ev(`!!globalThis.__demo && !!globalThis.__app`)) break;
    } else {
    await send('Page.navigate', {url: BASE + '#seed=20261130&x=150&z=30&dist=3200&tilt=0.3&yaw=0.7' + (process.env.EXTRA ?? '')});
    // the map drawn and the game data in (a profile that has them: they come from IndexedDB)
    for (let t = Date.now(); Date.now() - t < 120000; await sleep(250)) if (await ev(`!!(globalThis.__app?.ready && __demo?.stats?.mapWant && __demo.stats.mapHave === __demo.stats.mapWant)`)) break;
    await sleep(Number(env('PREWAIT', 4000)));
    if (CPU > 1) await send('Emulation.setCPUThrottlingRate', {rate: CPU});
    await ev(`(() => { const c = __app.cam, d0 = c.dist, t0 = performance.now(); globalThis.__zoom0 = t0;
        const f = now => { const t = Math.min(1, (now - t0) / 2000); c.dist = d0 * (130 / d0) ** t; if (t < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    }
    const lines = [];
    let doneAt = null, entered = null, k = 0, first = null, firstFinal = null, worst = 0;
    for (const t0 = Date.now(); Date.now() - t0 < MAX; await sleep(SHOT)) {
        const s = await ev(`(() => { const d = __demo, lp = __app.loadProgress ?? {}, fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain, w = __worst; __worst = 0;
            return {t: Math.round(performance.now() - __zoom0), worst: Math.round(w), any: d.chunks.size, fins: [...d.chunks.keys()].filter(fin).length, mode: document.body.dataset.mode, dist: Math.round(__app.cam.dist), banner: document.getElementById('maploading').hidden ? '' : document.getElementById('maploadingTxt').textContent,
              near: lp.near ? lp.near.have + '/' + lp.near.want : '-', view: d.desired.filter(fin).length + '/' + d.desired.length, done: d.desired.length > 0 && d.desired.every(fin),
              cond: d.conductor ? ['proto', 'deco', 'final'].map(k => d.conductor.stats[k]).join('/') + ' e' + d.edges + ' t' + d.conductor.targets.length + ' i' + d.idb + ' w' + d.pool.workers.map(w => w.busy + (w.lent ? 'L' : '')).join('') + ' ' + Object.entries([...d.pool.types.values()].reduce((m, t) => (m[t] = (m[t] ?? 0) + 1, m), {})).map(([k, v]) => k + v).join(',') : ''}; })()`);
        if (!s) continue;   // the page between documents (a reload): try again at the next shot
        const sh = await send('Page.captureScreenshot', {format: 'jpeg', quality: 70});
        const f = `${OUT}/${label}-${String(k++).padStart(3, '0')}-${s.mode}-${s.t}ms.jpg`;
        fs.writeFileSync(f, Buffer.from(sh.result.data, 'base64'));
        if (s.any && first === null) first = s.t; if (s.fins && firstFinal === null) firstFinal = s.t; if (s.t > 500) worst = Math.max(worst, s.worst);
        const line = `${String(s.t).padStart(6)} ms  ${s.mode} worst ${String(s.worst).padStart(4)}  dist ${String(s.dist).padStart(4)}  near ${s.near.padEnd(8)} view ${s.view.padEnd(8)} ${s.cond.padEnd(34)} ${s.banner}`;
        console.log(line); lines.push(line);
        if (s.mode === '3d' && entered === null) entered = s.t;
        if (s.done && doneAt === null) doneAt = s.t;
        if (doneAt !== null && s.t - doneAt > 2000) break;
    }
    const sum = `${label}: first chunk ${first} ms, first final chunk ${firstFinal} ms, entered 3D at ${entered} ms, view complete at ${doneAt} ms ${LINK ? 'after navigation' : 'after the zoom began'}; longest frame ${worst} ms`;
    const jm = await ev(`JSON.stringify(Object.fromEntries(Object.entries(__demo.stats.jobMs ?? {}).map(([k, [n, t, mx]]) => [k, n + ' jobs, ' + (t / n).toFixed(0) + ' ms avg, ' + mx.toFixed(0) + ' max, ' + (t / 1000).toFixed(1) + ' s'])))`);
    // the page's memory (main thread + workers), as the browser counts it (cross-origin isolated pages only)
    const mem = await ev(`(async () => { try { const m = await performance.measureUserAgentSpecificMemory(); const w = {}; for (const b of m.breakdown) for (const a of b.attribution) { const k = a.scope ?? 'other'; w[k] = (w[k] ?? 0) + b.bytes; }
        return Math.round(m.bytes / 1048576) + ' MB: ' + Object.entries(w).map(([k, v]) => k + ' ' + Math.round(v / 1048576)).join(', '); } catch (e) { return 'n/a ' + e; } })()`);
    console.log(sum); console.log('jobs', jm); console.log('memory', mem);
    fs.writeFileSync(`${OUT}/${label}.txt`, lines.join('\n') + '\n' + sum + '\n');
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
process.exit(0);
