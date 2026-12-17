// node tools/vtest/browser/sprite-swap.mjs <outdir> — records home → Enchant order → Explorer → Seed finder → MOTD frame by
// frame in headless Chrome (CDP screencast, every frame) and looks for sprite drop-outs: a sprite-dressed element (border-image
// or background from a data:/blob: URL, as html.mc-gui gives them) whose edge ring matched its final look, then didn't, then
// did again, i.e. it went plain for a while (issue #55). Writes every frame to <outdir>/<page>/NNN-<ms>ms.jpg (ms from the
// navigation) and the drop-outs to <outdir>/result.json. Heavy (headless Chrome): take the shared lock.
// env: BASE (http://127.0.0.1:8841, a production build: python serve.py <port> --prod), PORT (debug port, 9861), PROFILE
// (Chrome profile folder: a fresh one is a first visit), W/H (1400x850), MOBILE=1, WARM=1 (visit every page once first, untimed,
// so the recorded pass is a returning visitor's), REC (ms recorded per page, 3500)
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const env = (k, d) => process.env[k] ?? d;
const out = process.argv[2], BASE = env('BASE', 'http://127.0.0.1:8841'), PORT = +env('PORT', 9861), W = +env('W', 1400), H = +env('H', 850);
const MOBILE = env('MOBILE', '0') === '1', REC = +env('REC', 3500);
const PAGES = ['/', '/enchant-order/', '/explorer/', '/seed-finder/', '/motd/'];
fs.mkdirSync(out, {recursive: true});
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${env('PROFILE', process.env.TEMP + '/sprite-swap')}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(); let onFrame = null; const logs = [];
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method === 'Page.screencastFrame') { send('Page.screencastFrameAck', {sessionId: m.params.sessionId}); onFrame?.(m.params); }
    else if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400));
    else if (m.method === 'Runtime.consoleAPICalled' && /error|warn/.test(m.params.type)) logs.push('CONSOLE ' + m.params.type + ' ' + JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 300));
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('LOG ' + m.params.entry.text.slice(0, 300) + ' ' + (m.params.entry.url ?? ''));
};
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
const res = {};
try {
    await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
    // CLS (layout-shift entries without recent input) and first contentful paint, for each recorded load
    await send('Page.addScriptToEvaluateOnNewDocument', {source: `window.__cls = 0; try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls += e.value; (window.__shifts ??= []).push(Math.round(e.startTime) + 'ms ' + e.value.toFixed(4) + ' ' + (e.sources ?? []).map(s => { const n = s.node; return n ? (n.nodeName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).join('.') : '')) : '?'; }).join(',')); } }).observe({type: 'layout-shift', buffered: true}); } catch {}`});
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: MOBILE});
    if (env('WARM', '0') === '1') for (const p of PAGES) { await send('Page.navigate', {url: BASE + p}); await sleep(p === '/explorer/' ? 12000 : 6000); }
    if (env('SETUP')) { await send('Page.navigate', {url: BASE + '/'}); await sleep(1500); console.log('setup', await ev(env('SETUP'))); }
    logs.length = 0;
    await send('Page.navigate', {url: 'about:blank'}); await sleep(500);
    const all = [];
    for (const p of PAGES) {
        const frames = []; onFrame = f => frames.push({t: f.metadata.timestamp, data: f.data});
        await send('Page.startScreencast', {format: 'jpeg', quality: 90, everyNthFrame: 1});
        const t0 = Date.now() / 1000;
        await send('Page.navigate', {url: BASE + p});
        await sleep(REC);
        await send('Page.stopScreencast'); await sleep(200); onFrame = null;
        // the sprite-dressed elements in view at the end, in their final look
        const rects = await ev(`(() => { const o = []; for (const el of document.querySelectorAll('body *')) { const cs = getComputedStyle(el);
            const s = cs.borderImageSource + ' ' + cs.backgroundImage; if (!/url\\((?:"|')?(?:data|blob):/.test(s)) continue; if (el.closest('[data-wordmark]') || el.tagName === 'IMG') continue;
            const r = el.getBoundingClientRect(); if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
            o.push({sel: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : ''), x: Math.max(0, Math.round(r.left)), y: Math.max(0, Math.round(r.top)), w: Math.round(Math.min(r.right, innerWidth) - Math.max(0, r.left)), h: Math.round(Math.min(r.bottom, innerHeight) - Math.max(0, r.top))}); if (o.length >= 60) break; }
            return {rects: o, gui: document.documentElement.className, cls: +window.__cls.toFixed(4), shifts: window.__shifts ?? [], fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1)}; })()`);
        const dir = `${out}/${p.replace(/\//g, '') || 'home'}`; fs.mkdirSync(dir, {recursive: true});
        frames.forEach((f, i) => fs.writeFileSync(`${dir}/${String(i).padStart(3, '0')}-${Math.round((f.t - t0) * 1000)}ms.jpg`, Buffer.from(f.data, 'base64')));
        all.push({p, t0, frames, ...rects});
    }
    // analysis, in the browser (it decodes the frames): each element's edge ring against the last frame
    await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
    await ev(`window.ring = async (a, b, rects) => { const load = async d => { const bm = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + d)).blob()); const c = new OffscreenCanvas(bm.width, bm.height); const x = c.getContext('2d'); x.drawImage(bm, 0, 0); return x.getImageData(0, 0, bm.width, bm.height); };
        const A = window.__last ??= await load(b), B = await load(a);
        return rects.map(r => { const k = Math.max(1, Math.min(4, r.w >> 2, r.h >> 2)); let s = 0, n = 0;
            for (let y = r.y; y < r.y + r.h && y < B.height; y++) for (let x = r.x; x < r.x + r.w && x < B.width; x++) {
                if (!(y < r.y + k || y >= r.y + r.h - k || x < r.x + k || x >= r.x + r.w - k)) continue;
                const i = (y * B.width + x) * 4; s += Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2]); n++; }
            return n ? s / n / 3 : 0; }); }; 1`);
    for (const pg of all) {
        await ev('window.__last = null; 1');
        const last = pg.frames[pg.frames.length - 1]?.data, TH = 10;
        const series = [];
        for (const f of pg.frames) series.push({t: Math.round((f.t - pg.t0) * 1000), d: await ev(`ring(${JSON.stringify(f.data)}, ${JSON.stringify(last)}, ${JSON.stringify(pg.rects)})`)});
        const drops = [];
        pg.rects.forEach((r, j) => { let matched = false, bad = [];
            series.forEach((s, i) => { const ok = s.d[j] < TH;
                if (ok && bad.length && matched) drops.push({el: r.sel, frames: bad.map(b => `${String(b).padStart(3, '0')}@${series[b].t}ms`)});
                if (ok) { matched = true; bad = []; } else if (matched) bad.push(i); }); });
        const badFrames = [...new Set(drops.flatMap(d => d.frames))].sort();
        res[pg.p] = {cls: pg.cls, shifts: pg.shifts, fcp: pg.fcp, frames: pg.frames.length, elements: pg.rects.length, html: pg.gui, dropoutFrames: badFrames, dropouts: drops};
        console.log(pg.p.padEnd(16), 'CLS', pg.cls, '· FCP', pg.fcp, 'ms · frames', String(pg.frames.length).padStart(3), '· sprite elements', String(pg.rects.length).padStart(2), '· frames with a drop-out', badFrames.length, badFrames.length ? '(' + badFrames.slice(0, 8).join(', ') + ') e.g. ' + [...new Set(drops.map(d => d.el))].slice(0, 4).join(', ') : '');
    }
    res.logs = logs;
    for (const l of logs) console.log(l);
    fs.writeFileSync(`${out}/result.json`, JSON.stringify(res, null, 1));
} finally { chrome.kill(); }
process.exit(0);
