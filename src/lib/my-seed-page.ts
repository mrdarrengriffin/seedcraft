// src/lib/my-seed-page.ts — the Seed finder page's "Search my seed" mode (#10): the switch between the two modes, the chain
// editor (a start and steps), the estimate bar, and the places found (src/lib/my-seed.ts searches). State in the link:
// #mode=my&seed=<seed>&c=<chain>&v=<version>. The other mode keeps its own link while this one is closed.
import {ChainSearch, PRESETS, CLUSTERS, VARIANTS, SLIME_RANGE, FINDS, SPAWNER_MOBS, FIND_MAX, ORES, POPULAR_ITEMS, lootCatalog, lootDim, lootWords, lootSources, lootWorks, neverIn, itemName, enchName, structureName, tableStructure, type Catalog, encodeChain, decodeChain, type Chain, type Step, type Found, type Estimate} from './my-seed';
import {loadParseSeed} from './engine';
import {track} from './track';
import {miniMap, type MapPoint} from './seed-finder-map';
import {selectTab} from './mode-tabs';
import {choiceAccordion} from './accordion';
import {stepCard, drawSteps} from './steps';
import {itemIcons, standInIcon} from './item-icons';
import {combo, type ComboOption} from './combo';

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
    // the game version is the page's one field for both modes (#version: 'release', 'snapshot' or a version; the other mode's
    // script reads the link's v= and fills in the list); this mode's searches need Mojang's id for it
    const versionSel = $<HTMLSelectElement>('version');
    { // the link's version, before this mode rewrites the link (the list of versions comes later)
        const v = params.get('v') ?? '';
        if (/^(snapshot|[\w.-]{2,40})$/.test(v) && v !== 'release') {
            if (![...versionSel.options].some(o => o.value === v)) versionSel.append(h('option', {value: v, 'data-early': '', text: v}));
            versionSel.value = v;
        }
    }
    let manifest: Promise<any> | null = null;
    const versionId = async () => {
        const v = versionSel.value;
        if (v !== 'release' && v !== 'snapshot') return v;
        manifest ??= fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {cache: 'no-store'}).then(r => r.json()).catch(() => { manifest = null; return null; });
        return (await manifest)?.latest?.[v] ?? (v === 'release' ? '26.4' : Promise.reject(new Error('Mojang\'s version list couldn\'t be read')));
    };
    let STRUCTURES: any[] = [], BIOMES: string[] = [];
    let listed: Promise<void> | null = null;   // the lists below, loaded once this mode opens

    let isMy = false;
    const setMode = (my: boolean, write = true) => {
        if (write && my === isMy) return;
        isMy = my;
        document.documentElement.classList.remove('sf-my');   // the link's mode, shown before this ran (the page's inline script)
        selectTab($(my ? 'modeMy' : 'modeMany'));   // the tabs and their panels (src/components/ModeTabs.astro)
        $('mySeedWrap').hidden = !my; $('worldTypeWrap').hidden = my;   // this mode searches Default worlds only
        if (my && write) manyHash = location.hash;   // the other mode's link, kept for coming back (before this mode writes its own)
        if (my) { lists(); changed(); }
        if (!write || my) return;
        // back to the other mode's link, with the version as it is now (it is shared)
        const p = new URLSearchParams(manyHash.slice(1));
        if (versionSel.value === 'release') p.delete('v'); else p.set('v', versionSel.value);
        history.replaceState(null, '', p.toString() ? '#' + p : location.pathname);
    };
    function writeLink() {
        if (!isMy) return;
        const p = new URLSearchParams({mode: 'my'});
        const seed = $<HTMLInputElement>('mySeedIn').value.trim(); if (seed) p.set('seed', seed);
        p.set('c', encodeChain(chain));
        if (versionSel.value !== 'release') p.set('v', versionSel.value);
        history.replaceState(null, '', '#' + p);
    }
    /** After any change to the seed, version or chain: the link, and a new estimate soon. */
    const changed = () => {
        writeLink(); scheduleEstimate();
        const p = PRESETS.find(x => x.key === presetKey);   // a preset's steps, changed: its name in the box says so
        if (p && !presetEdited && encodeChain(chain) !== encodeChain(p.chain)) { presetEdited = true; showPreset(); }
    };
    $('modeMy').addEventListener('click', () => setMode(true));
    $('modeMany').addEventListener('click', () => setMode(false));
    // (the arrow keys, Home and End: src/lib/mode-tabs.ts, which clicks the tab they land on)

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
    versionSel.addEventListener('change', () => { if (isMy) changed(); });

    // controls get ids from their step and label, so focus stays put when the steps are drawn again after a change
    let scope = '';
    const idOf = (label: string) => `st-${scope}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const select = (opts: [string, string][], value: string | undefined, on: (v: string) => void, label: string) =>
        h('label', {class: 'field', for: idOf(label)}, h('span', {class: 'label', text: label}),
            h('select', {id: idOf(label), onchange: (e: Event) => on((e.target as HTMLSelectElement).value)}, ...opts.map(([v, t]) => h('option', {value: v, selected: v === value, text: t}))));
    const clampR = (v: string) => Math.min(30000, Math.max(16, Math.round(+v || 500)));
    // which step cards are open: kept in step order; a chain from a preset or the link opens them all when it's short
    let open: boolean[] = chain.steps.map(() => chain.steps.length <= 2);
    let lastEstimate: Estimate | null = null;
    // ---- the chest step's items: every item a container's loot table can give, from the game version's own tables (read once
    // a chain has a chest step: src/lib/my-seed.ts lootCatalog, demo/loot-catalog.js)
    let cat: Catalog | null = null, catFor = '', catNote = '', catWait = 2000;
    async function needCatalog() {
        if (!chain.steps.some(s => s.k === 'loot')) return;
        const v = await versionId().catch(() => '');
        if (!v || v === catFor || catFor === v + ' failed') return;   // (after a failure: the timer below asks again)
        catFor = v; cat = null;
        if (!lootWorks(v)) { catNote = 'Chest loot works on 1.21 and later: pick a newer version.'; renderSteps(); return; }
        catNote = 'Reading the game\'s loot tables…'; renderSteps();
        try { const c = await lootCatalog(v); if (catFor === v) { cat = c; catNote = ''; catWait = 2000; renderSteps(); scheduleEstimate(); } }
        catch (e) {
            if (catFor !== v) return;
            // asked again after a pause that grows, not straight away: drawing the steps asks for the tables, so an immediate
            // retry kept the page asking Mojang hundreds of times a second while it couldn't be reached
            catFor = v + ' failed'; catNote = `The loot tables couldn't be read (${e instanceof Error ? e.message : 'error'}). Trying again shortly…`; renderSteps();
            setTimeout(() => { if (catFor === v + ' failed') { catFor = ''; needCatalog(); } }, catWait);
            catWait = Math.min(catWait * 2, 30000);
        }
    }
    const GROUPS: [string, RegExp][] = [
        ['Tools and weapons', /_(sword|axe|pickaxe|shovel|hoe)$|^(bow|crossbow|trident|mace|shield|fishing_rod|shears|flint_and_steel|carrot_on_a_stick|brush|spyglass|compass|clock|lead)$/],
        ['Armour', /_(helmet|chestplate|leggings|boots)$|horse_armor$|^(elytra|saddle)$/],
        ['Books and enchanting', /book|experience_bottle|lapis_lazuli$/],
        ['Ores, ingots and gems', /ingot$|nugget$|^(diamond|emerald|coal|redstone|quartz|amethyst_shard|echo_shard|ancient_debris|netherite_scrap|heart_of_the_sea)$|^raw_/],
        ['Smithing templates', /smithing_template$/],
        ['Music discs and horns', /music_disc|disc_fragment|goat_horn/],
        ['Food', /apple$|bread|carrot$|potato$|beetroot|melon|pumpkin_pie|cookie|stew$|cod$|salmon$|beef$|porkchop$|chicken$|mutton$|rabbit$|berries$|cake$|honey|wheat$|^kelp|dried_kelp|^sugar$|egg$/],
    ];
    const groupOf = (id: string) => GROUPS.find(([, re]) => re.test(id))?.[0] ?? 'Blocks and everything else';
    /** The item picker: one searchable dropdown (src/lib/combo.ts), its list in groups with the quick picks first, each item
     *  with its icon; typing narrows it. */
    function itemFields(s: Step, set: (p: Partial<Step>) => void) {
        const item = s.s ?? 'enchanted_golden_apple';
        const ids = () => cat ? cat.items().filter(x => x.tables.some(t => tableStructure(t))).map(x => x.id.replace('minecraft:', '')) : [...new Set([...POPULAR_ITEMS, item])];
        const cap = (id: string) => itemName(id)[0].toUpperCase() + itemName(id).slice(1);
        const options = (): ComboOption[] => {
            const all = ids(), popular = POPULAR_ITEMS.filter(id => all.includes(id)), rest = all.filter(id => !popular.includes(id)).sort((a, b) => itemName(a).localeCompare(itemName(b)));
            const order = [...GROUPS.map(g => g[0]), 'Blocks and everything else'];
            return [...popular.map(id => ({value: id, label: cap(id), group: 'Popular'})),
                ...rest.map(id => ({value: id, label: cap(id), group: groupOf(id)})).sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))];
        };
        return [combo({id: idOf('item'), label: 'Item', value: item, options, placeholder: cat ? `${ids().length} items: type to narrow` : 'Loading the items…',
            onPick: v => set({s: v, v: undefined, n: undefined, w: undefined}),
            icons: (values, some) => {
                // streamed in as they arrive, misses asked again; an item still without one gets a stand-in, never a blank
                const strip = (got: Record<string, string>) => Object.fromEntries(Object.entries(got).map(([k, u]) => [k.replace('minecraft:', ''), u]));
                return itemIcons(values.map(v => 'minecraft:' + v), some && (got => some(strip(got))))
                    .then(got => { const out = strip(got); for (const v of values) out[v] ||= standInIcon(); return out; });
            }})];
    }
    /** Enchanted or not (and which enchantment, and how high) for an item a table can enchant. */
    function enchFields(s: Step, set: (p: Partial<Step>) => void) {
        const item = s.s ?? 'enchanted_golden_apple', info = cat?.items().find(x => x.id === 'minecraft:' + item);
        if (!info?.ench.size) return [];
        const book = item === 'enchanted_book', ench = [...info.ench].map(e => e.replace('minecraft:', '')).sort((a, b) => enchName(a).localeCompare(enchName(b)));
        const max = s.v && s.v !== '*' ? cat!.maxLevel(s.v) : 1;
        const opts: [string, string][] = [['', book ? 'Any enchantment' : 'Enchanted or not'], ...(book ? [] : [['*', 'Enchanted (any)'] as [string, string]]), ...ench.map(e => [e, enchName(e)] as [string, string])];
        const pickE = (v: string) => set({v: v || undefined, n: undefined});
        return [
            // a long list (an enchanted book's) is a searchable dropdown too; a short one stays a plain select
            opts.length > 12 ? combo({id: idOf('enchantment'), label: 'Enchantment', value: s.v ?? '', onPick: pickE,
                options: () => opts.map(([value, label], k) => ({value, label, group: k < (book ? 1 : 2) ? 'Any' : 'Enchantments'}))}) : select(opts, s.v ?? '', pickE, 'Enchantment'),
            max > 1 ? select([['1', 'Any level'], ...Array.from({length: max - 1}, (_, k) => [String(k + 2), `${['', 'I', 'II', 'III', 'IV', 'V'][k + 2] ?? k + 2} or better`] as [string, string])],
                String(s.n ?? 1), v => set({n: +v > 1 ? +v : undefined}), 'Level') : null,
        ];
    }
    /** Which structures' containers can hold it, and whether the step before's can't. */
    function lootNote(s: Step, i: number) {
        if (!cat) return h('p', {class: 'note full', text: catNote});
        const src = lootSources(cat, s.s ?? 'enchanted_golden_apple', s.v).map(([k]) => structureName(k, true));
        const a = chain.steps[typeof s.f === 'number' ? s.f : i - 1], never = a?.k === 'structure' ? neverIn(cat, s, a.s!) : null;
        return h('p', {class: never ? 'note warn full' : 'note full', text: never ? never + '. Pick one of those as the step before.' : src.length ? `Found in: ${src.join(', ')}.` : 'No structure\'s containers hold that.'});
    }
    /** A step in words, for its card's heading: "A village within 1,500 blocks of the start". */
    const article = (t: string) => (/^[aeiou]/i.test(t) ? 'An ' : 'A ') + t;
    function stepWords(s: Step, i: number) {
        const S = STRUCTURES.find(x => x.key === s.s);
        const what = s.k === 'biome' ? pretty(s.b ?? 'plains')
            : s.k === 'cluster' ? `${['', '', 'Two', 'Three', 'Four'][s.n ?? 2] ?? s.n} ${CLUSTERS[s.s!]?.label ?? 'structures'} close together`
            : s.k === 'slime' ? ((s.n ?? 1) === 1 ? 'A slime chunk' : `${s.n} slime chunks within ${SLIME_RANGE} blocks of one spot`)
            : s.k === 'height' ? (s.m === 'island' ? 'An island' : `Ground at or ${s.m === 'below' ? 'below' : 'above'} y ${s.y ?? (s.m === 'below' ? 40 : 150)}`)
            : s.k === 'find' ? article((FINDS[s.s ?? 'dungeon']?.label ?? 'find').toLowerCase())
                + (!s.v ? '' : (s.s ?? 'dungeon') === 'dungeon' ? ` with a ${SPAWNER_MOBS[s.v]?.label.toLowerCase()} spawner` : ` (${FINDS[s.s!]?.kinds?.[s.v]?.label.toLowerCase() ?? s.v})`)
            : s.k === 'ore' ? (ORES[s.s ?? 'diamond']?.label ?? 'Ore') + ((s.n ?? 1) > 1 ? ` (a vein of ${s.n} or more)` : '')
            : s.k === 'loot' ? `A chest with ${lootWords(s)}`
            : (S ? article(S.label.toLowerCase()) : 'A structure') + (s.v ? ` (${VARIANTS[s.s!]?.find(v => v.key === s.v)?.label.toLowerCase() ?? s.v})` : '');
        const from = s.f === undefined ? (i ? `step ${i}` : 'the start') : s.f === 'start' ? 'the start' : typeof s.f === 'number' ? `step ${s.f + 1}`
            : s.f === 's' ? 'the world spawn' : s.f === 'o' ? '0, 0' : `${s.f[0]}, ${s.f[1]}`;
        return `${what} within ${nf.format(s.r)} blocks${(s.k === 'ore' && ORES[s.s ?? 'diamond']?.dim === 'nether') || (s.k === 'loot' && lootDim(s, cat) === 'nether') ? ' (in the Nether)' : ''} of ${from}`;
    }
    // the chain's cards (src/components/Steps.astro, src/lib/steps.ts)
    function renderSteps() {
        drawSteps($('mySteps'), chain.steps.map((s, i) => {
            scope = String(i);
            const set = (patch: Partial<Step>) => { Object.assign(s, patch); renderSteps(); changed(); };
            const say = () => card.say(stepWords(s, i));
            const what = s.k === 'biome'
                ? select(BIOMES.map(b => [b, pretty(b)]), s.b, v => set({b: v}), 'Biome')
                : s.k === 'cluster'
                    ? select(Object.entries(CLUSTERS).map(([k, c]) => [k, pretty(c.label)]), s.s, v => set({s: v}), 'Of')
                    : s.k === 'slime'
                        ? select([['1', 'One slime chunk'], ...[20, 25, 30].map(n => [String(n), `${n} within ${SLIME_RANGE} blocks of one spot (a farm)`] as [string, string])],
                            String(s.n ?? 1), v => set({n: +v}), 'How many')
                        : s.k === 'find'
                            ? select(Object.entries(FINDS).map(([k, f]) => [k, f.label]), s.s ?? 'dungeon', v => set({s: v, v: undefined}), 'Find')
                        : s.k === 'ore'
                            ? select(Object.entries(ORES).map(([k, o]) => [k, o.label + (o.dim === 'nether' ? ' (Nether)' : '')]), s.s ?? 'diamond', v => set({s: v, n: (ORES[v]?.veins[(s.n ?? 1) - 1] ?? 0) > 0 ? s.n : 1}), 'Block')
                        : s.k === 'loot' ? null
                        : s.k === 'height'
                            ? select([['above', 'At or above a height'], ['below', 'At or below a height'], ['island', 'An island']],
                                s.m ?? 'above', v => set({m: v as Step['m'], y: v === 'island' ? undefined : s.y ?? (v === 'below' ? 40 : 150)}), 'Ground')
                            : select(STRUCTURES.map(x => [x.key, x.label]), s.s, v => set({s: v, v: undefined}), 'Structure');
            const extra = s.k === 'cluster'
                ? select([['4', 'Four (quad)'], ['3', 'Three (triple)'], ['2', 'Two (double)']], String(s.n ?? 2), v => set({n: +v}), 'How many')
                : s.k === 'height' && s.m !== 'island'
                    ? h('label', {class: 'field', for: idOf('y')}, h('span', {class: 'label', text: 'Y'}),
                        h('input', {id: idOf('y'), type: 'number', min: -64, max: 320, step: 1, value: s.y ?? (s.m === 'below' ? 40 : 150),
                            oninput: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (v !== '' && Number.isFinite(+v)) { s.y = Math.min(320, Math.max(-64, Math.round(+v))); say(); changed(); } },
                            onchange: (e: Event) => set({y: Math.min(320, Math.max(-64, Math.round(+(e.target as HTMLInputElement).value || 0)))})}))
                : s.k === 'ore'
                    ? select([['1', 'Any (one block or more)'], ...[2, 3, 4, 6, 8].filter(n => (ORES[s.s ?? 'diamond']?.veins[n - 1] ?? 0) > 0 || n === s.n).map(n => [String(n), `A vein of ${n} or more`] as [string, string])], String(s.n ?? 1), v => set({n: +v}), 'How many')
                : s.k === 'find' && FINDS[s.s ?? 'dungeon']?.kinds
                    ? select([['', 'Any'], ...Object.entries(FINDS[s.s ?? 'dungeon'].kinds!).map(([k, m]) => [k, m.label] as [string, string])], s.v ?? '', v => set({v: v || undefined}), FINDS[s.s ?? 'dungeon'].kindLabel ?? 'Kind')
                : s.k === 'structure' && VARIANTS[s.s!] ? select([['', 'Any'], ...VARIANTS[s.s!].map(v => [v.key, v.label] as [string, string])], s.v ?? '', v => set({v: v || undefined}), 'Type') : null;
            // a chest step: where it looks (its item's dimension unless picked)
            const where = s.k === 'loot' ? [...itemFields(s, set), ...enchFields(s, set),
                select([['', `Usual (${lootDim({...s, w: undefined}, cat) === 'nether' ? 'Nether' : 'Overworld'})`], ['overworld', 'The Overworld'], ['nether', 'The Nether']], s.w ?? '', v => set({w: (v || undefined) as Step['w']}), 'In')] : null;
            const lootInfo = s.k === 'loot' ? lootNote(s, i) : null;
            // the distance: typing changes the chain (and the estimate) without rebuilding the editor; leaving the box tidies it
            const r = h('label', {class: 'field', for: idOf('within')}, h('span', {class: 'label', text: 'Within (blocks)'}),
                h('input', {id: idOf('within'), type: 'number', min: 0, max: s.k === 'find' || s.k === 'ore' || s.k === 'loot' ? FIND_MAX : 30000, step: s.k === 'find' || s.k === 'ore' || s.k === 'loot' ? 10 : 50, value: s.r,
                    oninput: (e: Event) => { const v = (e.target as HTMLInputElement).value; if (+v >= 16) { s.r = clampR(v); say(); changed(); } },
                    onchange: (e: Event) => set({r: clampR((e.target as HTMLInputElement).value)})}));
            // what the distance is measured from: the step before (relative), an earlier step, the start, or a fixed place (absolute)
            const fromVal = s.f === undefined ? '' : typeof s.f === 'number' ? 'n' + s.f : Array.isArray(s.f) ? 'p' : s.f;
            // (a slower step only near an earlier step)
            const from = select([['', i ? `Step ${i} (the step before)` : 'The start'],
                ...(i && s.k !== 'find' && s.k !== 'ore' && s.k !== 'loot' ? [['start', 'The start'] as [string, string]] : []),
                ...Array.from({length: Math.max(0, i - 1)}, (_, k) => ['n' + k, `Step ${k + 1}`] as [string, string]),
                ...(s.k === 'find' || s.k === 'ore' || s.k === 'loot' ? [] : [['s', 'The world spawn'], ['o', '0, 0'], ['p', 'A point…']] as [string, string][])], fromVal,
                v => set({f: v === '' ? undefined : v[0] === 'n' ? +v.slice(1) : v === 'p' ? [0, 0] : v as 'start' | 's' | 'o'}), 'From');
            const pt = Array.isArray(s.f) ? h('label', {class: 'field', for: idOf('xz')}, h('span', {class: 'label', text: 'X, Z'}),
                h('input', {id: idOf('xz'), type: 'text', value: s.f.join(', '), placeholder: 'e.g. 1200, -800',
                    oninput: (e: Event) => { const p = parsePoint((e.target as HTMLInputElement).value); if (p) { s.f = p; say(); changed(); } },
                    onchange: (e: Event) => set({f: parsePoint((e.target as HTMLInputElement).value) ?? [0, 0]})})) : null;
            // a card on the chain: its number on the line, what it looks for in words (and the estimate's note for it) as the
            // heading; open it to change it
            const card = stepCard({n: i + 1, words: stepWords(s, i), open: open[i] ?? true,
                extra: [h('p', {class: 'est', 'data-est': i, 'aria-live': 'polite'})],
                fields: [select([['structure', 'A structure'], ['biome', 'A biome patch'], ['cluster', 'A cluster (for a farm)'], ['slime', 'Slime chunks'], ['height', 'Terrain height'],
                    ...(i ? [['find', 'Dungeons, lakes… (slower)'], ['ore', 'Ores (slower)'], ['loot', 'Chest loot (slower)']] as [string, string][] : [])], s.k,
                    v => set({s: undefined, b: undefined, v: undefined, n: undefined, m: undefined, y: undefined, w: undefined,
                        ...(v === 'biome' ? {k: 'biome', b: s.b ?? 'mushroom_fields'} : v === 'cluster' ? {k: 'cluster', s: 'swamp_hut', n: 4}
                            : v === 'slime' ? {k: 'slime', n: 1} : v === 'height' ? {k: 'height', m: 'above', y: 150}
                            : v === 'find' ? {k: 'find', s: 'dungeon', r: Math.min(s.r, 200), f: typeof s.f === 'number' ? s.f : undefined}
                            : v === 'ore' ? {k: 'ore', s: 'diamond', n: 1, r: Math.min(s.r, 100), f: typeof s.f === 'number' ? s.f : undefined}
                            : v === 'loot' ? {k: 'loot', s: 'enchanted_golden_apple', w: undefined, r: Math.min(s.r, 150), f: typeof s.f === 'number' ? s.f : undefined} : {k: 'structure', s: 'village'})}), 'Find'),
                what, extra, ...(where ?? []), r, from, pt, lootInfo],
                remove: chain.steps.length > 1 ? {label: `Remove step ${i + 1}`, onClick: () => {
                    chain.steps.splice(i, 1); open.splice(i, 1);
                    for (const x of chain.steps) if (typeof x.f === 'number') x.f = x.f === i ? undefined : x.f > i ? x.f - 1 : x.f;
                    renderSteps(); changed(); }} : undefined,
                onToggle: o => { open[i] = o; }});
            return card.item;
        }), 'st-');
        $<HTMLButtonElement>('myAdd').disabled = chain.steps.length >= 8;
        needCatalog();
        lastEstimate && stepNotes(lastEstimate);   // the notes the last estimate wrote, until the next one is in
    }
    $('myAdd').addEventListener('click', () => {
        chain.steps.push({k: 'structure', s: 'village', r: 500}); open[chain.steps.length - 1] = true; renderSteps(); changed();
        document.getElementById(`st-${chain.steps.length - 1}-find`)?.focus();
    });
    // the presets (in the page from the start): picking one folds the box to one line naming it; an edit after that says so
    // (an accordion: src/components/Accordion.astro, src/lib/accordion.ts)
    let presetKey: string | null = params.get('c') ? null : PRESETS[4].key, presetEdited = false;
    const presetBox = choiceAccordion($<HTMLDetailsElement>('myPresetBox'), key => {
        const p = PRESETS.find(x => x.key === key)!;
        chain = structuredClone(p.chain); open = chain.steps.map(() => chain.steps.length <= 2);
        presetKey = p.key; presetEdited = false; showPreset(); presetBox.fold();
        lastEstimate = null; showStart(); renderSteps(); changed(); track('My seed preset', {preset: p.key});
        $('h-chain').scrollIntoView({block: 'nearest'});
    });
    function showPreset() {
        const p = PRESETS.find(x => x.key === presetKey);
        presetBox.show(presetKey, p?.label ?? null, presetEdited, params.get('c') ? 'your own steps (from the link)' : `${PRESETS.length} ready-made searches`);
    }
    showPreset();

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
        const seed = (await loadParseSeed())(raw).seed, version = await versionId(), key = seed + '|' + version;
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
    const stepNotes = (e: Estimate | null) => (lastEstimate = e, document.querySelectorAll<HTMLElement>('#mySteps [data-est]')).forEach(el => {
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
    // (a block's own place: to its y, e.g. an ore block)
    const tp = (f: Found) => { const at = `${f.x} ${f.block && f.y !== undefined ? f.y : '~'} ${f.z}`;
        return f.dim === 'overworld' ? `/tp @s ${at}` : `/execute in minecraft:${f.dim === 'nether' ? 'the_nether' : 'the_end'} run tp @s ${at}`; };
    const explorer = (seed: string, f: Found) => `/explorer/#seed=${encodeURIComponent(seed)}&x=${f.x}&z=${f.z}&dist=${f.label.match(/cluster|huts|monuments|outposts/) ? 900 : 600}${f.dim !== 'overworld' ? '&dim=' + f.dim : ''}`;
    let shown = 0;
    function place(seed: string, path: Found[]) {
        shown++; $('myNone').hidden = true;
        const total = path.reduce((a, f) => a + f.d, 0);
        // the map: the steps' finds in the Overworld, numbered as in the list and joined in order; a cluster's members; the
        // start when it's a fixed place
        const pts: MapPoint[] = [];
        if (chain.start !== 's') pts.push({...(Array.isArray(chain.start) ? {x: chain.start[0], z: chain.start[1]} : {x: 0, z: 0}), kind: 'origin', label: 'The start'});
        path.forEach((f, k) => {
            if (f.dim !== 'overworld') return;
            for (const m of f.members ?? []) pts.push({x: m.x, z: m.z, kind: 'cluster', label: m.label});
            pts.push({x: f.x, z: f.z, kind: 'step', label: f.label, n: k + 1});
        });
        $('myResults').append(h('li', {class: 'result place'},
            h('div', {class: 'row between'}, h('strong', {text: `Place ${shown}`}), h('span', {class: 'note', text: `${nf.format(Math.round(total))} blocks in all`})),
            h('div', {class: 'res-body'}, pts.length ? miniMap(pts, {path: true}) : null, h('ol', {}, ...path.map(f => h('li', {},
                h('span', {text: `${f.label} at `}), h('span', {class: 'pt', text: f.block && f.y !== undefined ? `${f.x}, ${f.y}, ${f.z}` : `${f.x}, ${f.z}`}), f.dim !== 'overworld' ? h('span', {class: 'note', text: ` (${f.dim === 'nether' ? 'Nether' : 'End'})`}) : null,
                h('span', {class: 'note', text: ` · ${nf.format(Math.round(f.d))} blocks from ${f.of ?? 'the step before'}`}),
                f.detail ? h('div', {class: 'note', text: f.detail}) : null,
                f.members ? h('div', {class: 'note', text: f.members.map(m => `${m.label} ${m.x}, ${m.z}`).join(' · ')}) : null,
                h('span', {class: 'acts'}, h('a', {href: explorer(seed, f), text: 'Open in Explorer'}),
                    h('button', {class: 'btn ghost', type: 'button', text: 'Copy /tp', onclick: () => navigator.clipboard?.writeText(tp(f)).then(() => status(`Copied: ${tp(f)}`))}))))))));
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
