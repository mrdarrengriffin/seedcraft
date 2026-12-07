// node tools/vtest/browser/cave-check.mjs [view…] — the cave faces' draw rule (world.js CAVE_KEY, main.js caveView) checked in
// headless Chrome (GPU), the far view's face-direction culling (__demo.lodDiff: must change nothing either) and the section
// walk's culling (__demo.cullDiff: at most 0.2% of the pixels, and never every chunk gone): for each view, once every chunk in it is final, the same frame drawn with every face and without the
// cave faces (__demo.caveDiff: same camera, same clock) must give the same pixels from above; prints the differing pixels, the
// faces drawn both ways, whether the page draws the cave faces there itself, and saves a screenshot.
// env: BASE (default http://127.0.0.1:8700/explorer/), PORT (devtools, 9843), PROFILE, W/H (1400x850), OUT (screenshots), MAX (ms per view)
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const env = (k, d) => process.env[k] ?? d, BASE = env('BASE', 'http://127.0.0.1:8700/explorer/'), PORT = Number(env('PORT', 9843));
const W = Number(env('W', 1400)), H = Number(env('H', 850)), OUT = env('OUT', '.'), MAX = Number(env('MAX', 120000));
const VIEWS = {
    hero: 'seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7',
    heroLow: 'seed=20261130&x=150&z=30&dist=60&tilt=0.15&yaw=2.2',
    out: 'seed=20261130&x=150&z=30&dist=420&tilt=0.5&yaw=0.7',
    hills: 'seed=20261130&x=-900&z=700&dist=160&tilt=0.35&yaw=1.4',
    coast: 'seed=20261130&x=1200&z=-600&dist=160&tilt=0.35&yaw=4',
    far: 'seed=20261130&x=-3000&z=-2500&dist=160&tilt=0.4&yaw=0.2',
    flycave: 'seed=20261130&fly=-36,-2,0,0.6,-0.1',
    flymouth: 'seed=20261130&fly=150,75,30,0.7,-0.3',
    nether: 'seed=20261130&dim=nether&x=20&z=5&dist=130&tilt=0.3&yaw=0.7',
    end: 'seed=20261130&dim=end&x=0&z=0&dist=200&tilt=0.4&yaw=0.7',
    // the "hole" report: an orbit camera swung out past the disc of loaded chunks (its own column has none) once walked no
    // section at all, so no chunk was drawn and the far view was hidden under them: sky with odd bits in it. Several yaws.
    holes: 'seed=-5200902169464733161&x=5670&z=-2223&dist=220&tilt=0.9&yaw=0.3',
};
const TURNS = {holes: [0, 6, 3.14, 1.6, 4.7]};   // more yaws for a view, the same chunks (the orbit turned in place)
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VIEWS);
fs.mkdirSync(OUT, {recursive: true});
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--no-first-run', '--no-default-browser-check', `--window-size=${W},${H}`, `--user-data-dir=${env('PROFILE', process.env.TEMP + '/gs2-timing')}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 80 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* starting */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async e => (await send('Runtime.evaluate', {expression: e, awaitPromise: true, returnByValue: true})).result?.result?.value;
let bad = 0;
try {
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
    for (const n of names) {
        await send('Page.navigate', {url: 'about:blank'}); await sleep(300);
        await send('Page.navigate', {url: BASE + '#' + VIEWS[n]});
        const t0 = Date.now(); let ok = false;
        for (; Date.now() - t0 < MAX; await sleep(500)) if (await ev(`(() => { const d = globalThis.__demo; if (!d || document.body.dataset.mode === '2d') return false; const fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain; const l = d.lod; return d.desired.every(fin) && (!l || l.have >= l.want); })()`)) { ok = true; break; }
        await sleep(2500);   // relights, the last uploads, dissolves
        for (const yaw of [null, ...(TURNS[n] ?? [])]) {
        const tag = yaw === null ? n : `${n}@${yaw}`;
        if (yaw !== null) {
            await ev(`__demo.cam.yaw = ${yaw}`); await sleep(800);
            for (const t0 = Date.now(); Date.now() - t0 < MAX; await sleep(500)) if (await ev(`(() => { const d = globalThis.__demo; const fin = k => d.chunks.has(k) && !d.chunks.get(k).terrain; const l = d.lod; return d.desired.every(fin) && (!l || l.have >= l.want); })()`)) break;
            await sleep(2500);
        }
        const r = await ev(`__demo.caveDiff()`);
        if (r?.mask) fs.writeFileSync(`${OUT}/cave-${tag}-diff.png`, Buffer.from(r.mask.split(',')[1], 'base64'));
        const sh = await send('Page.captureScreenshot', {format: 'jpeg', quality: 80});
        fs.writeFileSync(`${OUT}/cave-${tag}.jpg`, Buffer.from(sh.result.data, 'base64'));
        const line = `${tag.padEnd(9)} ${ok ? 'complete' : 'TIMEOUT '} ${r ? `diff ${r.diff}/${r.pixels} px · faces ${r.facesAll} with caves, ${r.facesSurf} without (${(100 * (1 - r.facesSurf / Math.max(1, r.facesAll))).toFixed(0)}% fewer) · page draws caves here: ${r.caveNow}` : 'no 3D frame'}`;
        const l = await ev(`(() => { const r = __demo.lodDiff(); return r && {diff: r.diff, a: r.A.tris, b: r.B.tris, ca: r.A.calls, cb: r.B.calls}; })()`);
        console.log(line + (l ? `
          far view: diff ${l.diff} px · tris ${l.a} -> ${l.b} · calls ${l.ca} -> ${l.cb}` : ''));
        // section culling: drawing every section instead may change (next to) nothing (it hides only what solid ground hides)
        const cu = await ev(`(() => { const r = __demo.cullDiff(); return r && {diff: r.diff, pixels: r.pixels, a: r.A.faces, b: r.B.faces, mask: r.mask}; })()`);
        if (cu) console.log(`          sections: diff ${cu.diff} px · faces ${cu.a} all sections, ${cu.b} walked`);
        if (cu?.mask) fs.writeFileSync(`${OUT}/cull-${tag}-diff.png`, Buffer.from(cu.mask.split(',')[1], 'base64'));
        if (l?.diff) bad++;
        if (r && r.diff && !r.caveNow) bad++;
        // (not judged in fly views: a fly camera against or in rock sees through it, differently with every section drawn)
        if (cu && !VIEWS[n].includes('fly=') && (cu.diff > cu.pixels * 0.002 || (cu.a > 0 && cu.b === 0))) bad++;
        }
    }
} finally {
    try { await send('Browser.close'); } catch { /* gone */ }
    await sleep(1000); try { chrome.kill(); } catch { /* gone */ }
}
console.log(bad ? `${bad} view(s) where hiding cave faces, far-view faces or unreached sections changed the picture` : 'cave faces, far-view faces, sections: no visible change wherever they are hidden');
process.exit(0);
