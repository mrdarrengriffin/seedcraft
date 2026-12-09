// src/lib/my-seed-page.ts — the Seed finder page's "Search my seed" mode (#10): the switch between the two modes, the chain
// editor (a start and steps), and the places found (src/lib/my-seed.ts searches). State in the link:
// #mode=my&seed=<seed>&c=<chain>&v=<version>. The other mode keeps its own link while this one is closed.
import {ChainSearch, PRESETS, CLUSTERS, VARIANTS, encodeChain, decodeChain, type Chain, type Step, type Found} from './my-seed';
import {loadParseSeed} from './engine';
import {track} from './track';

const load = (u: string) => import(/* @vite-ignore */ u);
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const nf = new Intl.NumberFormat('en-GB');
const h = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'text') el.textContent = v; else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
    return el;
};
const NOT_SURFACE = /nether|basalt|crimson|warped|soul_sand|^the_end|end_|_end$|the_void|dripstone_caves|lush_caves|deep_dark|sulfur_caves|ice_caves/;
const pretty = (b: string) => b.split('_').map((w, i) => i ? w : w[0].toUpperCase() + w.slice(1)).join(' ');

export function startMySeed() {
    const params = new URLSearchParams(location.hash.slice(1));
    let manyHash = params.get('mode') === 'my' ? '' : location.hash;
    let chain: Omit<Chain, 'seed'> = (params.get('c') && decodeChain(params.get('c')!)) || structuredClone(PRESETS[4].chain);
    $<HTMLInputElement>('mySeedIn').value = params.get('seed') ?? '';
    if (/^26\.[34]$/.test(params.get('v') ?? '')) $<HTMLSelectElement>('myVersion').value = params.get('v')!;
    let STRUCTURES: any[] = [], BIOMES: string[] = [], search: ChainSearch | null = null;
    let listed: Promise<void> | null = null;   // the lists below, loaded once this mode opens

    const setMode = (my: boolean, write = true) => {
        $('mySeed').hidden = !my; $('manySeeds').hidden = my;
        $('modeMy').setAttribute('aria-pressed', String(my)); $('modeMany').setAttribute('aria-pressed', String(!my));
        if (my) lists();
        if (!write) return;
        if (my) { manyHash = location.hash; writeLink(); } else history.replaceState(null, '', manyHash || location.pathname);
    };
    function writeLink() {
        const p = new URLSearchParams({mode: 'my'});
        const seed = $<HTMLInputElement>('mySeedIn').value.trim(); if (seed) p.set('seed', seed);
        p.set('c', encodeChain(chain));
        if ($<HTMLSelectElement>('myVersion').value !== '26.4') p.set('v', $<HTMLSelectElement>('myVersion').value);
        history.replaceState(null, '', '#' + p);
    }
    $('modeMy').addEventListener('click', () => setMode(true));
    $('modeMany').addEventListener('click', () => setMode(false));

    // ---- the editor
    const startSel = $<HTMLSelectElement>('myStart'), point = $<HTMLInputElement>('myPoint');
    const showStart = () => {
        startSel.value = Array.isArray(chain.start) ? 'p' : chain.start;
        $('myPointWrap').hidden = !Array.isArray(chain.start);
        if (Array.isArray(chain.start)) point.value = chain.start.join(', ');
    };
    startSel.addEventListener('change', () => { chain.start = startSel.value === 'p' ? [0, 0] : startSel.value as 's' | 'o'; showStart(); writeLink(); });
    point.addEventListener('change', () => { const m = point.value.match(/(-?\d+)\D+(-?\d+)/); chain.start = m ? [+m[1], +m[2]] : [0, 0]; showStart(); writeLink(); });
    $('mySeedIn').addEventListener('change', writeLink);
    $('myVersion').addEventListener('change', writeLink);

    const select = (opts: [string, string][], value: string | undefined, on: (v: string) => void, label: string) =>
        h('label', {class: 'field'}, h('span', {class: 'label', text: label}),
            h('select', {onchange: (e: Event) => on((e.target as HTMLSelectElement).value)}, ...opts.map(([v, t]) => h('option', {value: v, selected: v === value, text: t}))));
    function renderSteps() {
        const ol = $('mySteps'); ol.replaceChildren();
        chain.steps.forEach((s, i) => {
            const set = (patch: Partial<Step>) => { Object.assign(s, patch); renderSteps(); writeLink(); };
            const what = s.k === 'biome'
                ? select(BIOMES.map(b => [b, pretty(b)]), s.b, v => set({b: v}), 'Biome')
                : s.k === 'cluster'
                    ? select(Object.entries(CLUSTERS).map(([k, c]) => [k, pretty(c.label)]), s.s, v => set({s: v}), 'Of')
                    : select(STRUCTURES.map(x => [x.key, x.label]), s.s, v => set({s: v, v: undefined}), 'Structure');
            const extra = s.k === 'cluster'
                ? select([['4', 'Four (quad)'], ['3', 'Three (triple)'], ['2', 'Two (double)']], String(s.n ?? 2), v => set({n: +v}), 'How many')
                : s.k === 'structure' && VARIANTS[s.s!] ? select([['', 'Any'], ...VARIANTS[s.s!].map(v => [v.key, v.label] as [string, string])], s.v ?? '', v => set({v: v || undefined}), 'Type') : null;
            const r = h('label', {class: 'field'}, h('span', {class: 'label', text: 'Within (blocks)'}),
                h('input', {type: 'number', min: 16, max: 30000, step: 50, value: s.r, onchange: (e: Event) => set({r: Math.min(30000, Math.max(16, Math.round(+(e.target as HTMLInputElement).value || 500)))})}));
            // what the distance is measured from: the step before (relative), an earlier step, the start, or a fixed place (absolute)
            const fromVal = s.f === undefined ? '' : typeof s.f === 'number' ? 'n' + s.f : Array.isArray(s.f) ? 'p' : s.f;
            const from = select([['', i ? `Step ${i} (the step before)` : 'The start'],
                ...(i ? [['start', 'The start'] as [string, string]] : []),
                ...Array.from({length: Math.max(0, i - 1)}, (_, k) => ['n' + k, `Step ${k + 1}`] as [string, string]),
                ['s', 'The world spawn'], ['o', '0, 0'], ['p', 'A point…']], fromVal,
                v => set({f: v === '' ? undefined : v[0] === 'n' ? +v.slice(1) : v === 'p' ? [0, 0] : v as 'start' | 's' | 'o'}), 'From');
            const pt = Array.isArray(s.f) ? h('label', {class: 'field'}, h('span', {class: 'label', text: 'X, Z'}),
                h('input', {type: 'text', value: s.f.join(', '), placeholder: 'e.g. 1200, -800', onchange: (e: Event) => { const m = (e.target as HTMLInputElement).value.match(/(-?\d+)\D+(-?\d+)/); set({f: m ? [+m[1], +m[2]] : [0, 0]}); }})) : null;
            ol.append(h('li', {class: 'step'},
                h('div', {class: 'head full'}, h('span', {text: `Step ${i + 1}`}),
                    chain.steps.length > 1 ? h('button', {class: 'btn ghost', type: 'button', text: 'Remove', onclick: () => {
                        chain.steps.splice(i, 1);
                        for (const x of chain.steps) if (typeof x.f === 'number') x.f = x.f === i ? undefined : x.f > i ? x.f - 1 : x.f;
                        renderSteps(); writeLink(); }}) : null),
                select([['structure', 'A structure'], ['biome', 'A biome patch'], ['cluster', 'A cluster (for a farm)']], s.k,
                    v => set(v === 'biome' ? {k: 'biome', b: s.b ?? 'mushroom_fields', s: undefined, v: undefined} : v === 'cluster' ? {k: 'cluster', s: 'swamp_hut', n: 4, v: undefined} : {k: 'structure', s: 'village', v: undefined}), 'Find'),
                what, extra, r, from, pt));
        });
        $<HTMLButtonElement>('myAdd').disabled = chain.steps.length >= 8;
    }
    $('myAdd').addEventListener('click', () => { chain.steps.push({k: 'structure', s: 'village', r: 500}); renderSteps(); writeLink(); });
    $('myPresets').replaceChildren(...PRESETS.map(p => h('button', {class: 'btn preset-btn', type: 'button', text: p.label,
        onclick: () => { chain = structuredClone(p.chain); showStart(); renderSteps(); writeLink(); track('My seed preset', {preset: p.key}); }})));

    // ---- search
    const status = (t: string) => { $('myStatus').textContent = t; };
    const tp = (f: Found) => f.dim === 'overworld' ? `/tp @s ${f.x} ~ ${f.z}` : `/execute in minecraft:${f.dim === 'nether' ? 'the_nether' : 'the_end'} run tp @s ${f.x} ~ ${f.z}`;
    const explorer = (seed: string, f: Found) => `/explorer/#seed=${encodeURIComponent(seed)}&x=${f.x}&z=${f.z}&dist=${f.label.match(/cluster|huts|monuments|outposts/) ? 900 : 600}${f.dim !== 'overworld' ? '&dim=' + f.dim : ''}`;
    let shown = 0;
    function place(seed: string, path: Found[]) {
        shown++; $('myNone').hidden = true;
        const total = path.reduce((a, f) => a + f.d, 0);
        $('myResults').append(h('li', {class: 'result place'},
            h('div', {class: 'row between'}, h('strong', {text: `Place ${shown}`}), h('span', {class: 'note', text: `${nf.format(Math.round(total))} blocks in all`})),
            h('ol', {}, ...path.map(f => h('li', {},
                h('span', {text: `${f.label} at `}), h('span', {class: 'pt', text: `${f.x}, ${f.z}`}), f.dim !== 'overworld' ? h('span', {class: 'note', text: ` (${f.dim === 'nether' ? 'Nether' : 'End'})`}) : null,
                h('span', {class: 'note', text: ` · ${nf.format(Math.round(f.d))} blocks from ${f.of ?? 'the step before'}`}),
                f.detail ? h('div', {class: 'note', text: f.detail}) : null,
                f.members ? h('div', {class: 'note', text: f.members.map(m => `${m.label} ${m.x}, ${m.z}`).join(' · ')}) : null,
                h('span', {class: 'acts'}, h('a', {href: explorer(seed, f), text: 'Open in Explorer'}),
                    h('button', {class: 'btn ghost', type: 'button', text: 'Copy /tp', onclick: () => navigator.clipboard?.writeText(tp(f)).then(() => status(`Copied: ${tp(f)}`))})))))));
    }
    $('myGo').addEventListener('click', async () => {
        const raw = $<HTMLInputElement>('mySeedIn').value.trim();
        if (!raw) { status('Type your world\'s seed first (in the game: /seed).'); $('mySeedIn').focus(); return; }
        const seed = (await loadParseSeed())(raw).seed;
        search?.stop();
        const s = search = new ChainSearch(seed, $<HTMLSelectElement>('myVersion').value, status);
        $('myResults').replaceChildren(); shown = 0; $('myNone').hidden = false;
        $<HTMLButtonElement>('myGo').disabled = true; $<HTMLButtonElement>('myStop').disabled = false;
        const t0 = performance.now();
        track('My seed search', {steps: String(chain.steps.length), kinds: chain.steps.map(x => x.k).join(' ')});
        try {
            await s.ready();
            status('Searching…');
            const n = await s.run({seed, ...chain}, path => place(seed, path));
            if (!s.stopped) status(n ? `Found ${n} place${n === 1 ? '' : 's'} in ${((performance.now() - t0) / 1000).toFixed(1)} s${n >= 20 ? ' (the first 20)' : ''}.` : 'Nothing matches in that seed. Try larger distances, or fewer steps.');
        } catch (e) {
            if (!s.stopped) status(e instanceof Error ? e.message : 'The search failed.');
        } finally {
            if (search === s) { s.stopped || s.stop(); $<HTMLButtonElement>('myGo').disabled = false; $<HTMLButtonElement>('myStop').disabled = true; }
        }
    });
    $('myStop').addEventListener('click', () => { search?.stop(); status(`Stopped after ${shown} place${shown === 1 ? '' : 's'}.`); $<HTMLButtonElement>('myGo').disabled = false; $<HTMLButtonElement>('myStop').disabled = true; });
    $('myShare').addEventListener('click', () => { writeLink(); navigator.clipboard?.writeText(location.href).then(() => status('Link copied.')); });

    if (params.get('mode') === 'my') setMode(true, false);
    showStart();
    // the structure and biome lists, once this mode is opened (the biome names come with the generator's module: not loaded for
    // the other mode)
    function lists() {
        return listed ??= Promise.all([load('/demo/seedfinder/query.js'), load('/demo/exact.js')]).then(([Q, E]) => {
            STRUCTURES = Q.STRUCTURES;
            BIOMES = (E.VBIOMES as string[]).map(b => b.replace('minecraft:', '')).filter(b => !NOT_SURFACE.test(b)).sort();
            renderSteps();
        });
    }
}
