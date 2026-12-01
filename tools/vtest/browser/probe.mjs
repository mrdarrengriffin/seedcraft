// node probe.mjs <hash> <seconds> <expr> — load the demo, wait, print an expression's value (and any exceptions / console errors+warnings)
const [hash, secs, expr] = process.argv.slice(2);
const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 600));
  else if (m.method === 'Runtime.consoleAPICalled' && /error|warn/.test(m.params.type)) console.log('CONSOLE', m.params.type, m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 400)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
if (process.env.COLD) {   // forget finished chunks (IndexedDB chunk cache) first: a cold start of the generator
  await send('Page.navigate', { url: (process.env.BASE ?? 'http://127.0.0.1:8766') + '/README.md' }); await new Promise(r => setTimeout(r, 500));
  await send('Runtime.evaluate', { expression: "new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })", awaitPromise: true });
}
await send('Page.navigate', { url: (process.env.BASE ?? 'http://127.0.0.1:8766') + '/demo/#' + hash });
await new Promise(r => setTimeout(r, secs * 1000));
const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(r.result?.result?.value ?? r.result));
await fetch('http://127.0.0.1:9333/json/close/' + t.id); ws.close(); setTimeout(() => process.exit(0), 100);
