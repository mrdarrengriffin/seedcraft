// server-map.js — the Server map tool (/server-map/, GitHub issue #8): a live Minecraft server's world on the Explorer's engine,
// through the Seedcraft Paper plugin (plugin/paper/; remote-blocks.js). The page is the Explorer's shell (app.js, ui.js,
// main.js) with <body data-app="server-map">: main.js starts with nothing generated, and this module swaps the seed controls
// for a connection panel (address, key, status), the online players (with "Go to") and their markers in 2D and 3D.
//
// The link /seedcraft link gives is /server-map/#server=<plugin address>&key=<key>. The key leaves the address bar at once: it's
// kept in memory only and sent only to that server.
import {setMarkers} from './markers.js';

const $ = id => document.getElementById(id);
const app = () => globalThis.__app;
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const DIMS = {overworld: 'Overworld', nether: 'Nether', end: 'the End'};

// the seed's controls and layers don't apply to a server's own world
const css = document.createElement('style');
css.textContent = `#seedForm, #random, #random2, #findSeeds, #sec-structs, #sec-biomes, #saveBox, #biomeRow, .sel:has(#worldType),
  [data-tip^="Distant terrain"], .check:has(#layerStructs), .check:has(#layerLabels), .check:has(#layerOutlines), .check:has(#layerSpawn),
  .check:has(#layerSlime), .mk-spawn { display: none !important; }
  .live-players { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 4px; }
  .live-players li { display: flex; align-items: center; gap: 8px; }
  .live-players .who { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`;
document.head.append(css);

const view = $('sec-view');
view.insertAdjacentHTML('beforebegin', `<details class="sec" id="sec-server" open><summary>Server</summary><div class="sec-body">
  <form id="serverForm" autocomplete="off">
    <label class="field"><span>Address</span><input id="serverAddr" type="url" spellcheck="false" placeholder="http://127.0.0.1:8796"></label>
    <label class="field"><span>Key</span><input id="serverKey" type="password" spellcheck="false" autocomplete="off"></label>
    <button class="btn primary wide" id="serverGo" type="submit">Connect</button>
  </form>
  <p class="note strong" id="serverStatus" aria-live="polite">Run <code>/seedcraft link</code> on your server and open the link it gives, or enter its address and key.</p>
  <p class="note strong" id="playersHead" hidden>Online players</p>
  <ul class="live-players" id="playersList" aria-label="Online players"></ul>
</div></details>`);

const h = new URLSearchParams(location.hash.slice(1));
if (h.get('server')) $('serverAddr').value = h.get('server');
if (h.get('key')) { $('serverKey').value = h.get('key'); h.delete('key'); try { history.replaceState(null, '', '#' + h); } catch { /* sandbox */ } }

let remote = null, statusTimer = 0;
const status = t => { $('serverStatus').textContent = t; };
function statusText() {
    const b = remote, a = app(); if (!b) return '';
    if (b.error === 'HTTP 401') return 'The server no longer accepts this key: ask an operator for a new link (/seedcraft link).';
    const n = b.shown(a?.dimension ?? 'overworld');
    return `Connected (${b.info.version}${b.live ? ', live' : ''}): ${n.toLocaleString('en-GB')} chunk${n === 1 ? '' : 's'} shown.` +
        (b.info.seedShared ? ' The rest is generated from its seed.' : ' Its seed is private: only the land players have explored is shown.');
}

// ---- players: a marker each (2D and 3D, markers.js), moved smoothly between updates, and the list with "Go to" --------------
const shown = new Map();   // name → {m: marker, from, to, t}
function players(list) {
    const now = performance.now(), names = new Set(list.map(p => p.name));
    let rebuilt = false;
    for (const p of list) {
        const s = shown.get(p.name);
        if (!s || s.m.dim !== p.dim) { rebuilt = true; continue; }
        s.from = {x: s.m.x, y: s.m.y, z: s.m.z}; s.to = p; s.t = now;
    }
    for (const n of shown.keys()) if (!names.has(n)) rebuilt = true;
    if (rebuilt || list.length !== shown.size) {
        shown.clear();
        const ms = list.map(p => {
            const m = {x: p.x, y: p.y + 2, z: p.z, dim: p.dim, kind: 'player', label: p.name, tip: `${p.name}\nin the ${DIMS[p.dim] ?? p.dim}`, onClick: () => goTo(p.name)};
            shown.set(p.name, {m, from: p, to: p, t: now});
            return m;
        });
        setMarkers('live', ms);
    }
    const ul = $('playersList');
    $('playersHead').hidden = !list.length;
    ul.innerHTML = list.map(p => `<li><span class="who">${esc(p.name)} <span class="note">${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}${p.dim === 'overworld' ? '' : ' · ' + esc(DIMS[p.dim] ?? p.dim)}</span></span>` +
        `<button class="btn" type="button" data-go="${esc(p.name)}">Go to</button></li>`).join('');
}
$('playersList').addEventListener('click', e => { const n = e.target.closest('[data-go]')?.dataset.go; if (n) goTo(n); });
function goTo(name) {
    const p = shown.get(name)?.to, a = app(); if (!p || !a) return;
    if (a.dimension !== p.dim && DIMS[p.dim]) a.switchDimension(p.dim);
    a.goto(Math.floor(p.x), Math.floor(p.z));
}
(function glide() {   // positions arrive ~5 times a second: the markers move between them
    const now = performance.now();
    for (const s of shown.values()) {
        const k = Math.min(1, (now - s.t) / 200);
        s.m.x = s.from.x + (s.to.x - s.from.x) * k; s.m.z = s.from.z + (s.to.z - s.from.z) * k; s.m.y = (s.from.y + (s.to.y - s.from.y) * k) + 2;
    }
    requestAnimationFrame(glide);
})();

// ---- connecting -------------------------------------------------------------------------------------------------------------
async function connect() {
    const server = $('serverAddr').value.trim(), key = $('serverKey').value.trim();
    if (!/^https?:\/\/[^/]+/.test(server) || !key) { status('Enter the address and key from your server\'s link.'); return; }
    while (!app()) await new Promise(r => setTimeout(r, 100));
    remote?.stop(); app().setSaveBlocks(null); players([]); remote = null;
    status('Connecting…');
    try {
        const {openRemote} = await import('./remote-blocks.js');
        remote = await openRemote(app(), server, key);
    } catch (e) { status(e?.message ?? String(e)); return; }
    remote.onPlayers = players;
    remote.onChange = () => { statusTimer ||= setTimeout(() => { statusTimer = 0; status(statusText()); }, 300); };
    status(statusText());
}
$('serverForm').addEventListener('submit', e => { e.preventDefault(); connect(); });
if ($('serverAddr').value && $('serverKey').value) connect();
