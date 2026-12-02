// node tools/vtest/browser/entry-trace.mjs <label> [scenario...]   — the hand-off from the 2D map into 3D, traced in headless Chrome (GPU)
// env: BASE (default http://127.0.0.1:8767/demo/), PROFILE (Chrome profile dir), PORT (devtools, default 9342), W/H (1400x850), DSF, MOBILE=1, OUT (directory for raw traces)
// scenarios:
//   button   the 2D map (dist 3200), wait until it is drawn and idle, then the 3D button (a 4.5 s flight down to 70 blocks)
//   wheel    the same map, zoomed in with the mouse wheel (40 notches over ~2 s)
//   link     a link that opens straight in 3D (the README's hero view), from navigation on
//   fly      the hero view loaded, then F (the fly camera), looking around for 3 s
// For each: the frames (requestAnimationFrame intervals, ms) over the entry window, the longest ones, and from a Chrome trace
// (devtools.timeline + the V8 sampling profiler) the main-thread tasks over 50 ms with the functions that took their time
// (self time, top 6) — so a long frame can be put down to shader compiles, uploads, scheduling loops or GC.
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const label = process.argv[2] ?? 'run', scenarios = process.argv.slice(3).length ? process.argv.slice(3) : ['button', 'wheel', 'link', 'fly'];
const BASE = process.env.BASE ?? 'http://127.0.0.1:8767/demo/', PORT = Number(process.env.PORT ?? 9342), W = Number(process.env.W ?? 1400), H = Number(process.env.H ?? 850);
const DSF = Number(process.env.DSF ?? 1), MOBILE = process.env.MOBILE === '1', OUT = process.env.OUT;
const PROFILE = process.env.PROFILE ?? process.env.TEMP + '/seedcraft-timing';
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    `--window-size=${W},${H}`, `--user-data-dir=${PROFILE}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(), errors = []; let traceEvents = [], traceDone = null;
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Tracing.dataCollected') traceEvents.push(...m.params.value);
    else if (m.method === 'Tracing.tracingComplete') traceDone?.();
    else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
    else if (m.method === 'Runtime.consoleAPICalled' && /error/.test(m.params.type)) errors.push('CONSOLE ' + JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 300)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => (await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true})).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: DSF, mobile: MOBILE});
if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
// page side: every animation frame's time (rAF timestamps)
await send('Page.addScriptToEvaluateOnNewDocument', {source: `(() => { const T = globalThis.__frames = []; const f = t => { T.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f); })();`});
const CATS = process.env.CATS ?? ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8.execute', 'disabled-by-default-v8.cpu_profiler', 'v8', 'blink.user_timing', 'gpu'].join(',');
async function trace(run) {
    traceEvents = [];
    await send('Tracing.start', {categories: CATS, transferMode: 'ReportEvents', options: 'sampling-frequency=4000'});
    const t0 = await ev('performance.now()');
    await run();
    const t1 = await ev('performance.now()');
    const done = new Promise(r => traceDone = r);
    await send('Tracing.end'); await done;
    return {t0, t1, events: traceEvents};
}
/** Long main-thread tasks (> 50 ms) of the renderer's main thread, each with the functions that took its time. */
function analyse(events) {
    // the page's main thread: the renderer main thread with the most animation frames (a navigation starts a new renderer)
    const count = new Map(); for (const e of events) if (e.name === 'FireAnimationFrame') count.set(e.pid + ':' + e.tid, (count.get(e.pid + ':' + e.tid) ?? 0) + 1);
    const best = [...count.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (!best) return {tasks: []};
    const [mpid, mtid] = best.split(':').map(Number), main = {pid: mpid, tid: mtid};
    const mine = events.filter(e => e.pid === main.pid && e.tid === main.tid);
    // the sampling profile: nodes and samples from Profile / ProfileChunk events
    const nodes = new Map(), samples = [];
    let t = 0;
    // the main thread's profile (Profile on its thread; its chunks, by id, can come from the profiler's own thread)
    const pids = new Set(events.filter(e => e.name === 'Profile' && e.pid === main.pid && e.tid === main.tid).map(e => e.id));
    for (const e of events.filter(e => e.pid === main.pid && pids.has(e.id) && (e.name === 'Profile' || e.name === 'ProfileChunk')).sort((a, b) => a.ts - b.ts)) {
        if (e.name === 'Profile') { t = e.args.data.startTime; continue; }
        const d = e.args.data, cp = d.cpuProfile ?? {};
        for (const n of cp.nodes ?? []) nodes.set(n.id, n);
        const ids = cp.samples ?? [], dts = d.timeDeltas ?? [];
        for (let i = 0; i < ids.length; i++) { t += dts[i] ?? 0; samples.push([t, ids[i]]); }
    }
    const nameOf = id => { const n = nodes.get(id), f = n?.callFrame; if (!f) return '?'; const u = (f.url ?? '').split('/').pop(); return `${f.functionName || '(anon)'}${u ? ' ' + u + ':' + (f.lineNumber + 1) : ''}`; };
    const tStart = Math.min(...mine.filter(e => e.ts).map(e => e.ts));
    const tasks = mine.filter(e => e.ph === 'X' && (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') && e.dur > 50000).sort((a, b) => b.dur - a.dur).slice(0, 12);
    return {tasks: tasks.map(k => {
        const self = new Map();
        for (const [ts, id] of samples) if (ts >= k.ts && ts <= k.ts + k.dur) { const nm = nameOf(id); self.set(nm, (self.get(nm) ?? 0) + 1); }
        const total = [...self.values()].reduce((a, b) => a + b, 0) || 1;
        const kids = mine.filter(e => e.ph === 'X' && e.ts >= k.ts && e.ts + e.dur <= k.ts + k.dur && /GC|Compile|Shader|Parse|FunctionCall|FireAnimationFrame|EvaluateScript|v8.compile|Decode|Paint|GPU/.test(e.name) && e.dur > 3000);
        const byName = {}; for (const e of kids) byName[e.name] = Math.round((byName[e.name] ?? 0) + e.dur / 1000);
        return {ms: Math.round(k.dur / 1000), at: Math.round((k.ts - tStart) / 1000), samples: total, parts: byName, top: [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => `${n} ${Math.round(100 * c / total)}%`)};
    })};
}
const frameReport = async (t0, t1) => {
    const f = (await ev('globalThis.__frames')) ?? [], ts = f.filter(x => x >= t0 && x <= t1), dt = ts.slice(1).map((x, i) => +(x - ts[i]).toFixed(1));
    const sorted = [...dt].sort((a, b) => b - a);
    return {frames: dt.length, over50: dt.filter(x => x > 50).length, over33: dt.filter(x => x > 33.4).length, longest: sorted.slice(0, 8), p50: sorted[Math.floor(sorted.length / 2)] ?? null};
};
const go = async hash => { await send('Page.navigate', {url: 'about:blank'}); await sleep(300); await send('Page.navigate', {url: BASE + '#' + hash}); };
const waitFor = async (expr, max = 120000) => { const t0 = Date.now(); while (Date.now() - t0 < max) { if (await ev(expr)) return true; await sleep(250); } return false; };
const idle = `(() => { const d = globalThis.__demo; return !!(d && globalThis.__app?.ready && d.pool && d.pool.inflight === 0 && !d.stats.queued); })()`;
const results = {label};
for (const name of scenarios) {
    let r;
    if (name === 'button' || name === 'wheel') {
        await go('seed=20261130&x=150&z=30&dist=3200&yaw=0.7');
        await waitFor('globalThis.__app?.ready && __demo.stats.mapWant > 0 && __demo.stats.mapHave === __demo.stats.mapWant');
        await waitFor(idle, 30000); await sleep(1000);
        r = await trace(async () => {
            if (name === 'button') await ev('__app.flyIn()');
            else for (let i = 0; i < 40; i++) { await send('Input.dispatchMouseEvent', {type: 'mouseWheel', x: W / 2, y: H / 2, deltaX: 0, deltaY: -120}); await sleep(50); }
            await sleep(name === 'button' ? 9000 : 7000);
        });
    } else if (name === 'link') {
        await go('about:blank'); await sleep(200);
        r = await trace(async () => { await go('seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7'); await sleep(2000); await waitFor(`document.body.dataset.mode === '3d' && __demo.stats.tris > 0`, 60000); await sleep(6000); });
        r.t0 = 0;   // the new document's clock
    } else if (name === 'fly') {
        await go('seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7');
        await waitFor(`document.body.dataset.mode === '3d' && __demo.stats.tris > 0`, 60000); await waitFor(idle, 60000); await sleep(500);
        r = await trace(async () => {
            for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {type, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70});
            await ev(`new Promise(res => { const t0 = performance.now(); const f = n => { if (__app.fly) __app.fly.yaw += 0.01; if (n - t0 < 3000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); })`);
            await sleep(3000);
        });
    }
    const frames = await frameReport(r.t0, r.t1);
    if (OUT) fs.writeFileSync(`${OUT}/${label}-${name}.json`, JSON.stringify({traceEvents: r.events}));
    results[name] = {frames, ...analyse(r.events), mode: await ev('__app.mode')};
}
results.errors = errors;
console.log(JSON.stringify(results, null, 1));
chrome.kill(); await new Promise(r => { chrome.once('exit', r); setTimeout(r, 5000); }); process.exit(0);
