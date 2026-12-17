// src/data/tools.ts — the one list of Seedcraft's tools. The landing page's grid, the tools menu in every top bar (the
// Explorer's too), the search box and sitemap.xml are all built from it.
//
// To add a tool (see src/pages/_template.astro and CONTRIBUTING.md):
//   1. copy src/pages/_template.astro to src/pages/<slug>/index.astro and build the tool there;
//   2. set `live: true` on its entry below. Until then it shows as "Coming soon", isn't linked and isn't in the sitemap.
//      The build fails if a tool is live without its page.

/** A 16x16 icon drawn by demo/gui-assets.js (drawnIcon): the project's own pixel art, never the game's. */
export type IconName = 'map' | 'spyglass' | 'elytra' | 'compass' | 'name_tag' | 'painting' | 'chest_minecart' | 'comparator' | 'writable_book' | 'book';
export type CategoryId = 'seeds' | 'players' | 'servers' | 'more';

export interface Category { id: CategoryId; name: string; icon: IconName; item?: string; blurb: string }

export interface Tool {
    /** The tool's folder: the page is /<slug>/ (src/pages/<slug>/index.astro). Lower case, words joined by hyphens. */
    slug: string;
    /** Short name, sentence case ("Slime chunks"). Never put "Minecraft" in a name. */
    name: string;
    category: CategoryId;
    /** One plain sentence for the card and the menu, British English. */
    blurb: string;
    icon: IconName;
    /** A game texture shown instead of `icon` once the visitor's browser has it (demo/game-icons.js reads it from Mojang's jar or
     *  their cache; never shipped): 'item/…', 'block/…' (animated ones: the first frame), or 'entity/player/…' (a skin: its face).
     *  After adding or changing one, run `npm run icons` (tools/icon-index.mjs). Content only: never the site's branding. */
    item?: string;
    /** true once src/pages/<slug>/index.astro exists and works. */
    live: boolean;
    /** Extra words the landing page's search box matches (lower case). */
    keywords?: string[];
    /** A link the search box fills with what was typed, {q} URL-encoded (e.g. '/player/{q}'). Only used when live. */
    route?: string;
    /** What the search box hands to `route`: a Java player name, or a server address (host[:port]). */
    accepts?: 'player' | 'server';
    /** The tool opens a seed from its link: the header's search box offers it for any seed typed there.
     *  `link` has {seed} where the seed number goes; `action` says what you get, as a short plain phrase. */
    seed?: {link: string; action: string};
    /** sitemap.xml priority (default 0.6). */
    priority?: number;
}

export const CATEGORIES: Category[] = [
    {id: 'seeds', name: 'Seeds and worlds', icon: 'map', item: 'item/wheat_seeds', blurb: 'Exact world generation from 1.20 to 26.4, running in your browser.'},
    {id: 'players', name: 'Players', icon: 'name_tag', item: 'item/name_tag', blurb: 'Look up a player, their skin and their cape.'},
    {id: 'servers', name: 'Servers', icon: 'comparator', item: 'item/comparator', blurb: 'Check a Java server: is it up, and is it blocked?'},
    {id: 'more', name: 'Calculators and more', icon: 'writable_book', item: 'block/crafting_table_front', blurb: 'Handy calculators and references.'},
];

export const TOOLS: Tool[] = [
    // seeds and worlds
    {slug: 'explorer', name: 'Explorer', category: 'seeds', icon: 'map', item: 'item/filled_map', live: true, priority: 1.0,
        seed: {link: '/explorer/#seed={seed}', action: 'Open it in the Explorer'},
        blurb: 'The whole world on one map and in 3D, down to single blocks, caves, the Nether and the End.',
        keywords: ['map', 'seed map', '3d', 'biomes', 'structures', 'world', 'viewer', 'caves', 'nether', 'end', 'x-ray', 'xray', 'height map', 'elevation']},
    {slug: 'seed-finder', name: 'Seed finder', category: 'seeds', icon: 'spyglass', item: 'item/spyglass', live: true,
        seed: {link: '/seed-finder/#mode=my&seed={seed}', action: 'Search it for places'},
        blurb: 'Search millions of seeds for the structures and biomes you want, together.',
        keywords: ['find seed', 'search seeds', 'seed search', 'filter']},
    {slug: 'finder', name: 'Structure finders', category: 'seeds', icon: 'compass', item: 'item/compass_00', live: true,
        seed: {link: '/finder/#seed={seed}', action: 'Find the nearest structures'},
        blurb: 'The nearest village, stronghold, monument or trial chamber to any spot in a seed.',
        keywords: ['village', 'stronghold', 'monument', 'mansion', 'temple', 'trial chamber', 'ancient city', 'locate', 'biome finder']},
    {slug: 'slime-chunks', name: 'Slime chunks', category: 'seeds', icon: 'chest_minecart', item: 'item/slime_ball', live: true,
        seed: {link: '/slime-chunks/#seed={seed}', action: 'Show its slime chunks'},
        blurb: 'Every slime chunk around you, and seeds with big clusters of them.',
        keywords: ['slime', 'slimes', 'slime finder', 'slime farm']},
    {slug: 'spawn', name: 'Spawn and strongholds', category: 'seeds', icon: 'compass', item: 'item/ender_eye', live: true,
        seed: {link: '/spawn/#seed={seed}', action: 'Find its spawn and strongholds'},
        blurb: 'A seed\'s exact world spawn, all 128 strongholds, an eye of ender triangulator and the End gateways.',
        keywords: ['spawn', 'world spawn', 'spawn point', 'spawn chunks', 'stronghold', 'strongholds', 'stronghold rings', 'eye of ender', 'ender eye', 'triangulate', 'triangulation', 'end portal', 'end gateway', 'gateways', 'exit portal']},
    {slug: 'speedrun', name: 'Speedrun seeds', category: 'seeds', icon: 'elytra', item: 'item/clock_00', live: true,
        blurb: 'Practice seeds for speedruns, filtered for a fast start, with the route to the stronghold.',
        keywords: ['speedrun', 'speedrunning', 'practice', 'practice seed', 'fsg', 'filtered seed', 'filtered seed glitchless', 'mcsr', 'ranked', 'mcsr ranked', 'rsg', 'any%', 'bastion', 'fortress', 'blind travel']},
    {slug: 'seed-cracker', name: 'Seed cracker', category: 'seeds', icon: 'book', item: 'item/brush', live: true,
        blurb: 'Enter structures, a dungeon or bedrock you have seen in game and get the world seed back.',
        keywords: ['crack', 'cracker', 'seedcracker', 'find my seed', 'server seed', 'recover seed', 'lost seed', 'what is my seed', 'structure seed', 'seed from structures', 'dungeon', 'bedrock', 'seed from bedrock']},
    {slug: 'loot', name: 'Seed-aware loot', category: 'seeds', icon: 'chest_minecart', item: 'item/golden_apple', live: true,
        seed: {link: '/loot/#seed={seed}', action: 'See what its chests hold'},
        blurb: 'The exact contents of the chests in a seed, enchanted golden apples and all.',
        keywords: ['loot', 'chest', 'chests', 'chest loot', 'golden apple', 'enchanted golden apple', 'notch apple', 'mending', 'treasure', 'buried treasure',
            'shipwreck', 'desert temple', 'bastion', 'end city', 'elytra', 'dungeon', 'loot table', 'loot seed', 'archaeology', 'suspicious sand']},
    // players
    {slug: 'player', name: 'Player lookup', category: 'players', icon: 'name_tag', item: 'entity/player/wide/steve', live: true, route: '/player/{q}', accepts: 'player',
        blurb: 'A player\'s UUID, skin and cape, and a /give command for their head.',
        keywords: ['uuid', 'username', 'name', 'profile', 'head', 'cape']},
    {slug: 'skin', name: '3D skin viewer', category: 'players', icon: 'painting', item: 'item/armor_stand', live: true,
        blurb: 'Turn a skin around in 3D, from a player name or your own file.',
        keywords: ['skin', 'skins', 'skin viewer', 'cape', 'skin preview', '3d skin', 'skin editor', 'skin template', 'avatar', 'head', 'elytra', 'steve', 'alex']},
    // servers
    {slug: 'server', name: 'Server status', category: 'servers', icon: 'comparator', item: 'block/redstone_lamp_on', live: true, route: '/server/{q}', accepts: 'server',
        blurb: 'Is a Java server online? Its MOTD, version, player count and icon.',
        keywords: ['status', 'ping', 'online', 'players online', 'server check']},
    {slug: 'blocked', name: 'Blocked check', category: 'servers', icon: 'comparator', item: 'item/barrier', live: true,
        blurb: 'Find out whether Mojang has blocked a server address.',
        keywords: ['blocked', 'blocklist', 'banned server', 'blacklist']},
    {slug: 'motd', name: 'MOTD preview', category: 'servers', icon: 'writable_book', item: 'item/oak_sign', live: true,
        blurb: 'Write a server MOTD with colours and formatting, and see it as players will.',
        keywords: ['motd', 'colour codes', 'color codes', 'formatting', 'server list']},
    // calculators and more
    {slug: 'nether-portal', name: 'Nether portal', category: 'more', icon: 'compass', item: 'item/flint_and_steel', live: true,
        blurb: 'Where to build a portal in the Nether so it links to the right one in the Overworld.',
        keywords: ['portal', 'nether', 'coordinates', 'link', 'calculator', 'converter', 'overworld', 'linking', 'divide by 8']},
    {slug: 'enchant-order', name: 'Enchant order', category: 'more', icon: 'book', item: 'item/enchanted_book', live: true,
        blurb: 'The cheapest order to combine enchanted books on an anvil.',
        keywords: ['enchant', 'enchanting', 'anvil', 'books', 'too expensive', 'enchantments', 'prior work', 'optimiser', 'calculator']},
    {slug: 'circles', name: 'Circles and spheres', category: 'more', icon: 'map', item: 'item/snowball', live: true,
        blurb: 'Block-by-block plans for circles, ovals, spheres and domes.',
        keywords: ['circle', 'sphere', 'dome', 'oval', 'pixel circle', 'generator', 'ellipse', 'torus', 'shapes', 'plotz']},
    {slug: 'noteblock', name: 'Note block music', category: 'more', icon: 'writable_book', item: 'block/note_block', live: true,
        blurb: 'Write a tune for note blocks, hear it, and get the clicks and blocks to build it.',
        keywords: ['note block', 'noteblock', 'note blocks', 'music', 'song', 'songs', 'sequencer', 'piano roll', 'nbs', 'note block studio', 'midi', 'mid',
            'instrument', 'instruments', 'redstone music', 'tune', 'melody', 'composer']},
    {slug: 'versions', name: 'Versions and notes', category: 'more', icon: 'writable_book', item: 'item/written_book', live: true,
        blurb: 'Every Java Edition release and snapshot, with its patch notes.',
        keywords: ['version', 'versions', 'patch notes', 'changelog', 'snapshot', 'release', 'pre-release', 'update']},
    {slug: 'schematic', name: 'Schematic viewer', category: 'more', icon: 'painting', item: 'block/structure_block', live: true,
        blurb: 'Open a schematic, Litematica or level.dat file in 3D.',
        keywords: ['schematic', 'litematica', 'litematic', 'nbt', 'structure file', 'level.dat']},
];

export const SITE = 'https://seedcraft.app';
export const REPO = 'https://github.com/mrdarrengriffin/seedcraft';
export const COFFEE = 'https://buymeacoffee.com/mrdarrengriffin';   // the owner's tip jar (top bar, footer, README, the Explorer's About screen)
export const NAME = 'Seedcraft';
export const DISCLAIMER = 'NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.';

/** A tool's page: /<slug>/ */
export const toolUrl = (t: Tool) => `/${t.slug}/`;
export const toolBySlug = (slug: string) => TOOLS.find(t => t.slug === slug);
/** A category's tools, live ones first (otherwise in the order above). */
export const toolsIn = (category: CategoryId) => TOOLS.filter(t => t.category === category).sort((a, b) => Number(b.live) - Number(a.live));
