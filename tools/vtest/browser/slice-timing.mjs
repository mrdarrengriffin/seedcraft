// node tools/vtest/browser/slice-timing.mjs <label> — the x-ray map (#134) in headless Chrome (GPU) on a served build
// (python serve.py <port> --prod): a cold first cut (no chunks cached: a fresh profile, primed with the game data on another
// seed), a pan out of the cut circle and back, then the same view again with its chunks cached (a reload).
// For each: ms from the moment the cut starts (the block assets are in and the slice wants chunks) to the first chunk on screen,
// half the chunks, and all of them; plus the chunks wanted and the workers that cut them.
// env: BASE (default http://127.0.0.1:8861/explorer/), PORT (devtools, default 9461), W / H / DSF / MOBILE=1, PROFILE,
//      HASH (the view, default seed 20261130 at 0, 0, dist 650, ores at Y −63 to −56), EXTRA (more link parameters, e.g.
//      &slicer=640 for the whole view, as before), PAN (blocks, default 400), SHOTS (a folder for screenshots),
//      CHECK (the JSON from tools/vtest/slice-diamonds.mjs: after the cold cut, the browser's diamond columns are compared with
//      the 26.4 server's, over the server's chunks the browser cut; the view must be ores mode at the same heights).
// Heavy: take the shared lock first, one run at a time.
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8861/explorer/'), PORT = Number(env('PORT', 9461));
const W = Number(env('W', 1280)), H = Number(env('H', 800)), DSF = Number(env('DSF', 1)), MOBILE = env('MOBILE', '0') === '1', PAN = Number(env('PAN', 400));
const PROFILE = env('PROFILE', `${process.env.TEMP}/seedcraft-slicetiming-${PORT}-${Date.now()}`), SHOTS = env('SHOTS', '');   // (a new profile each run: nothing cached)
const HASH = env('HASH', 'seed=20261130&x=0&z=0&dist=650&xray=ores&xrayy=-63..-56') + env('EXTRA', '');
const CHECK = env('CHECK', '') ? JSON.parse(fs.readFileSync(env('CHECK', ''), 'utf8')) : null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, ws, id = 0; const pending = new Map(), errors = [];
const send = (method, params = {}, sessionId) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params, sessionId})); });
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
// page probe, every frame: when the game data is in, when the cut starts, its first chunk, half and all of it (the circle's
// chunks cut and drawn); T.reset() starts a new measurement (a pan)
const PROBE = `(() => {
  const T = globalThis.__st = {marks: {}};
  T.reset = () => { T.marks = {}; T.t0 = performance.now(); T.ref = globalThis.__demo?.stats.slice; };   // (counted from the next schedule on: it sees the new place)
  const mark = (k, v) => { if (T.marks[k] === undefined) T.marks[k] = Math.round(v ?? performance.now()); };
  const raf = requestAnimationFrame.bind(globalThis);
  const probe = () => { const a = globalThis.__app, d = globalThis.__demo;
    if (a?.mapReady) mark('worldgen');
    const p = a?.sliceProgress;
    if (p?.on && !p.needData && p.want > 0 && (!T.ref || d?.stats.slice !== T.ref)) {
      T.ref = null;
      mark('start', T.t0);
      if (p.chunks > 0) mark('first');
      if (p.want - p.left >= p.want / 2) mark('half');
      if (p.left === 0 && !p.recut) { mark('all'); T.want = p.want; T.r = p.r; T.cut = p.cut; T.workers = d?.pool?.workers.length; T.jobs = p.jobs; }
      T.maxWorkers = Math.max(T.maxWorkers ?? 0, d?.pool?.workers.length ?? 0);
    }
    raf(probe); };
  raf(probe);
})();`;
async function launch() {
    fs.rmSync(PROFILE, {recursive: true, force: true});
    if (fs.existsSync(PROFILE)) throw new Error('the profile folder is still there (in use?): ' + PROFILE);
    chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
        '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
    for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
    if (!ws) throw new Error('Chrome did not start');
    await new Promise(r => ws.onopen = r);
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 300));
        else if (m.method === 'Runtime.consoleAPICalled' && /error/.test(m.params.type)) errors.push('CONSOLE ' + JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 300)); };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: DSF, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    await send('Page.addScriptToEvaluateOnNewDocument', {source: PROBE});
}
async function waitFor(until, max) {
    const t0 = Date.now();
    while (Date.now() - t0 < max) { await sleep(100); const m = await ev('globalThis.__st?.marks').catch(() => null); if (m && until.every(k => m[k] !== undefined)) return m; }
    return await ev('globalThis.__st?.marks');
}
async function open(hash, until, max) {
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await send('Page.navigate', {url: BASE + '#' + hash});
    return waitFor(until, max);
}
async function shot(name) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, {recursive: true});
    const r = await send('Page.captureScreenshot', {format: 'png'});
    const f = `${SHOTS}/${label}-${name}.png`; fs.writeFileSync(f, Buffer.from(r.result.data, 'base64')); console.log(`  screenshot ${f}`);
}
const line = async (name, m) => {
    const info = await ev('({want: __st.want, r: __st.r, cut: __st.cut, workers: __st.workers, most: __st.maxWorkers, jobs: __st.jobs, made: __demo.conductor.stats.final})');
    const rel = k => m?.[k] !== undefined && m.start !== undefined ? ((m[k] - m.start) / 1000).toFixed(1) + ' s' : '–';
    console.log(`${label} ${name}: first ${rel('first')} · half ${rel('half')} · all ${rel('all')} · ${info.want} chunks (r ${info.r}, ${info.cut ? 'part of the view' : 'whole view'}) · workers ${info.most} · finals made here ${info.made}`
        + (m?.worldgen !== undefined && m.start !== undefined ? ` · cut began ${((m.start - m.worldgen) / 1000).toFixed(1)} s after the world data` : ''));
};
// the columns the browser cut (xray-map.js columns), each one's first block the mode shows from y1 down to y0: a diamond ore
// is one with the ores' diamond colour (world.js SLICE_ORES)
const DIAMONDS = (chunks, y0, y1) => `(() => {
  const cols = __demo.xrayMap.cols, out = [], have = [];
  for (const k of ${JSON.stringify(chunks)}) {
    const d = cols.get(k); if (!d) continue;
    have.push(k);
    const [cx, cz] = k.split(',').map(Number), {pal, off, runs, pb, base} = d, div = 2 ** pb;
    const RY = j => Math.floor(runs[j] / div) + base, RP = j => runs[j] & (div - 1);
    for (let i = 0; i < 256; i++) {
      for (let j = off[i]; j < off[i + 1]; j++) {
        const top = RY(j), bottom = j + 1 < off[i + 1] ? RY(j + 1) + 1 : -32768;
        if (bottom > ${y1}) continue;
        if (top < ${y0}) break;
        const p = RP(j); if (pal[p * 4 + 3] !== 1) continue;
        if (pal[p * 4] === 92 && pal[p * 4 + 1] === 232 && pal[p * 4 + 2] === 240) out.push((cx * 16 + (i & 15)) + ',' + (cz * 16 + (i >> 4)));
        break;
      }
    }
  }
  return {have, diamonds: out};
})()`;
await launch();
try {
    const prime = await open('seed=1&dist=3000', ['worldgen'], 180000);   // the game data into this profile's IndexedDB (not counted)
    await sleep(8000);
    console.log(`${label}: primed (game data in at ${prime?.worldgen} ms) · ${W}x${H}${MOBILE ? ' mobile' : ''} · #${HASH}`);
    let m = await open(HASH, ['all'], 600000);
    await line('cold', m); await shot('cold');
    if (CHECK) {
        const b = await ev(DIAMONDS(CHECK.chunks, CHECK.y0, CHECK.y1)), cut = new Set(b.have), inCut = k => { const [x, z] = k.split(',').map(Number); return cut.has((x >> 4) + ',' + (z >> 4)); };
        const srv = new Set(CHECK.diamonds.filter(inCut)), br = new Set(b.diamonds), both = [...srv].filter(k => br.has(k)).length;
        console.log(`${label} against the 26.4 server (Y ${CHECK.y0} to ${CHECK.y1}, ${b.have.length} of its ${CHECK.chunks.length} chunks cut): ${both} of the server's ${srv.size} diamond columns match · ${br.size - both} browser-only`
            + (br.size - both ? ` (${[...br].filter(k => !srv.has(k)).slice(0, 12).join(' ')})` : '') + (srv.size - both ? ` · missed ${[...srv].filter(k => !br.has(k)).slice(0, 12).join(' ')}` : ''));
    }
    for (const [name, dx] of [['pan', PAN], ['pan back', -PAN]]) {
        await sleep(1500);
        await ev(`(__st.reset(), __app.cam.x += ${dx}, 0)`);
        m = await waitFor(['all'], 600000);
        await line(name, m); if (name === 'pan') await shot('pan');
    }
    await sleep(1500);
    m = await open(HASH, ['all'], 600000);
    await line('cached', m); await shot('cached');
} finally {
    const exceptions = errors.filter(e => e.startsWith('EXCEPTION'));
    if (errors.length) console.log(`errors (${errors.length}, ${exceptions.length} uncaught):`, [...exceptions, ...errors.filter(e => !e.startsWith('EXCEPTION'))].slice(0, 8).join('\n'));
    try { await send('Browser.close'); } catch { /* gone */ }
    await new Promise(r => { chrome.once('exit', r); setTimeout(r, 8000); });
    try { chrome.kill(); } catch { /* gone */ }
    await sleep(1000); try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* still closing */ }
}
