// src/lib/game-skins.ts — the game's own default skins (Steve, Alex and the seven others, each with classic and slim arms)
// and its elytra texture, read in the visitor's browser from Mojang's client jar, never shipped or proxied by Seedcraft.
//
// One call to demo/jar.js readJarFiles reads all of them (a few KB, after the jar's table of contents) and keeps them in
// this browser's IndexedDB for the next visit. Steve alone has a faster first-visit path: demo/icon-index.js already knows
// where his texture sits in the latest release's jar (the site's game icons use it), so it's one small Range request.
const load = (url: string) => import(/* @vite-ignore */ url);
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const T = 'assets/minecraft/textures/';
/** The paths readJarFiles keeps (under the tag 'skins'). */
const MATCH = /^assets\/minecraft\/textures\/entity\/(player\/(wide|slim)\/[a-z]+|equipment\/wings\/elytra)\.png$/;

export type Arms = 'wide' | 'slim';
/** The default skins, in the order of the game's DefaultPlayerSkin table (the slim ones, then the wide ones). */
export const DEFAULT_NAMES = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri'] as const;
export type DefaultName = typeof DEFAULT_NAMES[number];
export const DEFAULT_IDS: string[] = [...DEFAULT_NAMES.map(n => `slim/${n}`), ...DEFAULT_NAMES.map(n => `wide/${n}`)];
export const isDefaultId = (id: string) => DEFAULT_IDS.includes(id);
export const defaultLabel = (id: string) => { const [a, n] = id.split('/'); return `${n[0].toUpperCase()}${n.slice(1)} (${a === 'slim' ? 'slim' : 'classic'})`; };

/** The default skin the game gives a player with no skin of their own: Math.floorMod(uuid.hashCode(), 18) into the table
 * (the 26.4 client's DefaultPlayerSkin.get; test/game-skins.test.ts checks it against Java's own numbers). */
export function defaultFor(rawUuid: string): string {
    const hex = rawUuid.replace(/-/g, '');
    const hilo = BigInt('0x' + hex.slice(0, 16)) ^ BigInt('0x' + hex.slice(16, 32));
    const hash = Number(BigInt.asIntN(32, hilo >> 32n)) ^ Number(BigInt.asIntN(32, hilo));
    return DEFAULT_IDS[((hash % 18) + 18) % 18];
}

let all: Promise<Map<string, Uint8Array>> | null = null;
/** Every default skin and the elytra: {'wide/steve' | … | 'elytra' → PNG bytes}. */
export function loadAll(onProgress: (m: string) => void = () => {}): Promise<Map<string, Uint8Array>> {
    return all ??= (async () => {
        const jar = await load('/demo/jar.js');
        const r = await jar.readJarFiles({version: 'release', tag: 'skins', match: MATCH, onProgress});
        const out = new Map<string, Uint8Array>();
        for (const [name, bytes] of r.files as Map<string, Uint8Array>) {
            const p = name.slice(T.length, -4);
            out.set(p === 'entity/equipment/wings/elytra' ? 'elytra' : p.replace('entity/player/', ''), bytes);
        }
        if (!out.has('wide/steve')) throw new Error('Mojang\'s jar had no default skins');
        return out;
    })().catch(e => { all = null; throw e; });
}

/** Steve's texture by the icon index's numbers, if it still names the latest release's jar; null otherwise. */
async function steveFast(): Promise<Uint8Array | null> {
    const [{default: INDEX}, {inflateRawSync}] = await Promise.all([load('/demo/icon-index.js'), load('/demo/inflate.js')]);
    const e = INDEX.entries?.['entity/player/wide/steve'];
    if (!e) return null;
    const m = await (await fetch(MANIFEST, {cache: 'no-cache'})).json();
    const v = m?.versions?.find((x: {id: string}) => x.id === m?.latest?.release);
    if (!v || v.url !== INDEX.versionUrl) return null;
    const [off, hdr, csize, size, method] = e as number[];
    const r = await fetch(INDEX.url, {headers: {Range: `bytes=${off}-${off + hdr + csize - 1}`}, cache: 'no-store'});
    if (r.status !== 206) return null;
    const buf = new Uint8Array(await r.arrayBuffer()), dv = new DataView(buf.buffer);
    if (dv.getUint32(0, true) !== 0x04034b50) return null;
    const start = 30 + dv.getUint16(26, true) + dv.getUint16(28, true), data = buf.subarray(start, start + csize);
    return method === 8 ? inflateRawSync(data, size) : data.slice();
}

/** One default skin's PNG bytes ('wide/steve', 'slim/alex', …) or the elytra's ('elytra'). */
export async function loadDefault(id: string, onProgress?: (m: string) => void): Promise<Uint8Array> {
    if (id === 'wide/steve' && !all) {
        try { const b = await steveFast(); if (b) return b; } catch { /* fall back to the full read */ }
    }
    const files = await loadAll(onProgress);
    const b = files.get(id);
    if (!b) throw new Error(`Mojang's jar has no ${id}`);
    return b;
}
