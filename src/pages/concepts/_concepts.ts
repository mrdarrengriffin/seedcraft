// src/pages/concepts/_concepts.ts — the UI concepts under /concepts/ (not for merging): mock-ups for the owner to compare.
// Each one is a standalone page (noindex) that uses the real tool data but is never linked from the live site.

export interface Concept {
    slug: string;
    group: 'header' | 'exp';
    name: string;
    /** The idea, in one sentence. */
    idea: string;
    /** Does it explore a change to the site's look (not just layout)? */
    lookChange?: string;
}

export const CONCEPTS: Concept[] = [
    {slug: 'header-seed-1', group: 'header', name: 'Smart box',
        idea: 'One box in the header: type a seed or a tool, and it suggests where to open that seed and which tools match. On a phone, an icon that opens it across the bar.'},
    {slug: 'header-seed-2', group: 'header', name: 'Seed chip',
        idea: 'A small chip with your last seed, remembered in this browser; any seed tool you open from the site opens with it. On a phone, a sheet.'},
    {slug: 'header-seed-3', group: 'header', name: 'Command palette',
        idea: 'A small search button (or / and Ctrl+K) opens a palette: seeds, recent seeds and every tool, all from the keyboard. Full screen on a phone.'},
    {slug: 'header-seed-4', group: 'header', name: 'Seed row',
        idea: 'A slim row under the header with the seed and one-tap links into each seed tool. On a phone it folds into one line.'},
    {slug: 'exp-header', group: 'exp', name: 'Header and navigation',
        idea: 'Category menus and a search box in the top bar on desktop; a bottom tab bar on phones.'},
    {slug: 'exp-tool-page', group: 'exp', name: 'Tool page template',
        idea: 'Any tool as mode tabs, folded options, sentence-headed cards, results and a phone bottom bar (slime chunks as the example).'},
    {slug: 'exp-result-card', group: 'exp', name: 'One result card',
        idea: 'One card shape for every result (a seed, a structure, a chest, a player, a server): a sentence, facts, then actions.'},
    {slug: 'exp-footer', group: 'exp', name: 'Footer',
        idea: 'A footer that is also a site map: every tool by category, the version, and the disclaimer.'},
    {slug: 'exp-how', group: 'exp', name: '"How it works" fold',
        idea: 'The help under each tool folded into one line, opening into steps, questions and related tools.'},
];

export const conceptBySlug = (slug: string) => CONCEPTS.find(c => c.slug === slug)!;

/** Tools that open a seed from their link (#seed=…): the header concepts' seed destinations, in order. */
export const SEED_DESTS: {slug: string; label: string; link: (seed: string) => string}[] = [
    {slug: 'explorer', label: 'Open in the Explorer', link: s => `/explorer/#seed=${s}`},
    {slug: 'finder', label: 'Nearest structures', link: s => `/finder/#seed=${s}`},
    {slug: 'spawn', label: 'Spawn and strongholds', link: s => `/spawn/#seed=${s}`},
    {slug: 'slime-chunks', label: 'Slime chunks', link: s => `/slime-chunks/#seed=${s}`},
    {slug: 'loot', label: 'Chest loot', link: s => `/loot/#seed=${s}`},
    {slug: 'seed-finder', label: 'Search this seed', link: s => `/seed-finder/#mode=my&seed=${s}`},
];

/** Tools grouped by what people want to do (the header's menus). Slugs from src/data/tools.ts. */
export const INTENTS = [
    {id: 'find', name: 'Find', what: 'Find a seed, a structure or a place in a world', item: 'item/spyglass', icon: 'spyglass',
        tools: ['explorer', 'seed-finder', 'finder', 'spawn', 'slime-chunks', 'loot', 'seed-cracker']},
    {id: 'build', name: 'Build', what: 'Plan circles, music, portals and schematics', item: 'block/crafting_table_front', icon: 'writable_book',
        tools: ['circles', 'noteblock', 'nether-portal', 'schematic', 'enchant-order']},
    {id: 'play', name: 'Play', what: 'Speedruns, skins, players and versions', item: 'item/clock_00', icon: 'elytra',
        tools: ['speedrun', 'player', 'skin', 'versions']},
    {id: 'server', name: 'Server', what: 'Check, preview and look after a server', item: 'block/redstone_lamp_on', icon: 'comparator',
        tools: ['server', 'blocked', 'motd']},
] as const;
