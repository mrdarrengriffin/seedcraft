// src/lib/progress.ts — the behaviour of the progress line (src/components/Progress.astro): a status text with a bar beside
// it while a tool works. Determinate when the work reports real counts (done of total), an "in progress" bar when it can't
// know its total, and no bar when it's idle. The bar is role="progressbar": aria-valuenow / aria-valuemax while it counts,
// no value while it can't.

export interface ProgressBar {
    /** The line's root (.progress). */
    el: HTMLElement;
    /** The status text element. */
    text: HTMLElement;
    /** Working. With done and total (total > 0) the bar fills to done / total; without, an "in progress" bar. */
    busy(text: string, done?: number, total?: number): void;
    /** Working, on a game-data loader's message (demo/jar.js): it fills when the message names its bytes ("1.2 / 4.8 MB",
     *  "120 / 480 KB"); otherwise an "in progress" bar. */
    loading(text: string): void;
    /** Not working (finished, waiting for input, or failed with warn): the bar goes, the text stays. */
    idle(text: string, warn?: boolean): void;
    /** Whether the bar shows. */
    readonly working: boolean;
}

/** Counts a loader message carries: "… 1.2 / 4.8 MB" or "… 120 / 480 KB" → [done, total]. */
export function countsIn(text: string): [number, number] | null {
    const m = /(\d[\d,]*(?:\.\d+)?)\s*\/\s*(\d[\d,]*(?:\.\d+)?)\s*(?:MB|KB|kB|bytes)\b/.exec(text);
    if (!m) return null;
    const a = Number(m[1].replace(/,/g, '')), b = Number(m[2].replace(/,/g, ''));
    return b > 0 && a >= 0 ? [Math.min(a, b), b] : null;
}

/** The controller for a progress line already in the page (Progress.astro's root, or createProgress()'s). */
export function progressBar(root: HTMLElement): ProgressBar {
    const bar = root.querySelector<HTMLElement>('.progress-bar')!, fill = bar.querySelector<HTMLElement>('.progress-fill')!;
    const text = root.querySelector<HTMLElement>('.progress-text')!;
    const say = (t: string, warn: boolean) => { if (text.textContent !== t) text.textContent = t; text.classList.toggle('warn', warn); };
    const p: ProgressBar = {
        el: root, text,
        busy(t, done, total) {
            say(t, false);
            bar.hidden = false; root.classList.add('working');
            if (total !== undefined && done !== undefined && total > 0 && Number.isFinite(done)) {
                const pct = Math.max(0, Math.min(100, 100 * done / total));
                bar.classList.remove('indeterminate');
                fill.style.width = pct + '%';
                bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
                bar.setAttribute('aria-valuenow', String(Math.floor(pct)));
            } else {
                bar.classList.add('indeterminate');
                fill.style.width = '';
                for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow']) bar.removeAttribute(a);
            }
        },
        loading(t) { const c = countsIn(t); if (c) p.busy(t, c[0], c[1]); else p.busy(t); },
        idle(t, warn = false) {
            say(t, warn);
            bar.hidden = true; root.classList.remove('working');
            bar.classList.remove('indeterminate'); fill.style.width = '';
            for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow']) bar.removeAttribute(a);
        },
        get working() { return !bar.hidden; },
    };
    return p;
}

/** A new progress line, for pages that draw their own markup: the same as <Progress>. cls: the text's class ('note'). */
export function createProgress({label = 'Progress', text = '', cls = 'note', tag = 'p'}: {label?: string; text?: string; cls?: string; tag?: 'p' | 'span'} = {}): ProgressBar {
    const root = document.createElement(tag === 'p' ? 'div' : 'span');
    root.className = 'progress';
    const bar = document.createElement('span');
    bar.className = 'progress-bar'; bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', label); bar.hidden = true;
    const fill = document.createElement('span'); fill.className = 'progress-fill'; bar.append(fill);
    const t = document.createElement(tag); t.className = 'progress-text' + (cls ? ' ' + cls : ''); t.setAttribute('aria-live', 'polite'); t.textContent = text;
    root.append(bar, t);
    return progressBar(root);
}
