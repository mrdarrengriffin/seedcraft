// node tools/vtest/browser/load-timing.mjs <label> [scenario...]   — load-time and frame-time measurements in headless Chrome (GPU)
// env: EXTRA (appended to every link, e.g. '&gputime' for GPU pass times), BASE (default http://127.0.0.1:8767/demo/), PROFILE (Chrome profile dir: a fresh one = cold load from Mojang), PORT (devtools,
//      default 9341), W/H (default 1400x850), SHOTS (directory for screenshots)
// scenarios: map (2D map at the default zoom), 3d (the README's hero view, then orbiting), fly (a cave fly view)
// Every time is in ms since navigation start, measured in the page (performance.now()):
//   mapPx     first map-tile pixels on the 2D canvas (sampled at 16 points away from the centre text)
//   mapDone   every map tile in view at the view's detail
//   lod       first surface-LOD tile on the GPU · chunk1 first 3D chunk (terrain stage or final) · final1 first final chunk
//   view      every chunk in the render radius drawn (terrain stage or final) · done  every one final
//   jsFrame   main-thread JS per animation frame (all rAF callbacks), while loading and while orbiting
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', scenarios = process.argv.slice(3).length ? process.argv.slice(3) : ['map', '3d'];
const BASE = process.env.BASE ?? 'http://127.0.0.1:8767/demo/', PORT = Number(process.env.PORT ?? 9341), W = Number(process.env.W ?? 1400), H = Number(process.env.H ?? 850);
const PROFILE = process.env.PROFILE ?? process.env.TEMP + '/seedcraft-timing';
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(), errors = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
    else if (m.method === 'Runtime.consoleAPICalled' && /error/.test(m.params.type)) errors.push('CONSOLE ' + JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 300)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => (await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true})).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
// page-side probe: wraps requestAnimationFrame to time every callback, and samples the milestones once per frame
await send('Page.addScriptToEvaluateOnNewDocument', {source: `(() => {
  const T = globalThis.__timing = {jsFrames: [], marks: {}};
  const mark = k => { if (T.marks[k] === undefined) T.marks[k] = Math.round(performance.now()); };
  const raf = requestAnimationFrame.bind(globalThis);
  let frameJs = 0, lastFrame = 0;
  globalThis.requestAnimationFrame = cb => raf(t => { if (t !== lastFrame) { if (lastFrame) T.jsFrames.push([Math.round(lastFrame), +frameJs.toFixed(2)]); frameJs = 0; lastFrame = t; } const a = performance.now(); try { cb(t); } finally { frameJs += performance.now() - a; } });
  const pts = [[.2,.2],[.5,.2],[.8,.2],[.2,.8],[.5,.8],[.8,.8],[.1,.5],[.9,.5],[.3,.35],[.7,.35],[.3,.65],[.7,.65],[.15,.4],[.85,.6],[.4,.9],[.6,.1]];
  const probe = () => {
    const m = document.getElementById('map');
    if (m && m.width > 50 && T.marks.mapPx === undefined && getComputedStyle(m).opacity !== '0') {
      const c = m.getContext('2d'); let hit = 0;
      for (const [u, v] of pts) { const d = c.getImageData(Math.floor(u * m.width), Math.floor(v * m.height), 1, 1).data; if (d[3] > 200 && Math.abs(d[0] - 13) + Math.abs(d[1] - 17) + Math.abs(d[2] - 23) > 24) hit++; }
      if (hit >= 8) mark('mapPx');
    }
    const a = globalThis.__app, d = globalThis.__demo;
    if (a?.ready) mark('assets');
    if (a?.mapReady) mark('worldgen');
    if (d) {
      if (d.stats.mapWant && d.stats.mapHave === d.stats.mapWant) mark('mapDone');
      if (d.tiles.have > 0) mark('lod');
      if (d.chunks.size > 0) mark('chunk1');
      const fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain;
      if ([...d.chunks.keys()].some(fin)) mark('final1');
      if (d.desired.length && d.desired.every(k => d.chunks.has(k))) mark('view');
      if (d.desired.length && d.desired.every(fin)) mark('done');
    }
    raf(probe);
  };
  raf(probe);
})();`});
const pct = (a, p) => a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null;
const summarise = fr => { const js = fr.map(f => f[1]).sort((a, b) => a - b), dt = fr.slice(1).map((f, i) => f[0] - fr[i][0]).sort((a, b) => a - b);
    return {frames: fr.length, jsP50: pct(js, 0.5), jsP95: pct(js, 0.95), jsMax: pct(js, 1), dtP50: pct(dt, 0.5), dtP95: pct(dt, 0.95), dtMax: pct(dt, 1)}; };
const SC = {
    map: {hash: 'seed=20261130', until: 'mapDone', max: 120000},
    '3d': {hash: 'seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7', until: 'done', max: 240000, orbit: true},
    fly: {hash: 'seed=20261130&fly=-36,-2,0,0.6,-0.1', until: 'done', max: 240000},
};
const results = {label};
for (const name of scenarios) {
    const s = SC[name];
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await send('Page.navigate', {url: BASE + '#' + s.hash + (process.env.EXTRA ?? '')});
    const t0 = Date.now(); let marks = {};
    while (Date.now() - t0 < s.max) { await sleep(250); marks = await ev('globalThis.__timing?.marks') ?? {}; if (marks[s.until] !== undefined) break; }
    await sleep(1500);
    const fr = await ev('globalThis.__timing.jsFrames') ?? [];
    const r = {marks, loading: summarise(fr), stats: await ev(`document.getElementById('stats')?.innerText.replace(/\\n/g, ' | ')`)};
    if (process.env.SHOTS) { const sh = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(`${process.env.SHOTS}/${label}-${name}.png`, Buffer.from(sh.result.data, 'base64')); }
    if (s.orbit) {   // turn the orbit camera for 5 s (a full turn every ~10 s), then measure frame cost
        const o = await ev(`new Promise(res => { const T = __timing, n0 = T.jsFrames.length, t0 = performance.now(), y0 = __app.cam.yaw;
            const f = now => { __app.cam.yaw = y0 + (now - t0) / 1600; if (now - t0 < 5000) requestAnimationFrame(f); else res(T.jsFrames.slice(n0)); }; requestAnimationFrame(f); })`);
        r.orbit = summarise(o ?? []);
        r.gpuMs = await ev(`Object.fromEntries(Object.entries(__demo.gpuMs ?? {}).map(([k, l]) => { const a = l.slice(-60).sort((x, y) => x - y); return [k, +(a[a.length >> 1] ?? 0).toFixed(2)]; }))`);
        r.orbitStats = await ev(`document.getElementById('stats')?.innerText.replace(/\\n/g, ' | ')`);
    }
    results[name] = r;
}
results.errors = errors;
console.log(JSON.stringify(results, null, 1));
chrome.kill(); await new Promise(r => { chrome.once('exit', r); setTimeout(r, 5000); }); process.exit(0);
