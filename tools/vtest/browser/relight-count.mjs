// node tools/vtest/browser/relight-count.mjs <label> — light passes per chunk in the Explorer's 3D view, in headless Chrome (GPU)
// on a served build (python serve.py <port> --prod): opens a view, waits until every chunk in it is final and nothing has been
// queued or in flight for a while, then prints the chunks built, the relights (second light passes) and passes per chunk.
// With MESHHASH=1 and a build whose main.js upload() records each chunk's last mesh in globalThis.__meshHash (key → hash: a
// temporary test patch, not shipped), it also writes the hashes (OUT, JSON) to compare two builds' final meshes.
// env: BASE (default http://127.0.0.1:8924/explorer/), PORT (devtools, default 9923), VIEW (hash, default the README's hero
//      view), W / H. Heavy: take the shared lock first. The game data is primed by a first load (not counted).
//      REPEAT=1: keep the finished chunks this profile has saved (a repeat visit: the chunks come from IndexedDB, so two builds
//      light and mesh the very same blocks; the decorations where neighbouring chunks meet depend on which worker gets there
//      first, so first visits differ a little from run to run), and keep the profile (KEEP=1) between runs on the same origin.
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8924/explorer/'), PORT = Number(env('PORT', 9923)), W = Number(env('W', 1400)), H = Number(env('H', 850));
const VIEWS = env('VIEW', 'seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7').split(';');
const PROFILE = env('PROFILE', process.env.TEMP + '/seedcraft-relight-' + PORT);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, ws, id = 0; const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
const PROBE = `(() => { globalThis.__meshHash = new Map(); const T = globalThis.__rl = {quiet: 0};
  const raf = requestAnimationFrame.bind(globalThis);
  const f = () => { const a = globalThis.__app, d = globalThis.__demo, p = a?.ready && a.loadProgress;
    const done = p && p.chunks > 0 && p.detail === p.chunks && d.pool && d.pool.inflight === 0;
    T.quiet = done ? T.quiet + 1 : 0; if (T.quiet === 180 && T.at === undefined) T.at = Math.round(performance.now()); raf(f); };
  raf(f); })();`;
if (!process.env.KEEP) try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* held */ }
chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
if (!ws) throw new Error('Chrome did not start');
await new Promise(r => ws.onopen = r);
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 300)); };
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
await send('Page.addScriptToEvaluateOnNewDocument', {source: PROBE});
async function open(hash, max = 300000) {
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await send('Page.navigate', {url: BASE + '#' + hash});
    const t0 = Date.now();
    while (Date.now() - t0 < max) { await sleep(500); const at = await ev('globalThis.__rl?.at').catch(() => undefined); if (at !== undefined) return at; }
    return null;
}
const out = {};
try {
    if (!process.env.KEEP || process.env.PRIME) await open('seed=1', 200000);   // the game data into this profile (not counted)
    for (const v of VIEWS) {
        // the chunks are cached in IndexedDB once made: forget them, so every view is a first visit
        if (!process.env.REPEAT) await ev(`new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(); })`);
        const at = await open(v);
        const s = await ev(`(() => { const s = __demo.stats; return {built: s.chunksBuilt, relit: s.relit, cached: s.relitCached, chunks: __app.loadProgress.chunks}; })()`);
        console.log(`${label} ${v}: ${at === null ? 'NOT SETTLED' : 'settled at ' + at + ' ms'} · ${s.chunks} chunks in view · ${s.built} built · ${s.relit} relit (${s.cached} on a cached volume) · ${((s.built + s.relit) / s.built).toFixed(2)} light passes per chunk built`);
        if (process.env.MESHHASH) out[v] = await ev(`Object.fromEntries([...(globalThis.__meshHash ?? new Map())].filter(([k]) => __demo.chunks.has(k) && !__demo.chunks.get(k).terrain).sort())`);
    }
    if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out));
    if (errors.length) console.log(errors.slice(0, 5).join('\n'));
} finally { try { ws.close(); } catch { /* closed */ } chrome.kill(); await sleep(1500); if (!process.env.KEEP) try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* held */ } }
