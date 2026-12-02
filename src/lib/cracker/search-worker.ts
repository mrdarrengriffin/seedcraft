// src/lib/cracker/search-worker.ts — one of the seed cracker's search workers (the page starts several). It gets the plan once,
// then jobs: a low-bit candidate and a range of middle values (core.ts searchRange), and answers with the structure seeds it
// found and how many tops it looked at. Cancelling is the page terminating the worker.
import {searchRange, type Plan} from './core';

let plan: Plan | null = null;
self.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m.plan) { plan = m.plan; return; }
    if (!plan || !m.job) return;
    const {id, L, m0, m1} = m.job, hits: number[] = [], t0 = performance.now();
    const looked = searchRange(plan, L, m0, m1, w => hits.push(w));
    (self as unknown as Worker).postMessage({id, hits, looked, ms: performance.now() - t0});
};
