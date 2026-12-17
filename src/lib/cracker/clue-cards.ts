// src/lib/cracker/clue-cards.ts — the seed cracker's underground clues as step cards (src/lib/steps.ts): a dungeon (its
// spawner, the room's size and a floor grid to mark mossy, cobblestone or a hole) or a patch of the bedrock floor (a Y, a
// corner and a grid to mark bedrock or not). Each card is headed by a plain sentence and says what it's worth in bits.
// The page owns the list; this draws it and calls onChange after every edit.
import {stepCard, drawSteps} from '../steps';
import {BEDROCK_YS, bedrockChance, bedrockBits, dungeonBits, dungeonError, type BedrockClue, type DungeonClue} from './upper';

export type Clue = ({kind: 'dungeon'} & DungeonClue) | ({kind: 'bedrock'} & BedrockClue);

const nf = new Intl.NumberFormat('en-GB');
/** bits in words: "about 12 bits" */
export const bitsWords = (b: number) => b < 0.5 ? 'nothing yet' : `about ${nf.format(Math.round(b))} bit${Math.round(b) === 1 ? '' : 's'}`;
const count = (s: string, c: string) => s.split(c).length - 1;

export function clueWords(c: Clue): string {
    if (c.kind === 'dungeon') {
        if ([c.x, c.y, c.z].some(isNaN)) return 'A dungeon: enter its spawner’s X, Y and Z';
        const size = c.sx && c.sz ? `, ${c.sx} × ${c.sz} inside` : '';
        const marked = c.floor.length - count(c.floor, '.');
        return `A dungeon with its spawner at ${c.x}, ${c.y}, ${c.z}${size}${marked ? `, ${marked} floor block${marked === 1 ? '' : 's'} marked` : ''}`;
    }
    if ([c.x, c.z].some(isNaN)) return `Bedrock at Y ${c.y}: enter the north-west corner’s X and Z`;
    const b = count(c.cells, 'b'), o = count(c.cells, 'o');
    return `Bedrock at Y ${c.y}, ${c.w} × ${c.h} blocks from ${c.x}, ${c.z}` + (b + o ? `: ${b} bedrock, ${o} not` : '');
}
export const clueBits = (c: Clue) => c.kind === 'dungeon' ? ([c.x, c.y, c.z].some(isNaN) ? 0 : dungeonBits(c)) : ([c.x, c.z].some(isNaN) ? 0 : bedrockBits(c));

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, ...kids: (Node | string | null)[]) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, String(v));
    }
    e.append(...kids.filter((x): x is Node | string => x !== null));
    return e;
};

// what each cell can be, in the order a click goes through them
const CYCLE = {bedrock: ['.', 'b', 'o'], dungeon: ['.', 'm', 'c', 'h']} as const;
const CELL_NAME: Record<string, string> = {'.': 'not marked', b: 'bedrock', o: 'not bedrock', m: 'mossy cobblestone', c: 'cobblestone', h: 'a hole'};

export function createClueCards(list: HTMLElement, clues: Clue[], onChange: () => void) {
    const open: boolean[] = clues.map(() => false);

    function draw() {
        drawSteps(list, clues.map((c, i) => card(c, i)), 'cl-');
    }
    function card(c: Clue, i: number) {
        const id = (f: string) => `cl-${i}-${f}`;
        let say = (_: string) => {};
        const worth = h('span', {class: 'note clue-bits'});
        const sayAll = () => { say(clueWords(c)); worth.textContent = clueWorth(c); };
        const changed = () => { sayAll(); onChange(); };
        const redraw = () => { draw(); onChange(); };
        const num = (f: 'x' | 'y' | 'z', label: string) => h('label', {class: 'field', for: id(f)}, h('span', {class: 'label', text: label}),
            h('input', {id: id(f), inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', value: isNaN(c[f] as number) ? '' : String(c[f]),
                oninput: (e: Event) => { const t = e.target as HTMLInputElement, v = /^\s*[-+]?\d+\s*$/.test(t.value) ? parseInt(t.value, 10) : NaN;
                    (c as any)[f] = v; t.parentElement!.classList.toggle('bad', t.value.trim() !== '' && isNaN(v)); changed(); }}));
        const select = (f: string, label: string, opts: [string, string][], value: string, set: (v: string) => void) => h('label', {class: 'field', for: id(f)},
            h('span', {class: 'label', text: label}),
            h('select', {id: id(f), onchange: (e: Event) => set((e.target as HTMLSelectElement).value)},
                ...opts.map(([v, t]) => { const o = h('option', {value: v, text: t}); if (v === value) o.setAttribute('selected', ''); return o; })));
        let fields: (Node | null)[];
        if (c.kind === 'dungeon') {
            const resize = (k: 'sx' | 'sz', v: string) => {
                const fw = c.sx || 7, fh = c.sz || 7;
                (c as any)[k] = +v as 0 | 5 | 7;
                const nw = c.sx || 7, nh = c.sz || 7;
                // keep the marks around the middle
                let f = '';
                for (let r = 0; r < nh; r++) for (let q = 0; q < nw; q++) {
                    const or = r - (nh >> 1) + (fh >> 1), oq = q - (nw >> 1) + (fw >> 1);
                    f += or >= 0 && or < fh && oq >= 0 && oq < fw ? c.floor[or * fw + oq] : '.';
                }
                c.floor = f; redraw();
            };
            const sizes: [string, string][] = [['0', 'Not sure'], ['5', '5 blocks'], ['7', '7 blocks']];
            const err = !isNaN(c.y) ? dungeonError(c) : null;
            fields = [num('x', 'Spawner X'), num('y', 'Spawner Y'), num('z', 'Spawner Z'),
                select('sx', 'Inside, west to east', sizes, String(c.sx), v => resize('sx', v)),
                select('sz', 'Inside, north to south', sizes, String(c.sz), v => resize('sz', v)),
                err ? h('p', {class: 'note warn full', text: `Check Y: ${err}.`}) : null,
                grid(c, i, c.sx || 7, c.sz || 7, 'floor', changed, redraw)];
        } else {
            const p = (y: number) => Math.round(100 * bedrockChance(y));
            const dims: [string, string][] = Array.from({length: 16}, (_, k) => [String(k + 1), String(k + 1)]);
            const reshape = (w: number, hh: number) => {
                let cells = '';
                for (let r = 0; r < hh; r++) for (let q = 0; q < w; q++) cells += r < c.h && q < c.w ? c.cells[r * c.w + q] : '.';
                c.w = w; c.h = hh; c.cells = cells; redraw();
            };
            fields = [select('y', 'Layer', BEDROCK_YS.map(y => [String(y), `Y ${y} (${p(y)}% bedrock)`]), String(c.y), v => { c.y = +v; changed(); }),
                num('x', 'North-west corner X'), num('z', 'North-west corner Z'),
                h('div', {class: 'clue-dims'}, select('w', 'West to east', dims, String(c.w), v => reshape(+v, c.h)),
                    select('h', 'North to south', dims, String(c.h), v => reshape(c.w, +v))),
                grid(c, i, c.w, c.h, 'cells', changed, redraw)];
        }
        const sc = stepCard({n: i + 1, words: clueWords(c), open: open[i] ?? true, extra: [worth], fields,
            remove: {label: `Remove clue ${i + 1}`, onClick: () => { clues.splice(i, 1); open.splice(i, 1); redraw(); }},
            onToggle: o => { open[i] = o; }});
        say = sc.say;
        worth.textContent = clueWorth(c);
        return sc.item;
    }

    /** A clickable grid, north at the top: each click moves a cell on to its next state. Arrow keys move between cells. */
    function grid(c: Clue, i: number, w: number, hh: number, key: 'floor' | 'cells', changed: () => void, redraw: () => void) {
        const cycle = CYCLE[c.kind], g = h('div', {class: 'clue-grid', role: 'group', style: `--cols: ${w}`,
            'aria-label': c.kind === 'dungeon' ? `Floor, ${w} by ${hh}, north at the top` : `Bedrock, ${w} by ${hh}, north at the top`});
        const get = () => (c as any)[key] as string;
        const set = (k: number, v: string) => { const s = get(); (c as any)[key] = s.slice(0, k) + v + s.slice(k + 1); };
        const cells: HTMLButtonElement[] = [];
        for (let k = 0; k < w * hh; k++) {
            const r = Math.floor(k / w), q = k % w, centre = c.kind === 'dungeon' && r === hh >> 1 && q === w >> 1;
            const b = h('button', {type: 'button', id: `cl-${i}-g${k}`, class: 'cell', tabindex: k ? -1 : 0, 'data-v': get()[k] ?? '.',
                'aria-label': `Row ${r + 1}, column ${q + 1}${centre ? ' (under the spawner)' : ''}: ${CELL_NAME[get()[k] ?? '.']}`}) as HTMLButtonElement;
            if (centre) b.classList.add('centre');
            b.addEventListener('click', () => {
                const v = get()[k] ?? '.', nv = cycle[(cycle.indexOf(v as never) + 1) % cycle.length];
                set(k, nv); b.dataset.v = nv; b.setAttribute('aria-label', b.getAttribute('aria-label')!.replace(/: [^:]*$/, ': ' + CELL_NAME[nv])); changed();
            });
            b.addEventListener('keydown', (e: KeyboardEvent) => {
                const d = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -w, ArrowDown: w, Home: -k, End: w * hh - 1 - k}[e.key];
                if (d === undefined) return;
                e.preventDefault();
                const t = cells[Math.max(0, Math.min(cells.length - 1, k + d))];
                for (const x of cells) x.tabIndex = -1;
                t.tabIndex = 0; t.focus();
            });
            cells.push(b);
        }
        g.append(...cells);
        const fill = (v: string, label: string) => h('button', {type: 'button', class: 'btn ghost', id: `cl-${i}-fill-${v}`, text: label,
            onclick: () => { (c as any)[key] = get().replace(/\./g, v); redraw(); }});
        const legend = c.kind === 'dungeon'
            ? 'Click a block to mark it: mossy, then cobblestone, then a hole, then unmarked. Leave blocks you can’t see unmarked.'
            : 'Click a block to mark it: bedrock, then not bedrock, then unmarked. Leave blocks you can’t see unmarked.';
        return h('div', {class: 'full clue-grid-box'}, h('p', {class: 'note', text: legend}), g,
            h('div', {class: 'row'}, c.kind === 'dungeon' ? fill('m', 'Mark the rest mossy') : fill('o', 'Mark the rest not bedrock'),
                h('button', {type: 'button', class: 'btn ghost', id: `cl-${i}-clear`, text: 'Clear the grid', onclick: () => { (c as any)[key] = get().replace(/[^.]/g, '.'); redraw(); }})));
    }

    return {
        draw,
        add(kind: Clue['kind']) {
            clues.push(kind === 'dungeon'
                ? {kind, x: NaN, y: NaN, z: NaN, sx: 0, sz: 0, floor: '.'.repeat(49)}
                : {kind, x: NaN, y: -61, z: NaN, w: 6, h: 6, cells: '.'.repeat(36)});
            for (let k = 0; k < open.length; k++) open[k] = false;
            open[clues.length - 1] = true;
            draw();
            document.getElementById(`cl-${clues.length - 1}-x`)?.focus();
            onChange();
        },
    };
}

function clueWorth(c: Clue): string {
    const b = clueBits(c);
    if (c.kind === 'bedrock') return b < 0.5 ? 'Mark some blocks.' : `Worth ${bitsWords(b)}.`;
    return b < 0.5 ? '' : `Worth ${bitsWords(b)}.`;
}
