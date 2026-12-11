// markers.js — points marked over the Explorer's view (the 2D map and the 3D view): the world spawn (spawn-layer.js) and the
// players of a save the visitor opened (save-open.js). Each marker is a button laid over the canvas (a tooltip, a click, a
// keyboard focus), moved every frame by main.js's hook:
//
//   globalThis.__markers.frame({seed, dimension, project(x, y, z) → [px, py] in CSS pixels or null})
//
//   import {setMarkers} from './markers.js';
//   setMarkers('spawn', [{x, y, z, dim: 'overworld', seed, kind: 'spawn', label: 'World spawn', tip: 'World spawn: 0, 0\n…', pending, onClick}])
//   setMarkers('spawn', [])                                       remove a group
//   kind 'label': a plain label (no button: nothing to click), e.g. the coordinates of your chunk's corners in 3D (main.js)
const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = new URL('./markers.css', import.meta.url).href; document.head.append(css);

const layer = document.createElement('div');
layer.id = 'markers'; layer.className = 'chrome';
document.body.append(layer);
// the map zooms under a marker too: a wheel over one goes on to the view
layer.addEventListener('wheel', e => {
    const view = document.getElementById('view'); if (!view) return;
    e.preventDefault();
    view.dispatchEvent(new WheelEvent('wheel', {deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, bubbles: true, cancelable: true}));
}, {passive: false});

const SPAWN_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 1 2 5v9h4v-4h4v4h4V5z" fill="currentColor"/></svg>';
const groups = new Map();   // name → [{m, el}]

/** Replace a group of markers. m: {x, y, z, dim, seed?, kind, label, tip, pending?, onClick?, key?} */
export function setMarkers(name, list) {
    for (const {el} of groups.get(name) ?? []) el.remove();
    const out = [];
    for (const m of list) {
        if (m.kind === 'label') {
            const el = document.createElement('span'); el.className = 'mk mk-label'; el.hidden = true;
            const name = document.createElement('span'); name.className = 'mk-name'; name.textContent = m.label;
            el.append(name); layer.append(el); out.push({m, el}); continue;
        }
        const el = document.createElement('button');
        el.type = 'button'; el.className = `mk mk-${m.kind}${m.pending ? ' pending' : ''}`; el.hidden = true;
        el.setAttribute('aria-label', m.tip.replace(/\n/g, '. '));
        el.dataset.tip = m.tip;
        if (m.kind === 'spawn') el.innerHTML = SPAWN_SVG;
        else {
            const dot = document.createElement('span'); dot.className = 'mk-dot'; dot.setAttribute('aria-hidden', 'true');
            const name = document.createElement('span'); name.className = 'mk-name'; name.textContent = m.label;
            el.append(dot, name);
        }
        el.addEventListener('click', () => m.onClick?.());
        layer.append(el);
        out.push({m, el});
    }
    groups.set(name, out);
}
/** Show or hide a whole group (its layer's checkbox). */
export function showGroup(name, on) { layer.classList.toggle('off-' + name, !on); }

function frame(v) {
    const W = innerWidth, H = innerHeight;
    for (const list of groups.values()) for (const {m, el} of list) {
        const p = m.dim === v.dimension && (!m.seed || m.seed === v.seed) ? v.project(m.x, m.y ?? 64, m.z) : null;
        const show = !!p && p[0] > -40 && p[1] > -40 && p[0] < W + 40 && p[1] < H + 40;
        if (el.hidden === show) el.hidden = !show;
        if (show) {
            const t = `translate(${Math.round(p[0])}px, ${Math.round(p[1])}px)`;
            if (el.style.transform !== t) el.style.transform = t;
        }
    }
}
globalThis.__markers = {frame, set: setMarkers};
