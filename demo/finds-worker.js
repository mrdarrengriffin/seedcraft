// finds-worker.js — a worker for the Seed finder's "Search my seed" decoration finds (finder-api.js FinderPool with this URL):
// the Explorer's exact pipeline, decorating chunks to see where dungeons, wells, fossils and geodes go (finds-job.js).
//
//   {type: 'data', pack}                 the game data, templates included (exact.js packWorldgen)
//   {id, op: 'finds', seed, chunks}      → {id, finds} (finds-job.js), or {id, failed, error}
import {setPack, findsJob} from './finds-job.js';

let queue = Promise.resolve();
self.onmessage = e => {
    const m = e.data;
    queue = queue.then(async () => {
        if (m.type === 'data') { setPack(m.pack); return; }
        try { const r = await findsJob(m); self.postMessage({id: m.id, ...r}); }
        catch (err) { self.postMessage({id: m.id, failed: true, error: String(err?.message ?? err)}); }
    });
};
