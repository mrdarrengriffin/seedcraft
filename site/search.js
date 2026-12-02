// site/search.js — what the landing page's search box makes of what was typed. Pure (no DOM): `node` can test it.
//
// interpret(text) → options, best first. Each option: {kind, label, detail, href, enabled}.
//   - a whole number (a seed in the game's range) → open it in the Explorer;
//   - a server address (host or IP, optional :port) → Server status (/server/<host>);
//   - a Java player name (3–16 letters, digits or _) → Player lookup (/player/<name>);
//   - a tool's name or keywords → that tool;
//   - anything else is still a seed: the game turns text into a number, and so does the Explorer.
// Options for tools that aren't live yet come back with enabled: false ("Coming soon"); Enter takes the first enabled one.
import {TOOLS, toolUrl} from './tools.js';
import {parseSeed} from '../demo/seed.js';

const HOST = /^(?=.{1,253}(?::\d{1,5})?$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}(?::\d{1,5})?$/i;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?$/;
const PLAYER = /^[A-Za-z0-9_]{3,16}$/;
const NUMBER = /^[+-]?\d+$/;

export const isServerAddress = s => HOST.test(s) || IPV4.test(s);
export const isPlayerName = s => PLAYER.test(s);

const fill = (route, q) => route.replace('{q}', encodeURIComponent(q));
const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** How well `q` names tool `t`: 3 the name starts with it, 2 a word of the name or a keyword starts with it, 1 contains, 0 no. */
function toolScore(t, q) {
    const name = norm(t.name), words = [name, ...name.split(' '), ...(t.keywords ?? []), t.slug.replace(/-/g, ' ')];
    if (name === q || name.startsWith(q)) return 3;
    if (words.some(w => w.startsWith(q))) return 2;
    if (q.length >= 3 && words.some(w => w.includes(q))) return 1;
    return 0;
}

const toolOption = t => ({kind: 'tool', label: t.name, detail: t.live ? t.blurb : 'Coming soon', href: t.live ? toolUrl(t) : null, enabled: !!t.live, icon: t.icon});

function routeOption(accepts, text, label) {
    const t = TOOLS.find(x => x.accepts === accepts);
    if (!t) return null;
    return {kind: accepts, label: label, detail: t.live ? t.name : `${t.name}: coming soon`, href: t.live && t.route ? fill(t.route, text) : null, enabled: !!(t.live && t.route), icon: t.icon};
}

function seedOption(text) {
    const {seed, text: isText} = parseSeed(text);
    return {kind: 'seed', label: isText ? `Seed “${text}”` : `Seed ${seed}`, detail: isText ? `Open it in the Explorer (as the number ${seed})` : 'Open it in the Explorer',
        href: `/explorer/#seed=${seed}`, enabled: true, icon: 'map'};
}

/** The options for `raw`, best first (at most 6). */
export function interpret(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return [];
    const q = norm(text), out = [];
    if (NUMBER.test(text)) {
        const s = seedOption(text);
        if (!s.label.startsWith('Seed “')) return [s];   // a number in the game's range: certainly a seed
    }
    const tools = TOOLS.map(t => [t, toolScore(t, q)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
    // tools whose name or a keyword starts with what was typed come first ("slime" → Slime chunks, "village" → Structure finders)
    for (const [t] of tools.filter(([, s]) => s >= 2)) out.push(toolOption(t));
    const host = text.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
    if (isServerAddress(host)) out.push(routeOption('server', host.toLowerCase(), `Server ${host.toLowerCase()}`));
    else if (isPlayerName(text)) out.push(routeOption('player', text, `Player ${text}`));
    for (const [t] of tools.filter(([, s]) => s < 2)) out.push(toolOption(t));
    return [...out.filter(Boolean).slice(0, 5), seedOption(text)];   // any text is also a seed, so that option is always there
}

/** The option Enter takes: the first enabled one. */
export const best = options => options.find(o => o.enabled) ?? null;
