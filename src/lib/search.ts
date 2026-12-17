// src/lib/search.ts — what the landing page's search box makes of what was typed. No DOM, so it can be tested on its own.
//
// interpret(text, parseSeed) → options, best first. Each option: {kind, label, detail, href, enabled, icon}.
//   - a whole number (a seed in the game's range) → open it in the Explorer;
//   - a server address (host or IP, optional :port) → Server status (/server/<host>);
//   - a Java player name (3–16 letters, digits or _) → Player lookup (/player/<name>);
//   - a tool's name or keywords → that tool;
//   - anything else is still a seed: the game turns text into a number, and so does the Explorer.
// Options for tools that aren't live come back with enabled: false ("coming soon"); Enter takes the first enabled one.
// parseSeed is the Explorer's (demo/seed.js), passed in so the engine's code isn't bundled into the site.
import {TOOLS, toolUrl, toolBySlug, type Tool, type IconName} from '../data/tools.ts';   // with .ts, so `npm test` can import this file under Node

export type ParseSeed = (text: string) => {seed: string; text?: boolean};
export interface Option { kind: 'seed' | 'tool' | 'player' | 'server'; label: string; detail: string; href: string | null; enabled: boolean; icon: IconName; item?: string }

const HOST = /^(?=.{1,253}(?::\d{1,5})?$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}(?::\d{1,5})?$/i;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?$/;
const PLAYER = /^[A-Za-z0-9_]{3,16}$/;
const NUMBER = /^[+-]?\d+$/;

export const isServerAddress = (s: string) => HOST.test(s) || IPV4.test(s);
export const isPlayerName = (s: string) => PLAYER.test(s);

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** How well `q` names tool `t`: 3 the name starts with it, 2 a word of the name or a keyword starts with it, 1 contains, 0 no. */
function toolScore(t: Tool, q: string) {
    const name = norm(t.name), words = [name, ...name.split(' '), ...(t.keywords ?? []), t.slug.replace(/-/g, ' ')];
    if (name.startsWith(q)) return 3;
    if (words.some(w => w.startsWith(q))) return 2;
    if (q.length >= 3 && words.some(w => w.includes(q))) return 1;
    return 0;
}

const toolOption = (t: Tool): Option => ({kind: 'tool', label: t.name, detail: t.live ? t.blurb : 'Coming soon', href: t.live ? toolUrl(t) : null, enabled: t.live, icon: t.icon, item: t.item});

function routeOption(accepts: 'player' | 'server', text: string, label: string): Option | null {
    const t = TOOLS.find(x => x.accepts === accepts);
    if (!t) return null;
    const on = t.live && !!t.route;
    return {kind: accepts, label, detail: t.live ? t.name : `${t.name}: coming soon`,
        href: on ? t.route!.replace('{q}', encodeURIComponent(text)) : null, enabled: on, icon: t.icon, item: t.item};
}

function seedOption(text: string, parseSeed: ParseSeed): Option {
    const {seed, text: isText} = parseSeed(text);
    return {kind: 'seed', label: isText ? `Seed “${text}”` : `Seed ${seed}`,
        detail: isText ? `Open it in the Explorer (as the number ${seed})` : 'Open it in the Explorer',
        href: `/explorer/#seed=${seed}`, enabled: true, icon: 'map', item: toolBySlug('explorer')?.item};
}

/** The options for `raw`, best first (at most 6; the seed is always last). */
export function interpret(raw: string, parseSeed: ParseSeed): Option[] {
    const text = String(raw ?? '').trim();
    if (!text) return [];
    if (NUMBER.test(text) && !parseSeed(text).text) return [seedOption(text, parseSeed)];   // a number in the game's range
    const q = norm(text), out: (Option | null)[] = [];
    const tools = TOOLS.map(t => [t, toolScore(t, q)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
    // tools whose name or a keyword starts with what was typed come first ("slime" → Slime chunks, "village" → Structure finders)
    for (const [t] of tools.filter(([, s]) => s >= 2)) out.push(toolOption(t));
    const host = text.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
    if (isServerAddress(host)) out.push(routeOption('server', host.toLowerCase(), `Server ${host.toLowerCase()}`));
    else if (isPlayerName(text)) out.push(routeOption('player', text, `Player ${text}`));
    for (const [t] of tools.filter(([, s]) => s < 2)) out.push(toolOption(t));
    return [...out.filter((o): o is Option => !!o).slice(0, 5), seedOption(text, parseSeed)];   // any text is also a seed
}

/** The option Enter takes: the first enabled one. */
export const best = (options: Option[]) => options.find(o => o.enabled) ?? null;

// ---- the header's box (src/components/HeaderSearch.astro): a seed, and where to open it, or a tool ----

/** A suggestion in the header's box, with the heading of the group it's listed under. */
export interface BoxOption { group: string; label: string; detail: string; href: string; icon: IconName; item?: string }

/** The tools that open a seed from their link (`seed` in src/data/tools.ts): the registry's order (the Explorer first), but the
 *  seed finder last, as it asks for more before it shows anything. */
export const seedTools = () => TOOLS.filter(t => t.live && t.seed).sort((a, b) => Number(a.slug === 'seed-finder') - Number(b.slug === 'seed-finder'));

/** What the header's box suggests for `raw`: a whole number is a seed first, then any tools it names; words are the tools they
 *  name first (at most `maxTools`), then the same text as a seed (the game turns any text into a number, and so does parseSeed). */
export function boxOptions(raw: string, parseSeed: ParseSeed, maxTools = 5): BoxOption[] {
    const text = String(raw ?? '').trim();
    if (!text) return [];
    const q = norm(text);
    const tools: BoxOption[] = TOOLS.filter(t => t.live).map(t => [t, toolScore(t, q)] as const).filter(([, s]) => s > 0)
        .sort((a, b) => b[1] - a[1]).slice(0, maxTools)
        .map(([t]) => ({group: 'Tools', label: t.name, detail: t.blurb, href: toolUrl(t), icon: t.icon, item: t.item}));
    const {seed, text: isText} = parseSeed(text);
    const group = isText ? `Seed “${text}” (${seed})` : `Seed ${seed}`;
    const seeds: BoxOption[] = seedTools().map(t => ({group, label: t.seed!.action, detail: t.name,
        href: t.seed!.link.replace('{seed}', encodeURIComponent(seed)), icon: t.icon, item: t.item}));
    return isText ? [...tools, ...seeds] : [...seeds, ...tools];
}
