// src/pages/concepts/_concepts.ts — the UI concepts under /concepts/ (not for merging): mock-ups for the owner to compare.
// Each one is a standalone page (noindex) that uses the real tool data but is never linked from the live site.

export interface Concept {
    slug: string;
    group: 'exp';
    name: string;
    /** The idea, in one sentence. */
    idea: string;
    /** Does it explore a change to the site's look (not just layout)? */
    lookChange?: string;
}

export const CONCEPTS: Concept[] = [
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
