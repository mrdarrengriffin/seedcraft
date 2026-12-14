// src/lib/progress.ts — the behaviour of the progress bar (src/components/Progress.astro): one game-style bar (a boss bar)
// for a whole job, which fills from 0 to 100% and never starts over. The bar is split into one coloured chunk per step of the
// job, each as wide as that step's usual share of the time; the current step's name (with its counts) sits above the bar,
// the steps' names under it. A one-step job is one chunk the full width with no names row, and its percentage in the title
// when it's known; a job that can't know its length has a chunk of colour sliding across.
//
// A step's chunk fills from its real counts when the tool has them (strongholds placed, chunks built, bytes read). A step
// without counts fills at its usual pace (`ms`) towards, but never to, its end, and jumps to full when the next step starts;
// with no usual pace (ms 0) a chunk slides inside it instead. Fills only go up and snap to 2 px, like the game's pixels;
// a finished chunk is exactly 100%.

/** The boss bar's colours. */
export type Colour = 'pink' | 'blue' | 'red' | 'green' | 'yellow' | 'purple' | 'white';

export interface Step {
    /** Its name, under the bar and as the title while it runs ("Placing strongholds"). */
    name: string;
    /** A shorter name for the row under the bar when the full one doesn't fit its chunk (a phone). */
    short?: string;
    colour: Colour;
    /** Its usual time in ms, measured on a desktop: sets its chunk's share of the bar, and paces the fill while it has no
     *  counts. 0 (or left out): it can't know its length, so a chunk slides inside it until it ends. */
    ms?: number;
}

export interface ProgressBar {
    /** The component's root (.progress). */
    el: HTMLElement;
    /** The text line (idle messages; while working, an optional note under the bar). */
    text: HTMLElement;
    /** The component's own steps (its `steps` prop), for the page's script. */
    readonly own: Step[];
    /** Starts a job at 0: these steps (or the component's own `steps`). One step: no names row. */
    start(steps?: Step[]): void;
    /** The job is on this step (its index, or its name: a job started without some steps, such as data already cached,
     *  ignores the others). Earlier steps are finished. The title is the step's name unless given (a step keeps the last one
     *  given); with done and total (total > 0) the chunk fills to done / total. A step never goes back: an earlier one is
     *  ignored. */
    at(step: number | string, title?: string, done?: number, total?: number): void;
    /** This step is a game-data load (demo/jar.js's messages): it fills when the message names its bytes ("1.2 / 4.8 MB"). */
    loading(step: number | string, message: string): void;
    /** A one-step job that can't know its length (a single request): a chunk slides across under the title. */
    busy(title: string): void;
    /** A small line under the bar while working (speed, time to go); '' for none. */
    note(text: string): void;
    /** Not working (finished, waiting, or failed with warn): the bar goes and the text shows. */
    idle(text: string, warn?: boolean): void;
    /** Whether a job is running. */
    readonly working: boolean;
}

/** Counts a loader message carries: "… 1.2 / 4.8 MB" or "… 120 / 480 KB" → [done, total, unit]. */
export function countsIn(text: string): [number, number, string] | null {
    const m = /(\d[\d,]*(?:\.\d+)?)\s*\/\s*(\d[\d,]*(?:\.\d+)?)\s*(MB|KB|kB|bytes)\b/.exec(text);
    if (!m) return null;
    const a = Number(m[1].replace(/,/g, '')), b = Number(m[2].replace(/,/g, ''));
    return b > 0 && a >= 0 ? [Math.min(a, b), b, m[3]] : null;
}

/** Each step's share of the bar (sums to 1): its usual time, with steps that can't know theirs given an even share. */
export function sharesOf(steps: Step[]): number[] {
    if (steps.length === 1) return [1];
    const known = steps.filter(s => s.ms && s.ms > 0), sum = known.reduce((a, s) => a + s.ms!, 0);
    // a step without a usual time gets the average of the others (or an even split if none has one)
    const avg = known.length ? sum / known.length : 1;
    const w = steps.map(s => (s.ms && s.ms > 0 ? s.ms : avg));
    const total = w.reduce((a, b) => a + b, 0);
    return w.map(x => x / total);
}

/** How far a step without counts has got after t ms, at its usual pace ms: most of the way by then, never all of it. */
export const paced = (t: number, ms: number) => 0.95 * (1 - Math.exp(-2 * t / ms));

const fmt = (n: number) => n.toLocaleString('en-GB');

/** The controller for a progress bar already in the page (Progress.astro's root, or createProgress()'s). */
export function progressBar(root: HTMLElement): ProgressBar {
    const job = root.querySelector<HTMLElement>('.pg-job')!, title = job.querySelector<HTMLElement>('.pg-title')!;
    const bar = job.querySelector<HTMLElement>('.pg-bar')!, names = job.querySelector<HTMLOListElement>('.pg-steps')!;
    const live = job.querySelector<HTMLElement>('.pg-live')!, text = root.querySelector<HTMLElement>('.progress-text')!;
    const own: Step[] = JSON.parse(root.dataset.steps || '[]');
    let steps: Step[] = [], fills: number[] = [], cur = -1, since = 0, counted = false, timer = 0, ro: ResizeObserver | null = null;
    let base = '';   // the current step's title (its name, or the last one the page gave it)

    const say = (t: string, warn: boolean) => { if (text.textContent !== t) text.textContent = t; text.classList.toggle('warn', warn); };
    const segs = () => [...bar.children] as HTMLElement[];

    // the chunks' fills, snapped to 2 px of each chunk's width (a finished one exactly 100%, so it never spills)
    function paint() {
        segs().forEach((seg, i) => {
            const f = fills[i] ?? 0, fill = seg.firstElementChild as HTMLElement;
            const slide = i === cur && !counted && !(steps[i].ms! > 0) && f < 1;   // its width and place are the CSS's
            const w = slide ? '' : f >= 1 ? '100%' : `${Math.floor(f * seg.clientWidth / 2) * 2}px`;
            if (fill.style.width !== w) fill.style.width = w;
            seg.classList.toggle('slide', slide);
        });
        [...names.children].forEach((li, i) => {
            li.classList.toggle('done', i < cur || (fills[i] ?? 0) >= 1);
            li.classList.toggle('now', i === cur && (fills[i] ?? 0) < 1);
        });
        const unknown = segs()[cur]?.classList.contains('slide');
        if (unknown) for (const a of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax']) bar.removeAttribute(a);
        else {
            const shares = sharesOf(steps), pct = Math.floor(100 * fills.reduce((a, f, i) => a + f * shares[i], 0));
            bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.setAttribute('aria-valuenow', String(pct));
        }
    }
    // names that don't fit their chunk (a word wider than it): the short name; if even that doesn't fit (a chunk of a few px
    // on a phone), none: the title names the step while it runs, and words never break letter by letter
    function fitNames() {
        [...names.children].forEach((li, i) => {
            const el = li as HTMLElement, s = steps[i], over = () => el.scrollWidth > el.clientWidth + 0.5;
            el.textContent = s.name;
            if (over() && s.short) el.textContent = s.short;
            if (over()) el.textContent = '';
        });
    }
    function tick() {
        const s = steps[cur];
        if (!s || counted || !(s.ms! > 0)) return;
        fills[cur] = Math.max(fills[cur], paced(performance.now() - since, s.ms!));
        paint();
    }
    function stopTimer() { if (timer) { clearInterval(timer); timer = 0; } }
    function valueText(t: string) {
        bar.setAttribute('aria-valuetext', steps.length > 1 ? `${t} (step ${cur + 1} of ${steps.length})` : t);
    }

    const p: ProgressBar = {
        el: root, text, own,
        start(list) {
            steps = list?.length ? list : own.length ? own : [{name: '', colour: 'green'}];
            const shares = sharesOf(steps);
            bar.replaceChildren(...steps.map((s, i) => {
                const seg = document.createElement('span');
                seg.className = `pg-seg pg-${s.colour}`; seg.style.flex = String(shares[i]);
                seg.append(document.createElement('i'));
                return seg;
            }));
            names.replaceChildren(...(steps.length > 1 ? steps.map((s, i) => {
                const li = document.createElement('li');
                li.className = `pg-${s.colour}`; li.style.flex = String(shares[i]); li.textContent = s.name;
                return li;
            }) : []));
            names.hidden = steps.length < 2;
            fills = steps.map(() => 0); cur = -1; counted = false;
            job.hidden = false; root.classList.add('working'); say('', false); live.textContent = '';
            if (!ro && 'ResizeObserver' in window) { ro = new ResizeObserver(() => { if (cur >= 0) { paint(); fitNames(); } }); ro.observe(bar); }
            p.at(0);
            fitNames();
        },
        at(step, t, done, total) {
            if (!steps.length || job.hidden) p.start();
            const i = typeof step === 'number' ? step : steps.findIndex(s => s.name === step);
            if (i < 0 || i < cur || i >= steps.length) return;
            if (i > cur) {
                for (let k = Math.max(0, cur); k < i; k++) fills[k] = 1;
                cur = i; since = performance.now(); counted = false; base = steps[i].name;
                live.textContent = steps[i].name;
                stopTimer();
                if (steps[i].ms! > 0) timer = window.setInterval(tick, 100);
            }
            if (t !== undefined) base = t;
            let head = base;
            if (total !== undefined && done !== undefined && total > 0 && Number.isFinite(done)) {
                counted = true; stopTimer();
                fills[i] = Math.max(fills[i], Math.min(1, Math.max(0, done / total)));
            }
            if (steps.length === 1 && counted) head += ` · ${Math.floor(100 * fills[i])}%`;
            if (title.textContent !== head) title.textContent = head;
            valueText(head);
            paint();
        },
        loading(step, message) {
            if (!steps.length || job.hidden) p.start();
            const i = typeof step === 'number' ? step : steps.findIndex(s => s.name === step);
            // several steps: "Reading game data 1.2 of 4.8 MB"; one step: its title and the percentage
            const c = countsIn(message), name = steps[i]?.name ?? '';
            if (c) p.at(i, steps.length > 1 ? `${name} ${fmt(c[0])} of ${fmt(c[1])} ${c[2]}` : undefined, c[0], c[1]);
            else p.at(i);
        },
        busy(t) { p.start([{name: t, colour: 'green'}]); },
        note(t) { say(t, false); },
        idle(t, warn = false) {
            stopTimer();
            job.hidden = true; root.classList.remove('working'); cur = -1; steps = [];
            for (const a of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax', 'aria-valuetext']) bar.removeAttribute(a);
            say(t, warn);
        },
        get working() { return !job.hidden; },
    };
    // a component drawn already working (`busy`): its first step is running
    if (!job.hidden) { const t = title.textContent; p.start(); if (t) p.at(0, t); }
    return p;
}

/** The markup of a progress bar (the same as Progress.astro's), for pages that draw their own. */
export function createProgress({label = 'Progress', text = '', cls = 'note', steps = [] as Step[]} = {}): ProgressBar {
    const root = document.createElement('div');
    root.className = 'progress';
    if (steps.length) root.dataset.steps = JSON.stringify(steps);
    root.innerHTML = `<div class="pg-job" hidden><p class="pg-title" aria-hidden="true"></p><div class="pg-bar" role="progressbar"></div>`
        + `<ol class="pg-steps" aria-hidden="true" hidden></ol><span class="pg-live sr-only" aria-live="polite"></span></div>`
        + `<p class="progress-text" aria-live="polite"></p>`;
    root.querySelector('.pg-bar')!.setAttribute('aria-label', label);
    const t = root.querySelector<HTMLElement>('.progress-text')!;
    if (cls) t.classList.add(...cls.split(' ').filter(Boolean));
    t.textContent = text;
    return progressBar(root);
}
