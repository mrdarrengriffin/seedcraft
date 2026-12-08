// server-map.js — the Server map tool (/server-map/, GitHub issue #8): a live Minecraft server's world on the Explorer's engine,
// through the Seedcraft Paper plugin (plugin/paper/; remote-blocks.js). The page is the Explorer's shell (app.js, ui.js,
// main.js) with <body data-app="server-map">: main.js starts with nothing generated, and this module swaps the seed controls
// for a connection panel (address, key, status), the online players (with "Go to") and their markers in 2D and 3D.
//
// The link /seedcraft link gives is /server-map/#server=<plugin address>&key=<key>. The key leaves the address bar at once: it's
// kept in memory only and sent only to that server.
import './markers.js';   // (its frame hook moves the players' markers too)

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

// ---- players --------------------------------------------------------------------------------------------------------------
// Each one: a marker over the map and the 3D view (their skin's face, their name, and where they are and face), and a row in
// the panel's list. Positions arrive ~5 times a second while anyone moves; the markers are drawn ~150 ms behind the newest
// one, between the two samples either side, so they glide and never jump back. One element per player, moved every frame by
// main.js's marker hook (markers.js frame, wrapped below).
const DELAY = 150;
const layer = $('markers') ?? document.body;
const people = new Map();   // name → {samples: [{t, x, y, z, yaw}], dim, el, row, info, skin}
const FACING = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'];
const facing = yaw => FACING[((Math.round(yaw / 45) % 8) + 8) % 8];
const where = (s, dim) => `${Math.round(s.x)}, ${Math.round(s.y)}, ${Math.round(s.z)} · facing ${facing(s.yaw)}${dim === 'overworld' ? '' : ' · ' + (DIMS[dim] ?? dim)}`;

const pcss = document.createElement('style');
pcss.textContent = `#markers .mk-live { position: absolute; left: 0; top: 0; display: flex; flex-direction: column; align-items: center; gap: 2px;
    pointer-events: auto; cursor: pointer; padding: 0; border: 0; background: none; color: var(--text-strong); white-space: nowrap; will-change: transform; }
  #markers .mk-live canvas { width: 24px; height: 24px; image-rendering: pixelated; border: 2px solid var(--sunken); box-shadow: 0 0 0 1px var(--text-strong); background: #555; }
  #markers .mk-live .nm { font: 600 var(--fs-meta) / var(--lh-meta) var(--font); padding: 0 var(--s1); border-radius: var(--radius); background: var(--surface); }
  #markers .mk-live .at { font: var(--fs-meta) / 1.2 var(--font); padding: 0 var(--s1); border-radius: var(--radius); background: color-mix(in srgb, var(--surface) 80%, transparent); color: var(--text-muted); }
  .live-players canvas { width: 16px; height: 16px; image-rendering: pixelated; flex: none; }`;
document.head.append(pcss);

function players(list) {
    const now = performance.now(), names = new Set(list.map(p => p.name));
    for (const [n, P] of people) if (!names.has(n)) { P.el.remove(); P.row.remove(); people.delete(n); }
    for (const p of list) {
        let P = people.get(p.name);
        if (!P) {
            const face = document.createElement('canvas'); face.width = face.height = 8;
            const el = document.createElement('button'); el.type = 'button'; el.className = 'mk-live'; el.hidden = true;
            el.append(face, Object.assign(document.createElement('span'), {className: 'nm', textContent: p.name}), Object.assign(document.createElement('span'), {className: 'at'}));
            el.addEventListener('click', () => goTo(p.name));
            layer.append(el);
            const row = document.createElement('li'), small = document.createElement('canvas'); small.width = small.height = 8;
            row.innerHTML = `<span class="who">${esc(p.name)}<br><span class="note"></span></span><button class="btn" type="button">Go to</button>`;
            row.prepend(small); row.querySelector('button').addEventListener('click', () => goTo(p.name));
            $('playersList').append(row);
            P = {samples: [], el, row, info: el.querySelector('.at'), rowInfo: row.querySelector('.note'), faces: [face, small]};
            people.set(p.name, P);
            drawFace(p, P.faces);
        }
        const s = P.samples, last = s[s.length - 1], smp = {t: now, x: p.x, y: p.y, z: p.z, yaw: p.yaw};
        if (P.dim !== p.dim) s.length = 0;   // (another dimension: no gliding there)
        else if (last && now - last.t > 300) s.push({...last, t: now - 200});   // (moving again after a pause: from where they stood)
        s.push(smp); P.dim = p.dim;
        while (s.length > 2 && s[1].t < now - DELAY - 1000) s.shift();
        P.rowInfo.textContent = where(smp, p.dim);
    }
    $('playersHead').hidden = !people.size;
}
/** Where a player is drawn now: DELAY behind the newest sample, between the samples either side. */
function at(P, t) {
    const s = P.samples; if (!s.length) return null;
    if (t <= s[0].t) return s[0];
    for (let i = s.length - 1; i > 0; i--) if (s[i - 1].t <= t) {
        const a = s[i - 1], b = s[i]; if (t >= b.t) return b;
        const k = (t - a.t) / (b.t - a.t), dy = ((b.yaw - a.yaw + 540) % 360) - 180;
        return {x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + dy * k};
    }
    return s[s.length - 1];
}
let lastInfo = 0;
const mk = globalThis.__markers, frame0 = mk.frame;
mk.frame = v => {
    frame0(v);
    const now = performance.now(), W = innerWidth, H = innerHeight, info = now - lastInfo > 200;
    if (info) lastInfo = now;
    for (const P of people.values()) {
        const q = P.dim === v.dimension ? at(P, now - DELAY) : null, p = q && v.project(q.x, q.y + 2.2, q.z);
        const show = !!p && p[0] > -60 && p[1] > -60 && p[0] < W + 60 && p[1] < H + 60;
        if (P.el.hidden === show) P.el.hidden = !show;
        if (!show) continue;
        P.el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px) translate(-50%, -14px)`;   // (the face on the spot)
        if (info) P.info.textContent = where(q, P.dim);
    }
};
function goTo(name) {
    const P = people.get(name), s = P?.samples.at(-1), a = app(); if (!s || !a) return;
    if (a.dimension !== P.dim && DIMS[P.dim]) a.switchDimension(P.dim);
    a.goto(Math.floor(s.x), Math.floor(s.z));
}

// the face: the skin's 8 x 8 face and its hat layer, from the server's profile (textures.minecraft.net sends CORS), or the
// game's default skin for the player's UUID (read from Mojang's jar in this browser, as the player tool does)
const SKINS = /^assets\/minecraft\/textures\/entity\/(player\/(wide|slim)\/[a-z]+|equipment\/wings\/elytra)\.png$/;   // (the player tool's set: one shared cache)
const DEFAULTS = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri'];
let defaults = null;
function defaultSkin(uuid) {
    const hex = (uuid ?? '').replace(/-/g, '');
    let id = 'wide/steve';
    if (hex.length === 32) {
        const hilo = BigInt('0x' + hex.slice(0, 16)) ^ BigInt('0x' + hex.slice(16, 32));
        const h = Number(BigInt.asIntN(32, hilo >> 32n)) ^ Number(BigInt.asIntN(32, hilo)), i = ((h % 18) + 18) % 18;
        id = (i < 9 ? 'slim/' : 'wide/') + DEFAULTS[i % 9];
    }
    defaults ??= import('./jar.js').then(j => j.readJarFiles({version: 'release', tag: 'skins', match: SKINS})).then(r => r.files);
    return defaults.then(files => files.get(`assets/minecraft/textures/entity/player/${id}.png`));
}
async function drawFace(p, canvases) {
    let bmp = null;
    try {
        if (p.skin && /^https?:\/\/textures\.minecraft\.net\//.test(p.skin)) bmp = await createImageBitmap(await (await fetch(p.skin.replace(/^http:/, 'https:'), {mode: 'cors', credentials: 'omit'})).blob());
    } catch { /* the default below */ }
    try { if (!bmp) { const b = await defaultSkin(p.uuid); if (b) bmp = await createImageBitmap(new Blob([b], {type: 'image/png'})); } } catch { /* grey */ }
    if (!bmp) return;
    for (const c of canvases) {
        const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
        x.drawImage(bmp, 8, 8, 8, 8, 0, 0, 8, 8); x.drawImage(bmp, 40, 8, 8, 8, 0, 0, 8, 8);
    }
}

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
