// Data packs over the game's data, the way the game loads them (#29). Nothing here is fetched or stored: the packs come from
// the visitor (a zip, a folder, their world's datapacks/), and the merged files go to exact.js packWorldgen like the jar's.
//
//   const pack = await readPack(file)              // a zip (File/Blob), or a Map of a folder's files (paths from its root)
//   checkPack(pack, '26.3')                         // → [{level: 'error'|'warn'|'info', text}]: what the port can't generate
//   const files = mergePacks(jarFiles, [a, b], '26.3')   // the game's files with the packs over them, in load order
//
// Load order: the last pack wins (the top of the game's pack list). A pack's file replaces the one below it, except tags,
// whose values add up unless the pack says "replace": true (TagLoader). A pack's pack.mcmeta "filter" hides the files of
// the packs below it that match (FallbackResourceManager), and its "overlays" lay folders over its own root for the game
// versions they name, the later over the earlier (OverlayedPackResources).
import {readZip} from './jar.js';
import {SUPPORTED_FEATURE_TYPES, NON_WORLDGEN_FEATURE_TYPES} from './vanilla/version.js';
import {SUPPORTED_DF_TYPES} from './vanilla/density.js';
import {STRUCTURE_TYPES} from './vanilla/structures/types.js';

/** The data pack format (major) of each game version the generator supports. */
export const PACK_FORMATS = {'26.3': 121, '26.4': 129};

const dec = new TextDecoder(), enc = new TextEncoder();
const parse = b => { try { return JSON.parse(dec.decode(b)); } catch { return null; } };
const major = f => Array.isArray(f) ? f[0] : typeof f === 'number' ? f : null;
const isTag = n => /^data\/[^/]+\/tags\//.test(n);

/** A data pack from a zip (File/Blob) or a folder's files (Map path → bytes, paths from the folder). The pack's root is
 *  where its pack.mcmeta is (a zip made by zipping the folder has it one level down). → {name, meta, files: Map}. */
export async function readPack(src, name = null) {
    const all = src instanceof Map ? src : await readZip(src, n => /(^|\/)(pack\.mcmeta|data\/.+)$/.test(n) && !n.startsWith('__MACOSX/'));
    const mc = [...all.keys()].filter(n => /(^|\/)pack\.mcmeta$/.test(n)).sort((a, b) => a.length - b.length)[0];
    if (!mc) throw new Error("This isn't a data pack (it has no pack.mcmeta).");
    const root = mc.slice(0, -'pack.mcmeta'.length), meta = parse(all.get(mc)) ?? {}, files = new Map();
    for (const [n, b] of all) if (n.startsWith(root) && n !== mc) files.set(n.slice(root.length), b);
    return {name: name ?? (meta.pack?.id || root.replace(/\/$/, '') || 'data pack'), meta, files};
}

/** The pack formats a pack says it supports: [min, max] (majors), or null if it doesn't say. */
export function packFormats(meta) {
    const p = meta?.pack ?? {}, s = p.supported_formats;
    const lo = major(p.min_format) ?? (Array.isArray(s) ? s[0] : s?.min_inclusive ?? (typeof s === 'number' ? s : null)) ?? major(p.pack_format);
    const hi = major(p.max_format) ?? (Array.isArray(s) ? s[1] : s?.max_inclusive ?? (typeof s === 'number' ? s : null)) ?? major(p.pack_format);
    return lo == null || hi == null ? null : [lo, hi];
}
const overlayApplies = (e, format) => {
    const f = e.formats, lo = major(e.min_format) ?? (Array.isArray(f) ? f[0] : f?.min_inclusive ?? (typeof f === 'number' ? f : null));
    const hi = major(e.max_format) ?? (Array.isArray(f) ? f[1] : f?.max_inclusive ?? (typeof f === 'number' ? f : null));
    return lo != null && hi != null && format >= lo && format <= hi;
};
/** A pack's data/ files for a game version: its root, then the overlays that apply, each over the ones before. */
export function packData(pack, version) {
    const format = PACK_FORMATS[version], dirs = [''];
    for (const e of pack.meta?.overlays?.entries ?? []) if (typeof e?.directory === 'string' && overlayApplies(e, format)) dirs.push(e.directory + '/');
    const out = new Map();
    for (const d of dirs) for (const [n, b] of pack.files) if (n.startsWith(d + 'data/') && (d || !dirs.slice(1).some(o => n.startsWith(o)))) out.set(n.slice(d.length), b);
    return out;
}

/** The game's files (Map 'data/…' → bytes, as jar.js reads them) with the packs over them, in load order (last wins). */
export function mergePacks(base, packs, version) {
    const out = new Map(base), tags = new Map();   // tags: merged values so far (parsed), written out at the end
    const tagValues = n => { if (!tags.has(n)) tags.set(n, out.has(n) ? [...(parse(out.get(n))?.values ?? [])] : null); return tags.get(n); };
    for (const pack of packs) {
        // its filter: the matching files of the packs below it (and the game's) are gone
        const block = (pack.meta?.filter?.block ?? []).map(p => ({ns: p.namespace ? new RegExp(p.namespace) : null, path: p.path ? new RegExp(p.path) : null}));
        if (block.length) for (const n of [...out.keys(), ...tags.keys()]) {
            const m = /^data\/([^/]+)\/(.+)$/.exec(n);
            if (m && block.some(b => (!b.ns || b.ns.test(m[1])) && (!b.path || b.path.test(m[2])))) { out.delete(n); tags.set(n, null); }
        }
        for (const [n, b] of packData(pack, version)) {
            if (!isTag(n)) { out.set(n, b); continue; }
            const t = parse(b);
            if (!t || !Array.isArray(t.values)) continue;   // the game skips a tag file it can't read
            const prev = tagValues(n);
            tags.set(n, t.replace || !prev ? [...t.values] : [...prev, ...t.values]);
        }
    }
    for (const [n, values] of tags) if (values) out.set(n, enc.encode(JSON.stringify({values})));
    return out;
}

/** The first two entries of a multi_noise biome list, for different biomes and the same offset, whose climate ranges overlap
 *  in every parameter ([i, j]), or null: what 26.4's Climate.ParameterList refuses. A range overlaps another when they're
 *  equal or share more than an edge (after the game's rounding to 1/10000). */
export function overlapIn(list) {
    const q = v => Math.trunc(Math.fround(Math.fround(v) * 10000));
    const r = p => (Array.isArray(p) ? p : [p, p]).map(q), P = ['temperature', 'humidity', 'continentalness', 'erosion', 'depth', 'weirdness'];
    const pts = list.map(e => ({b: String(e?.biome), off: q(e?.parameters?.offset ?? 0), rs: P.map(k => r(e?.parameters?.[k] ?? 0))}));
    const over = ([a, b], [c, d]) => (a === c && b === d) || Math.max(a, c) < Math.min(b, d);
    for (let i = 0; i < pts.length; i++) for (let k = i + 1; k < pts.length; k++)
        if (pts[i].b !== pts[k].b && pts[i].off === pts[k].off && pts[i].rs.every((x, t) => over(x, pts[k].rs[t]))) return [i, k];
    return null;
}

// ---- what the port can generate
const CARVERS = new Set(['cave', 'nether_cave', 'canyon']);
const unNs = t => String(t).replace(/^minecraft:/, '');
/** Problems a pack would cause: the version it was made for, mods it needs (a type or condition from another namespace),
 *  and the game's types the port doesn't implement. Errors mean the world can't be generated exactly. */
export function checkPack(pack, version) {
    const out = [], seen = new Set(), add = (level, text) => { if (!seen.has(text)) { seen.add(text); out.push({level, text}); } };
    const f = packFormats(pack.meta), format = PACK_FORMATS[version];
    if (f && (format < f[0] || format > f[1])) add('warn', `Made for a different game version (pack format ${f[0] === f[1] ? f[0] : f[0] + '–' + f[1]}; ${version} uses ${format}).`);
    const mods = new Set(), unknown = new Map();
    const note = (kind, t) => { const s = String(t); if (s.includes(':') && !s.startsWith('minecraft:')) mods.add(s.split(':')[0]); else (unknown.get(kind) ?? unknown.set(kind, new Set()).get(kind)).add(unNs(s)); };
    for (const [n, b] of packData(pack, version)) {
        const m = /^data\/[^/]+\/worldgen\/([^/]+)\//.exec(n);
        if (!n.endsWith('.json') || (!m && !/^data\/[^/]+\/dimension\//.test(n))) continue;   // the game reads only .json there
        const j = parse(b);
        if (!j) { add('warn', `A file can't be read: ${n}`); continue; }
        if (j['fabric:load_conditions'] || j['neoforge:conditions'] || j['forge:conditions']) add('info', 'Has settings for mod loaders, which the game itself ignores (so does Seedcraft).');
        const kind = m?.[1];
        // 26.4 refuses a dimension whose biome list has two biomes over the same climate (Climate.ParameterList validate)
        if (!kind && version === '26.4' && Array.isArray(j.generator?.biome_source?.biomes)) {
            const o = overlapIn(j.generator.biome_source.biomes);
            if (o) add('error', `Its ${n.split('/').at(-1).replace(/\.json$/, '')} dimension lists two biomes for the same climate (entries ${o[0]} and ${o[1]}), which 26.4 refuses to load.`);
        }
        if (kind === 'configured_feature' || kind === 'feature') { const t = unNs(j.type ?? ''); if (t && !SUPPORTED_FEATURE_TYPES.has(t) && !NON_WORLDGEN_FEATURE_TYPES.has(t)) note('feature', j.type); }
        if (kind === 'structure' && j.type && !(unNs(j.type) in STRUCTURE_TYPES)) note('structure', j.type);
        if (kind === 'configured_carver' || kind === 'carver') { if (j.type && !CARVERS.has(unNs(j.type))) note('carver', j.type); }
        if (kind === 'density_function' || kind === 'noise_settings') {
            const walk = v => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) return v.forEach(walk);
                if (typeof v.type === 'string' && !SUPPORTED_DF_TYPES.has(unNs(v.type))) note('density function', v.type);
                Object.values(v).forEach(walk); };
            walk(kind === 'noise_settings' ? j.noise_router : j);
        }
        // any type from another namespace is a mod's (a data pack can only use the game's own). Not read: keys with a namespace
        // (mod loaders' conditions, a mod's extra fields: the game ignores them), and a dimension's own "type" (its dimension
        // type, which is data)
        const walkNs = (v, top) => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) return v.forEach(x => walkNs(x));
            for (const [k, x] of Object.entries(v)) {
                if (k.includes(':') || (top && !kind && k === 'type')) continue;
                if ((k === 'type' || k === 'processor_type' || k === 'element_type') && typeof x === 'string' && x.includes(':') && !x.startsWith('minecraft:')) mods.add(x.split(':')[0]);
                walkNs(x);
            } };
        walkNs(j, true);
    }
    for (const ns of mods) add('error', `Needs the mod "${ns}": its world generation is the mod's own code, which Seedcraft can't run.`);
    for (const [kind, ts] of unknown) add('error', `Uses ${kind} types Seedcraft doesn't generate yet: ${[...ts].join(', ')}.`);
    return out;
}
