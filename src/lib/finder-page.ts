// src/lib/finder-page.ts — the client side of a structure finder page (src/pages/finder/[structure].astro). The search runs on
// the Explorer's engine, loaded at run time from /demo/ (demo/finder-api.js: the visitor's own game data from Mojang, worker
// jobs on finder-job.js / vanilla/structures/locate.js). State lives in the hash: #seed=…&v=26.3&dim=…&type=…&x=…&z=…&n=…
import type {Structure, Variant, Dim} from '../data/structures';
import {loadParseSeed} from './engine';
import {track} from './track';
import {progressBar, type Step} from './progress';

// one bar for a search: the game data (left out once it's here), then the search itself (one worker job: it fills at its
// usual pace). Usual times: a desktop, first visit (data 0.4 s on a fast line, a village search 0.3 s)
const STEPS: Step[] = [
    {name: 'Reading game data', short: 'Data', colour: 'blue', ms: 1000},
    {name: 'Searching', colour: 'green', ms: 500},
];

interface Start { id: string; x: number; y: number; z: number; lx: number; lz: number; cx: number; cz: number; d: number; info?: Record<string, string> | null }
interface FinderApi {
    loadFinderData(o: {version: string; onProgress: (t: string) => void}): Promise<{pack: unknown; version: string; id: string}>;
    FinderPool: new (pack: unknown) => {
        nearest(q: object): Promise<{starts: Start[]; reach: number}>;
        locate(q: object): Promise<{start: Start; pos: [number, number]; dist: number} | null>;
        terminate(): void;
    };
}
const loadApi = (): Promise<FinderApi> => import(/* @vite-ignore */ '/demo/finder-api.js');

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const fmt = (n: number) => Math.round(n).toLocaleString('en-GB');
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!));
/** Compass direction from a to b (north is −Z, east is +X). */
function direction(dx: number, dz: number) {
    if (Math.hypot(dx, dz) < 1) return '';
    const a = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
    return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
}

export function startFinder(root: HTMLElement, s: Structure, fixed: Variant | null) {
    const form = $<HTMLFormElement>('form', root), seedIn = $<HTMLInputElement>('[name=seed]', root), verIn = $<HTMLSelectElement>('[name=v]', root);
    const dimIn = root.querySelector<HTMLSelectElement>('[name=dim]'), typeIn = root.querySelector<HTMLSelectElement>('[name=type]');
    const xIn = $<HTMLInputElement>('[name=x]', root), zIn = $<HTMLInputElement>('[name=z]', root), nIn = $<HTMLSelectElement>('[name=n]', root);
    const status = progressBar($('.f-status', root)), list = $<HTMLOListElement>('.f-results', root), loc = $('.f-locate', root), btn = $<HTMLButtonElement>('button[type=submit]', root);

    // where the search runs: the page's own dimension, or another one the structure is also in (ruined portals: the Nether)
    const target = () => {
        const d = (dimIn?.value ?? s.dim) as Dim, other = s.alsoIn?.find(a => a.dim === d && d !== s.dim);
        return other ? {dim: d, set: other.set, ids: other.ids, variants: other.variants ?? []} : {dim: s.dim, set: s.set, ids: s.ids, variants: s.variants ?? []};
    };
    const fillTypes = () => {
        if (!typeIn) return;
        const keep = typeIn.value, t = target();
        typeIn.innerHTML = `<option value="any">Any</option>` + t.variants.map(v => `<option value="${esc(v.key)}">${esc(v.label)}</option>`).join('');
        typeIn.value = t.variants.some(v => v.key === keep) ? keep : 'any';
        typeIn.closest('.field')!.toggleAttribute('hidden', !t.variants.length);
    };

    // ---- the URL's state
    const h = new URLSearchParams(location.hash.slice(1));
    seedIn.value = h.get('seed') ?? '';
    if (h.get('v') && [...verIn.options].some(o => o.value === h.get('v'))) verIn.value = h.get('v')!;
    if (dimIn && h.get('dim') && [...dimIn.options].some(o => o.value === h.get('dim'))) dimIn.value = h.get('dim')!;
    fillTypes();
    if (typeIn && h.get('type')) { typeIn.value = h.get('type')!; if (!typeIn.value) typeIn.value = 'any'; }
    xIn.value = h.get('x') ?? '0'; zIn.value = h.get('z') ?? '0';
    if (h.get('n') && [...nIn.options].some(o => o.value === h.get('n'))) nIn.value = h.get('n')!;
    const save = () => {
        const p = new URLSearchParams();
        if (seedIn.value.trim()) p.set('seed', seedIn.value.trim());
        if (verIn.value !== '26.3') p.set('v', verIn.value);
        if (dimIn && dimIn.value !== s.dim) p.set('dim', dimIn.value);
        if (typeIn && typeIn.value !== 'any') p.set('type', typeIn.value);
        for (const [k, el] of [['x', xIn], ['z', zIn]] as const) if (Number(el.value)) p.set(k, String(Math.round(Number(el.value))));
        if (nIn.value !== '10') p.set('n', nIn.value);
        history.replaceState(null, '', p.size ? '#' + p : location.pathname + location.search);
    };
    form.addEventListener('input', save);
    dimIn?.addEventListener('change', () => { fillTypes(); save(); });

    // ---- the search
    let pool: InstanceType<FinderApi['FinderPool']> | null = null, poolKey = '', token = 0, loadedFor = '';
    const filterOf = (t: ReturnType<typeof target>): {ids?: string[]; field?: string; re?: string} => {
        const v = fixed ?? t.variants.find(x => x.key === typeIn?.value);
        if (!v) return {ids: t.ids};
        if (v.ids) return {ids: v.ids};
        return {ids: t.ids, field: v.field, re: v.re};
    };
    const labelOf = (st: Start, t: ReturnType<typeof target>) => {
        if (st.info?.ship === 'ship') return 'End city with a ship';
        if (s.slug === 'end-city') return 'End city';
        const v = t.variants.find(x => x.ids?.length === 1 && x.ids[0] === st.id);
        const extra = st.info?.start && /\/zombie\//.test(st.info.start) ? 'Zombie ' : st.info?.template && /giant_portal/.test(st.info.template) ? 'Giant ' : '';
        if (!v) return (extra + (extra ? s.name.toLowerCase() : s.name));
        const named = s.slug === 'abandoned-camp' || v.label.includes(' ') ? `${s.name} (${v.label.toLowerCase()})` : `${v.label} ${s.name.toLowerCase()}`;
        return (extra + (extra ? named.toLowerCase() : named)).replace(/^(\w)/, c => c.toUpperCase());
    };
    const copy = async (text: string, b: HTMLButtonElement) => {
        try { await navigator.clipboard.writeText(text); }
        catch { const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
        const was = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = was; }, 1400);
    };

    async function run() {
        const my = ++token;
        btn.disabled = true; list.innerHTML = ''; loc.textContent = '';
        try {
            const parseSeed = await loadParseSeed(), ps = parseSeed(seedIn.value);
            if (ps.random || !seedIn.value.trim()) { status.idle('Type a seed first (the number or text from your world\'s settings, or F3 / /seed in the game).'); return; }
            const seed = ps.seed, t = target(), x = Math.round(Number(xIn.value) || 0), z = Math.round(Number(zIn.value) || 0), n = Number(nIn.value) || 10;
            const api = await loadApi();
            status.start(loadedFor === verIn.value ? STEPS.slice(1) : STEPS);
            const data = await api.loadFinderData({version: verIn.value, onProgress: m => { if (my === token) status.loading(STEPS[0].name, m); }});
            loadedFor = verIn.value;
            if (my !== token) return;
            if (poolKey !== data.id) { pool?.terminate(); pool = new api.FinderPool(data.pack); poolKey = data.id; }
            status.at(STEPS[1].name, `Searching ${seedIn.value.trim() === seed ? 'seed ' + seed : `“${seedIn.value.trim()}” (seed ${seed})`} in Minecraft ${data.id}…`);
            const t0 = performance.now(), filter = filterOf(t);
            const locArg = typeIn && typeIn.value !== 'any' ? (filter.field ? null : filter.ids!.length === 1 ? filter.ids![0] : null) : fixed ? null : (t.dim === s.dim ? s.locate : t.ids.length === 1 ? t.ids[0] : null);
            const [near, game] = await Promise.all([
                pool!.nearest({seed, dim: t.dim, set: t.set, x, z, n, filter}),
                locArg ? pool!.locate({seed, dim: t.dim, set: t.set, ids: locArg.startsWith('#') ? t.ids : [locArg], x, y: 64, z}) : Promise.resolve(undefined),
            ]);
            if (my !== token) return;
            if (!near.starts.length && !near.reach) throw new Error('unknown structure set ' + t.set);   // not in this version's data (searched nowhere)
            show(near.starts, t, {seed, x, z, dim: t.dim, version: data.id});
            track('Structure find', {structure: s.slug, result: near.starts.length ? 'found' : 'none', dim: t.dim});
            const secs = ((performance.now() - t0) / 1000).toFixed(1);
            status.idle(near.starts.length ? `The ${near.starts.length === 1 ? 'nearest' : near.starts.length + ' nearest'} to X ${fmt(x)}, Z ${fmt(z)} in seed ${seed} (Minecraft ${data.id}), found in ${secs} s.`
                : `None within ${fmt(near.reach)} blocks of X ${fmt(x)}, Z ${fmt(z)}.`);
            if (game === undefined) loc.textContent = fixed ? 'In the game, /locate can\'t ask for this one (only the start\'s pieces show it).' : locArg === null && typeIn?.value !== 'any' ? 'In the game, /locate can\'t ask for this kind on its own.' : '';
            else if (game === null) loc.textContent = `In the game, /locate structure ${locArg} finds nothing within its search range from here.`;
            else loc.innerHTML = `In the game, <code>/locate structure ${esc(locArg!)}</code> from here answers <strong>${game.pos[0]}, ~, ${game.pos[1]}</strong> (${fmt(game.dist)} blocks away): the corner of the chunk the structure starts in.`
                + (near.starts[0] && (near.starts[0].cx !== game.start.cx || near.starts[0].cz !== game.start.cz) ? " The game searches region by region, so its answer isn't always the nearest one." : '');
        } catch (e) {
            if (my !== token) return;
            console.error(e);
            track('Structure find', {structure: s.slug, result: 'error'});
            // a structure that came after the version picked (trial chambers before 1.21, say): its set isn't in that version's data
            if (/unknown structure set/.test((e as Error).message ?? '')) status.idle(`There are no ${s.plural} in Minecraft ${verIn.value}: they came in a later version. Pick a newer one from the Version list.`, true);
            else status.idle(`Couldn't search: ${(e as Error).message}. The game data comes from Mojang's servers; check your connection and try again.`, true);
        } finally { if (my === token) btn.disabled = false; }
    }

    function show(starts: Start[], t: ReturnType<typeof target>, q: {seed: string; x: number; z: number; dim: Dim; version: string}) {
        const nether = q.dim === 'nether', end = q.dim === 'end';
        list.innerHTML = starts.map((st, i) => {
            const tp = `${nether ? '/execute in minecraft:the_nether run tp @s' : end ? '/execute in minecraft:the_end run tp @s' : '/tp @s'} ${st.x} ~ ${st.z}`;
            const ex = new URLSearchParams({seed: q.seed, x: String(st.x), z: String(st.z)});
            if (q.dim !== 'overworld') ex.set('dim', q.dim);
            if (q.version !== '26.3') ex.set('version', q.version);
            const dir = direction(st.x - q.x, st.z - q.z);
            return `<li class="f-row">
              <span class="f-n">${i + 1}</span>
              <span class="f-main"><span class="f-name">${esc(labelOf(st, t))}</span>
                <span class="f-xyz">X ${st.x}, Z ${st.z}</span>
                <span class="f-d muted">${fmt(st.d)} blocks${dir ? ' ' + dir : ''}</span></span>
              <span class="f-act"><button class="btn" type="button" data-tp="${esc(tp)}" aria-label="Copy the /tp command for X ${st.x}, Z ${st.z}">Copy /tp</button>
                <a class="btn" href="/explorer/#${ex}">Open in Explorer</a></span>
            </li>`;
        }).join('');
        for (const b of list.querySelectorAll<HTMLButtonElement>('[data-tp]')) b.addEventListener('click', () => copy(b.dataset.tp!, b));
    }

    form.addEventListener('submit', e => { e.preventDefault(); save(); run(); });
    $<HTMLButtonElement>('[data-random]', root)?.addEventListener('click', async () => { const ps = (await loadParseSeed())(''); seedIn.value = ps.seed; save(); run(); });
    if (seedIn.value.trim()) run();
}
