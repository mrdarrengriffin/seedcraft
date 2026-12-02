// node wprof.mjs <hash> <seconds> <outdir> — CPU-profile every worker of the demo (CDP auto-attach), save .cpuprofile files
import fs from 'node:fs';
const [hash, secs, out] = process.argv.slice(2), PORT = process.env.PORT ?? 9333, BASE = process.env.BASE ?? 'http://127.0.0.1:8766/demo/';
fs.mkdirSync(out, { recursive: true });
const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map(), sessions = new Set();
const send = (method, params = {}, sessionId) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) })); });
ws.onmessage = async e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
  if (m.method === 'Target.attachedToTarget') { const s = m.params.sessionId; sessions.add(s);
    await send('Profiler.enable', {}, s); await send('Profiler.setSamplingInterval', { interval: 500 }, s); await send('Profiler.start', {}, s); await send('Runtime.runIfWaitingForDebugger', {}, s); }
  if (m.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', JSON.stringify(m.params.exceptionDetails).slice(0, 300)); };
await send('Runtime.enable');
if (process.env.COLD) { await send('Page.navigate', { url: new URL('/favicon.ico', BASE).href }); await new Promise(r => setTimeout(r, 500));
  await send('Runtime.evaluate', { expression: "new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })", awaitPromise: true }); }
await send('Profiler.enable'); await send('Profiler.setSamplingInterval', { interval: 500 });
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
await send('Page.navigate', { url: BASE + '#' + hash });
await send('Profiler.start');
await new Promise(r => setTimeout(r, secs * 1000));
let k = 0;
{ const r = await send('Profiler.stop'); fs.writeFileSync(`${out}/main.cpuprofile`, JSON.stringify(r.result.profile)); }
for (const s of sessions) { const r = await send('Profiler.stop', {}, s); if (r.result?.profile) fs.writeFileSync(`${out}/w${k++}.cpuprofile`, JSON.stringify(r.result.profile)); }
console.log('profiles', k);
await fetch(`http://127.0.0.1:${PORT}/json/close/` + t.id); ws.close(); setTimeout(() => process.exit(0), 100);
