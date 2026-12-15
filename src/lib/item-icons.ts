// src/lib/item-icons.ts — an item's icon from the game's own textures, read in the visitor's browser (demo/game-icons.js), for
// any item id ('minecraft:diamond_axe'): the texture paths it may be under, tried in turn. As the loot tool draws its slots.
//
//   const url = await itemIcon('minecraft:diamond_axe');   // an object URL, or null (no texture found: draw a stand-in)
const load = (u: string) => import(/* @vite-ignore */ u);

// items drawn with another item's texture (the glint or the map's markings are added by the game)
const ALIAS: Record<string, string> = {enchanted_golden_apple: 'golden_apple', buried_treasure_map: 'filled_map', abandoned_camp_map: 'filled_map'};
const bare = (id: string) => id.replace(/^minecraft:/, '');
/** The texture paths an item's icon may be at, most likely first. */
export function iconPaths(id: string) {
    const n = ALIAS[bare(id)] ?? bare(id);
    return [`item/${n}`, `block/${n}`, `block/${n}_front`, `block/${n}_side`, `block/${n}_top`, `item/${n}_00`, `item/${n}_16`, `item/${n}_standby`];
}
/** Many items' icons in one read: {id: url} for those found. */
export async function itemIcons(ids: string[]): Promise<Record<string, string>> {
    const G: any = await load('/demo/game-icons.js'), got = await G.loadGameIcons(ids.flatMap(iconPaths)), out: Record<string, string> = {};
    for (const id of ids) { const u = iconPaths(id).map(q => got[q]).find(Boolean); if (u) out[id] = u; }
    return out;
}
const known = new Map<string, Promise<string | null>>();
/** The item's icon (an object URL), or null. */
export function itemIcon(id: string): Promise<string | null> {
    let p = known.get(id);
    if (!p) {
        p = load('/demo/game-icons.js').then(async (G: any) => { const paths = iconPaths(id), got = await G.loadGameIcons(paths); return paths.map(q => got[q]).find(Boolean) ?? null; }).catch(() => null);
        known.set(id, p);
    }
    return p;
}
