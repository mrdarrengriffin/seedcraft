// node tools/vtest/browser/job-trace.mjs <label> — the way into 3D in headless Chrome (GPU) with every worker job traced: when the
// page sent it, when the answer came, the worker's own time (wms), bytes transferred each way; each chunk's first frame on the GPU
// (any, and final); the page's marks and frame intervals. Writes <OUT>/<label>.json for job-report.mjs.
// env: BASE (http://127.0.0.1:8811/demo/), PORT (devtools, 9611), PROFILE (Chrome profile: keeps the game data), OUT (.),
//      SCEN link | zoom | fly (link: the hero 3D link from navigation; zoom: the map drawn, then a 2 s zoom to 130),
//      CLEARCHUNKS=1 (forget the finished-chunk cache first), MAX (ms, 40000), EXTRA (appended to the link)
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8811/demo/'), PORT = Number(env('PORT', 9611)), W = Number(env('W', 1400)), H = Number(env('H', 850)), MOBILE = env('MOBILE', '0') === '1', MAX = Number(env('MAX', 40000));
const PROFILE = env('PROFILE', process.env.TEMP + '/seedcraft-speed-a446'), OUT = env('OUT', '.'), SCEN = env('SCEN', 'link');
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
const INJECT = `(() => {
  const T = globalThis.__trace = {jobs: [], byId: new Map(), gpu: {}, gpuFinal: {}, frames: [], mode: {}};
  const bytesOf = v => { let n = 0; const seen = new Set(); const walk = (x, d) => { if (!x || d > 5) return; if (ArrayBuffer.isView(x)) { if (!seen.has(x.buffer)) { seen.add(x.buffer); n += x.byteLength; } return; }
      if (x instanceof ArrayBuffer) { if (!seen.has(x)) { seen.add(x); n += x.byteLength; } return; } if (Array.isArray(x)) { for (const y of x) walk(y, d + 1); return; } if (typeof x === 'object') for (const k in x) walk(x[k], d + 1); }; walk(v, 0); return n; };
  const Wk = globalThis.Worker; let nw = 0;
  globalThis.Worker = class extends Wk {
    constructor(u, o) { super(u, o); this.__wi = nw++;
      this.addEventListener('message', e => { const d = e.data, j = d && T.byId.get(d.id); if (!j || j.wi !== this.__wi) return; T.byId.delete(d.id);
        j.done = performance.now(); j.wms = d.wms; j.failed = !!d.failed; j.cancelled = !!d.cancelled; j.genMs = d.genMs; j.meshMs = d.meshMs; j.back = bytesOf(d); j.cached = d.cached; }); }
    postMessage(m, t) { if (m && m.id !== undefined && typeof m.type === 'string') { const j = {id: m.id, type: m.type + (m.seeds ? '-relight' : ''), cx: m.cx, cz: m.cz, wi: this.__wi, sent: performance.now(), out: bytesOf(t ?? [])}; T.jobs.push(j); T.byId.set(m.id, j); }
      return super.postMessage(m, t); }
  };
  const raf = requestAnimationFrame.bind(globalThis); let last = 0;
  const f = now => { const d = globalThis.__demo; if (d) { for (const [k, c] of d.chunks) { if (!(k in T.gpu)) T.gpu[k] = now; if (!c.terrain && !(k in T.gpuFinal)) T.gpuFinal[k] = now; } const m = document.body.dataset.mode; if (!(m in T.mode)) T.mode[m] = now; }
    if (last) T.frames.push([Math.round(now), Math.round(now - last)]); last = now; raf(f); };
  raf(f);
})();`;
try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    if (process.env.CLEARCHUNKS === '1') {
        await send('Page.navigate', {url: new URL('/favicon.ico', BASE).href}); await sleep(500);
        console.log('cleared', await ev(`new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = () => r('ok'); q.onerror = () => r('err'); q.onblocked = () => r('blocked'); })`));
    }
    await send('Page.addScriptToEvaluateOnNewDocument', {source: INJECT});
    const hero = '#seed=20261130&x=150&z=30', extra = process.env.EXTRA ?? '';
    let zoomAt = 0;
    if (SCEN === 'link') await send('Page.navigate', {url: BASE + hero + '&dist=130&tilt=0.3&yaw=0.7' + extra});
    else if (SCEN === 'fly') await send('Page.navigate', {url: BASE + '#seed=20261130&fly=-36,-2,0,0.6,-0.1' + extra});
    else if (SCEN === 'pan') {   // the map drawn, then panned 4000 blocks east over 4 s: tiles in view over time, frames
        await send('Page.navigate', {url: BASE + hero + '&dist=3200&tilt=0.3&yaw=0.7' + extra});
        for (let t = Date.now(); Date.now() - t < 120000; await sleep(250)) if (await ev(`!!(globalThis.__app?.ready && __demo?.stats?.mapWant && __demo.stats.mapHave === __demo.stats.mapWant)`)) break;
        await sleep(2000);
        const t0 = await ev(`(() => { const c = __app.cam, x0 = c.x, t0 = performance.now(); const f = now => { const t = Math.min(1, (now - t0) / 4000); c.x = x0 + 4000 * t; if (t < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); return t0; })()`);
        const line = [];
        for (let i = 0; i < 32; i++) { await sleep(250); const s = await ev(`(() => { const s = __demo.stats; return [Math.round(performance.now() - ${t0}), s.mapHave ?? 0, s.mapWant ?? 0]; })()`); line.push(s); }
        const full = line.find(([t, h, w]) => t > 4000 && h >= w);
        const fr = await ev(`JSON.stringify(__trace.frames.filter(([t]) => t > ${t0}).map(f => f[1]))`), F = JSON.parse(fr);
        console.log(`pan: map covered ${full ? full[0] + ' ms after the pan began' : 'not within 8 s'}; frames ${F.length}, over 50 ms ${F.filter(d => d > 50).length}, longest ${Math.max(...F)} ms; coverage while panning ${line.filter(([t]) => t <= 4000).map(([, h, w]) => w ? Math.round(100 * h / w) : 0).join(' ')}%`);
        process.exitCode = 0; throw 'done';
    }
    else {
        await send('Page.navigate', {url: BASE + hero + '&dist=3200&tilt=0.3&yaw=0.7' + extra});
        for (let t = Date.now(); Date.now() - t < 120000; await sleep(250)) if (await ev(`!!(globalThis.__app?.ready && __demo?.stats?.mapWant && __demo.stats.mapHave === __demo.stats.mapWant)`)) break;
        await sleep(Number(env('PREWAIT', 4000)));
        zoomAt = await ev(`(() => { const c = __app.cam, d0 = c.dist, t0 = performance.now();
            const f = now => { const t = Math.min(1, (now - t0) / 2000); c.dist = d0 * (130 / d0) ** t; if (t < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); return t0; })()`);
    }
    let doneAt = null;
    for (const t0 = Date.now(); Date.now() - t0 < MAX; await sleep(250)) {
        const s = await ev(`(() => { const d = globalThis.__demo; if (!d) return null; const fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain; return {t: performance.now(), done: d.desired.length > 0 && d.desired.every(fin)}; })()`);
        if (!s) continue;
        if (s.done && doneAt === null) { doneAt = s.t; console.log('view complete', Math.round(s.t - zoomAt)); }
        if (doneAt !== null && s.t - doneAt > 1500) break;
    }
    const dump = await ev(`(() => { const T = __trace, d = __demo;
        return JSON.stringify({scen: '${SCEN}', jobs: T.jobs, gpu: T.gpu, gpuFinal: T.gpuFinal, mode: T.mode, frames: T.frames, desired: d.desired, cam: {x: d.cam.x, z: d.cam.z},
          marks: performance.getEntriesByType('mark').map(m => [m.name, Math.round(m.startTime)]), jobMs: d.stats.jobMs, nw: d.pool.workers.length, zoomAt: ${zoomAt}, conductor: d.conductor.stats}); })()`);
    fs.writeFileSync(`${OUT}/${label}.json`, dump);
    console.log('wrote', `${OUT}/${label}.json`, (dump.length / 1e6).toFixed(1), 'MB');
} catch (e) { if (e !== 'done') throw e; } finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
