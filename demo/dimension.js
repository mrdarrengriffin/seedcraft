// Which dimension the page shows (#dim=overworld|nether|end) and what the page needs to know about each one.
// The generator side lives in demo/vanilla/dimensions.js; this file is only the page's view of it (map icons, sky,
// coordinates). Overworld ↔ nether coordinates scale 8:1 (dimension_type coordinate_scale), the End 1:1.

export const DIMENSION_IDS = ['overworld', 'nether', 'end'];
export const DIMENSION_INFO = {
    overworld: {label: 'Overworld', scale: 1, sky: null},
    nether: {label: 'Nether', scale: 8, sky: [0.2, 0.03, 0.03],
        // structure sets on the map (random_spread; colours of the map icons)
        sets: {nether_complexes: '#c0392b', nether_fossils: '#e8e0c8', ruined_portals: '#9b59b6'}},
    end: {label: 'The End', scale: 1, sky: [0.04, 0.02, 0.06], sets: {end_cities: '#c39bd3'}},
};
/** #dim=… (also accepts the_nether / the_end / minecraft:…) → 'overworld' | 'nether' | 'end' */
export function dimensionFromParams(params) {
    const v = String(params.get('dim') ?? 'overworld').replace(/^minecraft:/, '').replace(/^the_/, '');
    return DIMENSION_IDS.includes(v) ? v : 'overworld';
}
/** x/z in dimension `from` → the matching x/z in `to` (nether = overworld / 8; the End has no mapping, keeps x/z). */
export function convertXZ(x, z, from, to) {
    if (from === to || from === 'end' || to === 'end') return [x, z];
    const f = DIMENSION_INFO[from].scale / DIMENSION_INFO[to].scale;
    return [Math.floor(x * f), Math.floor(z * f)];
}
/** Open the page in another dimension, at the matching coordinates (reloads: workers and caches are per dimension). */
export function switchDimension(to, from, cam) {
    const p = new URLSearchParams(location.hash.slice(1));
    const [x, z] = convertXZ(Math.round(cam.x), Math.round(cam.z), from, to);
    p.set('x', x); p.set('z', z); p.delete('fly');
    if (to === 'overworld') p.delete('dim'); else p.set('dim', to);
    location.hash = p.toString();
    location.reload();
}
