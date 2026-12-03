// node tools/vtest/browser/zoom-frames.mjs <label> [dist…] — frame cost in 3D zoomed out, in headless Chrome (GPU): the hero link
// (seed 20261130, x 150 z 30, tilt 0.5) until its view is complete, then for each distance (default 130 500 1000 1500): zoom out
// to it, wait for the far view in sight, orbit for 5 s and print the frame intervals, main-thread JS per frame, GPU time per pass
// (#gputime), triangles and draw calls.
// env: BASE (default http://127.0.0.1:8700/explorer/), PORT (9845), PROFILE, W/H (1400x850), DSF, MOBILE=1, CPU (throttling)
import {spawn} from 'node:child_process';
const env = (k, d) => process.env[k] ?? d, label = process.argv[2] ?? 'run', dists = process.argv.slice(3).map(Number);
const DISTS = dists.length ? dists : [130, 500, 1000, 1500];
const BASE = env('BASE', 'http://127.0.0.1:8700/explorer/'), PORT = Number(env('PORT', 9845)), W = Number(env('W', 1400)), H = Number(env('H', 850));
const DSF = Number(env('DSF', 1)), MOBILE = env('MOBILE', '0') === '1', CPU = Number(env('CPU', 1));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${env('PROFILE', process.env.TEMP + '/gs2-timing')}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: DSF, mobile: MOBILE});
    if (MOBILE) await send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
    await send('Page.navigate', {url: BASE + '#seed=20261130&x=150&z=30&dist=130&tilt=0.5&yaw=0.7&gputime'});
    for (let t = Date.now(); Date.now() - t < 240000; await sleep(1000))
        if (await ev(`(() => { const d = globalThis.__demo; if (!d || document.body.dataset.mode !== '3d') return false; const fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain; return d.desired.length > 0 && d.desired.every(fin); })()`)) break;
    if (CPU > 1) await send('Emulation.setCPUThrottlingRate', {rate: CPU});
    for (const D of DISTS) {
        await ev(`new Promise(res => { const c = __app.cam, d0 = c.dist, t0 = performance.now(); const f = now => { const t = Math.min(1, (now - t0) / 2000); c.dist = d0 * (${D} / d0) ** t; if (t < 1) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); })`);
        for (let t = Date.now(); Date.now() - t < 60000; await sleep(1000)) if (await ev(`(() => { const l = __demo.lod; return !l || l.have >= l.want; })()`)) break;
        await sleep(3000);
        const r = await ev(`new Promise(res => { const o = __app.cam, y0 = o.yaw, t0 = performance.now(), dt = [], js = []; let last = 0, tris = 0, calls = 0, n = 0;
            const f = now => { if (last) dt.push(now - last); last = now; o.yaw = y0 + (now - t0) / 1600; tris += __demo.stats.tris; calls += __demo.stats.calls; n++;
                if (now - t0 < 5000) requestAnimationFrame(f); else { dt.sort((a, b) => a - b);
                    const g = Object.fromEntries(Object.entries(__demo.gpuMs ?? {}).map(([k, l]) => { const a = l.slice(-60).sort((x, y) => x - y); return [k, +(a[a.length >> 1] ?? 0).toFixed(2)]; }));
                    res({mode: document.body.dataset.mode, dist: Math.round(o.dist), frames: dt.length, p50: +dt[dt.length >> 1].toFixed(1), p95: +dt[Math.floor(dt.length * 0.95)].toFixed(1), max: +dt[dt.length - 1].toFixed(1),
                        tris: Math.round(tris / n), calls: Math.round(calls / n), gpu: g, gpuSum: +Object.values(g).reduce((a, b) => a + b, 0).toFixed(2)}); } };
            requestAnimationFrame(f); })`);
        const ld = await ev(`(() => { const x = __demo.lodDiff?.(); return x ? x.diff : 'n/a'; })()`);   // far view: face culling and plain shader change no pixel
        console.log(`${label} dist ${String(D).padStart(4)}: far-view diff ${ld} px · ${r.mode} frames ${r.frames} · interval p50 ${r.p50} p95 ${r.p95} max ${r.max} ms · ${(r.tris / 1e6).toFixed(2)}M tris · ${r.calls} calls · GPU ${r.gpuSum} ms ${JSON.stringify(r.gpu)}`);
    }
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
process.exit(0);
