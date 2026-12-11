// node tools/vtest/browser/icon-timing.mjs <label> — how long the 2D map's structure icons take, in headless Chrome (GPU) on a
// served build (python serve.py <port> --prod): a cold visit (a fresh profile: no game data in this browser yet), then a first
// visit to a seed with the game data already saved, then a repeat visit. Per visit, in ms after the page started: the world
// generator's data in, the first full screen of map, the structure templates the starts need in, the first icon drawn, and every
// icon over the view in (no structure-placement job left for the view, for a while).
// env: BASE (default http://127.0.0.1:8924/explorer/), PORT (devtools, default 9921), W / H, SEED (default 20261130), RUNS (cold
//      visits, default 1), PROFILE (Chrome profile folder, emptied first). Heavy: take the shared lock first.
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8924/explorer/'), PORT = Number(env('PORT', 9921));
const W = Number(env('W', 1920)), H = Number(env('H', 1080)), SEED = env('SEED', '20261130'), RUNS = Number(env('RUNS', 1));
const PROFILE = env('PROFILE', process.env.TEMP + '/seedcraft-icontiming-' + PORT);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, ws, id = 0; const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
const PROBE = `(() => {
  const T = globalThis.__it = {marks: {}};
  const mark = k => { if (T.marks[k] === undefined) T.marks[k] = Math.round(performance.now()); };
  const raf = requestAnimationFrame.bind(globalThis); let quiet = 0;
  const probe = () => { const a = globalThis.__app, d = globalThis.__demo, f = globalThis.__finder;
    if (a?.mapReady) mark('worldgen');
    if (d?.stats.mapWant && T.marks.worldgen !== undefined && d.stats.mapHave + (d.stats.mapFallback ?? 0) >= d.stats.mapWant) mark('screen');
    if ((a?.templateLevel ?? 0) >= 1) mark('templates');
    if (f?.drawn?.length) mark('first icon');
    if (T.marks['first icon'] !== undefined && f.loadingCells === 0) { if (++quiet === 30) T.marks.icons = T.quietFrom; } else { quiet = 0; T.quietFrom = Math.round(performance.now()); }
    T.drawn = f?.drawn?.length ?? 0;
    raf(probe); };
  raf(probe);
})();`;
async function launch() {
    fs.rmSync(PROFILE, {recursive: true, force: true});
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
}
async function open(hash, max = 150000) {
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await send('Page.navigate', {url: BASE + '#' + hash});
    const t0 = Date.now();
    while (Date.now() - t0 < max) { await sleep(100); const m = await ev('globalThis.__it?.marks').catch(() => null); if (m?.icons !== undefined) break; }
    return {marks: await ev('globalThis.__it?.marks'), drawn: await ev('globalThis.__it?.drawn'),
        jobs: await ev(`(() => { const t = globalThis.__finder?.times ?? []; const c = t.filter(x => x[0].startsWith('cells')), by = {};
            for (const x of c) { const k = x[0].split('|')[1].replace('minecraft:', ''); const b = by[k] ??= [0, 0, 1e9, 0]; b[0]++; b[1] += x[1]; b[2] = Math.min(b[2], x[3]); b[3] = Math.max(b[3], x[3]); }
            return {cells: c.length, workerMs: c.reduce((a, x) => a + x[1], 0), by, workers: __demo.pool?.size}; })()`)};
}
const fmt = (name, r) => { const m = r.marks ?? {}, k = ['worldgen', 'screen', 'templates', 'first icon', 'icons'];
    return `${label} ${name}: ` + k.map(n => `${n} ${m[n] ?? '-'}`).join(' · ') + ` ms · icons after the first screen +${m.icons !== undefined && m.screen !== undefined ? m.icons - m.screen : '-'} ms · ${r.drawn} drawn · ${r.jobs.cells} cell jobs, ${r.jobs.workerMs} worker ms (${r.jobs.workers} workers)` +
        (process.env.SETS ? '\n  ' + Object.entries(r.jobs.by).map(([k, b]) => `${k}: ${b[0]} jobs ${b[1]} ms, back ${b[2]}–${b[3]}`).join('\n  ') : ''); };
try {
    for (let i = 0; i < RUNS; i++) {
        if (i) { try { ws.close(); } catch { /* closed */ } ws = null; chrome.kill(); await sleep(1500); }
        await launch();
        console.log(fmt('cold visit', await open('seed=' + SEED)));
    }
    console.log(fmt('first visit (data saved)', await open('seed=' + (Number(SEED) + 7))));
    console.log(fmt('repeat visit', await open('seed=' + SEED)));
    if (errors.length) console.log(errors.slice(0, 5).join('\n'));
} finally { try { ws?.close(); } catch { /* closed */ } chrome?.kill(); await sleep(2000); try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* still held: emptied next time */ } }
