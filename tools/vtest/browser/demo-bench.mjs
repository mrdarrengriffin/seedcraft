// node demo-bench.mjs [hash] [seconds] — load the demo in headless Chrome (CDP :9333) and time the exact world:
// data ready (exact on), first full view (every desired chunk meshed), throughput (chunks/s) and LOD tiles.
const hash = process.argv[2] ?? 'fly=0,110,0,0,-0.35', secs = +(process.argv[3] ?? 90);
const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') console.log('exception:', JSON.stringify(m.params.exceptionDetails).slice(0, 400));
  else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || process.env.CONSOLE)) console.log('console.' + m.params.type, m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300)); };
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value;
await send('Runtime.enable');
if (process.env.COLD) {   // forget finished chunks (IndexedDB chunk cache) first: a cold start of the generator
  await send('Page.navigate', { url: (process.env.BASE ?? 'http://127.0.0.1:8766') + '/README.md' }); await new Promise(r => setTimeout(r, 500));
  await send('Runtime.evaluate', { expression: "new Promise(r => { const q = indexedDB.deleteDatabase('exact-chunks'); q.onsuccess = q.onerror = q.onblocked = () => r(1); })", awaitPromise: true });
}
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
const t0 = Date.now();
await send('Page.navigate', { url: (process.env.BASE ?? 'http://127.0.0.1:8766') + '/demo/#' + hash });
let tExact = null, tFull = null, last = '';
const samples = [];
while (Date.now() - t0 < secs * 1000) {
  await new Promise(r => setTimeout(r, 250));
  const s = await ev(`(() => { const d = globalThis.__demo; if (!d) return null; const want = d.desired, have = want.filter(k => d.chunks.has(k)).length;
    return {exact: d.exact, want: want.length, have, built: d.stats.chunksBuilt, tiles: d.tiles, recent: d.stats.recent.slice(-30), workers: d.pool?.size, mapHave: d.stats.mapHave, mapWant: d.stats.mapWant, mapBuilt: d.stats.mapBuilt}; })()`);
  const mapMode = !hash.includes('fly');
  if (mapMode) { s.want = s.mapWant ?? 0; s.have = s.mapHave ?? 0; s.built = s.mapBuilt; s.recent = [[0, 0]]; }
  if (!s) continue;
  const el = (Date.now() - t0) / 1000;
  if (s.exact && tExact === null) { tExact = el; samples.length = 0; }
  if (tExact !== null) samples.push([el, s.built]);
  if (tExact !== null && s.want && s.have === s.want && tFull === null) { tFull = el; }
  const line = `t=${el.toFixed(1)}s exact=${s.exact} chunks ${s.have}/${s.want} built=${s.built} tiles ${s.tiles.have}/${s.tiles.want}`;
  if (process.env.VERBOSE && line !== last) console.log(line); last = line;
  if (tFull !== null && el > tFull + 1) {
    const r = s.recent, gen = r.reduce((a, x) => a + x[0], 0) / r.length, mesh = r.reduce((a, x) => a + x[1], 0) / r.length;
    const first = samples.find(x => x[1] > 0), rate = first ? s.want / (tFull - first[0]) : 0;
    console.log(JSON.stringify({ workers: s.workers, dataReadyS: tExact, fullViewS: tFull, viewAfterDataS: +(tFull - tExact).toFixed(2), chunks: s.want, chunksPerSec: +rate.toFixed(1), genMs: +gen.toFixed(1), meshMs: +mesh.toFixed(1), tiles: s.tiles }));
    break;
  }
}
if (tFull === null) console.log('timeout', last);
await fetch('http://127.0.0.1:9333/json/close/' + t.id);
ws.close(); setTimeout(() => process.exit(0), 100);
