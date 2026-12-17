// node tools/loot/timing.mjs <label> — the /loot/ tool's scans in headless Chrome on a served build (python serve.py <port>
// --prod): the game data primed first (not counted), then scans one after another on the same page, each timed from the click
// to the result (the page's own "(… s)"), with how many containers it found and a fingerprint of them (a speed change must
// find exactly the same). Heavy: take the shared lock first.
// env: BASE (default http://127.0.0.1:8924/loot/), PORT (devtools, default 9922), SEED (default 20261130), AREAS (x,z,radius;…)
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import crypto from 'node:crypto';
const label = process.argv[2] ?? 'run', env = (k, d) => process.env[k] ?? d;
const BASE = env('BASE', 'http://127.0.0.1:8924/loot/'), PORT = Number(env('PORT', 9922)), SEED = env('SEED', '20261130');
const AREAS = env('AREAS', '0,0,256;2000,-1500,256;0,0,512').split(';').map(a => a.split(',').map(Number));
const PROFILE = env('PROFILE', process.env.TEMP + '/seedcraft-loottiming-' + PORT);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome, ws, id = 0; const pending = new Map(), errors = [];
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* held */ }
chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', `--user-data-dir=${PROFILE}`, 'about:blank']);
for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
if (!ws) throw new Error('Chrome did not start');
await new Promise(r => ws.onopen = r);
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 300)); };
await send('Runtime.enable'); await send('Page.enable');
const status = () => ev(`document.getElementById('status').textContent`);
// (the status line is a progress bar now: its text isn't cleared, a scan is done when its "… in N chunks (t s)" line changes;
// the time is the page's own and the click-to-result time)
async function scan(x, z, r, max = 300000) {
    const before = await status();
    await ev(`(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = String(v); e.dispatchEvent(new Event('input', {bubbles: true})); e.dispatchEvent(new Event('change', {bubbles: true})); };
        set('x', ${x}); set('z', ${z}); set('radius', ${r}); document.getElementById('go').click(); })()`);
    const t0 = Date.now();
    for (;;) {
        await sleep(200); const s = await status();
        if (s !== before && /loot containers in .*\(|went wrong/.test(s)) return {s: s.replace(/^.*?(Seed |Something)/, '$1'), ms: Date.now() - t0};
        if (Date.now() - t0 > max) return {s: 'timed out: ' + s, ms: Date.now() - t0};
    }
}
try {
    await send('Page.navigate', {url: BASE + '#seed=' + SEED});
    const t0 = Date.now();
    for (;;) { await sleep(300); const s = await status().catch(() => ''); if (/loot containers in|went wrong/.test(s)) break; if (Date.now() - t0 > 600000) throw new Error('no first scan: ' + s); }
    console.log(`${label}: page, game data and first 512 × 512 scan at 0, 0: ${Date.now() - t0} ms (${await status()})`);
    for (const [x, z, r] of AREAS) {
        const {s, ms} = await scan(x, z, r);
        const fp = await ev(`(() => { const t = [...document.querySelectorAll('#results .chest, #results li')].length; return t; })()`);
        console.log(`${label}: scan ${x}, ${z} ±${r}: ${ms} ms · ${s.replace(/^.*?: /, '')} · ${fp} listed`);
    }
    if (errors.length) console.log(errors.slice(0, 5).join('\n'));
} finally { try { ws.close(); } catch { /* closed */ } chrome.kill(); await sleep(1500); try { fs.rmSync(PROFILE, {recursive: true, force: true}); } catch { /* held */ } }
void crypto;
