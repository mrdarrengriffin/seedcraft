// src/lib/my-seed-page.ts — the Seed finder page's "Search my seed" mode (#10): the switch between the two modes, the chain
// editor (a start and steps), the estimate bar, and the places found (src/lib/my-seed.ts searches). State in the link:
// #mode=my&seed=<seed>&c=<chain>&v=<version>. The other mode keeps its own link while this one is closed.
import {ChainSearch, PRESETS, CLUSTERS, VARIANTS, SLIME_RANGE, FINDS, SPAWNER_MOBS, FIND_MAX, encodeChain, decodeChain, type Chain, type Step, type Found, type Estimate} from './my-seed';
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

/** The estimate in words: how likely, about how long. */
function chanceWords(p: number) {
    const pct = p >= 0.995 ? 'over 99%' : p < 0.01 ? 'under 1%' : `about ${Math.round(p * 100)}%`;
    const word = p >= 0.9 ? 'Very likely' : p >= 0.6 ? 'Likely' : p >= 0.3 ? 'Possible' : p >= 0.1 ? 'Unlikely' : 'Very unlikely';
    return {text: `${word} to find a place (${pct})`, tone: p >= 0.6 ? 'good' : p >= 0.3 ? 'mid' : 'low'};
}
function timeWords(s: number) {
    if (s < 5) return 'under 5 s';
    if (s < 90) return `about ${Math.round(s / 5) * 5} s`;
    return `about ${Math.round(s / 60)} min`;
}

export function startMySeed() {
    const params = new URLSearchParams(location.hash.slice(1));
    let manyHash = params.get('mode') === 'my' ? '' : location.hash;
    let chain: Omit<Chain, 'seed'> = (params.get('c') && decodeChain(params.get('c')!)) || structuredClone(PRESETS[4].chain);
    $<HTMLInputElement>('mySeedIn').value = params.get('seed') ?? '';
    if (/^26\.[34]$/.test(params.get('v') ?? '')) $<HTMLSelectElement>('myVersion').value = params.get('v')!;
    let STRUCTURES: any[] = [], BIOMES: string[] = [];
    let listed: Promise<void> | null = null;   // the lists below, loaded once this mode opens

    const setMode = (my: boolean, write = true) => {
        $('mySeed').hidden = !my; $('manySeeds').hidden = my;
        $('modeMy').setAttribute('aria-pressed', String(my)); $('modeMany').setAttribute('aria-pressed', String(!my));
        if (my) { lists(); changed(); }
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
    /** After any change to the seed, version or chain: the link, and a new estimate soon. */
    const changed = () => { writeLink(); scheduleEstimate(); };
    $('modeMy').addEventListener('click', () => setMode(true));
    $('modeMany').addEventListener('click', () => setMode(false));

    // ---- the editor
    const startSel = $<HTMLSelectElement>('myStart'), point = $<HTMLInputElement>('myPoint');
    const showStart = () => {
        startSel.value = Array.isArray(chain.start) ? 'p' : chain.start;
        $('myPointWrap').hidden = !Array.isArray(chain.start);
        if (Array.isArray(chain.start)) point.value = chain.start.join(', ');
    };
    const parsePoint = (t: string): [number, number] | null => { const m = t.match(/(-?\d+)\D+(-?\d+)/); return m ? [+m[1], +m[2]] : null; };
    startSel.addEventListener('change', () => { chain.start = startSel.value === 'p' ? [0, 0] : startSel.value as 's' | 'o'; showStart(); changed(); });
    point.addEventListener('input', () => { const p = parsePoint(point.value); if (p) { chain.start = p; changed(); } });
    point.addEventListener('change', () => { chain.start = parsePoint(point.value) ?? [0, 0]; showStart(); changed(); });
    $('mySeedIn').addEventListener('input', changed);
    $('myVersion').addEventListener('change', changed);

    const select = (opts: [string, string][], value: string | undefined, on: (v: string) => void, label: string) =>
        h('label', {class: 'field'}, h('span', {class: 'label', text: label}),
            h('select', {onchange: (e: Event) => on((e.target as HTMLSelectElement).value)}, ...opts.map(([v, t]) => h('option', {value: v, selected: v === value, text: t}))));
    const clampR = (v: string) => Math.min(30000, Math.max(16, Math.round(+v || 500)));
    function renderSteps() {
        const ol = $('mySteps'); ol.replaceChildren();
        chain.steps.forEach((s, i) => {
            const set = (patch: Partial<Step>) => { Object.assign(s, patch); renderSteps(); changed(); };
            const what = s.k === 'biome'
                ? select(BIOMES.map(b => [b, pretty(b)]), s.b, v => set({b: v}), 'Biome')
                : s.k === 'cluster'
                    ? select(Object.entries(CLUSTERS).map(([k, c]) => [k, pretty(c.label)]), s.s, v => set({s: v}), 'Of')
                    : s.k === 'slime'
                        ? select([['1', 'One slime chunk'], ...[20, 25, 30].map(n => [String(n), `${n} within ${SLIME_RANGE} blocks of one spot (a farm)`] as [string, string])],
                            String(s.n ?? 1), v => set({n: +v}), 'How many')
                        : s.k === 'find'
                            ? select(Object.entries(FINDS).map(([k, f]) => [k, f.label]), s.s ?? 'dungeon', v => set({s: v, v: undefined}), 'Find')
                        : s.k === 'height'
                            ? select([['above', 'At or above a height'], ['below', 'At or below a height'], ['island', 'An island']],
                                s.m ?? 'above', v => set({m: v as Step['m'], y: v === 'island' ? undefined : s.y ?? (v === 'below' ? 40 : 150)}), 'Ground')
                            : select(STRUCTURES.map(x => [x.key, x.label]), s.s, v => set({s: v, v: undefined}), 'Structure');
            const extra = s.k === 'cluster'
                ? select([['4', 'Four (quad)'], ['3', 'Three (triple)'], ['2', 'Two (double)']], String(s.n ?? 2), v => set({n: +v}), 'How many')
                : s.k === 'height' && s.m !== 'island'
                    ? h('label', {class: 'field'}, h('span', {class: 'label', text: 'Y'}),
                        h('input', {type: 'number', min: -64, max: 320, step: 1, value: s.y ?? (s.m === 'below' ? 40 : 150),
                            oninput: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (v !== '' && Number.isFinite(+v)) { s.y = Math.min(320, Math.max(-64, Math.round(+v))); changed(); } },
                            onchange: (e: Event) => set({y: Math.min(320, Math.max(-64, Math.round(+(e.target as HTMLInputElement).value || 0)))})}))
                : s.k === 'find' && (s.s ?? 'dungeon') === 'dungeon'
                    ? select([['', 'Any'], ...Object.entries(SPAWNER_MOBS).map(([k, m]) => [k, m.label] as [string, string])], s.v ?? '', v => set({v: v || undefined}), 'Spawner')
                : s.k === 'structure' && VARIANTS[s.s!] ? select([['', 'Any'], ...VARIANTS[s.s!].map(v => [v.key, v.label] as [string, string])], s.v ?? '', v => set({v: v || undefined}), 'Type') : null;
            // the distance: typing changes the chain (and the estimate) without rebuilding the editor; leaving the box tidies it
            const r = h('label', {class: 'field'}, h('span', {class: 'label', text: 'Within (blocks)'}),
                h('input', {type: 'number', min: 0, max: s.k === 'find' ? FIND_MAX : 30000, step: s.k === 'find' ? 10 : 50, value: s.r,
                    oninput: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (+v >= 16) { s.r = clampR(v); changed(); } },
                    onchange: (e: Event) => set({r: clampR((e.target as HTMLInputElement).value)})}));
            // what the distance is measured from: the step before (relative), an earlier step, the start, or a fixed place (absolute)
            const fromVal = s.f === undefined ? '' : typeof s.f === 'number' ? 'n' + s.f : Array.isArray(s.f) ? 'p' : s.f;
            // (a slower step only near an earlier step)
            const from = select([['', i ? `Step ${i} (the step before)` : 'The start'],
                ...(i && s.k !== 'find' ? [['start', 'The start'] as [string, string]] : []),
                ...Array.from({length: Math.max(0, i - 1)}, (_, k) => ['n' + k, `Step ${k + 1}`] as [string, string]),
                ...(s.k === 'find' ? [] : [['s', 'The world spawn'], ['o', '0, 0'], ['p', 'A point…']] as [string, string][])], fromVal,
                v => set({f: v === '' ? undefined : v[0] === 'n' ? +v.slice(1) : v === 'p' ? [0, 0] : v as 'start' | 's' | 'o'}), 'From');
            const pt = Array.isArray(s.f) ? h('label', {class: 'field'}, h('span', {class: 'label', text: 'X, Z'}),
                h('input', {type: 'text', value: s.f.join(', '), placeholder: 'e.g. 1200, -800',
                    oninput: (e: Event) => { const p = parsePoint((e.target as HTMLInputElement).value); if (p) { s.f = p; changed(); } },
                    onchange: (e: Event) => set({f: parsePoint((e.target as HTMLInputElement).value) ?? [0, 0]})})) : null;
            ol.append(h('li', {class: 'step'},
                h('div', {class: 'head full'}, h('span', {text: `Step ${i + 1}`}),
                    chain.steps.length > 1 ? h('button', {class: 'btn ghost', type: 'button', text: 'Remove', onclick: () => {
                        chain.steps.splice(i, 1);
                        for (const x of chain.steps) if (typeof x.f === 'number') x.f = x.f === i ? undefined : x.f > i ? x.f - 1 : x.f;
                        renderSteps(); changed(); }}) : null),
                select([['structure', 'A structure'], ['biome', 'A biome patch'], ['cluster', 'A cluster (for a farm)'], ['slime', 'Slime chunks'], ['height', 'Terrain height'],
                    ...(i ? [['find', 'Dungeons and more (slower)'] as [string, string]] : [])], s.k,
                    v => set({s: undefined, b: undefined, v: undefined, n: undefined, m: undefined, y: undefined,
                        ...(v === 'biome' ? {k: 'biome', b: s.b ?? 'mushroom_fields'} : v === 'cluster' ? {k: 'cluster', s: 'swamp_hut', n: 4}
                            : v === 'slime' ? {k: 'slime', n: 1} : v === 'height' ? {k: 'height', m: 'above', y: 150}
                            : v === 'find' ? {k: 'find', s: 'dungeon', r: Math.min(s.r, 200), f: typeof s.f === 'number' ? s.f : undefined} : {k: 'structure', s: 'village'})}), 'Find'),
                what, extra, r, from, pt,
                h('p', {class: 'est full', 'data-est': i, 'aria-live': 'polite'})));
        });
        $<HTMLButtonElement>('myAdd').disabled = chain.steps.length >= 8;
    }
    $('myAdd').addEventListener('click', () => { chain.steps.push({k: 'structure', s: 'village', r: 500}); renderSteps(); changed(); });
    $('myPresets').replaceChildren(...PRESETS.map(p => h('button', {class: 'btn preset-btn', type: 'button', text: p.label,
        onclick: () => { chain = structuredClone(p.chain); showStart(); renderSteps(); changed(); track('My seed preset', {preset: p.key}); }})));

    // ---- one search engine (a pool of workers) per seed and version, shared by the estimate and the search; Stop ends it and
    // the next estimate or search starts a new one
    let engine: ChainSearch | null = null, engineKey = '', running = false;
    const status = (t: string) => { $('myStatus').textContent = t; };
    const estText = (t: string) => { $('myEstimateText').textContent = t; };
    const bar = (tone: 'good' | 'mid' | 'low' | 'running' | 'none', f = 0) => {
        $('myEstimate').dataset.tone = tone;
        $('myEstimate').style.setProperty('--f', `${Math.max(tone === 'running' ? 0 : 3, Math.min(100, f * 100)).toFixed(1)}%`);
        $('myEstimateNote').hidden = tone === 'none' || tone === 'running';
    };
    async function engineFor() {
        const raw = $<HTMLInputElement>('mySeedIn').value.trim();
        if (!raw) return null;
        const seed = (await loadParseSeed())(raw).seed, version = $<HTMLSelectElement>('myVersion').value, key = seed + '|' + version;
        if (!engine || engineKey !== key) {
            engine?.stop();
            engine = new ChainSearch(seed, version, t => (running ? status : estText)(t));
            engineKey = key;
        }
        return {seed, s: engine};
    }

    // ---- the estimate: ~500 ms after a change; the step notes are written into the rows in place
    let estTimer = 0, estSeq = 0;
    function scheduleEstimate() {
        clearTimeout(estTimer);
        if (running || $('mySeed').hidden) return;
        $('myEstimate').classList.add('stale');   // the last estimate, greyed until the new one is in
        estTimer = window.setTimeout(estimate, 500);
    }
    const stepNotes = (e: Estimate | null) => document.querySelectorAll<HTMLElement>('#mySteps [data-est]').forEach(el => {
        const st = e?.steps[+el.dataset.est!];
        el.textContent = st ? st.note : '';
        el.classList.toggle('rare', !!st && st.expected < 0.05);
    });
    async function estimate() {
        if (running) return;
        const seq = ++estSeq, fresh = () => $('myEstimate').classList.remove('stale');
        try {
            const got = await engineFor();
            if (!got) { fresh(); bar('none'); stepNotes(null); estText('Type your seed to see how likely a search is to find a place.'); return; }
            if (seq !== estSeq || running) return;
            if ($('myEstimate').dataset.tone === 'none') estText('Estimating…');
            await got.s.ready();
            const e = await got.s.estimate(structuredClone(chain));
            if (seq !== estSeq || running || got.s.stopped) return;
            const c = chanceWords(e.chance);
            fresh();
            bar(c.tone as 'good' | 'mid' | 'low', e.chance);
            estText(`${c.text} · ${timeWords(e.seconds)}`);
            stepNotes(e);
        } catch (err) {
            if (seq === estSeq && !running && !engine?.stopped) { fresh(); bar('none'); estText(`No estimate: ${err instanceof Error ? err.message : 'it failed'}.`); }
        }
    }

    // ---- search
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
    const buttons = (searching: boolean) => { $<HTMLButtonElement>('myGo').disabled = searching; $<HTMLButtonElement>('myStop').disabled = !searching; };
    $('myGo').addEventListener('click', async () => {
        if (running) return;
        const got = await engineFor();
        if (!got) { status('Type your world\'s seed first (in the game: /seed).'); $('mySeedIn').focus(); return; }
        const {seed, s} = got;
        running = true; clearTimeout(estTimer); estSeq++;
        $('myResults').replaceChildren(); shown = 0; $('myNone').hidden = false;
        buttons(true);
        $('myEstimate').classList.remove('stale'); bar('running', 0); estText('Searching… 0%');
        const t0 = performance.now();
        track('My seed search', {steps: String(chain.steps.length), kinds: chain.steps.map(x => x.k).join(' ')});
        try {
            await s.ready();
            status('Searching…');
            const n = await s.run({seed, ...chain}, path => place(seed, path), {onProgress: f => {
                if (s.stopped) return;
                bar('running', f); estText(`Searching… ${Math.floor(f * 100)}%`);
            }});
            if (!s.stopped) status(n ? `Found ${n} place${n === 1 ? '' : 's'} in ${((performance.now() - t0) / 1000).toFixed(1)} s${n >= 20 ? ' (the first 20)' : ''}.` : 'Nothing matches in that seed. Try larger distances, or fewer steps.');
        } catch (e) {
            if (!s.stopped) status(e instanceof Error ? e.message : 'The search failed.');
        } finally {
            running = false;
            if (engine === s && !s.stopped) { buttons(false); estimate(); }   // the bar shows the estimate again (from the kept samples)
        }
    });
    $('myStop').addEventListener('click', () => {
        engine?.stop(); engine = null; engineKey = '';
        running = false; estSeq++;
        status(`Stopped after ${shown} place${shown === 1 ? '' : 's'}.`);
        bar('none'); estText('Stopped. The estimate comes back after your next change.');
        buttons(false);
    });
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
            scheduleEstimate();
        });
    }
}
