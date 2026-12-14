// src/pages/concepts/_seed-ui.ts — client code shared by the "seed and search in the header" concepts: what a typed text means
// (a seed, hashed as the game does, via the Explorer's demo/seed.js; and the tools it names), the seeds this browser remembers,
// and a keyboard listbox (arrows, Enter, Escape) for suggestions.
import {loadParseSeed, paintIcons, paintGameIcons, type ParseSeed} from '@/lib/engine';
import {TOOLS, toolUrl, toolBySlug, type Tool} from '@/data/tools';
import {SEED_DESTS} from './_concepts';

let parser: ParseSeed | null = null;
export const ready = loadParseSeed().then(p => { parser = p; });
/** The game's seed for `raw` (a number as it is, any other text by its Java hash), once demo/seed.js is here. */
export const seedOf = (raw: string) => parser ? parser(raw.trim()) : null;

export const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]!));
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Live tools whose name or keywords match `q`, best first. */
export function matchTools(q: string): Tool[] {
  q = norm(q);
  if (!q) return [];
  const score = (t: Tool) => {
    const name = norm(t.name), words = [name, ...name.split(' '), ...(t.keywords ?? []), t.slug.replace(/-/g, ' ')];
    if (name.startsWith(q)) return 3;
    if (words.some(w => w.startsWith(q))) return 2;
    return q.length >= 3 && words.some(w => w.includes(q)) ? 1 : 0;
  };
  return TOOLS.filter(t => t.live).map(t => [t, score(t)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

export interface Opt { group: string; label: string; detail: string; href: string; icon: string; item?: string }

export const seedOptions = (seed: string, shown = seed): Opt[] => SEED_DESTS.map(d => {
  const t = toolBySlug(d.slug)!;
  return {group: `Seed ${shown}`, label: d.label, detail: t.name, href: d.link(seed), icon: t.icon, item: t.item};
});
export const toolOption = (t: Tool): Opt => ({group: 'Tools', label: t.name, detail: t.blurb, href: toolUrl(t), icon: t.icon, item: t.item});

/** Suggestions for a typed text: a number is a seed first; words are tools first, then the same text as a seed. */
export function optionsFor(raw: string, maxTools = 5): Opt[] {
  const text = raw.trim();
  if (!text) return [];
  const p = seedOf(text);
  const tools = matchTools(text).slice(0, maxTools).map(toolOption);
  if (!p) return tools;
  const seeds = seedOptions(p.seed, p.text ? `“${text}” (${p.seed})` : p.seed);
  return p.text ? [...tools, ...seeds] : [...seeds, ...tools];
}

// ---- seeds this browser remembers (a per-browser convenience; never needed for the page to work) ----
const KEY = 'seedcraft-concept-seeds';
export function recentSeeds(): string[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]').filter((s: unknown) => typeof s === 'string').slice(0, 5); } catch { return []; } }
export function rememberSeed(seed: string) { try { localStorage.setItem(KEY, JSON.stringify([seed, ...recentSeeds().filter(s => s !== seed)].slice(0, 5))); } catch {} }
export function forgetSeeds() { try { localStorage.removeItem(KEY); } catch {} }

/** Render options into a listbox <ul> (grouped by `group`), and drive it from `input`: arrows move, Enter opens, Escape closes. */
export function listbox(input: HTMLInputElement, list: HTMLElement, get: () => Opt[], opts: {onClose?: () => void; keepOpen?: boolean} = {}) {
  let items: Opt[] = [], active = -1;
  const id = list.id || (list.id = 'lb' + Math.random().toString(36).slice(2, 7));
  function render() {
    items = get(); active = items.length ? 0 : -1;
    let last = '', html = '';
    items.forEach((o, i) => {
      if (o.group !== last) { html += `<li class="lb-group" role="presentation">${esc(o.group)}</li>`; last = o.group; }
      html += `<li role="option" id="${id}-${i}" data-i="${i}" aria-selected="${i === active}"><img class="icon" alt="" width="16" height="16" data-icon="${o.icon}"${o.item ? ` data-item="${esc(o.item)}"` : ''}>`
        + `<span class="lb-text"><span class="lb-label">${esc(o.label)}</span><span class="lb-detail">${esc(o.detail)}</span></span></li>`;
    });
    list.innerHTML = html;
    paintIcons(list); paintGameIcons(list);
    list.hidden = !items.length && !opts.keepOpen;
    input.setAttribute('aria-expanded', String(!list.hidden));
    mark();
  }
  function mark() {
    for (const li of list.querySelectorAll<HTMLElement>('[role=option]')) li.setAttribute('aria-selected', String(Number(li.dataset.i) === active));
    if (active >= 0) { input.setAttribute('aria-activedescendant', `${id}-${active}`); document.getElementById(`${id}-${active}`)?.scrollIntoView({block: 'nearest'}); }
    else input.removeAttribute('aria-activedescendant');
  }
  const go = (o?: Opt) => { if (!o) return; const p = /seed=([^&]+)/.exec(o.href); if (p) rememberSeed(decodeURIComponent(p[1])); location.href = o.href; };
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', id); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
  list.setAttribute('role', 'listbox');
  input.addEventListener('input', () => ready.then(render));
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark(); } }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); list.hidden = true; input.setAttribute('aria-expanded', 'false'); opts.onClose?.(); }
  });
  list.addEventListener('pointerdown', e => e.preventDefault());
  list.addEventListener('click', e => { const li = (e.target as Element).closest<HTMLElement>('[role=option]'); if (li) go(items[Number(li.dataset.i)]); });
  return {render, hide: () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); }};
}
