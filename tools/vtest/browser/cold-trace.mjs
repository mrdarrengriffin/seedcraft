// node tools/vtest/browser/cold-trace.mjs <label> — a TRUE first visit in headless Chrome (GPU): a new, empty profile (no HTTP
// cache, no IndexedDB, no service worker), straight into 3D from a link or the map then 3D. Prints a timeline from navigation:
// the page's marks (sc:*), every change of the loading line (and which element shows it), Mojang's requests (count, bytes,
// how many at once), the worker jobs' first answers by type, the first chunk and the first final chunk on the GPU, 3D.
// env: BASE (http://127.0.0.1:8811/explorer/), PORT (9631), SCEN link | map (map: the map at dist 3200 until drawn, then a zoom
//      to 130 over 2 s), HASH (link: '#seed=20261130&x=150&z=30&dist=120'), W/H (1400x850), MOBILE=1, NET=fast4g|slow4g|off,
//      CPU (throttling factor), MAX (ms, 120000), OUT (writes <OUT>/<label>.json when set)
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const label = process.argv[2] ?? 'cold', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8811/explorer/'), PORT = Number(env('PORT', 9631)), W = Number(env('W', 1400)), H = Number(env('H', 850));
const MOBILE = env('MOBILE', '0') === '1', NET = env('NET', 'off'), CPU = Number(env('CPU', 1)), MAX = Number(env('MAX', 120000)), SCEN = env('SCEN', 'link');
const HASH = env('HASH', '#seed=20261130&x=150&z=30&dist=120');
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'seedcraft-cold-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(), reqs = new Map();
let navWall = 0;   // CDP timestamps (seconds, monotonic) of the navigation's start
ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    const p = m.params;
    if (m.method === 'Network.requestWillBeSent') reqs.set(p.requestId, {url: p.request.url, range: p.request.headers.Range ?? p.request.headers.range ?? null, t0: p.timestamp, type: p.type});
    else if (m.method === 'Network.responseReceived') { const r = reqs.get(p.requestId); if (r) { r.tr = p.timestamp; r.status = p.response.status; r.fromCache = p.response.fromDiskCache || p.response.fromServiceWorker; } }
    else if (m.method === 'Network.loadingFinished') { const r = reqs.get(p.requestId); if (r) { r.t1 = p.timestamp; r.bytes = p.encodedDataLength; } }
    else if (m.method === 'Runtime.consoleAPICalled' && /warn|error/.test(p.type)) console.log('console', p.type, JSON.stringify(p.args.map(x => x.value ?? x.description)).slice(0, 300));
    else if (m.method === 'Network.loadingFailed') { const r = reqs.get(p.requestId); if (r) { r.t1 = p.timestamp; r.failed = p.errorText; } }
};
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
const NETS = {fast4g: {latency: 165, downloadThroughput: 9e6 / 8, uploadThroughput: 1.5e6 / 8}, slow4g: {latency: 563, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8}};
const INJECT = `(() => {
  const T = globalThis.__cold = {status: [], jobs: {}, gpu: null, gpuFinal: null, mode3d: null};
  const Wk = globalThis.Worker;
  globalThis.Worker = class extends Wk {
    constructor(u, o) { super(u, o); const t = performance.now(); (T.workers ??= []).push(Math.round(t));
      this.addEventListener('message', e => { const d = e.data; if (d && d.id !== undefined && d.wms !== undefined) { const k = this.__types?.get(d.id); if (k && !(k in T.jobs)) T.jobs[k] = Math.round(performance.now()); } }); }
    postMessage(m, tr) { if (m && m.id !== undefined && typeof m.type === 'string') (this.__types ??= new Map()).set(m.id, m.type); return super.postMessage(m, tr); }
  };
  let last = '';
  const f = now => {
    const el = document.getElementById('maploading'), txt = el && !el.hidden ? (document.getElementById('maploadingTxt')?.textContent ?? '') : '';
    const st = document.getElementById('dataStatus')?.textContent ?? '';
    const s = (txt ? 'banner: ' + txt : 'banner: (hidden)') + ' | status: ' + st.slice(0, 90);
    if (s !== last) { T.status.push([Math.round(now), s]); last = s; }
    const d = globalThis.__demo; if (d) { if (T.gpu === null && d.chunks.size) T.gpu = Math.round(now); if (T.gpuFinal === null && [...d.chunks.values()].some(c => !c.terrain)) T.gpuFinal = Math.round(now); }
    if (T.mode3d === null && document.body.dataset.mode === '3d') T.mode3d = Math.round(now);
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
})();`;
try {
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    if (NETS[NET]) await send('Network.emulateNetworkConditions', {offline: false, ...NETS[NET]});
    if (CPU > 1) await send('Emulation.setCPUThrottlingRate', {rate: CPU});
    await send('Page.addScriptToEvaluateOnNewDocument', {source: INJECT});
    if (process.env.PROF) { await send('Profiler.enable'); await send('Profiler.setSamplingInterval', {interval: 500}); await send('Profiler.start'); }
    const navAt = Date.now();
    await send('Page.navigate', {url: BASE + (SCEN === 'map' ? '#seed=20261130&x=150&z=30&dist=3200&tilt=0.3&yaw=0.7' : HASH)});
    let zoomAt = null, firstFinal = null;
    for (const t0 = Date.now(); Date.now() - t0 < MAX; await sleep(200)) {
        const s = await ev(`(() => { const T = globalThis.__cold, d = globalThis.__demo; if (!T || !d) return null; const st = d.stats ?? {};
            return {now: performance.now(), gpuFinal: T.gpuFinal, mode3d: T.mode3d, mapDone: !!(st.mapWant && st.mapHave === st.mapWant), ready: !!globalThis.__app?.ready}; })()`);
        if (!s) continue;
        if (SCEN === 'map' && zoomAt === null && s.mapDone && s.ready) {
            zoomAt = await ev(`(() => { const c = __app.cam, d0 = c.dist, t0 = performance.now(); const f = now => { const t = Math.min(1, (now - t0) / 2000); c.dist = d0 * (130 / d0) ** t; if (t < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); return Math.round(t0); })()`);
        }
        if (s.mode3d !== null && s.gpuFinal !== null) { firstFinal = s; await sleep(1500); break; }
    }
    if (process.env.PROF) { const r = await send('Profiler.stop'); fs.writeFileSync(process.env.PROF, JSON.stringify(r.result.profile)); }
    const T = await ev(`JSON.stringify({...globalThis.__cold, marks: performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)]), timeOrigin: performance.timeOrigin})`);
    const C = JSON.parse(T);
    // network: Mojang's requests on the page clock (CDP timestamps are monotonic seconds; the first request of the page is ~0)
    const all = [...reqs.values()], doc = all.find(r => r.type === 'Document'), base = doc?.t0 ?? 0, ms = t => Math.round((t - base) * 1000);
    const moj = all.filter(r => /mojang\.com/.test(r.url));
    const jar = moj.filter(r => r.range), meta = moj.filter(r => !r.range);
    let peak = 0; for (const r of jar) { const c = jar.filter(q => q.t0 <= r.t0 && (q.t1 ?? Infinity) > r.t0).length; if (c > peak) peak = c; }
    const jarBytes = jar.reduce((s, r) => s + (r.bytes ?? 0), 0);
    const site = all.filter(r => !/mojang\.com/.test(r.url));
    console.log(`${label}: ${SCEN} ${W}x${H}${MOBILE ? ' touch' : ''} net ${NET} cpu x${CPU}; profile ${PROFILE}`);
    console.log(`site: ${site.length} requests, ${(site.reduce((s, r) => s + (r.bytes ?? 0), 0) / 1e6).toFixed(2)} MB, last done ${Math.max(...site.map(r => ms(r.t1 ?? r.t0)))} ms`);
    for (const r of meta) console.log(`mojang ${r.url.replace(/^https:\/\/[^/]+/, '').slice(0, 60).padEnd(60)} ${String(ms(r.t0)).padStart(6)} → ${String(ms(r.t1 ?? r.t0)).padStart(6)} ms ${r.status ?? r.failed ?? ''}`);
    const byJar = new Map(); for (const r of jar) { const k = r.url.match(/objects\/([0-9a-f]{8})/)?.[1] ?? '?'; (byJar.get(k) ?? byJar.set(k, []).get(k)).push(r); }
    for (const [k, rs] of byJar) console.log(`jar ${k}…: ${rs.length} range reads, ${(rs.reduce((s, r) => s + (r.bytes ?? 0), 0) / 1e6).toFixed(2)} MB, ${ms(Math.min(...rs.map(r => r.t0)))} → ${ms(Math.max(...rs.map(r => r.t1 ?? r.t0)))} ms`);
    console.log(`jar reads: ${jar.length}, ${(jarBytes / 1e6).toFixed(2)} MB, up to ${peak} at once`);
    const marks = C.marks.filter(([n]) => n.startsWith('sc:')).map(([n, t]) => `${n.slice(3)} ${t}`);
    console.log('marks: ' + marks.join(', '));
    console.log(`workers created ${C.workers?.join(' ')}; first answers by job type: ${Object.entries(C.jobs).map(([k, t]) => k + ' ' + t).join(', ')}`);
    console.log(`first chunk on the GPU ${C.gpu}, first final ${C.gpuFinal}, 3D ${C.mode3d}${zoomAt ? ` (zoom began ${zoomAt})` : ''}`);
    console.log('loading line:'); for (const [t, s] of C.status) console.log(`  ${String(t).padStart(6)}  ${s}`);
    if (process.env.OUT) fs.writeFileSync(path.join(process.env.OUT, label + '.json'), JSON.stringify({C, reqs: all.map(r => ({...r, t0: ms(r.t0), t1: r.t1 && ms(r.t1)})), zoomAt}));
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1500); try { chrome.kill(); } catch { /* gone */ }
    try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* still locked */ }
}
