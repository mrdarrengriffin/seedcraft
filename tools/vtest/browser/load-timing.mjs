// node tools/vtest/browser/load-timing.mjs <label> [scenario...]   — load-time and frame-time measurements in headless Chrome (GPU)
// env: EXTRA (appended to every link, e.g. '&gputime' for GPU pass times), BASE (default http://127.0.0.1:8767/explorer/), PORT (devtools,
//      default 9341), W/H (default 1400x850), DSF (device scale factor, default 1), MOBILE=1 (mobile emulation + touch), SHOTS (directory for screenshots)
//   MODE   cold | warm (default warm). cold: a fresh, empty Chrome profile for every run (no HTTP cache, no IndexedDB: the game
//          data comes from Mojang). warm: one profile (PROFILE, default %TEMP%/seedcraft-timing), primed by a first load that is
//          not counted (it waits until the game data is installed and saved), then every run is a repeat visit.
//   RUNS   measured loads per scenario (default 1); with more than one, the median of every mark is printed too
//   NET    network throttling: fast4g (9 Mbps down, 1.5 up, 165 ms RTT: DevTools' "Fast 4G"), slow4g (1.6 Mbps, 563 ms), or off (default)
//   CPU    CPU slow-down factor (DevTools CPU throttling; default 1)
//   PHONE=1 the phone preset: MOBILE=1, 412x915 at DSF 2.625, CPU=4, NET=fast4g (each still overridable)
//   CLEARCHUNKS=1 delete the finished-chunk cache (IndexedDB exact-chunks) before every measured load: a first visit to the spot
//   BRIEF=1 print one line per run (the map marks) instead of the full JSON
//   For repeatable warm numbers serve the page like production (npm run build, then python serve.py <port> --prod: dist/ with Cache-Control and 304s like
//   Cloudflare's), so module scripts come from the HTTP cache the way they do on seedcraft.app.
// scenarios: map (2D map at the default zoom), icons (the map at dist 2000 until every structure icon in view is in:
//            icons1 first block of starts back, iconsDone all of them), 3d (the README's hero view, then orbiting), fly (a cave fly view), far (high above
//            the hero view, tilted: far terrain only), horizon (fly camera high above the hero view, looking at the horizon),
//            nether, end (3D views of those dimensions, then orbiting)
// Every time is in ms since navigation start, measured in the page (performance.now()):
//   mapPx     first map-tile pixels on the 2D canvas (sampled at 16 points away from the centre text)
//   mapDone   every map tile in view at the view's detail
//   lod       first surface-LOD tile on the GPU · chunk1 first 3D chunk (terrain stage or final) · final1 first final chunk
//   view      every chunk in the render radius drawn (terrain stage or final) · done  every one final
//   px3d      first 3D frame with something drawn · far1 first far-terrain piece (LOD) on the GPU · farDone every far piece in view
//   idle      nothing queued or in flight for 60 frames (after the game data is in)
//   sc:*      the page's own stage marks (performance.mark('sc:…') in demo/*.js): module graph, workers, game data, first tile…
// After loading: gpuMB (GPU buffers), tris / calls / faces (last frame), mode; while orbiting the same plus frame times.
//   jsFrame   main-thread JS per animation frame (all rAF callbacks), while loading and while orbiting
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', scenarios = process.argv.slice(3).length ? process.argv.slice(3) : ['map', '3d'];
const PHONE = process.env.PHONE === '1', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8767/explorer/'), PORT = Number(env('PORT', 9341));
const W = Number(env('W', PHONE ? 412 : 1400)), H = Number(env('H', PHONE ? 915 : 850)), DSF = Number(env('DSF', PHONE ? 2.625 : 1));
const MOBILE = env('MOBILE', PHONE ? '1' : '0') === '1', CPU = Number(env('CPU', PHONE ? 4 : 1)), NET = env('NET', PHONE ? 'fast4g' : 'off');
const MODE = env('MODE', 'warm'), RUNS = Math.max(1, Number(env('RUNS', 1))), BRIEF = process.env.BRIEF === '1';
const NETS = {off: null, fast4g: {latency: 165, downloadThroughput: 9e6 / 8 * 0.9, uploadThroughput: 1.5e6 / 8 * 0.9}, slow4g: {latency: 562.5, downloadThroughput: 1.6e6 / 8 * 0.9, uploadThroughput: 0.75e6 / 8 * 0.9}};
if (!(NET in NETS)) throw new Error('NET: off | fast4g | slow4g');
if (MODE !== 'cold' && MODE !== 'warm') throw new Error('MODE: cold | warm');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PROFILE_BASE = env('PROFILE', process.env.TEMP + '/seedcraft-timing');

// page-side probe: wraps requestAnimationFrame to time every callback, and samples the milestones once per frame
const PROBE = `(() => {
  const T = globalThis.__timing = {jsFrames: [], marks: {}, quiet: 0};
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
      if (d.stats.tris > 0 && document.body.dataset.mode !== '2d') mark('px3d');
      const f = d.lod ?? d.tiles;
      if (f.have > 0) mark('far1');
      if (f.want > 0 && f.have >= f.want) mark('farDone');
      const fs = globalThis.__finder?.state;
      if (fs?.cells?.size) mark('icons1');
      if (T.marks.icons1 !== undefined && globalThis.__finder.loadingCells === 0) mark('iconsDone');
      if (a?.ready && d.pool && d.pool.inflight === 0 && !d.stats.queued) { if (++T.quiet >= 60) mark('idle'); } else T.quiet = 0;
    }
    raf(probe);
  };
  raf(probe);
})();`;

let chrome = null, ws = null, id = 0;
const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => (await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true})).result?.result?.value;
async function launch(profile) {
    chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
        '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${profile}`, 'about:blank']);
    ws = null;
    for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
    if (!ws) throw new Error('Chrome did not start (is another one using port ' + PORT + '?)');
    await new Promise(r => ws.onopen = r);
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
        else if (m.method === 'Runtime.consoleAPICalled' && /error/.test(m.params.type)) errors.push('CONSOLE ' + JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 300)); };
    await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: DSF, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    await send('Page.addScriptToEvaluateOnNewDocument', {source: PROBE});
}
async function quit() {
    try { await send('Browser.close'); } catch { /* gone */ }
    await new Promise(r => { chrome.once('exit', r); setTimeout(r, 8000); });
    try { chrome.kill(); } catch { /* gone */ }
    await sleep(500);
}
const throttle = async on => {
    await send('Emulation.setCPUThrottlingRate', {rate: on ? CPU : 1});
    const n = on ? NETS[NET] : null;
    await send('Network.emulateNetworkConditions', n ? {offline: false, ...n} : {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
};
const pct = (a, p) => a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null;
const summarise = fr => { const js = fr.map(f => f[1]).sort((a, b) => a - b), dt = fr.slice(1).map((f, i) => f[0] - fr[i][0]).sort((a, b) => a - b);
    return {frames: fr.length, jsP50: pct(js, 0.5), jsP95: pct(js, 0.95), jsMax: pct(js, 1), dtP50: pct(dt, 0.5), dtP95: pct(dt, 0.95), dtMax: pct(dt, 1)}; };
const SC = {
    map: {hash: 'seed=20261130', until: ['mapDone'], max: 120000},
    mapmove: {hash: 'seed=20261130', until: ['mapDone'], max: 120000, move: true},
    icons: {hash: 'seed=20261130&x=0&z=0&dist=2000', until: ['mapDone'], max: 120000},   // waits for the map too: both are reported
    '3d': {hash: 'seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7', until: ['done'], max: 240000, orbit: true},
    fly: {hash: 'seed=20261130&fly=-36,-2,0,0.6,-0.1', until: ['done'], max: 240000},
    far: {hash: 'seed=20261130&x=150&z=30&dist=1500&tilt=0.5&yaw=0.7', until: ['idle'], max: 180000, orbit: true},
    horizon: {hash: 'seed=20261130&fly=150,190,30,0.7,-0.18', until: ['done'], max: 240000, orbit: true},
    nether: {hash: 'seed=20261130&dim=nether&x=20&z=5&dist=130&tilt=0.3&yaw=0.7', until: ['done'], max: 240000, orbit: true},
    end: {hash: 'seed=20261130&dim=end&x=0&z=0&dist=200&tilt=0.4&yaw=0.7', until: ['done'], max: 240000, orbit: true},
};
// mapmove, in the page: every frame's main-thread JS, frame interval and blank map tiles (in view with nothing to draw, not even
// a coarser or finer stand-in), while panning 3 s (keyboard speed), zooming out 16x over 1 s, then holding still until every
// tile in view is at the view's own level (painted). Times in ms; blank as tiles · frames with any.
const MOVE = `new Promise(res => {
  const T = __timing, cam = __app.cam, st = __demo.stats, out = {};
  const phase = (name, ms, step, then) => { const n0 = T.jsFrames.length, t0 = performance.now(); let blankFrames = 0, blankMax = 0, last = t0;
    const f = now => { step(now - t0, now - last); last = now;
      const blank = st.mapWant ? st.mapWant - st.mapHave - (st.mapFallback ?? 0) : 0; if (blank > 0) blankFrames++; blankMax = Math.max(blankMax, blank);
      if (now - t0 < ms) requestAnimationFrame(f); else { out[name] = {...summ(T.jsFrames.slice(n0)), blankFrames, blankMax}; then(); } };
    requestAnimationFrame(f); };
  const pct = (a, p) => a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null;
  const summ = fr => { const js = fr.map(f => f[1]).sort((a, b) => a - b), dt = fr.slice(1).map((f, i) => f[0] - fr[i][0]).sort((a, b) => a - b);
    return {frames: fr.length, jsP50: pct(js, .5), jsP95: pct(js, .95), dtP50: pct(dt, .5), dtP95: pct(dt, .95), dtMax: pct(dt, 1)}; };
  const d0 = cam.dist;
  phase('pan', 3000, (t, dt) => { cam.x += cam.dist * 0.0012 * dt; }, () =>
    phase('zoomOut', 1000, t => { cam.dist = d0 * 16 ** Math.min(1, t / 1000); }, () => {
      const t0 = performance.now(); let noBlank = null;
      const f = now => { const blank = st.mapWant - st.mapHave - (st.mapFallback ?? 0);
        if (noBlank === null && blank <= 0) noBlank = Math.round(now - t0);
        if (st.mapWant && st.mapHave === st.mapWant) { out.afterZoom = {noBlankMs: noBlank, paintedMs: Math.round(now - t0)};
          phase('panFar', 3000, (t, dt) => { cam.z += cam.dist * 0.0012 * dt; }, () => res(out)); }
        else if (now - t0 > 30000) { out.afterZoom = {noBlankMs: noBlank, paintedMs: null}; res(out); }
        else requestAnimationFrame(f); };
      requestAnimationFrame(f); }));
})`;
const frameStats = () => ev(`({mode: __app.mode, gpuMB: +((__demo.gpuBytes ?? 0) / 1048576).toFixed(1), tris: __demo.stats.tris, calls: __demo.stats.calls, faces: __demo.stats.faces, lod: __demo.lod ?? null})`);
const pageMarks = () => ev(`Object.fromEntries(performance.getEntriesByType('mark').filter(m => m.name.startsWith('sc:')).map(m => [m.name, Math.round(m.startTime)]))`);
async function load(url, s, prime = false) {
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await throttle(!prime);
    await send('Page.navigate', {url});
    const t0 = Date.now(); let marks = {};
    // priming: until the game data is installed and the scenario's view is complete (then its saves have a few seconds)
    const done = m => prime === true ? m.assets !== undefined && s.until.some(k => m[k] !== undefined) : s.until.some(k => m[k] !== undefined);
    while (Date.now() - t0 < (prime ? 240000 : s.max)) { await sleep(250); marks = await ev('globalThis.__timing?.marks') ?? {}; if (done(marks)) break; }
    if (prime) { await sleep(3000); await throttle(false); return; }   // the game data and map tiles are written to IndexedDB in the background
    await sleep(1500);
    marks = {...(await ev('globalThis.__timing?.marks') ?? marks), ...(await pageMarks() ?? {})};
    await throttle(false);
    return marks;
}
const median = a => { const s = a.filter(v => v !== undefined).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : undefined; };
const results = {label, mode: MODE, net: NET, cpu: CPU, size: `${W}x${H}@${DSF}${MOBILE ? ' mobile' : ''}`, runs: RUNS};
for (const name of scenarios) {
    const s = SC[name], url = BASE + '#' + s.hash + (process.env.EXTRA ?? '');
    const runs = [];
    for (let k = 0; k < RUNS; k++) {
        const profile = MODE === 'cold' ? `${PROFILE_BASE}-cold-${process.pid}-${k}` : PROFILE_BASE;
        if (MODE === 'cold') fs.rmSync(profile, {recursive: true, force: true});
        if (!chrome || MODE === 'cold') {
            if (chrome) await quit();
            await launch(profile);
            // the priming load starts from an empty HTTP cache (the page's code as it is now), and keeps IndexedDB (game data, map tiles)
            // then once more from an empty HTTP cache, quickly: the measured loads find the page's files fresh (demo/* max-age=300
            // with serve.py --prod, as on the site), not due for revalidation after a long first load
            if (MODE === 'warm' && k === 0) { await send('Network.clearBrowserCache'); await load(url, s, true); await send('Network.clearBrowserCache'); await load(url, s, 'light'); }
        }
        if (process.env.CLEARCHUNKS === '1') {   // a first visit to this spot: no finished chunks in IndexedDB (game data, map and far view kept)
            await send('Page.navigate', {url: new URL('/favicon.ico', BASE).href}); await sleep(500);
            await ev(`new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })`);
        }
        const marks = await load(url, s);
        const r = {marks};
        if (BRIEF) console.log(`${label} ${name} ${MODE} run ${k + 1}: ` + ['mapPx', 'mapDone', 'worldgen', 'assets'].map(m => `${m} ${marks[m] ?? '–'}`).join(' · ')
            + ' | ' + Object.entries(marks).filter(([m]) => m.startsWith('sc:')).map(([m, t]) => `${m.slice(3)} ${t}`).join(' '));
        if (k === RUNS - 1) {
            const fr = await ev('globalThis.__timing.jsFrames') ?? [];
            Object.assign(r, {loading: summarise(fr), after: await frameStats(), stats: await ev(`document.getElementById('stats')?.innerText.replace(/\\n/g, ' | ')`)});
            if (process.env.SHOTS) { const sh = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(`${process.env.SHOTS}/${label}-${name}.png`, Buffer.from(sh.result.data, 'base64')); }
            if (s.move) {   // the 2D map moved like a visitor would, once the game data is in: pan, zoom out, pan again
                for (let t = Date.now(); Date.now() - t < 60000 && (await ev('globalThis.__timing.marks.assets')) === undefined;) await sleep(250);
                await sleep(2000);
                r.move = await ev(MOVE);
                if (BRIEF) console.log(`${label} ${name} move: ` + JSON.stringify(r.move));
            }
            if (s.orbit) {   // turn the orbit camera for 5 s (a full turn every ~10 s), then measure frame cost
                const o = await ev(`new Promise(res => { const T = __timing, n0 = T.jsFrames.length, t0 = performance.now(), o = __app.fly ?? __app.cam, y0 = o.yaw;
                    const f = now => { o.yaw = y0 + (now - t0) / 1600; if (now - t0 < 5000) requestAnimationFrame(f); else res(T.jsFrames.slice(n0)); }; requestAnimationFrame(f); })`);
                r.orbit = summarise(o ?? []);
                r.orbitFrame = await frameStats();
                r.gpuMs = await ev(`Object.fromEntries(Object.entries(__demo.gpuMs ?? {}).map(([k, l]) => { const a = l.slice(-60).sort((x, y) => x - y); return [k, +(a[a.length >> 1] ?? 0).toFixed(2)]; }))`);
                r.orbitStats = await ev(`document.getElementById('stats')?.innerText.replace(/\\n/g, ' | ')`);
            }
        }
        runs.push(r);
        if (MODE === 'cold') { await quit(); chrome = null; fs.rmSync(profile, {recursive: true, force: true}); }
    }
    const last = runs[runs.length - 1];
    if (RUNS > 1) {
        const keys = [...new Set(runs.flatMap(r => Object.keys(r.marks)))];
        last.median = Object.fromEntries(keys.map(k => [k, median(runs.map(r => r.marks[k]))]));
        last.all = runs.map(r => ({mapPx: r.marks.mapPx, mapDone: r.marks.mapDone}));
        if (BRIEF) console.log(`${label} ${name} ${MODE} median: ` + ['mapPx', 'mapDone', 'worldgen', 'assets'].map(m => `${m} ${last.median[m] ?? '–'}`).join(' · '));
    }
    results[name] = last;
}
results.errors = errors;
if (!BRIEF) console.log(JSON.stringify(results, null, 1));
else if (errors.length) console.log('errors:', errors.slice(0, 5));
if (chrome) await quit();
process.exit(0);
