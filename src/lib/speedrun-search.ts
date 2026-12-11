// src/lib/speedrun-search.ts — "find me one seed, fast" on the seed finder's own workers (demo/seedfinder/worker.js, which
// runs demo/seedfinder/search.js: the exact engine). The seed finder page walks seeds in order so a search can be resumed;
// a practice seed only needs to be random, so each worker jumps to random structure layouts (lower 48 bits) and checks a
// random run of the 65,536 seeds sharing each one, and the first match wins.
//
//   const pool = new PracticePool(pack, threads);    // pack: exact.js packWorldgen (with the structure templates)
//   const r = await pool.find(query, progress => …); // → {seed, spawn, items, stage} | null (stopped)
//   await pool.check(query, seed);                   // the same result for one given seed, or null if it doesn't match
//   pool.stop(); pool.terminate();
const TWO48 = 2 ** 48;
const RUN = 4096;   // seeds of one layout to try before jumping to another

export interface Item { node: string; kind: string; label: string; id?: string; dim: string; x: number; z: number; y?: number; d?: number }
/** spawn: the exact world spawn block's x, z (spawnExact, with spawnY) when the query measures from the spawn; else the spawn chunk's corner. */
export interface Match { seed: string; spawn: [number, number]; spawnY?: number; spawnExact?: boolean; items: Item[]; stage: string }
export interface Progress { checked: number; rate: number; ms: number }

const rand48 = () => { const a = new Uint32Array(2); crypto.getRandomValues(a); return (a[0] % 65536) * 2 ** 32 + a[1]; };
const rand16 = () => crypto.getRandomValues(new Uint16Array(1))[0];

interface W { w: Worker; busy: boolean; ready: Promise<void>; onmsg: ((m: any) => void) | null }

export class PracticePool {
    private ws: W[] = [];
    private run: {stop: boolean} | null = null;
    private queryKey = '';
    private busy: Promise<unknown> = Promise.resolve();   // the jobs of a stopped find() still running
    constructor(private pack: unknown, threads: number) {
        for (let i = 0; i < threads; i++) {
            const w = new Worker('/demo/seedfinder/worker.js', {type: 'module'});
            const me: W = {w, busy: false, onmsg: null, ready: null as unknown as Promise<void>};
            me.ready = new Promise((res, rej) => {
                w.onmessage = e => { if (e.data.op === 'ready') { w.onmessage = ev => me.onmsg?.(ev.data); res(); } else if (e.data.op === 'error') rej(new Error(e.data.error)); };
                w.onerror = e => rej(new Error(e.message || 'the search worker failed to start'));
            });
            w.postMessage({op: 'init', pack});
            this.ws.push(me);
        }
    }
    private ask(me: W, msg: object): Promise<any> {
        return new Promise((res, rej) => {
            me.onmsg = m => { me.onmsg = null; if (m.op === 'error') rej(new Error(m.error.split('\n')[0])); else res(m); };
            me.w.postMessage(msg);
        });
    }
    private async setQuery(q: object) {
        const key = JSON.stringify(q);
        await Promise.all(this.ws.map(w => w.ready));
        if (key === this.queryKey) return;
        await Promise.all(this.ws.map(w => this.ask(w, {op: 'query', q})));
        this.queryKey = key;
    }

    /** One random matching seed. progress is called about twice a second. Resolves null when stopped. */
    async find(q: object, progress: (p: Progress) => void = () => {}): Promise<Match | null> {
        this.stop();
        const me = this.run = {stop: false};
        await this.busy;
        if (me.stop) return null;
        await this.setQuery(q);
        if (me.stop) return null;
        const t0 = performance.now();
        let checked = 0, found: Match | null = null, id = 1;
        const tick = setInterval(() => { const ms = performance.now() - t0; progress({checked, rate: checked / Math.max(0.001, ms / 1000), ms}); }, 500);
        const loop = async (w: W) => {
            while (!me.stop && !found) {
                // a few layouts in a row from a random one: those that can't match count all their 65,536 seeds as checked
                const L = rand48() % TWO48, n = 16;
                const lo = await this.ask(w, {op: 'lower', id: id++, L, n, budget: 250});
                if (me.stop || found) return;
                checked += (lo.scanned - lo.survivors.length) * 65536;
                for (const Lk of lo.survivors as number[]) {
                    let u = rand16(), left = RUN;
                    while (left > 0 && !me.stop && !found) {
                        const u1 = Math.min(65536, u + Math.min(left, 512));
                        const up = await this.ask(w, {op: 'upper', id: id++, L: Lk, u0: u, u1, budget: 200});
                        checked += up.next - u; left -= up.next - u;
                        if (up.results.length && !found && !me.stop) { found = up.results[0]; me.stop = true; return; }
                        u = up.next >= 65536 ? 0 : up.next;
                    }
                    if (me.stop || found) return;
                }
            }
        };
        const all = Promise.all(this.ws.map(loop));
        this.busy = all.catch(() => {});
        try { await all; } finally { clearInterval(tick); }
        if (this.run === me) this.run = null;
        if (found) progress({checked, rate: checked / Math.max(0.001, (performance.now() - t0) / 1000), ms: performance.now() - t0});
        return found;
    }

    /** The match for one given seed (a shared link), or null when it doesn't match the query. */
    async check(q: object, seed: string): Promise<Match | null> {
        this.stop();
        await this.busy;
        await this.setQuery(q);
        const s = BigInt.asUintN(64, BigInt(seed)), L = Number(s & 0xFFFFFFFFFFFFn), U = Number(s >> 48n);
        const job = this.ask(this.ws[0], {op: 'upper', id: 0, L, u0: U, u1: U + 1, budget: 60000});
        this.busy = job.catch(() => {});
        return (await job).results[0] ?? null;
    }

    /** Stop a find(): the jobs running finish (a few hundred ms at most), and find() resolves null. */
    stop() { if (this.run) this.run.stop = true; }
    terminate() { this.stop(); this.ws.forEach(w => w.w.terminate()); this.ws = []; }
}
