// node fps.mjs <hash> — frame times while loading (first 8 s after data) and after the view is complete; stats panel snapshot
const hash = process.argv[2];
const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 400));
  else if (m.method === 'Runtime.consoleAPICalled' && /error|warn/.test(m.params.type)) console.log('CONSOLE', m.params.type, m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable');
if (process.env.COLD) { await send('Page.navigate', { url: 'http://127.0.0.1:8766/README.md' }); await new Promise(r => setTimeout(r, 500));
  await ev("new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })"); }
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 850, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:8766/demo/#' + hash });
const frames = ms => ev(`new Promise(r => { const d = []; let last = performance.now(); const t0 = last; const f = now => { d.push(now - last); last = now; if (now - t0 < ${ms}) requestAnimationFrame(f); else { d.sort((a, b) => a - b); r({fps: +(1000 * d.length / (now - t0)).toFixed(1), p50: +d[d.length >> 1].toFixed(1), p95: +d[Math.floor(d.length * 0.95)].toFixed(1), worst: +d[d.length - 1].toFixed(1)}); } }; requestAnimationFrame(f); })`);
for (let i = 0; i < 120 && !(await ev('globalThis.__demo?.exact')); i++) await new Promise(r => setTimeout(r, 250));
const loading = await frames(8000);
for (let i = 0; i < 240; i++) { const s = await ev(`(() => { const d = __demo, m = !location.hash.includes('fly'); return m ? d.stats.mapHave === d.stats.mapWant : d.desired.length > 0 && d.desired.every(k => d.chunks.has(k)); })()`); if (s) break; await new Promise(r => setTimeout(r, 500)); }
await new Promise(r => setTimeout(r, 3000));
const idle = await frames(6000);
const panel = await ev(`document.getElementById('stats').innerText.replace(/\n/g, ' | ')`);
console.log(JSON.stringify({ loading, loaded: idle }));
console.log(panel);
await fetch('http://127.0.0.1:9333/json/close/' + t.id); ws.close(); setTimeout(() => process.exit(0), 100);
