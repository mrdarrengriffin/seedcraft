// node tools/vtest/browser/map-timing.mjs <label> — the 2D map in headless Chrome (GPU) on a served build (python serve.py
// <port> --prod): time to the first full screen and to full detail after the game data is ready, a long pan there and back
// (tiles made again, frames with tiles not yet at the view's level, blank frames), memory after it, and a repeat visit.
// env: BASE (default http://127.0.0.1:8792/explorer/), PORT (devtools, default 9351), W / H / DSF / MOBILE=1, PROFILE (a fresh
//      Chrome profile directory; it is primed by a first load on another seed, not counted), STEPS (screens panned, default 10)
// Every time is in ms after the world generator's data is in (__app.mapReady). Run one build at a time (heavy).
import {spawn, execFileSync} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8792/explorer/'), PORT = Number(env('PORT', 9351));
const W = Number(env('W', 1920)), H = Number(env('H', 1080)), DSF = Number(env('DSF', 1)), MOBILE = env('MOBILE', '0') === '1', STEPS = Number(env('STEPS', 10));
const PROFILE = env('PROFILE', process.env.TEMP + '/seedcraft-maptiming-' + PORT);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, ws, id = 0; const pending = new Map(), errors = [];
const send = (method, params = {}, sessionId) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
// the workers' own uncaught errors, and with NETLOG=1 their failed requests (a worker that can't load a module), go in errors too
const NETLOG = env('NETLOG', '0') === '1';
function fromWorker(m) {
    if (m.method === 'Target.attachedToTarget') {
        const s = m.params.sessionId;
        send('Runtime.enable', {}, s); if (NETLOG) send('Network.enable', {}, s);
        send('Runtime.runIfWaitingForDebugger', {}, s);
    } else if (m.method === 'Runtime.exceptionThrown') errors.push('WORKER EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 300));
    else if (m.method === 'Network.requestWillBeSent') urls.set(m.params.requestId, m.params.request.url);
    else if (m.method === 'Network.loadingFailed') errors.push(`WORKER REQUEST FAILED ${urls.get(m.params.requestId)}: ${m.params.errorText}${m.params.blockedReason ? ' ' + m.params.blockedReason : ''}`);
}
const urls = new Map();
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
// page probe: the frame the world generator's data came in, the first full screen (every tile in view drawn at some level),
// full detail (every tile at the view's level)
const PROBE = `(() => {
  const T = globalThis.__mt = {marks: {}};
  const mark = k => { if (T.marks[k] === undefined) T.marks[k] = Math.round(performance.now()); };
  const raf = requestAnimationFrame.bind(globalThis);
  const probe = () => { const a = globalThis.__app, d = globalThis.__demo;
    if (a?.mapReady) mark('worldgen');
    if (d?.stats.mapWant && T.marks.worldgen !== undefined) {
      if (d.stats.mapHave + (d.stats.mapFallback ?? 0) >= d.stats.mapWant) mark('screen');
      if (d.stats.mapHave === d.stats.mapWant) mark('detail');
    }
    if (a?.ready && d?.pool && d.pool.inflight === 0) { T.idle = (T.idle ?? 0) + 1; if (T.idle >= 90) mark('idle'); } else T.idle = 0;
    raf(probe); };
  raf(probe);
})();`;
// FAULT=n: the first n map-only workers of each page load fail to start (an error event before they ever answer, as when one of
// their module requests fails), to check the page carries on (issue #110); with FAULT_ALL=1 every worker fails, so the page
// falls back to the main thread
const FAULTS = Number(env('FAULT', 0)) > 0 || env('FAULT_ALL', '0') === '1';
const FAULT = `(() => {
  const W = globalThis.Worker; let n = 0; globalThis.__faults = 0;
  globalThis.Worker = class extends W { postMessage(m, t) { super.postMessage(m, t);
    if (this.__seen) return; this.__seen = true;
    if (${env('FAULT_ALL', '0') === '1'} || m?.mapOnly && n++ < ${Number(env('FAULT', 0))}) setTimeout(() => { globalThis.__faults++; this.dispatchEvent(new ErrorEvent('error', {message: 'forced start-up failure (FAULT)'})); }, 0); } };
})();`;
async function launch() {
    fs.rmSync(PROFILE, {recursive: true, force: true});
    chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
        '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
    for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
    if (!ws) throw new Error('Chrome did not start');
    await new Promise(r => ws.onopen = r);
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        else if (m.sessionId || m.method === 'Target.attachedToTarget') fromWorker(m);
        else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 300));
        else if (m.method === 'Runtime.consoleAPICalled' && /error/.test(m.params.type)) errors.push('CONSOLE ' + JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 300)); };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Target.setAutoAttach', {autoAttach: true, waitForDebuggerOnStart: false, flatten: true});
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: DSF, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    await send('Page.addScriptToEvaluateOnNewDocument', {source: PROBE});
    if (FAULTS) await send('Page.addScriptToEvaluateOnNewDocument', {source: FAULT});
}
async function open(hash, until, max = 120000) {
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await send('Page.navigate', {url: BASE + '#' + hash});
    const t0 = Date.now();
    while (Date.now() - t0 < max) { await sleep(100); const m = await ev('globalThis.__mt?.marks').catch(() => null); if (m && until.every(k => m[k] !== undefined)) return m; }
    return await ev('globalThis.__mt?.marks');
}
// chrome's processes for this profile: private memory (MB), renderer and GPU together
const memMB = () => { try { return Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${PROFILE.replace(/\\/g, '\\\\').split('/').pop()}*' } | Measure-Object -Property PrivatePageCount -Sum).Sum / 1MB`]).toString().trim()).toFixed(0); } catch { return null; } };
// the pan: STEPS screens east, waiting at each until every tile is at the view's level, then back the same way; per leg: tiles
// the workers made, tiles drawn back from saved bytes, frames with a tile not yet at the view's level (fill-in), blank frames
const PAN = steps => `new Promise(async res => {
  const cam = __app.cam, st = __demo.stats, wait = () => new Promise(r => requestAnimationFrame(r));
  const W = innerWidth, span = W / (innerHeight / (2 * cam.dist * Math.tan(${'(__app.fov ?? 45)'} * Math.PI / 360)));
  const leg = async dir => { const b0 = st.mapBuilt ?? 0, s0 = st.savedTiles ?? 0, t0 = performance.now(), m0 = st.mapMs ?? 0; let fill = 0, blank = 0, frames = 0, slowest = 0;
    for (let i = 0; i < ${steps}; i++) { cam.x += dir * span; let f = 0;
      for (;;) { await wait(); frames++; f++; const missing = st.mapWant - st.mapHave; if (missing > 0) fill++; if (st.mapWant - st.mapHave - (st.mapFallback ?? 0) > 0) blank++; if (missing <= 0 && f > 2) break; if (f > 3000) break; }
      slowest = Math.max(slowest, f); }
    const ms = performance.now() - t0, made = (st.mapBuilt ?? 0) - b0;
    return {made, fromSaved: (st.savedTiles ?? 0) - s0, fillFrames: fill, blankFrames: blank, frames, slowestStepFrames: slowest, ms: Math.round(ms), samplesPerS: Math.round(made * 4096 / ms * 1000), workerMsPerTile: +(((st.mapMs ?? 0) - m0) / Math.max(1, made)).toFixed(1)}; };
  const there = await leg(1), back = await leg(-1);
  res({there, back, packed: st.packedTiles ?? 0, misses: st.savedMisses ?? 0, tiles: __demo.mapTileCount ?? null});
})`;
await launch();
try {
    const prime = await open('seed=1', ['idle'], 180000);   // the game data into this profile's IndexedDB (not counted)
    console.log(`${label}: primed (game data in at ${prime?.worldgen} ms)`);
    const H0 = 'seed=20261130' + (process.env.EXTRA ?? '');
    for (const [name, hash] of [['first visit', H0], ['repeat visit', H0]]) {
        const m = await open(hash, ['detail'], 120000), rel = k => m?.[k] !== undefined && m.worldgen !== undefined ? m[k] - m.worldgen : null;
        console.log(`${label} ${name}: data ready at ${m?.worldgen} ms · first full screen +${rel('screen')} ms · full detail +${rel('detail')} ms`);
        if (process.env.MARKS) console.log('  page marks (ms after data ready):', Object.entries(await ev(`Object.fromEntries(performance.getEntriesByType('mark').filter(m => m.name.startsWith('sc:')).map(m => [m.name.slice(3), Math.round(m.startTime)]))`)).map(([k, t]) => `${k} ${t - m.worldgen}`).join(' · '),
            '· tiles made', await ev('__demo.stats.mapBuilt'), '· worker ms per tile', await ev('(__demo.stats.mapMs / __demo.stats.mapBuilt).toFixed(1)'));
        if (name === 'first visit') {
            await sleep(1500);
            const p = await ev(PAN(STEPS));
            console.log(`${label} pan ${STEPS} screens: there ${JSON.stringify(p.there)} · back ${JSON.stringify(p.back)} · drawn from the compressed tier ${p.packed} · saved-tile misses ${p.misses} · tiles in memory ${p.tiles}`);
            await sleep(2000);
            if (FAULTS) console.log(`${label} forced worker failures: ${await ev('globalThis.__faults')} · map-only workers ${await ev('__demo.mapWorkers')} · workers on the main thread: ${await ev('__demo.pool.inline')} · exact ${await ev('__demo.exact')}`);
            console.log(`${label} memory after the pan: ${memMB()} MB (Chrome processes, private)`);
        }
    }
} finally {
    const exceptions = errors.filter(e => e.startsWith('EXCEPTION'));
    if (errors.length) console.log(`errors (${errors.length}, ${exceptions.length} uncaught):`, [...exceptions, ...errors.filter(e => !e.startsWith('EXCEPTION'))].slice(0, 8).join('\n'));
    try { await send('Browser.close'); } catch { /* gone */ }
    await new Promise(r => { chrome.once('exit', r); setTimeout(r, 8000); });
    try { chrome.kill(); } catch { /* gone */ }
}
