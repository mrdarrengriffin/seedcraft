// node tools/vtest/browser/cave-stability.mjs [view…] — cave "load then unload" probe (#134): opens each view fresh in headless Chrome (production build), samples every frame for
// SECS seconds — chunks loaded/final/terrain stand-ins, chunks drawn, sections walked, faces drawn, mesh replacements and
// drops — and saves a frame every second. Prints a timeline and flags faces falling after their peak while nothing was dropped.
// env: BASE (http://localhost:8794/explorer/: a production build, python serve.py <port> --prod), PORT (devtools, 9871), OUT (.), SECS (12). Heavy (headless Chrome with WebGL): hold the heavy lock
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os';
const env = (k, d) => process.env[k] ?? d, BASE = env('BASE', 'http://localhost:8794/explorer/'), PORT = Number(env('PORT', 9871));
const OUT = env('OUT', '.'), SECS = Number(env('SECS', 12));
const VIEWS = {
    orbitCaves: 'seed=20261130&x=350&z=-80&dist=90&tilt=0.35&yaw=0.9&xray=caves',
    orbitOres: 'seed=20261130&x=350&z=-80&dist=90&tilt=0.35&yaw=0.9&xray=ores',
    orbitOff: 'seed=20261130&x=350&z=-80&dist=90&tilt=0.35&yaw=0.9',
    flyOff: 'seed=20261130&fly=372,-2,-60,3.6,-0.45',
    flyCave: 'seed=20261130&fly=-36,-2,0,0.6,-0.1',
    flyCaves: 'seed=20261130&fly=372,-2,-60,3.6,-0.45&xray=caves',
};
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VIEWS);
fs.mkdirSync(OUT, {recursive: true});
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', '--window-size=1400,850', `--user-data-dir=${process.env.TEMP}/p134-chrome`, 'about:blank']);
try { os.setPriority(chrome.pid, 19); } catch { /* */ }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(), errors = [];
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
// the per-frame sampler, installed before the page's own scripts
const SAMPLER = `(() => { const S = globalThis.__flick = {rows: [], seen: new Map(), t0: performance.now()};
  const pop = v => { let n = 0; while (v) { v &= v - 1; n++; } return n; };
  const tick = () => { const d = globalThis.__demo; if (d?.chunks) { const st = d.stats; let fin = 0, ter = 0, drawn = 0, secs = 0, rep = 0, add = 0;
      const now = new Set();
      for (const [k, c] of d.chunks) { now.add(k); if (c.terrain) ter++; else fin++; if (c.vis) { drawn++; secs += pop(c.vis); }
          const o = S.seen.get(k); if (!o) add++; else if (o !== c) rep++; S.seen.set(k, c); }
      let drop = 0; for (const k of S.seen.keys()) if (!now.has(k)) { drop++; S.seen.delete(k); }
      S.rows.push([Math.round(performance.now() - S.t0), d.chunks.size, fin, ter, drawn, secs, st.faces ?? 0, st.visibleChunks ?? 0, st.sections ?? 0, add, rep, drop, st.caves ? 1 : 0, document.body.dataset.mode ?? '']); }
    requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })();`;
try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: 1400, height: 850, deviceScaleFactor: 1, mobile: false});
    await send('Page.addScriptToEvaluateOnNewDocument', {source: SAMPLER});
    for (const n of names) {
        await send('Page.navigate', {url: 'about:blank'}); await sleep(400);
        await send('Page.navigate', {url: BASE + '#' + VIEWS[n]});
        const t0 = Date.now();
        for (let s = 1; s <= SECS; s++) { await sleep(t0 + s * 1000 - Date.now()); const sh = await send('Page.captureScreenshot', {format: 'jpeg', quality: 70}); fs.writeFileSync(`${OUT}/${n}-${String(s).padStart(2, '0')}s.jpg`, Buffer.from(sh.result.data, 'base64')); }
        const rows = await ev('__flick.rows');
        fs.writeFileSync(`${OUT}/${n}.json`, JSON.stringify(rows));
        // timeline: one line per half second; then every fall of the faces drawn by more than a third from the running peak
        console.log(`\n${n}  (t ms: chunks final/terrain · drawn chunks · sections drawn · faces · walk · +new ~replaced -dropped · caves)`);
        let next = 0, peak = 0, falls = 0, acc = [0, 0, 0];
        for (const r of rows) {
            acc[0] += r[9]; acc[1] += r[10]; acc[2] += r[11];
            if (r[6] > peak) peak = r[6];
            if (peak > 20000 && r[6] < peak * 0.66 && r[11] === 0) { falls++; if (falls <= 12) console.log(`   FALL at ${r[0]} ms: faces ${r[6]} (peak ${peak}), drawn chunks ${r[4]}, sections ${r[5]}, walk ${r[8]}, replaced this frame ${r[10]}`); peak = r[6]; }
            if (r[0] >= next) { console.log(`  ${String(r[0]).padStart(6)}  ${r[2]}/${r[3]}  drawn ${r[4]}  secs ${r[5]}  faces ${r[6]}  walk ${r[8]}  +${acc[0]} ~${acc[1]} -${acc[2]}  ${r[12] ? 'caves' : ''} ${r[13]}`); acc = [0, 0, 0]; next += 500; }
        }
        console.log(`  frames ${rows.length}, falls ${falls}`);
    }
} finally {
    if (errors.length) console.log('page errors:\n' + errors.join('\n'));
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
process.exit(0);
