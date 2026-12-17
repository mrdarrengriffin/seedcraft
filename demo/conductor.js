// conductor.js — main thread: the exact pipeline's shared proto-chunk store and its job order (features mode).
//
// A final chunk X needs the decorations of the 9 chunks around it, and each decoration needs the no-features ("proto") chunks
// of the 3x3 around its own chunk. With one decorating world per worker every worker regenerated the proto chunks of its
// regions' borders (and decorated their border chunks again): ~3-5 proto chunks and ~2.5 decorations per final chunk. Here
// the page keeps the records and hands out three kinds of job to whichever worker is free:
//   proto  (cx, cz)            the chunk's no-features record (noise, aquifers, surface rules, carvers, structure beardifier)
//   deco   (cx, cz, 3x3 recs)  the chunk's decoration (features + structure pieces), writing into the 3x3 records
//   final  (cx, cz, 3x3 recs)  once the 9 decorations around it ran: post-processing, the renderer's ids, saved, edges reported
// Every proto chunk is made once and every decoration runs once. A job borrows its records (their buffers are transferred, not
// copied) and gives them back: a borrowed record can't be lent to another job, which is what keeps two decorations that
// share a chunk from running at the same time. The result is the decorator's shared mode (decorate.js) in the page's order.
// Stored biomes a worker makes go round the same way (each chunk's are made once, not once per worker).
//
// Records whose chunk is final and whose 8 neighbours are final are dropped (nothing reads them again). Records far outside
// the wanted area are dropped too; a chunk that lost writes that way (decorations around it ran, it wasn't final) is `lost`:
// its final chunk is then made by a 'gen' job (decorate.js rebuilds it alone), as before.

const K = (x, z) => x + ',' + z;
const AROUND = []; for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) AROUND.push([dx, dz]);   // x outer, z inner

export class Conductor {
    /** maxRecs: how many records may be kept (~200 KB each); proto jobs wait while there are more (unless nothing else can run). */
    constructor({maxRecs = 700} = {}) {
        this.maxRecs = maxRecs;
        this.reset();
    }
    reset() {
        this.recs = new Map();        // key → {cx, cz, rec: wire record | null (lent / being made), proto: bool (job in flight)}
        this.decorated = new Set();   // chunks whose own decoration ran
        this.finalised = new Set();   // chunks finished here
        this.finalPending = new Set();
        this.lost = new Set();
        this.targets = [];            // wanted final chunks, nearest first: [{cx, cz, pri, key}]
        this.bio = new Map();         // key → stored biomes (Uint8Array) a worker made: handed to the jobs around
        this.stats = {proto: 0, deco: 0, final: 0, dropped: 0, failed: 0};
        this.inflight = 0;
    }
    /** Keys of targets that go strictly first (main.js: the chunks the hand-off into 3D waits for, and their neighbours), or null. */
    nearKeys = null;
    /** protoReady(cx, cz): whether a proto chunk can be made now (main.js: the jigsaw starts within 8 chunks are shared), or null. */
    protoReady = null;
    /** Fixed decoration order (main.js: #fixedorder, for screenshots that must come out the same every time). Where two
     *  chunks' decorations overlap (within 2 chunks of each other: moss and cave vines, trees, ore blobs at chunk borders), the
     *  blocks depend on which one runs first, as they do in the game. Normally that is whichever worker is free first, so a
     *  view can differ from one load to the next. With fixedOrder, the decorations follow one sequence made from the targets
     *  alone (in their order, each target's 3x3 x-major, as decorate.js's shared mode does for a request order): a decoration
     *  waits until every undecorated one before it in that sequence within 2 chunks has run. Those that don't overlap still run
     *  side by side, so the result for a view doesn't depend on timing or on the number of workers. */
    fixedOrder = false;
    /** The wanted final chunks (nearest first), each {cx, cz, pri}; isFinal(key) says whether the page has it already. */
    want(targets, isFinal) {
        this.isFinal = isFinal;
        this.targets = targets.filter(t => !isFinal(t.key ??= K(t.cx, t.cz)) && !this.finalised.has(t.key) && !this.lost.has(t.key));
        if (this.fixedOrder) {
            // the sequence's undecorated part: a target leaves the list only once its 3x3 has been decorated, so the order of
            // what's left doesn't change from one call to the next while the view stays put
            const seq = new Map();
            for (const t of this.targets) for (const [dx, dz] of AROUND) {
                const k = K(t.cx + dx, t.cz + dz);
                if (!seq.has(k) && !this.decorated.has(k)) seq.set(k, seq.size);
            }
            this.seq = seq;
        }
    }
    /** fixedOrder: whether the decoration of (x, z) may run now (none before it in the sequence, within 2 chunks, is waiting). */
    inTurn(x, z) {
        const i = this.seq?.get(K(x, z));
        if (i === undefined) return true;
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
            const k = K(x + dx, z + dz), j = this.seq.get(k);
            if (j !== undefined && j < i && !this.decorated.has(k)) return false;
        }
        return true;
    }
    get live() { return this.recs.size; }
    /** Whether the conductor makes this chunk's final chunk (else: a 'gen' job does, the old way). */
    owns(key) { return !this.lost.has(key); }
    /** The next job that can run now, by its target's priority: {type, cx, cz, keys, recs, bio, pri} with its records lent, or
     *  null. worker (of n): the worker that will run it — among the jobs close to the best one in priority, one whose chunk
     *  is that worker's (4x4-chunk regions hashed over the workers) is preferred, so a worker's own caches (structure starts
     *  around, biomes) serve more of its jobs. */
    next(worker = -1, n = 1, force = false) {
        // the chunks the view opens on (main.js: those around the camera and the ring their meshes need): strictly in priority
        // order, before anything else that can run (the window and the home-region preference below let work for targets up
        // to 3 chunks further on in first)
        if (this.nearKeys?.size && !this.inNear) {
            const all = this.targets, near = all.filter(t => this.nearKeys.has(t.key));
            if (near.length) {
                this.inNear = true; this.targets = near;
                try { const j = this.next(-1, 1, force); if (j) return j; }
                finally { this.inNear = false; this.targets = all; }
            }
        }
        const R = this.recs, home = (x, z) => ((Math.imul(x >> 2, 73856093) ^ Math.imul(z >> 2, 19349663)) >>> 0) % n;
        const avail = (x, z) => { const r = R.get(K(x, z)); return r && r.rec; };
        const hood = (x, z) => { for (const [dx, dz] of AROUND) if (!avail(x + dx, z + dz)) return false; return true; };
        // within a window of priority after the first candidate: a decoration or final (what makes chunks final) before any proto
        // chunk; among either kind, one whose chunk is this worker's before the first found
        let first = null, seen = 0, job = null, homeJob = null, proto = null, homeProto = null;
        const protoSeen = new Set(), room = force || this.recs.size < this.maxRecs;
        const consider = (type, x, z, pri) => {
            const c = {type, x, z, pri}, home_ = worker >= 0 && n > 1 && home(x, z) === worker;
            first ??= c; seen++;
            if (type === 'proto') { proto ??= c; if (home_) homeProto ??= c; }
            else { job ??= c; if (home_) homeJob ??= c; }
            return homeJob;   // nothing better can come
        };
        scan: for (const t of this.targets) {
            if (this.finalised.has(t.key) || this.finalPending.has(t.key)) continue;
            if (first && (t.pri > first.pri + (this.inNear ? 0 : 48) || seen > 64)) break;
            let allDone = true;
            for (const [dx, dz] of AROUND) {
                const nx = t.cx + dx, nz = t.cz + dz, nk = K(nx, nz);
                if (this.decorated.has(nk)) continue;
                allDone = false;
                if (hood(nx, nz)) { if ((!this.fixedOrder || this.inTurn(nx, nz)) && consider('deco', nx, nz, t.pri)) break scan; continue; }
                if (room && !homeProto) for (const [ex, ez] of AROUND) {
                    const x = nx + ex, z = nz + ez, k = K(x, z);
                    if (R.has(k) || protoSeen.has(k)) continue;
                    protoSeen.add(k);
                    if (this.protoReady && !this.protoReady(x, z)) continue;   // (the structure starts it reads aren't handed round yet)
                    consider('proto', x, z, t.pri);
                }
            }
            if (allDone && this.allowFinal !== false && hood(t.cx, t.cz) && consider('final', t.cx, t.cz, t.pri)) break;
        }
        let pick = homeJob ?? job ?? homeProto ?? proto;
        // over the record budget with nothing runnable and nothing out: one more proto chunk (never stall)
        if (!pick) return !room && !this.inflight && this.targets.length && !this.inNear ? this.next(worker, n, true) : null;
        this.inflight++;
        const {type, x, z, pri} = pick, key = K(x, z);
        const bio = this.biomesAround(x, z, type === 'proto' ? 1 : 2);
        if (type === 'proto') {
            R.set(key, {cx: x, cz: z, rec: null, proto: true});
            this.stats.proto++;
            return {type, cx: x, cz: z, keys: [key], recs: [], pri, bio};
        }
        if (type === 'deco') { this.decorated.add(key); this.stats.deco++; }
        else { this.finalPending.add(key); this.stats.final++; }
        const keys = AROUND.map(([dx, dz]) => K(x + dx, z + dz)), recs = keys.map(k => { const r = R.get(k), w = r.rec; r.rec = null; return w; });
        return {type, cx: x, cz: z, keys, recs, pri, bio};
    }
    biomesAround(x, z, r) {
        const out = [];
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) { const b = this.bio.get(K(x + dx, z + dz)); if (b) out.push([x + dx, z + dz, b]); }
        return out;
    }
    /** A job handed out by next() that couldn't be sent: as if it hadn't been. */
    unlend(job) {
        this.inflight--;
        if (job.type === 'proto') { this.recs.delete(job.keys[0]); this.stats.proto--; return; }
        job.keys.forEach((k, i) => { const r = this.recs.get(k); if (r) r.rec = job.recs[i]; });
        if (job.type === 'deco') { this.decorated.delete(K(job.cx, job.cz)); this.stats.deco--; }
        else { this.finalPending.delete(K(job.cx, job.cz)); this.stats.final--; }
    }
    /** A job's answer: its records come back (or, failed, are forgotten with everything that depended on them). */
    done(job, d) {
        this.inflight--;
        if (d.bio) for (const [x, z, b] of d.bio) this.bio.set(K(x, z), b);
        if (d.failed || d.lentError || !d.recs || d.recs.length !== job.keys.length) {
            console.error('exact pipeline job failed', job.type, job.cx, job.cz, d.lentError ?? d.error ?? '');
            this.stats.failed++;
            for (const k of job.keys) this.forget(k);
            if (job.type === 'final') this.finalPending.delete(K(job.cx, job.cz));
            return;
        }
        job.keys.forEach((k, i) => { const r = this.recs.get(k); if (r) { r.rec = d.recs[i]; r.proto = false; } });
        if (job.type === 'final') {
            const k = K(job.cx, job.cz);
            this.finalPending.delete(k); this.finalised.add(k);
            // records nobody reads again: final, with all 8 neighbours final
            for (const [dx, dz] of AROUND) { const x = job.cx + dx, z = job.cz + dz; if (this.closed(x, z)) { this.recs.delete(K(x, z)); this.stats.dropped++; } }
        }
    }
    closed(x, z) {
        const fin = k => this.finalised.has(k) || this.isFinal?.(k);
        if (!this.recs.get(K(x, z))?.rec || !fin(K(x, z))) return false;
        for (const [dx, dz] of AROUND) if (!fin(K(x + dx, z + dz))) return false;
        return true;
    }
    /** A record that is gone (failed job, dropped far away): its chunk and the chunks its decorations wrote into can't be finished here. */
    forget(k) {
        this.recs.delete(k);
        const [x, z] = k.split(',').map(Number);
        for (const [dx, dz] of AROUND) {
            const nk = K(x + dx, z + dz);
            // a chunk that already received writes from a decoration whose record set included k is now inconsistent
            if (!this.finalised.has(nk) && !this.isFinal?.(nk)) {
                let touched = false;
                for (const [ex, ez] of AROUND) if (this.decorated.has(K(x + dx + ex, z + dz + ez))) { touched = true; break; }
                if (touched) this.lost.add(nk);
            }
        }
        if (!this.finalised.has(k) && !this.isFinal?.(k)) this.lost.add(k);
    }
    /** Drop the records no wanted chunk needs any more: one is needed while a target not yet finished lies within 2 chunks
     *  of it (that target's final job lends its 3x3, and the decorations of that 3x3 lend theirs). For a view whose edge isn't
     *  the render radius (main.js: the x-ray map's circle), the records along the outside of the edge would otherwise stay
     *  until the record budget stalls everything. A dropped record that had received writes makes its chunk `lost`, as in trim. */
    trimUnneeded() {
        const open = new Set();
        for (const t of this.targets) if (!this.finalised.has(t.key)) open.add(t.key);
        for (const [k, v] of this.recs) {
            if (!v.rec) continue;   // (lent or being made)
            const [x, z] = k.split(',').map(Number);
            let needed = false;
            for (let dx = -2; dx <= 2 && !needed; dx++) for (let dz = -2; dz <= 2; dz++) if (open.has(K(x + dx, z + dz))) { needed = true; break; }
            if (!needed) { this.forget(k); this.stats.dropped++; }
        }
    }
    /** Drop records farther than r chunks from (cx, cz) (not lent ones: they come back first), and what was kept about far chunks. */
    trim(cx, cz, r) {
        const far = (k, m) => { const [x, z] = k.split(',').map(Number); return Math.max(Math.abs(x - cx), Math.abs(z - cz)) > m; };
        for (const [k, v] of this.recs) if (v.rec && far(k, r)) { this.forget(k); this.stats.dropped++; }
        for (const k of this.decorated) if (far(k, r + 2)) this.decorated.delete(k);
        for (const k of this.finalised) if (far(k, r + 4)) this.finalised.delete(k);
        for (const k of this.bio.keys()) if (far(k, r + 4)) this.bio.delete(k);
        for (const k of this.lost) if (far(k, r + 4)) this.lost.delete(k);
    }
}
