// node run-bench.mjs <url> [timeoutSec] — open url in a headless Chrome (CDP on :9333, started separately) and print window.__result
const url = process.argv[2], timeout = +(process.argv[3] ?? 300) * 1000;
const t = await (await fetch('http://127.0.0.1:9333/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method === 'Runtime.consoleAPICalled' && process.env.CONSOLE) console.log('console:', m.params.args.map(a => a.value ?? a.description).join(' ')); else if (m.method === 'Runtime.exceptionThrown') console.log('exception:', JSON.stringify(m.params.exceptionDetails).slice(0, 500)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.navigate', { url });
const t0 = Date.now();
while (Date.now() - t0 < timeout) {
  await new Promise(r => setTimeout(r, 1000));
  const r = await send('Runtime.evaluate', { expression: process.env.EXPR ?? 'JSON.stringify(window.__result ?? null)', returnByValue: true });
  const v = r.result?.result?.value;
  if (v && v !== 'null') { console.log(v); break; }
}
await fetch('http://127.0.0.1:9333/json/close/' + t.id);
ws.close(); setTimeout(() => process.exit(0), 100);
