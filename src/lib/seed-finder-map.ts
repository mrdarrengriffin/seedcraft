// src/lib/seed-finder-map.ts — a small map for each Seed finder result (#43): where everything a match or place found lies,
// drawn to scale around spawn (or the places' middle), north up, with a ring at a round distance for the scale. Plain SVG
// from the result's own coordinates: no game data and no generator work. Nether and End finds aren't on it (other maps).
export type MapKind = 'spawn' | 'origin' | 'structure' | 'biome' | 'cluster' | 'step';
export interface MapPoint { x: number; z: number; kind: MapKind; label: string; n?: number }

const NS = 'http://www.w3.org/2000/svg';
const el = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text != null) e.textContent = text;
    return e;
};
const nf = new Intl.NumberFormat('en-GB');
/** The ring's distance: a round number about half the map's reach. */
const roundDist = (r: number) => { const t = r / 2, p = 10 ** Math.floor(Math.log10(t)), m = t / p; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p; };

/** The map as an <svg>: points (the first 'spawn' one, or the middle of them all, at the centre); path: join the points of
 *  kind 'step' in order (Search my seed's chain). */
export function miniMap(points: MapPoint[], {path = false, size = 120} = {}): SVGSVGElement {
    const c = points.find(p => p.kind === 'spawn') ?? (() => {
        const xs = points.map(p => p.x), zs = points.map(p => p.z);
        return {x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2};
    })();
    const reach = Math.max(48, ...points.map(p => Math.max(Math.abs(p.x - c.x), Math.abs(p.z - c.z)))) * 1.18;
    const half = size / 2, k = half / reach;
    const X = (x: number) => +(half + (x - c.x) * k).toFixed(1), Z = (z: number) => +(half + (z - c.z) * k).toFixed(1);
    const far = Math.max(...points.map(p => Math.hypot(p.x - c.x, p.z - c.z)));
    const svg = el('svg', {class: 'mini-map', viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img',
        'aria-label': `Map, north up: ${points.length} point${points.length === 1 ? '' : 's'}, ${points.find(p => p.kind === 'spawn') ? 'spawn in the middle, ' : ''}the farthest ${nf.format(Math.round(far))} blocks from the middle`}) as SVGSVGElement;
    svg.append(el('rect', {x: 0, y: 0, width: size, height: size, class: 'mm-bg'}));
    // the scale: a ring at a round distance round the middle, and its label
    const ring = roundDist(reach);
    svg.append(el('line', {x1: half, y1: 0, x2: half, y2: size, class: 'mm-axis'}), el('line', {x1: 0, y1: half, x2: size, y2: half, class: 'mm-axis'}));
    svg.append(el('circle', {cx: half, cy: half, r: +(ring * k).toFixed(1), class: 'mm-ring'}));
    svg.append(el('text', {x: size - 3, y: size - 4, class: 'mm-scale', 'text-anchor': 'end'}, `ring ${nf.format(ring)} blocks`));
    svg.append(el('text', {x: half + 3, y: 9, class: 'mm-scale'}, 'N'));
    if (path) {
        const steps = points.filter(p => p.kind !== 'spawn' && p.kind !== 'origin');
        if (steps.length > 1) svg.append(el('polyline', {points: steps.map(p => `${X(p.x)},${Z(p.z)}`).join(' '), class: 'mm-path'}));
    }
    for (const p of points) {
        const g = el('g', {class: 'mm-pt mm-' + p.kind});
        g.append(el('title', {}, `${p.label}: ${p.x}, ${p.z}`));
        const x = X(p.x), z = Z(p.z);
        if (p.kind === 'spawn') g.append(el('rect', {x: x - 4, y: z - 4, width: 8, height: 8, transform: `rotate(45 ${x} ${z})`}));
        else if (p.kind === 'origin') g.append(el('path', {d: `M${x - 4} ${z}H${x + 4}M${x} ${z - 4}V${z + 4}`}));
        else g.append(el('circle', {cx: x, cy: z, r: p.n != null ? 6 : 4}));
        if (p.n != null) g.append(el('text', {x, y: z + 3, 'text-anchor': 'middle', class: 'mm-n'}, String(p.n)));
        svg.append(g);
    }
    return svg;
}
