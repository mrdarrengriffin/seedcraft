// server-map.js — the Server map tool (/server-map/, GitHub issue #8): a live Minecraft server's world on the Explorer's engine,
// through the Seedcraft Paper plugin (plugin/paper/) and Seedcraft's relay (worker/relay.ts; remote-blocks.js). The page is the
// Explorer's shell (app.js, ui.js, main.js) with <body data-app="server-map">: main.js starts with nothing generated, and this
// module swaps the seed controls for a connection panel (link, status), the online players (with "Go to" and "Follow") and
// their markers in 2D and 3D.
//
// The link /seedcraft link gives is /server-map/#s=<link id>&k=<key>. It leaves the address bar at once: it's kept in this
// tab's sessionStorage (so a reload still works), and the key is sent only to the relay, once, over its connection.
import './markers.js';   // (its frame hook moves the players' markers too)
import {playerRenderer} from './player-models.js';
import {loadGameIcons} from './game-icons.js';

const $ = id => document.getElementById(id);
const app = () => globalThis.__app;
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const DIMS = {overworld: 'Overworld', nether: 'Nether', end: 'the End'};

// the seed's controls and layers don't apply to a server's own world; its Structures and Biomes sections show only if the
// server shares its seed (share-seed: true in the plugin's config). Otherwise nothing uses or shows a seed (main.js noGen)
const css = document.createElement('style');
css.textContent = `body:not(.seed-shared) :is(#sec-structs, #sec-biomes), #seedForm, #random, #random2, #findSeeds, #saveBox, #biomeRow, .sel:has(#worldType),
  [data-tip^="Distant terrain"], .check:has(#layerStructs), .check:has(#layerLabels), .check:has(#layerOutlines), .check:has(#layerSpawn),
  .check:has(#layerSlime), .check:has(#layerMini), #minimapBox, .mk-spawn { display: none !important; }
  .live-players { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 4px; }
  .live-players li { display: flex; align-items: center; gap: 8px; }
  .live-players .who { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`;
document.head.append(css);

const view = $('sec-view');
view.insertAdjacentHTML('beforebegin', `<details class="sec" id="sec-server" open><summary>Server</summary><div class="sec-body">
  <form id="serverForm" autocomplete="off">
    <label class="field"><span>Link</span><input id="serverLink" type="password" spellcheck="false" autocomplete="off" placeholder="Paste the link from /seedcraft link"></label>
    <button class="btn primary wide" id="serverGo" type="submit">Connect</button>
  </form>
  <p class="note strong" id="serverWho" hidden></p>
  <p class="note strong" id="serverStatus" aria-live="polite">Install the Seedcraft plugin on your Paper server, run <code>/seedcraft link</code> and open the link it gives, or paste it here.</p>
  <p class="note strong" id="playersHead" hidden>Online players</p>
  <ul class="live-players" id="playersList" aria-label="Online players"></ul>
</div></details>`);

// ---- the holding screen: over the view whenever the server isn't connected (no link yet, connecting, waiting for the server,
// disconnected, a revoked link). The server's world and players stay hidden behind it until the connection is back, so the
// page never shows an empty grey map or a world that may no longer be true. A short drop (under 1.5 s) doesn't show it.
const hcss = document.createElement('style');
hcss.textContent = `#holding { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; background: var(--bg);
    padding: calc(var(--bar-h) + var(--edge)) var(--s4) var(--s4) calc(var(--off, 0px) + var(--s4)); }
  #holding .card { width: min(420px, 100%); display: flex; flex-direction: column; gap: var(--s3); padding: var(--s6); }
  #holding h2 { margin: 0; font-size: var(--fs-title); line-height: var(--lh-title); font-weight: 600; color: var(--text-strong); display: flex; align-items: center; gap: var(--s2); }
  #holding p { margin: 0; }
  #holding .how { color: var(--text-muted); font-size: var(--fs-meta); line-height: var(--lh-meta); }
  #holding form { display: flex; flex-direction: column; gap: var(--s2); }
  #holding .spin { width: 14px; height: 14px; flex: none; border: 2px solid var(--border-strong); border-top-color: var(--focus); border-radius: 50%; animation: spin .8s linear infinite; }
  #holding .code { display: flex; flex-direction: column; align-items: center; gap: var(--s1); color: var(--text-strong); text-align: center; padding: var(--s3); background: var(--sunken); border-radius: var(--radius); user-select: all; }
  #holding .code .cmd { font: var(--fs-body) / var(--lh-body) ui-monospace, monospace; color: var(--text-muted); }
  #holding .code b { font: 600 28px / 36px ui-monospace, monospace; letter-spacing: 0.15em; }
  @media (prefers-reduced-motion: reduce) { #holding .spin { animation: none; } }
  body.holding #viewbar, body.holding #mapctl, body.holding #readout, body.holding #maploading, body.holding #markers, body.holding #minimapBox, body.holding #f3 { display: none !important; }`;
document.head.append(hcss);
document.body.insertAdjacentHTML('beforeend', `<div id="holding" class="chrome" aria-live="polite"><div class="card surface">
  <h2><span class="spin" id="holdSpin" hidden></span><span id="holdTitle">Connect to a server</span></h2>
  <p id="holdText"></p>
  <p class="code" id="holdCode" hidden></p>
  <form id="holdForm" autocomplete="off">
    <label class="field" id="holdLinkRow"><span>Link</span><input id="holdLink" type="password" spellcheck="false" autocomplete="off" placeholder="Paste the link from /seedcraft link"></label>
    <button class="btn primary wide" id="holdGo" type="submit">Connect</button>
  </form>
  <p class="how" id="holdHow">The Seedcraft plugin on a Paper server shows its world here, live. An operator installs it, then runs <code>/seedcraft link</code> in game and shares the link it gives.</p>
</div></div>`);
let holdTimer = 0;
/** Show or hide the holding screen for the connection's state, with what it says and the one thing to do next. */
function hold() {
    const online = connState === 'online' && remote, h = $('holding');
    if (online) { clearTimeout(holdTimer); holdTimer = 0; h.hidden = true; document.body.classList.remove('holding'); return; }
    // (a drop while connected: a moment to come back before the world is hidden)
    if (remote && connState === 'connecting' && h.hidden && !holdTimer) { holdTimer = setTimeout(() => { holdTimer = -1; hold(); }, 1500); return; }
    if (remote && connState === 'connecting' && holdTimer > 0) return;
    const busy = (conn && !conn.closed) || connState === 'connecting', text = $('serverStatus').textContent;
    const [title, spin] = connState === 'verify' ? ['Sign in with Minecraft', false]
        : connState === 'notnow' ? ['Not just now', true]
        : connState === 'revoked' ? ['This link was revoked', false]
        : connState === 'expired' ? ['This link has expired', false]
        : connState === 'refused' ? ['This link isn\'t accepted', false]
        : connState === 'waiting' ? ['Waiting for the server', true]
        : connState === 'connecting' ? [remote ? 'Connection lost' : 'Connecting', true]
        : connState === 'off' ? ['Disconnected', false]
        : ['Connect to a server', false];
    $('holdTitle').textContent = title; $('holdSpin').hidden = !spin;
    const code = connState === 'verify' && conn?.code;
    $('holdCode').hidden = !code;
    if (code) $('holdCode').innerHTML = `<span class="cmd">/seedcraft verify</span><b>${esc(code.code)}</b>`;
    $('holdText').textContent = text; $('holdText').hidden = !text || !connState || (connState === 'connecting' && !remote);
    $('holdLinkRow').hidden = busy || connState === 'off';
    $('holdGo').textContent = busy ? (connState === 'waiting' ? 'Stop waiting' : 'Cancel') : connState === 'off' ? 'Connect again' : 'Connect';
    $('holdGo').classList.toggle('primary', !busy);
    $('holdHow').hidden = !!busy || connState === 'off';
    if (!busy) $('holdLink').value = $('serverLink').value;
    h.hidden = false; document.body.classList.add('holding');
}
$('holdForm').addEventListener('submit', e => {
    e.preventDefault();
    if (conn && !conn.closed) { disconnect(); return; }
    if ($('holdLink').value.trim()) $('serverLink').value = $('holdLink').value.trim();
    connect();
});

// the link: from the address bar (where it's then removed), else this tab's last one
const LINK_STORE = 'seedcraft-server-link';
// (the key, k, only with the plugin's access: key; a public or verify server's link is the link id alone)
const parseLink = text => { const q = new URLSearchParams(String(text).replace(/^[^#]*#/, '')), s = q.get('s'), k = q.get('k'); return s ? {s, k: k || null} : null; };
/** A link in the address bar: taken out of it at once (the rest of the address stays) and kept for this tab; null if none. */
function linkFromAddress() {
    const l = parseLink(location.hash); if (!l) return null;
    const h = new URLSearchParams(location.hash.slice(1)); h.delete('s'); h.delete('k');
    try { history.replaceState(null, '', h.size ? '#' + h : location.pathname); } catch { /* sandbox */ }
    try { sessionStorage.setItem(LINK_STORE, JSON.stringify(l)); } catch { /* storage off */ }
    return l;
}
const linkText = l => `${location.origin}/server-map/#s=${l.s}${l.k ? '&k=' + l.k : ''}`;
let link = linkFromAddress();
if (!link) { try { link = JSON.parse(sessionStorage.getItem(LINK_STORE) ?? 'null'); } catch { link = null; } }
if (link) $('serverLink').value = linkText(link);

let remote = null, conn = null, statusTimer = 0, connState = '';
const status = t => { $('serverStatus').textContent = t; button(); hold(); whoLine(); };
/** The button follows the connection: Connect (none, or after Disconnect or a revoked link), Connecting… (the first time,
 *  can't be pressed), Disconnect (connected), Reconnecting… (trying again by itself; pressing it stops). */
function button() {
    const b = $('serverGo'), live = conn && !conn.closed;
    const [text, off, tip] = !live ? ['Connect', false, '']
        : connState === 'online' && remote ? ['Disconnect', false, "Stop live updates and hide the server's world"]
        : connState === 'waiting' ? ['Stop waiting', false, 'The server is not connected to Seedcraft just now']
        : connState === 'verify' || connState === 'notnow' ? ['Cancel', false, '']
        : !remote ? ['Connecting…', true, '']
        : ['Reconnecting…', false, 'Press to stop trying'];
    if (b.textContent !== text) b.textContent = text;
    b.disabled = off;
    if (tip) b.dataset.tip = tip; else delete b.dataset.tip;
    b.classList.toggle('primary', !live);
}
function statusText() {
    const b = remote, a = app();
    if (connState === 'revoked') return 'This link was revoked on the server: ask an operator for a new one (/seedcraft link).';
    if (connState === 'expired') return 'This link has expired: ask the server for a new one (/seedcraft link in game).';
    if (connState === 'refused') return (conn?.why ? conn.why + '.' : 'The server doesn\'t accept this link any more.') + ' Ask an operator for a new link (/seedcraft link).';
    if (connState === 'notnow') return (conn?.why || 'The server doesn\'t let this browser in just now') + '. Trying again by itself.';
    if (connState === 'verify') return 'This server signs visitors in through the game. On the server, type this in chat (the code lasts two minutes; a new one comes by itself):';
    if (connState === 'off') return "Disconnected: the server's world and players are hidden until you connect again.";
    if (connState === 'waiting') return 'Waiting for the server: it isn\'t connected to Seedcraft just now. The map carries on by itself once it is.';
    if (!b) return connState === 'connecting' ? 'Connecting…' : '';
    if (connState === 'connecting') return 'Reconnecting…';
    const n = b.shown(a?.dimension ?? 'overworld');
    return `Connected (${b.info.version}, live): ${n.toLocaleString('en-GB')} chunk${n === 1 ? '' : 's'} shown.` +
        (b.info.seedShared ? ' The rest is generated from its seed.' : ' Its seed is private: only the land players have explored is shown.') +
        (following ? ` Following ${following}: drag, zoom or press a key to stop.` : '');
}
/** Signed in as a player (the plugin's access: verify): who, and a way to sign out (this browser forgets its key). */
function whoLine() {
    const el = $('serverWho'), w = connState === 'online' && conn?.who;
    el.hidden = !w;
    if (w && el.dataset.who !== w) {
        el.dataset.who = w;
        el.innerHTML = `Signed in as <b>${esc(w)}</b> · <button class="btn" type="button" id="signOut" data-tip="This browser forgets its sign-in">Sign out</button>`;
        $('signOut').addEventListener('click', () => { if (conn) conn.token = null; delete el.dataset.who; disconnect(); });
    }
}

// ---- players --------------------------------------------------------------------------------------------------------------
// Each one: a marker over the map and the 3D view (their skin's face, their name, and where they are and face), and a row in
// the panel's list. Positions arrive ~5 times a second while anyone moves; the markers are drawn ~150 ms behind the newest
// one, between the two samples either side, so they glide and never jump back. One element per player, moved every frame by
// main.js's marker hook (markers.js frame, wrapped below).
const DELAY = 120;
const layer = $('markers') ?? document.body;
const people = new Map();   // name → {samples: [{t, x, y, z, yaw}], dim, el, row, info, skin}
globalThis.__serverMap = {people};   // (for tests and the console)
const FACING = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'];
const facing = yaw => FACING[((Math.round(yaw / 45) % 8) + 8) % 8];
const where = (s, dim) => `${Math.round(s.x)}, ${Math.round(s.y)}, ${Math.round(s.z)} · facing ${facing(s.yaw)}${dim === 'overworld' ? '' : ' · ' + (DIMS[dim] ?? dim)}`;

const pcss = document.createElement('style');
pcss.textContent = `#markers .mk-live { position: absolute; left: 0; top: 0; display: flex; flex-direction: column; align-items: center; gap: 2px;
    pointer-events: auto; cursor: pointer; padding: 0; border: 0; background: none; color: var(--text-strong); white-space: nowrap; will-change: transform; }
  #markers .mk-live canvas { width: 24px; height: 24px; image-rendering: pixelated; border: 2px solid var(--sunken); box-shadow: 0 0 0 1px var(--text-strong); background: #555; }
  #markers .mk-live .nm { font: 600 var(--fs-meta) / var(--lh-meta) var(--font); padding: 0 var(--s1); border-radius: var(--radius); background: var(--surface); }
  #markers .mk-live .at { font: var(--fs-meta) / 1.2 var(--font); padding: 0 var(--s1); border-radius: var(--radius); background: color-mix(in srgb, var(--surface) 80%, transparent); color: var(--text-muted); }
  #markers .mk-live.sneak .nm, #markers .mk-live.sneak .at { display: none; }
  .live-players canvas { width: 16px; height: 16px; image-rendering: pixelated; flex: none; }
  .live-players li { flex-wrap: wrap; } .live-players .who { flex: 1 1 calc(100% - 32px); }
  .live-players .btn { flex: 1; } .live-players .btn[aria-pressed="true"] { background: var(--accent); color: var(--text-strong); }
  .live-players .who { cursor: pointer; } .live-players .who:hover > :first-child { text-decoration: underline; }
  #playerCard { position: fixed; z-index: 12; top: calc(var(--bar-h) + var(--edge)); right: var(--edge); width: min(260px, calc(100vw - 2 * var(--edge)));
    display: grid; grid-template-columns: 48px 1fr; gap: var(--s2) var(--s3); padding: var(--s3); align-items: center; }
  #playerCard canvas { width: 48px; height: 48px; image-rendering: pixelated; border: 2px solid var(--sunken); box-shadow: 0 0 0 1px var(--text-strong); background: #555; }
  #playerCard .nm { font: 600 var(--fs-title) / var(--lh-title) var(--font); color: var(--text-strong); overflow-wrap: anywhere; }
  #playerCard .at { margin: 0; }
  #playerCard .held { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--s2); min-height: var(--h); }
  #playerCard .held img { width: 32px; height: 32px; image-rendering: pixelated; flex: none; }
  #playerCard .acts { grid-column: 1 / -1; display: flex; gap: var(--s2); } #playerCard .acts .btn { flex: 1; }
  #playerCard .acts .btn[aria-pressed="true"] { background: var(--accent); color: var(--text-strong); }
  #playerCard .x { position: absolute; top: var(--s1); right: var(--s1); width: var(--h); height: var(--h); min-width: 0; padding: 0; }
  html.narrow #playerCard { left: var(--edge); width: auto; }
  body.holding #playerCard { display: none; }`;
document.head.append(pcss);

// the world's game time (ticks), from the plugin: the 3D view's clouds are placed from it as the game places them (main.js
// drawClouds), carried on at 20 a second between updates
let gameTime = null;
function setGameTime(gt) { if (Number.isFinite(gt)) gameTime = {gt, at: performance.now()}; }
globalThis.__cloudTicks = () => gameTime ? gameTime.gt + (performance.now() - gameTime.at) / 50 : null;
function players(list, t) {
    const st = serverTime(t), names = new Set(list.map(p => p.name));
    for (const [n, P] of people) if (!names.has(n)) { P.el.remove(); P.row.remove(); people.delete(n); if (following === n) follow(null); if (carded === n) closeCard(); }
    for (const p of list) {
        let P = people.get(p.name);
        if (!P) {
            const face = document.createElement('canvas'); face.width = face.height = 8;
            const el = document.createElement('button'); el.type = 'button'; el.className = 'mk-live'; el.hidden = true;
            el.append(face, Object.assign(document.createElement('span'), {className: 'nm', textContent: p.name}), Object.assign(document.createElement('span'), {className: 'at'}));
            el.addEventListener('click', () => openCard(p.name));
            layer.append(el);
            const row = document.createElement('li'), small = document.createElement('canvas'); small.width = small.height = 8;
            row.innerHTML = `<span class="who">${esc(p.name)}<br><span class="note"></span></span><button class="btn" type="button" data-act="go">Go to</button>` +
                `<button class="btn" type="button" data-act="follow" aria-pressed="false" data-tip="Keep the view on them as they move">Follow</button>`;
            row.prepend(small);
            row.querySelector('.who').addEventListener('click', () => openCard(p.name));
            row.querySelector('[data-act=go]').addEventListener('click', () => { follow(null); goTo(p.name); });
            row.querySelector('[data-act=follow]').addEventListener('click', () => follow(following === p.name ? null : p.name));
            $('playersList').append(row);
            P = {samples: [], el, row, info: el.querySelector('.at'), rowInfo: row.querySelector('.note'), faces: [face, small], skin: null};
            people.set(p.name, P);
            loadSkin(p).then(sk => { P.skin = sk; if (sk) for (const c of P.faces) drawFace(sk.bmp, c); if (sk && carded === p.name) openCard(p.name); });
        }
        P.held = p.held ?? null;
        const s = P.samples, last = s[s.length - 1], smp = {t: st, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch ?? 0, sneak: !!p.sneak, fly: !!p.fly, glide: !!p.glide, swim: !!p.swim};
        if (P.dim !== p.dim) { s.length = 0; P.shown = null; }   // (another dimension: no gliding there)
        else if (last && st - last.t > 300) s.push({...last, t: st - 100});   // (moving again after a pause: from where they stood)
        if (!last || st > last.t) s.push(smp);
        P.dim = p.dim;
        if (p.light) P.light = p.light;   // [sky, block]: the light where their eyes are (the plugin's), for the 3D model
        while (s.length > 2 && s[1].t < st - 2000) s.shift();
        P.rowInfo.textContent = where(smp, p.dim);
    }
    $('playersHead').hidden = !people.size;
}
// The timeline: samples keep the server's own time (ms). The page draws at "server now" minus DELAY, where server now is
// its own clock minus the offset of the quickest delivery of the last ~3 s (arrival minus server time); the offset it
// uses eases towards that, so a change in delivery never shows as a step.
let offset = null, target = null;
const recent = [];   // [arrival, arrival - server time]
function serverTime(t) {
    const now = performance.now();
    if (t === undefined) return now - (offset ?? 0);   // (an old plugin, or the first message of a stream: no time)
    recent.push([now, now - t]);
    while (recent.length > 2 && recent[0][0] < now - 3000) recent.shift();
    target = Math.min(...recent.map(r => r[1]));
    offset ??= target;
    return t;
}
/** The server time the players are drawn at now. */
function drawTime(dt) {
    if (offset === null) return performance.now() - DELAY;
    offset += (target - offset) * Math.min(1, dt / 500);
    return performance.now() - offset - DELAY;
}
/** Where a player is drawn at time t (the server's clock): between the samples either side. Past the newest, carried on
 *  across the ground at its speed for up to 80 ms, never in height (a landing carried on drew them sunk into the ground, and
 *  held there until the next update), then held. Never back. */
function at(P, t) {
    const s = P.samples; if (!s.length) return null;
    if (t <= s[0].t) return s[0];
    const n = s.length - 1;
    if (t >= s[n].t) {
        if (!n) return s[n];
        const a = s[n - 1], b = s[n];
        if (b.t - a.t > 400) return b;
        const k = Math.min(80, t - b.t) / Math.max(1, b.t - a.t);
        return {...b, x: b.x + (b.x - a.x) * k, z: b.z + (b.z - a.z) * k};
    }
    for (let i = n; i > 0; i--) if (s[i - 1].t <= t) {
        const a = s[i - 1], b = s[i];
        const k = (t - a.t) / (b.t - a.t), dy = ((b.yaw - a.yaw + 540) % 360) - 180;   // (yaw: the short way round)
        return {x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + dy * k, pitch: a.pitch + (b.pitch - a.pitch) * k, sneak: b.sneak, fly: b.fly, glide: b.glide, swim: b.swim};
    }
    return s[n];
}
/** On top: an exponential smoothing of what at() gives (~40 ms), so uneven samples never show as uneven steps; a jump of
 *  more than 8 blocks (a teleport) is taken at once. */
function smooth(P, q, dt) {
    const d = P.shown;
    if (!d || Math.hypot(q.x - d.x, q.y - d.y, q.z - d.z) > 8) return (P.shown = {...q});
    const k = 1 - Math.exp(-dt / 40), dy = ((q.yaw - d.yaw + 540) % 360) - 180;
    const x0 = d.x, z0 = d.z;
    d.x += (q.x - d.x) * k; d.y += (q.y - d.y) * k; d.z += (q.z - d.z) * k; d.yaw += dy * k; d.pitch += (q.pitch - d.pitch) * k; d.sneak = q.sneak; d.fly = q.fly; d.glide = q.glide; d.swim = q.swim;
    // the walk: from the speed it's drawn moving at (a dead zone, so standing still is standing still); quick to stop, and
    // its stride starts again from the legs together. Never faster than a sprint's (5.6 blocks a second), and none while
    // flying or gliding, where the game's legs hardly move; swimming kicks at the walk's pace
    const v = Math.min(5.6, Math.hypot(d.x - x0, d.z - z0) / Math.max(1, dt) * 1000), want = d.fly || d.glide ? 0 : v > 0.6 ? Math.min(1, v / 4.3) : 0;
    P.walk = (P.walk ?? 0) + (want - (P.walk ?? 0)) * Math.min(1, dt / (want > (P.walk ?? 0) ? 120 : 60));
    P.phase = P.walk < 0.03 ? 0 : (P.phase ?? 0) + v * dt / 1000 * 2.4;
    // lying flat for swimming and gliding: eased in and out over a quarter of a second, as the game does
    P.lie = (P.lie ?? 0) + ((d.swim || d.glide ? 1 : 0) - (P.lie ?? 0)) * Math.min(1, dt / 250);
    return d;
}
let lastInfo = 0, lastFrame = performance.now();
const mk = globalThis.__markers, frame0 = mk.frame;
mk.frame = v => {
    frame0(v);
    const a = app(), now = performance.now(), W = innerWidth, H = innerHeight, info = now - lastInfo > 200, in3d = a?.mode !== '2d';
    const dt = Math.min(100, now - lastFrame), ts = drawTime(dt); lastFrame = now;
    if (info) lastInfo = now;
    for (const [name, P] of people) {
        const r = P.dim === v.dimension ? at(P, ts) : null, q = r && smooth(P, r, dt);
        if (P.trace) P.trace.push([now, q?.x, q?.z]);   // (globalThis.__serverMap: measuring the motion)
        P.now = q;
        if (q && following === name && a) a.frameOn(q.x, q.y - (q.sneak ? 0.3 : 0), q.z);   // (Follow: framed every frame where the model is drawn)
        // the label: in 2D the face, name and position on the spot; in 3D a nametag over the model's head (player-models.js).
        // Sneaking hides the name, as in the game (in 2D the face stays)
        const p = q && v.project(q.x, q.y + (in3d ? ((P.lie ?? 0) > 0.5 ? 0.9 : 2.05) : 0), q.z);
        // (in 3D: where the model is on screen, from its feet to the top of its head, for clicking on it)
        P.hit = null;
        if (q && in3d && p) { const f = v.project(q.x, q.y, q.z); if (f) P.hit = [p[0], p[1], f[0], f[1]]; }
        const show = !!p && p[0] > -60 && p[1] > -60 && p[0] < W + 60 && p[1] < H + 60 && !(in3d && q.sneak);
        if (P.el.hidden === show) P.el.hidden = !show;
        if (!show) continue;
        if (P.faces[0].hidden !== in3d) P.faces[0].hidden = in3d;
        if (P.el.classList.contains('sneak') !== !!q.sneak) P.el.classList.toggle('sneak', !!q.sneak);
        P.el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px) translate(-50%, ${in3d ? '-100%' : '-14px'})`;
        if (info) P.info.textContent = where(q, P.dim);
    }
    if (info && carded) cardInfo();
};
// a click on a player's model in 3D (not a drag): their card
{
    let down = null;
    $('view')?.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    $('view')?.addEventListener('pointerup', e => {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || app()?.mode === '2d') return;
        let best = null, bd = Infinity;
        for (const [name, P] of people) {
            const h = P.hit; if (!h || P.el.hidden && !P.now) continue;
            const top = h[1], bottom = h[3], half = Math.max(6, (bottom - top) * 0.3), cx = (h[0] + h[2]) / 2;
            if (e.clientY < top - 4 || e.clientY > bottom + 4 || Math.abs(e.clientX - cx) > half) continue;
            const d = Math.abs(e.clientX - cx); if (d < bd) { bd = d; best = name; }
        }
        if (best) openCard(best);
    });
}

// ---- a player's card: their face, name, where they are, what they're holding, Go to and Follow ------------------------------
document.body.insertAdjacentHTML('beforeend', `<div id="playerCard" class="surface chrome" role="dialog" aria-label="Player" hidden>
  <canvas width="8" height="8"></canvas><div><div class="nm"></div><p class="note at"></p></div>
  <div class="held note strong"><img alt=""><span></span></div>
  <div class="acts"><button class="btn" type="button" data-act="go">Go to</button><button class="btn" type="button" data-act="follow" aria-pressed="false">Follow</button></div>
  <button class="btn x" type="button" aria-label="Close" data-tip="Close">✕</button>
</div>`);
let carded = null;
const card = $('playerCard');
/** "minecraft:diamond_sword" → "Diamond sword" */
const itemName = id => { const s = String(id).replace(/^minecraft:/, '').replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
function openCard(name) {
    const P = people.get(name); if (!P) return;
    carded = name; card.hidden = false;
    card.querySelector('.nm').textContent = name;
    const c = card.querySelector('canvas'); c.getContext('2d').clearRect(0, 0, 8, 8);
    if (P.skin) drawFace(P.skin.bmp, c);
    card.shownHeld = undefined;
    cardInfo();
}
function closeCard() { carded = null; card.hidden = true; }
/** The card's live parts: where they are, what they hold, the Follow button. */
function cardInfo() {
    const P = people.get(carded); if (!P) return closeCard();
    const s = P.now ?? P.samples.at(-1);
    card.querySelector('.at').textContent = s ? where(s, P.dim) : '';
    const fb = card.querySelector('[data-act=follow]'), on = following === carded;
    fb.setAttribute('aria-pressed', String(on)); fb.textContent = on ? 'Following ✓' : 'Follow';
    if (card.shownHeld !== P.held) {
        card.shownHeld = P.held;
        const row = card.querySelector('.held'), img = row.querySelector('img');
        row.querySelector('span').textContent = P.held ? 'Holding: ' + itemName(P.held) : 'Holding nothing';
        img.hidden = true; img.removeAttribute('src');
        if (P.held) {
            const id = P.held.replace(/^minecraft:/, ''), want = P.held;
            // its item texture, else a block's (as named, without "_block", or its top): a block in hand is drawn 3D in game
            const tries = ['item/' + id, 'block/' + id, 'block/' + id.replace(/_block$/, ''), 'block/' + id + '_top'];
            loadGameIcons(tries).then(u => {
                const url = tries.map(t => u[t]).find(Boolean);
                if (url && card.shownHeld === want) { img.src = url; img.hidden = false; }
            }).catch(() => { /* the name only */ });
        }
    }
}
card.querySelector('[data-act=go]').addEventListener('click', () => { follow(null); goTo(carded); });
card.querySelector('[data-act=follow]').addEventListener('click', () => { follow(following === carded ? null : carded); cardInfo(); });
card.querySelector('.x').addEventListener('click', closeCard);
addEventListener('keydown', e => { if (e.key === 'Escape' && carded) closeCard(); });
/** Frame a player where their model is drawn (their dimension first): in 3D the orbit looks at them from ~30 blocks (the
 *  fly camera sits behind them), on the map they're centred, zoomed in if the map was far out. */
function goTo(name) {
    const P = people.get(name), a = app(); if (!P?.samples.length || !a) return;
    if (a.dimension !== P.dim && DIMS[P.dim]) a.switchDimension(P.dim);
    const q = P.shown ?? P.samples.at(-1), cam = globalThis.__demo?.cam;
    const dist = a.mode === '3d' ? 18 : cam && cam.dist > 1500 ? 600 : null;
    a.frameOn(q.x, q.y, q.z, {dist});
}
// Follow: one player at a time, until the visitor drags, zooms, presses a key or picks Go to
let following = null;
function follow(name) {
    if (following && !name) app()?.releaseFrame();
    following = name;
    if (name) goTo(name);
    for (const [n, P] of people) {
        const b = P.row.querySelector('[data-act=follow]'), on = n === name;
        b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Following ✓' : 'Follow';
    }
    status(remote ? statusText() : '');
    if (carded) cardInfo();
}
for (const ev of ['pointerdown', 'wheel']) $('view')?.addEventListener(ev, () => following && follow(null), {passive: true});
addEventListener('keydown', e => { if (following && !e.repeat && !e.target.closest?.('input, select, textarea, button')) follow(null); });

// ---- the players in the 3D world: main.js draws them with its own renderer, after the opaque chunks (player-models.js) ------
let drawPlayers = null;
globalThis.__draw3dExtra = (gl, c, dim) => {
    if (!people.size) return;
    if (!drawPlayers) { try { drawPlayers = playerRenderer(gl); } catch (e) { console.warn('players: no 3D models', e); globalThis.__draw3dExtra = null; return; } }
    const now = performance.now(), list = [];
    for (const P of people.values()) {
        const q = P.now; if (!q || P.dim !== dim || !P.skin) continue;
        const swing = P.swingAt && now >= P.swingAt && now < P.swingAt + 300 ? (now - P.swingAt) / 300 : 0;   // (0-1 through a swing)
        list.push({x: q.x, y: q.y, z: q.z, yaw: q.yaw, pitch: q.pitch ?? 0, walk: P.walk ?? 0, phase: P.phase ?? 0, swing, sneak: !!q.sneak, lie: P.lie ?? 0, glide: !!q.glide, swim: !!q.swim, sky: P.light?.[0], block: P.light?.[1],
            skin: {img: P.skin.bmp, slim: P.skin.slim, cape: P.skin.cape}});
    }
    drawPlayers(c, list, app()?.sun ?? 1);
};
// the face: the skin's 8 x 8 face and its hat layer, from the server's profile (textures.minecraft.net sends CORS), or the
// game's default skin for the player's UUID (read from Mojang's jar in this browser, as the player tool does)
const SKINS = /^assets\/minecraft\/textures\/entity\/(player\/(wide|slim)\/[a-z]+|equipment\/wings\/elytra)\.png$/;   // (the player tool's set: one shared cache)
const DEFAULTS = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri'];
let defaults = null;
/** The game's default skin for a UUID (Math.floorMod(uuid.hashCode(), 18) into its table): {bytes, slim}. */
async function defaultSkin(uuid) {
    const hex = (uuid ?? '').replace(/-/g, '');
    let id = 'wide/steve';
    if (hex.length === 32) {
        const hilo = BigInt('0x' + hex.slice(0, 16)) ^ BigInt('0x' + hex.slice(16, 32));
        const h = Number(BigInt.asIntN(32, hilo >> 32n)) ^ Number(BigInt.asIntN(32, hilo)), i = ((h % 18) + 18) % 18;
        id = (i < 9 ? 'slim/' : 'wide/') + DEFAULTS[i % 9];
    }
    defaults ??= import('./jar.js').then(j => j.readJarFiles({version: 'release', tag: 'skins', match: SKINS})).then(r => r.files);
    return {bytes: (await defaults).get(`assets/minecraft/textures/entity/player/${id}.png`), slim: id.startsWith('slim/')};
}
const texture = async url => /^https?:\/\/textures\.minecraft\.net\//.test(url ?? '')
    ? createImageBitmap(await (await fetch(url.replace(/^http:/, 'https:'), {mode: 'cors', credentials: 'omit'})).blob()) : null;
/** A player's skin: {bmp, slim, cape}, from their profile's textures, else the default skin for their UUID. */
async function loadSkin(p) {
    try { const bmp = await texture(p.skin); if (bmp) return {bmp: skin64(bmp), slim: !!p.slim, cape: await texture(p.cape).catch(() => null)}; } catch { /* the default */ }
    try { const d = await defaultSkin(p.uuid); if (d.bytes) return {bmp: skin64(await createImageBitmap(new Blob([d.bytes], {type: 'image/png'}))), slim: d.slim, cape: null}; } catch { /* none */ }
    return null;
}
/** The skin as the game reads it, 64 x 64 (as skin3d.ts normaliseSkin): an old 64 x 32 skin gets its left arm and leg from
 *  the right ones, mirrored, and a hat layer with no transparent pixel at all counts as no hat. */
function skin64(img) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d', {willReadFrequently: true});
    const legacy = img.height * 2 === img.width;
    x.drawImage(img, 0, 0, 64, legacy ? 32 : 64);
    if (!legacy) return c;
    const flip = (sx, sy, w, h, dx, dy) => {
        const d = x.getImageData(sx, sy, w, h), o = x.createImageData(w, h);
        for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) for (let k = 0; k < 4; k++) o.data[(yy * w + xx) * 4 + k] = d.data[(yy * w + (w - 1 - xx)) * 4 + k];
        x.putImageData(o, dx, dy);
    };
    for (const [sx, dx] of [[0, 16], [40, 32]]) {   // the leg (0, 16) to (16, 48); the arm (40, 16) to (32, 48)
        flip(sx + 4, 16, 4, 4, dx + 4, 48); flip(sx + 8, 16, 4, 4, dx + 8, 48);
        flip(sx, 20, 4, 12, dx + 8, 52); flip(sx + 4, 20, 4, 12, dx + 4, 52); flip(sx + 8, 20, 4, 12, dx, 52); flip(sx + 12, 20, 4, 12, dx + 12, 52);
    }
    const hat = x.getImageData(32, 0, 32, 16).data;
    let opaque = true;
    for (let i = 3; i < hat.length; i += 4) if (hat[i] < 128) { opaque = false; break; }
    if (opaque) x.clearRect(32, 0, 32, 16);
    return c;
}
function drawFace(bmp, c) {
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    x.drawImage(bmp, 8, 8, 8, 8, 0, 0, 8, 8); x.drawImage(bmp, 40, 8, 8, 8, 0, 0, 8, 8);
}

// ---- connecting -------------------------------------------------------------------------------------------------------------
// Through Seedcraft's relay at this site's own /api/relay/ (same origin). It reconnects by itself; while the server is away
// the holding screen hides the world and the players are cleared.
let connects = 0;   // (a newer connect() wins over one still starting)
async function connect() {
    const my = ++connects, l = parseLink($('serverLink').value.trim());
    if (!l || !/^[A-Za-z0-9_-]{22}$/.test(l.s)) { status('Paste the whole link that /seedcraft link gives on your server.'); return; }
    try { sessionStorage.setItem(LINK_STORE, JSON.stringify(l)); } catch { /* storage off */ }
    while (!app()) await new Promise(r => setTimeout(r, 100));
    if (my !== connects) return;
    conn?.close(); remote?.stop(); app().setSaveBlocks(null); players([]); remote = null; connState = 'connecting';
    status('Connecting…');
    const {openRemote, RelayConn} = await import('./remote-blocks.js');
    if (my !== connects) return;
    const mine = conn = new RelayConn(l.s, l.k);
    globalThis.__serverMap.conn = mine;   // (traffic: bytesIn, msgsIn)
    let b;
    try {
        b = await openRemote(app(), mine, s => {
            if (conn !== mine) return;
            connState = s;
            if (s !== 'online') players([]);
            status(statusText());
        });
    } catch { status(statusText()); return; }
    if (conn !== mine) return;
    remote = b;
    // the dimensions this server has (its Nether and End may be off): only those in the dimension select
    const dims = new Set(b.info.dimensions ?? ['overworld']), sel = $('dimension');
    if (sel) for (const o of sel.options) o.hidden = o.disabled = !dims.has(o.value);
    if (!dims.has(app().dimension)) app().switchDimension('overworld');
    setGameTime(b.info.gt);
    remote.onPlayers = (list, t, gt) => { setGameTime(gt); players(list, t); };
    // an arm swing (hitting, using, placing, breaking): drawn when the player's movement around then is (DELAY behind)
    remote.onSwing = names => { for (const n of names) { const P = people.get(n); if (P) P.swingAt = performance.now() + DELAY * 0.6; } };
    remote.onChange = () => { statusTimer ||= setTimeout(() => { statusTimer = 0; status(statusText()); }, 300); };
    status(statusText());
}
/** Disconnect: the relay connection closed and live updates stopped; the world is hidden (the holding screen) until connected again. */
function disconnect() {
    connects++;   // (and a connect() still starting stops)
    conn?.close(); conn = null; connState = 'off';
    if (following) follow(null);
    players([]);
    status(statusText());
}
$('serverForm').addEventListener('submit', e => { e.preventDefault(); if (conn && !conn.closed) disconnect(); else connect(); });
hold();
if (link) connect();
// a new link pasted into the address bar while the page is open (only the part after # changes, so the page doesn't load
// again): the old link is let go and the new one connected, as if the page had opened with it. (The page's own changes to
// the address, the view's x, z and distance, use replaceState, which fires no hashchange, and carry no link anyway.)
addEventListener('hashchange', () => {
    const l = linkFromAddress(); if (!l) return;
    const same = conn && !conn.closed && conn.id === l.s && (conn.key ?? null) === l.k;
    $('serverLink').value = linkText(l);
    if (!same) connect();
});
