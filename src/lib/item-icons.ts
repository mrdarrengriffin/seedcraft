// src/lib/item-icons.ts — an item's icon from the game's own textures, read in the visitor's browser (demo/game-icons.js), for
// any item id ('minecraft:diamond_axe'): the texture paths it may be under, tried in turn. As the loot tool draws its slots.
//
//   const url = await itemIcon('minecraft:diamond_axe');   // an object URL, or null (no texture found: draw a stand-in)
//   const got = await itemIcons(ids, some => …);           // a long list: icons handed over as they arrive, misses asked again
//   standInIcon()                                          // a plain dashed square for an item with no icon
const load = (u: string) => import(/* @vite-ignore */ u);

// items drawn with another item's texture (the glint or the map's markings are added by the game), or a block's (items that
// are a block drawn from another block's texture, or a model with no texture of its own: the nearest picture)
const ALIAS: Record<string, string> = {enchanted_golden_apple: 'golden_apple', buried_treasure_map: 'filled_map', abandoned_camp_map: 'filled_map',
    light_weighted_pressure_plate: 'gold_block', heavy_weighted_pressure_plate: 'iron_block', snow_block: 'snow', tipped_arrow: 'arrow'};
const bare = (id: string) => id.replace(/^minecraft:/, '');
/** The texture paths an item's icon may be at, most likely first. */
export function iconPaths(id: string) {
    const n = ALIAS[bare(id)] ?? bare(id);
    return [`item/${n}`, `block/${n}`, `block/${n}_front`, `block/${n}_side`, `block/${n}_top`, `item/${n}_00`, `item/${n}_16`, `item/${n}_standby`];
}

/** The first ids get their own read, so the part of a list that opens on screen doesn't wait for the rest. */
const FIRST = 40;
/** Pauses before asking again for icons that didn't come (a read that failed or stalled), then give up: a stand-in. */
const RETRY_MS = [1500, 5000];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Many items' icons: {id: url} for those found. A long list is read in parts, the first ids first; some(got) hands over each
 *  part's icons as they arrive; icons that didn't come (not ones the game's jar doesn't have) are asked for again twice. */
export async function itemIcons(ids: string[], some?: (got: Record<string, string>) => void): Promise<Record<string, string>> {
    const G: any = await load('/demo/game-icons.js'), out: Record<string, string> = {};
    const missing = (p: string) => !!G.gameIconMissing?.(p);
    // an id's icon is its first path that has one; while reads are still landing, only once every path before it is known
    // missing (so a later path that happens to arrive first doesn't win)
    const take = (got: Record<string, string>, list: string[], final: boolean) => {
        const fresh: Record<string, string> = {};
        for (const id of list) {
            if (out[id]) continue;
            for (const p of iconPaths(id)) {
                if (got[p]) { out[id] = fresh[id] = got[p]; break; }
                if (!final && !missing(p)) break;
            }
        }
        if (some && Object.keys(fresh).length) try { some(fresh); } catch { /* the caller's */ }
    };
    const read = async (list: string[]) => {
        for (const part of [list.slice(0, FIRST), list.slice(FIRST)]) {
            if (!part.length) continue;
            const got = await G.loadGameIcons(part.flatMap(iconPaths), (g: Record<string, string>) => take(g, part, false)).catch(() => ({}));
            take(got, part, true);
        }
    };
    await read(ids);
    for (const ms of RETRY_MS) {
        const left = ids.filter(id => !out[id] && !iconPaths(id).every(missing));
        if (!left.length) break;
        await sleep(ms);
        await read(left);
    }
    return out;
}
const known = new Map<string, Promise<string | null>>();
/** The item's icon (an object URL), or null. */
export function itemIcon(id: string): Promise<string | null> {
    let p = known.get(id);
    if (!p) {
        p = load('/demo/game-icons.js').then(async (G: any) => { const paths = iconPaths(id), got = await G.loadGameIcons(paths); return paths.map(q => got[q]).find(Boolean) ?? null; }).catch(() => null)
            .then(u => { if (!u) known.delete(id); return u; });   // (not kept when missing: the next call asks again)
        known.set(id, p);
    }
    return p;
}
let standIn = '';
/** A plain stand-in icon (a dashed square, as the Explorer's x-ray filter draws one) for an item with no picture. */
export function standInIcon(): string {
    if (standIn) return standIn;
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const x = c.getContext('2d');
    if (!x) return '';
    x.strokeStyle = 'rgba(160, 170, 185, 0.8)'; x.lineWidth = 2; x.setLineDash([4, 3]); x.strokeRect(5, 5, 22, 22);
    return standIn = c.toDataURL();
}
