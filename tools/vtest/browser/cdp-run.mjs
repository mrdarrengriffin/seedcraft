// node cdp-run.mjs outdir '<steps JSON>' — headless Chrome (GPU) through the demo; like recon/cdp-steps.mjs plus
// {"file": "<path>"} (sets the "use my own .jar" input), {"shotClean": name} (screenshot with the UI hidden),
// {"save": name, "js": expr} (writes the JSON result of expr to outdir/name.json). Env: BASE, PROFILE, PORT (debug port), W, H.
import {spawn} from 'node:child_process'; import fs from 'node:fs';
const out = process.argv[2], BASE = process.env.BASE ?? 'http://localhost:8766/demo/', PORT = process.env.PORT ?? 9337, W = +(process.env.W ?? 1400), H = +(process.env.H ?? 850);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
  `--window-size=${W},${H}`, `--user-data-dir=${process.env.PROFILE ?? process.env.TEMP + '/seedcraft-cdp-run'}`, 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws; for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} }
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 600));
  else if (m.method === 'Runtime.consoleAPICalled' && /error|warn|info/.test(m.params.type)) console.log('CONSOLE', m.params.type, JSON.stringify(m.params.args.map(a => a.value ?? a.description)).slice(0, 400)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
const shot = async name => { const s = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(s.result.data, 'base64')); };
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('Emulation.setDeviceMetricsOverride', {width: W, height: H, deviceScaleFactor: 1, mobile: false});
const go = async hash => { await send('Page.navigate', {url: 'about:blank'}); await sleep(300); await send('Page.navigate', {url: BASE + '#' + hash}); await sleep(2500); };
fs.mkdirSync(out, {recursive: true});
for (const step of JSON.parse(process.argv[3])) {
  if (step.go) await go(step.go);
  if (step.file) { const doc = await send('DOM.getDocument'); const q = await send('DOM.querySelector', {nodeId: doc.result.root.nodeId, selector: '#jarFile'}); console.log('file', JSON.stringify(await send('DOM.setFileInputFiles', {nodeId: q.result.nodeId, files: [step.file]})).slice(0, 200)); }
  if (step.until) { let ok = false; for (let i = 0; i < (step.max ?? 60); i++) { if (await ev(step.until)) { ok = true; break; } await sleep(1000); } if (!ok) console.log('TIMEOUT', step.until); }
  if (step.wait) await sleep(step.wait);
  if (step.js && !step.save) console.log('JS', JSON.stringify(await ev(step.js)));
  if (step.save) fs.writeFileSync(`${out}/${step.save}.json`, JSON.stringify(await ev(step.js)));
  if (step.shot) await shot(step.shot);
  if (step.shotClean) { await ev(`(()=>{const s=document.createElement('style');s.id='__hideui';s.textContent='body>*:not(canvas):not(#gl):not(#c){visibility:hidden!important} canvas{visibility:visible!important}';document.head.appendChild(s);return 1})()`); await sleep(400); await shot(step.shotClean); await ev(`document.getElementById('__hideui')?.remove()`); }
}
chrome.kill(); process.exit(0);
