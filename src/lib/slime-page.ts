// src/lib/slime-page.ts — the slime chunks page (src/pages/slime-chunks/index.astro): a canvas map of chunks with pan and zoom
// (mouse, touch, keyboard), chunk coordinates on hover or tap, the densest spots for a farm, and a seed search in a worker.
// The slime test is demo/slime.js (the game's own sum), loaded at run time from /demo/. State in the hash: #seed=…&x=…&z=…&r=…
import {loadParseSeed} from './engine';
import {track, bucket} from './track';
import {progressBar} from './progress';

type SlimeMod = {slimeChecker(seed: string): (cx: number, cz: number) => boolean};
const loadSlime = (): Promise<SlimeMod> => import(/* @vite-ignore */ '/demo/slime.js');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const fmt = (n: number) => Math.round(n).toLocaleString('en-GB');
const COL = {slime: '#6fcf5a', slimeEdge: '#3f8f33', grid: 'rgba(255,255,255,0.07)', axis: 'rgba(255,255,255,0.35)', centre: '#ffd75e', ring: '#9ec5ff', spot: '#ff8f85',
    bg: '#0b0d11', out: 'rgba(0,0,0,0.35)', text: 'rgba(240,246,252,0.9)'};
const MIN_PX = 1.5, MAX_PX = 64;   // chunk size on screen (CSS px)

interface Spot { cx: number; cz: number; n: number }

export async function startSlimePage() {
    const form = $<HTMLFormElement>('slimeForm'), seedIn = form.elements.namedItem('seed') as HTMLInputElement;
    const xIn = form.elements.namedItem('x') as HTMLInputElement, zIn = form.elements.namedItem('z') as HTMLInputElement, rIn = form.elements.namedItem('r') as HTMLSelectElement;
    const status = $('slimeStatus'), canvas = $<HTMLCanvasElement>('slimeMap'), hover = $('hover'), ctx = canvas.getContext('2d')!;
    const [{slimeChecker}, parseSeed] = await Promise.all([loadSlime(), loadParseSeed()]);

    // ---- state
    const h = new URLSearchParams(location.hash.slice(1));
    seedIn.value = h.get('seed') ?? '';
    xIn.value = h.get('x') ?? '0'; zIn.value = h.get('z') ?? '0';
    if ([...rIn.options].some(o => o.value === h.get('r'))) rIn.value = h.get('r')!;
    let seed: string | null = null, isSlime: ((cx: number, cz: number) => boolean) | null = null;
    let cx0 = 0, cz0 = 0, radius = 512;              // the centre and radius asked for (blocks)
    const view = {x: 0, z: 0, px: 12};                 // the map's centre (blocks) and chunk size on screen (CSS px)
    let spots: Spot[] = [], picked: [number, number] | null = null;
    const memo = new Map<number, boolean>();           // chunk → slime, for this seed (cleared when big)
    const slimeAt = (cx: number, cz: number) => {
        const k = cx * 4194304 + cz;   // |c| < 2^21 within the world border
        let v = memo.get(k);
        if (v === undefined) { v = isSlime!(cx, cz); if (memo.size > 2e6) memo.clear(); memo.set(k, v); }
        return v;
    };
    const save = () => {
        const p = new URLSearchParams();
        if (seedIn.value.trim()) p.set('seed', seedIn.value.trim());
        if (Number(xIn.value)) p.set('x', String(Math.round(Number(xIn.value))));
        if (Number(zIn.value)) p.set('z', String(Math.round(Number(zIn.value))));
        if (rIn.value !== '512') p.set('r', rIn.value);
        history.replaceState(null, '', p.size ? '#' + p : location.pathname + location.search);
    };
    form.addEventListener('input', save);

    // ---- drawing
    let W = 0, H = 0, dpr = 1, queued = false;
    const resize = () => {
        dpr = devicePixelRatio || 1; W = canvas.clientWidth; H = canvas.clientHeight;
        canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); draw();
    };
    const toScreen = (bx: number, bz: number): [number, number] => [W / 2 + (bx - view.x) * view.px / 16, H / 2 + (bz - view.z) * view.px / 16];
    const toBlock = (sx: number, sy: number): [number, number] => [view.x + (sx - W / 2) * 16 / view.px, view.z + (sy - H / 2) * 16 / view.px];
    const niceStep = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
    function draw() {
        queued = false;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);
        if (!isSlime) { ctx.fillStyle = COL.text; ctx.font = '13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('Type a seed to see its slime chunks', W / 2, H / 2); return; }
        const [bx0, bz0] = toBlock(0, 0), [bx1, bz1] = toBlock(W, H);
        const c0 = Math.floor(bx0 / 16), c1 = Math.floor(bx1 / 16), r0 = Math.floor(bz0 / 16), r1 = Math.floor(bz1 / 16), s = view.px;
        // slime chunks (a small gap between neighbours once they're big enough to see one)
        const gap = s >= 6 ? 1 : 0;
        ctx.fillStyle = COL.slime;
        for (let cz = r0; cz <= r1; cz++) for (let cx = c0; cx <= c1; cx++) {
            if (!slimeAt(cx, cz)) continue;
            const [x, y] = toScreen(cx * 16, cz * 16);
            ctx.fillRect(x + gap / 2, y + gap / 2, s - gap, s - gap);
        }
        // chunk grid when zoomed in, else a block grid of 1-2-5 steps
        ctx.lineWidth = 1;
        const step = s >= 6 ? 16 : niceStep(80 * 16 / s / 16) * 16;
        ctx.strokeStyle = COL.grid; ctx.beginPath();
        for (let bx = Math.ceil(bx0 / step) * step; bx <= bx1; bx += step) { const [x] = toScreen(bx, 0); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, H); }
        for (let bz = Math.ceil(bz0 / step) * step; bz <= bz1; bz += step) { const [, y] = toScreen(0, bz); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(W, Math.round(y) + 0.5); }
        ctx.stroke();
        // the 0 axes
        ctx.strokeStyle = COL.axis; ctx.beginPath();
        const [ax, ay] = toScreen(0, 0);
        if (ax >= 0 && ax <= W) { ctx.moveTo(Math.round(ax) + 0.5, 0); ctx.lineTo(Math.round(ax) + 0.5, H); }
        if (ay >= 0 && ay <= H) { ctx.moveTo(0, Math.round(ay) + 0.5); ctx.lineTo(W, Math.round(ay) + 0.5); }
        ctx.stroke();
        // the radius asked for: dim outside it, and its circle
        const [ox, oy] = toScreen(cx0, cz0), rp = radius * s / 16;
        ctx.save(); ctx.fillStyle = COL.out; ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(ox, oy, rp, 0, Math.PI * 2, true); ctx.fill('evenodd'); ctx.restore();
        ctx.strokeStyle = COL.ring; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(ox, oy, rp, 0, Math.PI * 2); ctx.stroke();
        // cluster spots: the 128-block circle
        ctx.setLineDash([6, 4]); ctx.strokeStyle = COL.spot; ctx.lineWidth = 2;
        spots.forEach((p, i) => {
            const [sx, sy] = toScreen(p.cx * 16 + 8, p.cz * 16 + 8);
            ctx.beginPath(); ctx.arc(sx, sy, 128 * s / 16, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = COL.spot; ctx.beginPath(); ctx.arc(sx, sy, 3, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = COL.text; ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillText(String(i + 1), sx + 5, sy - 5);
        });
        ctx.setLineDash([]);
        // the centre
        ctx.fillStyle = COL.centre; ctx.strokeStyle = COL.bg; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(ox, oy, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        // the picked chunk
        if (picked) { const [x, y] = toScreen(picked[0] * 16, picked[1] * 16); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, s - 2, s - 2); }
        // scale bar: a round number of blocks, about 100 px
        const blocks = niceStep(100 * 16 / s), len = blocks * s / 16, sx = 12, sy = H - 14;
        ctx.fillStyle = 'rgba(11,13,17,0.75)'; ctx.fillRect(sx - 6, sy - 20, len + 12 + 90, 28);
        ctx.strokeStyle = COL.text; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sx, sy - 5); ctx.lineTo(sx, sy); ctx.lineTo(sx + len, sy); ctx.lineTo(sx + len, sy - 5); ctx.stroke();
        ctx.fillStyle = COL.text; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
        ctx.fillText(`${fmt(blocks)} blocks${blocks >= 32 ? ` (${fmt(blocks / 16)} chunks)` : ''}`, sx + len + 8, sy - 1);
    }
    const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
    new ResizeObserver(resize).observe(canvas);

    // ---- hover / tap: the chunk under the pointer
    const describe = (sx: number, sy: number) => {
        if (!isSlime) return;
        const [bx, bz] = toBlock(sx, sy), cx = Math.floor(bx / 16), cz = Math.floor(bz / 16);
        hover.textContent = `Chunk ${cx}, ${cz} · blocks X ${cx * 16} to ${cx * 16 + 15}, Z ${cz * 16} to ${cz * 16 + 15} · ${slimeAt(cx, cz) ? 'slime chunk' : 'not a slime chunk'}`;
        return [cx, cz] as [number, number];
    };

    // ---- pan and zoom: pointer events (mouse, pen, touch; two fingers pinch), wheel, keys, buttons
    const zoomAt = (f: number, sx = W / 2, sy = H / 2) => {
        const before = toBlock(sx, sy);
        view.px = Math.max(MIN_PX, Math.min(MAX_PX, view.px * f));
        const after = toBlock(sx, sy);
        view.x += before[0] - after[0]; view.z += before[1] - after[1];
        redraw();
    };
    const pts = new Map<number, {x: number; y: number}>();
    let pinch = 0, moved = 0;
    const local = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top}; };
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e)); moved = 0; if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); } });
    canvas.addEventListener('pointermove', e => {
        const p = local(e), was = pts.get(e.pointerId);
        if (!was) { if (e.pointerType === 'mouse') describe(p.x, p.y); return; }
        if (pts.size === 1) {
            view.x -= (p.x - was.x) * 16 / view.px; view.z -= (p.y - was.y) * 16 / view.px; moved += Math.abs(p.x - was.x) + Math.abs(p.y - was.y);
            pts.set(e.pointerId, p); redraw();
        } else if (pts.size === 2) {
            pts.set(e.pointerId, p);
            const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
            if (pinch > 0) zoomAt(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2);
            pinch = d; moved += 10;
        }
    });
    const up = (e: PointerEvent) => {
        if (pts.has(e.pointerId) && pts.size === 1 && moved < 6) { const p = local(e); picked = describe(p.x, p.y) ?? null; redraw(); }
        pts.delete(e.pointerId); if (pts.size < 2) pinch = 0;
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch = 0; });
    canvas.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pts.size) hover.textContent = picked ? hover.textContent : ''; });
    canvas.addEventListener('wheel', e => { e.preventDefault(); const r = canvas.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top); }, {passive: false});
    canvas.addEventListener('keydown', e => {
        const step = 48 * 16 / view.px, k = e.key;
        if (k === 'ArrowLeft') view.x -= step; else if (k === 'ArrowRight') view.x += step; else if (k === 'ArrowUp') view.z -= step; else if (k === 'ArrowDown') view.z += step;
        else if (k === '+' || k === '=') zoomAt(1.25); else if (k === '-' || k === '_') zoomAt(0.8); else return;
        e.preventDefault(); redraw();
    });
    $('zoomIn').addEventListener('click', () => zoomAt(1.5));
    $('zoomOut').addEventListener('click', () => zoomAt(1 / 1.5));
    $('recentre').addEventListener('click', () => { view.x = cx0; view.z = cz0; fit(); redraw(); });
    const fit = () => { view.px = Math.max(MIN_PX, Math.min(MAX_PX, Math.min(W, H) * 0.92 / (2 * radius / 16))); };

    // ---- show a seed
    function apply() {
        const t = seedIn.value.trim();
        if (!t) { status.textContent = 'Type a seed (the number or text from your world\'s settings, or /seed in the game).'; isSlime = null; redraw(); return false; }
        const ps = parseSeed(t);
        cx0 = Math.round(Number(xIn.value) || 0); cz0 = Math.round(Number(zIn.value) || 0); radius = Number(rIn.value) || 512;
        if (ps.seed !== seed) { seed = ps.seed; isSlime = slimeChecker(seed); memo.clear(); }
        spots = []; picked = null; $('clusters').hidden = true; hover.textContent = '';
        view.x = cx0; view.z = cz0; fit();
        // slime chunks whose centre is inside the radius
        let n = 0, all = 0;
        const rc = Math.ceil(radius / 16) + 1;
        for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
            const cx = Math.floor(cx0 / 16) + dx, cz = Math.floor(cz0 / 16) + dz;
            if ((cx * 16 + 8 - cx0) ** 2 + (cz * 16 + 8 - cz0) ** 2 > radius * radius) continue;
            all++; if (slimeAt(cx, cz)) n++;
        }
        track('Slime map', {radius: String(radius)});
        status.textContent = `Seed ${seed}${ps.text ? ` (from the text “${t}”)` : ''}: ${fmt(n)} slime chunks of ${fmt(all)} within ${fmt(radius)} blocks of X ${fmt(cx0)}, Z ${fmt(cz0)}.`;
        redraw();
        return true;
    }
    form.addEventListener('submit', e => { e.preventDefault(); save(); apply(); });
    $('randomSeed').addEventListener('click', () => { seedIn.value = parseSeed('').seed; save(); apply(); });

    // ---- clusters: for each chunk centre within the radius, the slime chunks whose centre is within 128 blocks of it
    $('findClusters').addEventListener('click', () => {
        if (!seed && !apply()) return;
        const t0 = performance.now(), R = Math.ceil(radius / 16) + 9, gx = Math.floor(cx0 / 16) - R, gz = Math.floor(cz0 / 16) - R, N = 2 * R + 1;
        // row prefix sums over a (2R+1)² block of chunks
        const pre = new Int32Array(N * (N + 1));
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) pre[j * (N + 1) + i + 1] = pre[j * (N + 1) + i] + (slimeAt(gx + i, gz + j) ? 1 : 0);
        const span: number[] = [];   // the disc: chunk offsets with their centres within 128 blocks (8 chunks) of the spot's chunk centre
        for (let d = -8; d <= 8; d++) span.push(Math.floor(Math.sqrt(64 - d * d)));
        const all: Spot[] = [];
        for (let j = 9; j < N - 9; j++) for (let i = 9; i < N - 9; i++) {
            const cx = gx + i, cz = gz + j;
            if ((cx * 16 + 8 - cx0) ** 2 + (cz * 16 + 8 - cz0) ** 2 > radius * radius) continue;
            let n = 0;
            for (let d = -8; d <= 8; d++) { const row = (j + d) * (N + 1), w = span[d + 8]; n += pre[row + i + w + 1] - pre[row + i - w]; }
            all.push({cx, cz, n});
        }
        all.sort((a, b) => b.n - a.n || Math.hypot(a.cx * 16 - cx0, a.cz * 16 - cz0) - Math.hypot(b.cx * 16 - cx0, b.cz * 16 - cz0));
        spots = [];
        for (const p of all) { if (spots.every(q => Math.hypot(q.cx - p.cx, q.cz - p.cz) >= 8)) spots.push(p); if (spots.length >= 10) break; }
        const list = $('clusterList');
        list.innerHTML = spots.map((p, i) => `<li class="s-item"><span class="n">${i + 1}. ${p.n} chunks</span><span class="xyz">X ${p.cx * 16 + 8}, Z ${p.cz * 16 + 8}</span>
            <span class="muted">chunk ${p.cx}, ${p.cz}</span><span class="acts"><button class="btn" type="button" data-go="${i}">Show</button>
            <button class="btn" type="button" data-tp="/tp @s ${p.cx * 16 + 8} ~ ${p.cz * 16 + 8}">Copy /tp</button></span></li>`).join('');
        list.querySelectorAll<HTMLButtonElement>('[data-go]').forEach(b => b.addEventListener('click', () => { const p = spots[Number(b.dataset.go)]; view.x = p.cx * 16 + 8; view.z = p.cz * 16 + 8; view.px = Math.max(view.px, Math.min(W, H) / 22); redraw(); canvas.focus(); }));
        list.querySelectorAll<HTMLButtonElement>('[data-tp]').forEach(b => b.addEventListener('click', () => copy(b.dataset.tp!, b)));
        $('clusters').hidden = false;
        track('Slime farm spots', {best: bucket(spots[0]?.n ?? 0, [10, 20, 30, 40])});
        status.textContent = `Checked ${fmt(all.length)} spots in ${Math.round(performance.now() - t0)} ms.`;
        redraw();
    });

    // ---- seed search (a worker; src/lib/slime-seeds.worker.ts)
    const sForm = $<HTMLFormElement>('seedForm'), go = $<HTMLButtonElement>('seedGo'), stop = $<HTMLButtonElement>('seedStop'), rate = progressBar($('seedRate')), seedList = $('seedList');
    let worker: Worker | null = null, found = 0;
    const halt = (ended = 'replaced') => {
        if (worker) track('Slime seed search', {found: bucket(found, [1, 5, 20, 100]), ended});
        worker?.terminate(); worker = null; go.disabled = false; stop.disabled = true;
        if (rate.working) rate.idle(rate.text.textContent ?? '');
    };
    sForm.addEventListener('submit', e => {
        e.preventDefault(); halt();
        const size = Number((sForm.elements.namedItem('size') as HTMLSelectElement).value), min = Math.max(1, Math.min(size * size, Number((sForm.elements.namedItem('min') as HTMLInputElement).value) || 1));
        let start: string;
        try { start = BigInt(((sForm.elements.namedItem('start') as HTMLInputElement).value || '0').trim()).toString(); } catch { rate.idle('The start must be a whole number.', true); return; }
        seedList.innerHTML = ''; go.disabled = true; stop.disabled = false; rate.busy('Starting…');
        worker = new Worker(new URL('./slime-seeds.worker.ts', import.meta.url), {type: 'module'});
        found = 0;
        worker.onmessage = ({data: d}) => {
            if (d.found) for (const [s, n] of d.found as [string, number][]) {
                if (++found > 200) { found = 200; halt('limit'); rate.idle(rate.text.textContent + ' Stopped after 200 seeds.'); return; }
                const li = document.createElement('li'); li.className = 's-item';
                li.innerHTML = `<span class="n">${n} of ${size * size}</span><span class="xyz">${s}</span><span class="acts"><button class="btn" type="button">Show on the map</button></span>`;
                li.querySelector('button')!.addEventListener('click', () => { seedIn.value = s; xIn.value = '0'; zIn.value = '0'; save(); apply(); view.px = Math.min(W, H) / 14; redraw(); canvas.scrollIntoView({block: 'center'}); });
                seedList.append(li);
            }
            // no end to count towards (it runs until stopped or 200 seeds): an "in progress" bar with the counts beside it
            if (d.rate) rate.busy(`${fmt(d.rate)} seeds a second · ${fmt(d.done)} checked · ${found} found · now at ${d.at}`);
        };
        worker.postMessage({start, size, min});
    });
    stop.addEventListener('click', () => halt('stopped'));
    addEventListener('pagehide', () => { if (worker) track('Slime seed search', {found: bucket(found, [1, 5, 20, 100]), ended: 'left'}); });

    const copy = async (text: string, b: HTMLButtonElement) => {
        try { await navigator.clipboard.writeText(text); } catch { /* clipboard blocked */ }
        const was = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = was; }, 1400);
    };

    resize();
    if (seedIn.value.trim()) apply(); else { status.textContent = 'Type a seed and press "Show slime chunks".'; redraw(); }
}
