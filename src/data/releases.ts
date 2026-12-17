// src/data/releases.ts — what's new in Seedcraft, newest first. The one source for the What's new page (/whats-new/), the
// "What's new" button in every top bar (with a "New" badge until the visitor has seen the latest release), the version in footers
// and the Explorer's About, the "New" / "Updated" tags on tool cards and Explorer panel sections, and the notes of each GitHub
// release (`node tools/release-notes.mjs <version>` prints them).
//
// Versions are dates (calendar versioning): v<year>.<month>.<day>, with .2, .3… for a second release on the same day. A release
// is a batch of changes visitors would notice, published when it's worth telling people about (not one per merge).
// Write it for players: what they can do now, how, and a picture; the technical list goes last, for the curious.
// To make one: add an entry at the top, with its pictures in public/whats-new/<version>/, merge it with the work it describes,
// then tag main and publish the GitHub release (CLAUDE.md, "Releases").

/** Something new: a heading, a picture, a few plain sentences and how to use it. */
export interface Highlight {
    title: string;
    /** One or two plain sentences, British English: what you can do now and why it's handy. */
    text: string;
    /** "How to use it": short steps, each one action. */
    steps?: string[];
    /** A screenshot (public/whats-new/<version>/…, about 1200 × 675, WebP) and what it shows. */
    image?: {src: string; alt: string};
    /** The tool it's in (a slug from src/data/tools.ts): its "Try it" button, and its card's tag while the release is new. */
    tool?: string;
    /** Where "Try it" goes (default: the tool's page), e.g. an Explorer link to a seed and place that shows it off. */
    tryUrl?: string;
    /** A brand-new tool: its card says "New" rather than "Updated". */
    newTool?: boolean;
    /** The Explorer panel section it's in ('structs', 'biomes'…: demo/ui.js section ids): tagged "New" there while new. */
    section?: string;
    /** Its pull request(s) and issue(s) on GitHub, for the curious: a small link beside the tool's name. */
    refs?: number[];
}
/** A fix, in a sentence a player would understand. */
export interface Fix { text: string; tool?: string }
/** One line of the technical list: a pull request or issue and what it did. */
export interface TechnicalChange { text: string; refs?: number[] }
export interface Release {
    version: string;
    date: string;
    title: string;
    /** One sentence for the top of the release (and the GitHub release). */
    summary: string;
    highlights: Highlight[];
    fixes: Fix[];
    technical: TechnicalChange[];
}

/** How long a release's tools and sections are tagged "New" / "Updated", in days. */
export const NEW_DAYS = 30;

export const RELEASES: Release[] = [
    {version: 'v2026.12.17', date: '2026-12-17', title: 'X-ray on the map, a seed cracker that reads dungeons, and a height map',
        summary: 'Cut the Explorer\'s map at any height to see ores, caves and buildings from above, crack a seed from a dungeon or the bedrock floor, and see how high the ground is on the 2D map.',
        highlights: [
            {title: 'X-ray on the 2D map', tool: 'explorer', section: 'view', refs: [134, 146, 148, 150],
                tryUrl: '/explorer/#seed=20261130&x=0&z=0&dist=650&xray=ores&xrayy=-63..-56',
                image: {src: '/whats-new/v2026.12.17/xray-map.webp', alt: 'The Explorer\'s 2D map of seed 20261130 with x-ray on, cut at Y −63 to −56 and seen from above: diamond ore as small cyan dots and redstone as red ones in dim rock, lava in orange, with the View panel\'s Map slice at slider, Looking down and the Diamonds level picked'},
                text: 'With x-ray on, the map now shows the world cut at a height you pick, seen from above: ores at diamond level, the shape of caves, lava lakes, aquifers, mineshafts and ancient cities. Drag the slider and the map follows as you move it. Shortcuts jump to diamonds, ancient cities, lapis or iron and copper (ancient debris in the Nether). Ores and structures, Caves and Filter all work here, and the map stays 2D however close you zoom.',
                steps: ['Open the Explorer and press X on the map, or pick a mode under View → X-ray.', 'Drag Map slice at, or press a level such as Diamonds.', 'Set Looking down to see further below that height.']},
            {title: 'The seed cracker reads dungeons and bedrock', tool: 'seed-cracker', refs: [16, 147],
                tryUrl: '/seed-cracker/',
                image: {src: '/whats-new/v2026.12.17/seed-cracker.webp', alt: 'The seed cracker with a dungeon clue, its spawner at 27, -20, 4 in a 5 × 7 room and each floor block marked mossy or cobblestone, beside the result: seed 20261130 at a 100% match, with all 7 structures, the bedrock patch and 35 of 35 floor blocks agreeing, and Open in the Explorer'},
                text: 'Structures only give part of a seed. Now a dungeon or a patch of the bedrock floor gives the rest: note the spawner, the room\'s size and which floor blocks are mossy, and the cracker tries all 65,536 seeds that share those structures by itself, in about half a minute. Every seed it finds gets a match score, so a mistyped block lowers the true seed\'s score instead of losing it, and each has its own Open in Explorer.',
                steps: ['Open the Seed cracker and add six to eight structures you\'ve seen.', 'Under Dungeons and bedrock, add a dungeon and click through its floor: mossy, cobblestone or a hole.', 'Press Crack the seed, then Open in Explorer beside the best match.']},
            {title: 'A height map on the 2D map', tool: 'explorer', section: 'view', refs: [139, 144],
                tryUrl: '/explorer/#seed=20261130&x=150&z=30&dist=5000&height=elevation',
                image: {src: '/whats-new/v2026.12.17/height-map.webp', alt: 'The Explorer\'s 2D map of seed 20261130 zoomed out with View → Height map set to Elevation colours: the sea in shades of blue, the land hill-shaded from green up to tan and brown hills, and the panel\'s note on what the colours mean'},
                text: 'See the shape of the land when you\'re zoomed out. Shaded relief adds hill shading to the biome colours, Contour lines draws a line every 8 to 64 blocks, and Elevation colours paints the ground by height alone, from blue under the sea to white peaks. It works in the Nether and the End too, and stays crisp at every zoom. Suggested by a player.',
                steps: ['Open the Explorer\'s panel and find View → Height map.', 'Pick Shaded relief, Contour lines or Elevation colours.']},
        ],
        fixes: [
            {text: 'In 26.4 worlds, emerald ore is where the game puts it: before, a whole chunk\'s emeralds could sit in the wrong places.', tool: 'explorer'},
        ],
        technical: [
            {text: 'Explorer: x-ray on the 2D map, a height slice seen from above (&xrayy=y0..y1): workers send each final chunk\'s columns once per x-ray mode (about 12 KB a chunk), the page cuts any height from them within 6 ms a frame, so the slider is live (a whole view in about 0.2 s); never the biome map under it; locked off on the Server map (test/xray-guard.test.ts); 1,014 of the 26.4 server\'s 1,016 diamond columns at Y −63 to −56', refs: [134, 146]},
            {text: 'Explorer: the x-ray map\'s chunks made through the shared proto-chunk store, centre first, with nothing else competing (a third of the CPU per chunk); a 3,300-chunk view in about 23 s on a quiet desktop, 2 s from the cache', refs: [148]},
            {text: 'Explorer: the map stays 2D while x-ray is on; the 3D button over the x-ray map opens 3D without waiting; tools/vtest/browser/slice-timing.mjs and tools/vtest/slice-diamonds.mjs', refs: [150]},
            {text: 'Explorer: a height map layer (shaded relief, contour lines, elevation colours; &height=), drawn from the heights the map tiles already carry, at most 48 tiles a frame; demo/height-map.js with unit tests', refs: [139, 144]},
            {text: 'Seed cracker: dungeon and bedrock clues replayed for all 65,536 upper halves (src/lib/cracker/upper.ts), a second meter and "How much each clue tells", match scores weighted by each clue\'s bits, an automatic sweep for up to 4 structure seeds, Open in Explorer on every result; checked against five server worlds (26.3 and 26.4) with tools/cracker-test.mjs --upper', refs: [16, 147]},
            {text: 'Exact 3D: 26.4 moves a block above or below the world into range before reading its biome (demo/vanilla/biomes.js); 26.4 emeralds 94.42% → 99.83% at the server\'s block; GENERATOR_VERSION bumped', refs: [78, 145]},
            {text: 'Site: seed cracker, Explorer and README text brought up to date; the seed cracker\'s social card and the README tool grid retaken'},
        ]},
    {version: 'v2026.12.15', date: '2026-12-15', title: 'X-ray, older versions and a search on every page',
        summary: 'See underground with x-ray in the Explorer, explore every version from 1.20 to 26.4 exactly, search your seed for lava lakes, diamonds and chests holding a chosen item, and look up a seed or a tool from the top of any page.',
        highlights: [
            {title: 'X-ray in the Explorer', tool: 'explorer', section: 'view', refs: [134, 135],
                tryUrl: '/explorer/#seed=20261130&x=350&z=-80&dist=70&yaw=0.8&tilt=0.6&xray=caves',
                image: {src: '/whats-new/v2026.12.15/xray.webp', alt: 'The Explorer\'s 3D view in x-ray\'s Caves mode: the rock is left out, so the caves, noodle caves and lava under a forest show as open shapes, with X-ray set to Caves in the View panel'},
                text: 'Press X in the 3D view and the ground turns see-through. Ores and structures leaves out rock, soil and plants so ores, dungeons, mineshafts and geodes show; Caves shows just the walls of the caves; and Filter shows only the blocks you pick, such as diamond ore and spawners. Everything else is drawn very faintly, so you can still tell where you are. It\'s never offered on a live server\'s map.',
                steps: ['Open the Explorer and go into 3D (press 2).', 'Press X, or pick a mode under View → X-ray.', 'For Filter, pick the blocks to show from the list, or type a pattern such as diamond*.']},
            {title: 'Chunk borders with coordinates', tool: 'explorer', section: 'view', refs: [38, 71, 137, 138],
                tryUrl: '/explorer/#seed=20261130&x=150&z=30&dist=300&tilt=0.9&yaw=3.6',
                image: {src: '/whats-new/v2026.12.15/chunk-borders.webp', alt: 'The Explorer\'s 3D view over plains, a river and a cherry grove with chunk borders on: a faint cyan glass wall along every chunk border, a line where each meets the ground, and the chunk in the middle in yellow with its corners\' coordinates'},
                text: 'Tick Chunk borders under View for a line every 16 blocks and a stronger one at every region file, with their coordinates. In 3D and fly, each chunk nearby shows as a faint glass box reaching up to the top of the world, with the one you\'re in in yellow and its corners labelled. Suggested by a player on GitHub.',
                steps: ['Open the Explorer and go into 3D (press 2).', 'Open the panel and tick View → Chunk borders.']},
            {title: 'Every version from 1.20 to 26.4', tool: 'explorer', section: 'data', refs: [77, 96, 97, 99, 105, 107, 114],
                tryUrl: '/explorer/#seed=20261130&version=1.20.4&x=200&z=-100&dist=1400',
                image: {src: '/whats-new/v2026.12.15/older-versions.webp', alt: 'The Explorer\'s map of seed 20261130 in Minecraft 1.20.4, with villages, a pillager outpost and an ancient city, and the Game data panel showing version 1.20.4'},
                text: 'The Explorer now makes worlds exactly as every release from 1.20 to 26.4 does, checked block by block against each version\'s own server. Open a world saved in any of them and the Explorer switches to its version by itself. The structure finders, Spawn and strongholds, Speedrun seeds and the Seed finder take all of them too, and Search my seed has been checked on older versions against their servers.',
                steps: ['Open your world in the Explorer\'s Game data, or use that version\'s .jar.', 'In the other seed tools, pick the version from their Version list.']},
            {title: 'Search my seed finds lava lakes, ores and chest loot', tool: 'seed-finder', refs: [10, 131, 132, 133],
                tryUrl: '/seed-finder/#mode=my&seed=20261130&v=26.4&c=eyJzdGFydCI6InMiLCJzdGVwcyI6W3siayI6InN0cnVjdHVyZSIsInMiOiJ0cmlhbF9jaGFtYmVycyIsInIiOjEwMDB9LHsiayI6Imxvb3QiLCJzIjoiZGlhbW9uZF9heGUiLCJ2IjoiKiIsInIiOjgwfV19',
                image: {src: '/whats-new/v2026.12.15/search-my-seed-loot.webp', alt: 'Search my seed on seed 20261130: trial chambers within 1,000 blocks, then a chest with an enchanted diamond axe within 80 blocks of them, and the first place found, a reward chest holding an Efficiency II diamond axe at -306, -39, 59'},
                text: 'Three new steps: a lava lake (underground or at the surface), an ore vein (diamonds, emeralds, gold, lapis or ancient debris, as big as you like), and a chest with any item a chest can hold, enchanted or not. Pick the item from one searchable list with icons. If the step before can never have it, it tells you straight away and says where it can come from: no village chest ever holds a diamond axe, but trial chambers do.',
                steps: ['Open the Seed finder, press Search my seed and enter your seed.', 'Add a step and set Find to Chest loot, Ores or Dungeons, lakes….', 'Pick what you want, then press Search.']},
            {title: 'Search from the top of every page', refs: [121, 122],
                image: {src: '/whats-new/v2026.12.15/top-bar-search.webp', alt: 'The search box in the Explorer\'s top bar with "village" typed: the Structure finders tool first, then "village" as a seed, to open in the Explorer, the structure finders, slime chunks, spawn, loot or the seed finder'},
                text: 'Every page\'s top bar has a search box now, the Explorer\'s too. Type a seed to open it in any tool, or a word to find a tool. Press / to jump to it from anywhere. The Explorer shares the site\'s top bar, with its own buttons moved into its panel.',
                steps: ['Press / or click the search box at the top.', 'Type a seed or what you\'re after, then pick a suggestion.']},
            {title: 'A new look for the Seed finder', tool: 'seed-finder', refs: [43, 103, 104],
                text: 'Its two modes are tabs, the presets fold away into one line, and each condition or step is a card you can open to edit. Every match and place has a small map, and you can sort and filter the matches. On a phone, the Search button sits in a bar at the bottom.'},
            {title: 'Older versions in the other seed tools', tool: 'finder', refs: [106, 107, 114, 123],
                text: 'The structure finders, Spawn and strongholds, Speedrun seeds and the Seed finder work for every version from 1.20 to 26.4. Pick yours from their Version list.'},
            {title: 'Loot back to 1.21, and faster', tool: 'loot', refs: [92, 101, 117],
                text: 'The Seed-aware loot tool takes every version from 1.21 to 26.4, checked slot for slot against each version\'s server. It also scans an area much faster: about 4 to 5 seconds for 512 by 512 blocks on a desktop.'},
            {title: 'Spawn measured from where you really spawn', tool: 'speedrun', refs: [78, 94],
                text: 'The Seed finder and Speedrun seeds now measure "near spawn" from the exact block you spawn on, worked out as the server does, rather than the corner of the spawn chunk. So a seed they show really has what you asked for that close.'},
            {title: 'Click a structure in 3D to go there', tool: 'explorer', refs: [81, 89],
                text: 'Structure icons now show in the 3D and fly views too. Click or tap one to open its details, with Go there and Copy /tp.'},
            {title: 'Progress bars like the game\'s', refs: [128],
                text: 'Tools that take a while show a progress bar styled like the game\'s boss bar: one bar for the whole job that never starts over, with each step named underneath.'},
            {title: 'Tidier tool pages', refs: [124, 125, 126],
                text: 'Each tool\'s "How it works" folds into one line until you want it, tool pages use the full width of the screen, and every page ends with a map of the whole site.'},
            {title: 'A faster Explorer', tool: 'explorer', refs: [95, 108, 109],
                text: 'The 2D map draws its tiles faster, zoomed out it takes far less of the page\'s time each frame, and the 3D view relights chunks less often, nearest first.'},
        ],
        fixes: [
            {text: 'Caves no longer show through solid rock in fly mode, and there\'s no dashed line on the water at the edge of what\'s loaded.', tool: 'explorer'},
            {text: 'Ice and glass beside water no longer flicker in 3D, and nor do plants and fire in the Nether.', tool: 'explorer'},
            {text: 'The 3D camera can no longer swing down under the ground.', tool: 'explorer'},
            {text: 'The map keeps working if one of its helpers fails to start, instead of stopping with an error.', tool: 'explorer'},
            {text: 'Abandoned camps have their hidden chest again, and the loot tool no longer marks camp chests as "may differ".', tool: 'loot'},
            {text: 'Item icons in Search my seed\'s chest step fill in even when a download fails or stalls, and an item without a picture gets a stand-in rather than a blank.', tool: 'seed-finder'},
            {text: 'Note block music no longer flashes its unsaved-song box as the page loads.', tool: 'noteblock'},
            {text: 'Pages no longer show plain frames for a moment while they swap in the game\'s look.'},
        ],
        technical: [
            {text: 'Explorer: an x-ray mode in 3D (Ores and structures, Caves, Filter with patterns), the rest drawn at 5%, full bright, far view hidden; mesher-side filter, cached chunks untouched; never on a live server\'s map (test/xray-guard.test.ts); Caves mode works out cave air within each chunk\'s own columns, so caves no longer fade as relighting spreads; Filter icons drawn in the page from the 3D view\'s models', refs: [134, 135]},
            {text: 'Explorer: exact 26.2, 26.1.x, 1.21.11, 1.21.9–1.21.10, 1.21–1.21.8 and 1.20–1.20.6 worlds (demo/vanilla/legacy/), each checked against its own server; the finders, seed finder, Spawn and Speedrun for them', refs: [77, 96, 97, 99, 105, 106, 107, 114]},
            {text: 'Loot: every exact version back to 1.21 (older loot table syntax, treasure maps), checked slot for slot; an area decorated in 8 × 8 chunk blocks across up to 6 workers; structure starts and chunks shared between the scan\'s workers', refs: [92, 101, 117]},
            {text: 'Search my seed: lava lakes (14 of 14 against the server), ores (diamond 99.70% of blocks, debris 200 of 200), chest loot for every item any chest table gives (783 container-item pairs agree, 0 differ); checked on 1.20.4 and 1.21.1 (276 of 312 agree, 0 differ)', refs: [123, 131, 132, 133]},
            {text: 'Search my seed: item icons read in parts and streamed in, retried when a read fails or stalls (game-icons.js: no kept manifest failure, 15 s range timeout, partial reads kept), a stand-in for items with no texture; the loot tables asked again with a growing pause, not on every redraw'},
            {text: 'Seed finder: tabs for the two modes, a shared version, folded presets, cards for conditions and steps, a bar on phones; a small map on every match and place, sorting and filtering', refs: [43, 103, 104]},
            {text: 'Seed finder and Speedrun: spawn conditions checked from the exact spawn block (demo/seedfinder/exact-spawn.js) after a first pass over the spawn chunk', refs: [78, 94]},
            {text: 'Site: a seed and tool search box in every top bar (a WAI-ARIA combobox, / to focus); the Explorer shares the site\'s top bar, its own controls in its panel', refs: [75, 121, 122]},
            {text: 'Site: game-style progress bars (Progress.astro); mode tabs, steps and accordion as shared components; "How it works" folded to one line; a site-map footer; tool panels at full width', refs: [120, 124, 125, 126, 128]},
            {text: 'Explorer: structure icons in 3D and fly, clicked or tapped to open their details', refs: [81, 89]},
            {text: 'Explorer: a chunk borders layer with block and region coordinates; in 3D and fly, nearby chunks as faint glass boxes, fading only gradually up to the top of the world', refs: [38, 71, 137, 138]},
            {text: 'Exact 3D: no caves through rock in fly mode and no seam line on water at the loaded edge; water and lava faces just inside their cell (no z-fighting with ice and glass); no Nether slice caps on plants and fire; the orbit camera kept above the ground', refs: [72, 73, 76, 85, 87, 93, 98]},
            {text: 'Explorer: fewer relights (first builds take their neighbours\' light, relights nearest first); the section walk kept while its inputs stay the same; a tile\'s missing height columns worked out as one grid; GPU uploads measured', refs: [95, 102, 108, 109]},
            {text: 'Explorer: a worker that fails to start is replaced instead of sending its pool to the main thread', refs: [110, 113]},
            {text: 'Structures: copper chests in templates get their loot seed, so abandoned camps place their hidden chest; their chests no longer marked "may differ"', refs: [88, 91]},
            {text: 'About: credits for the game\'s data and the community; far view and seed finder help reworded', refs: [100, 112]},
            {text: 'Site: no plain frames while pages swap in their GUI sprites; a yellow "Buy me a coffee" button when Seedcraft is framed; Note block\'s unsaved-song dialog hidden until needed', refs: [68, 70, 116]},
            {text: 'Pictures: README pictures and social cards retaken; skin default-model formula checked against the client; structure icon timing test', refs: [84, 86, 90, 129]},
        ]},
    {version: 'v2026.12.10', date: '2026-12-10', title: 'Search my seed, Superflat worlds and a Manhunt preset',
        summary: 'Search your own seed for places as a chain of steps, see Superflat worlds made from the game\'s own strings, find seeds for a Manhunt, and keep the map in 2D however close you zoom.',
        highlights: [
            {title: 'Search my seed', tool: 'seed-finder', refs: [10, 31, 35, 37, 41],
                tryUrl: '/seed-finder/#mode=my&seed=12345&c=eyJzdGFydCI6InMiLCJzdGVwcyI6W3siayI6InN0cnVjdHVyZSIsInMiOiJ2aWxsYWdlIiwiciI6MTUwMH0seyJrIjoiZmluZCIsInMiOiJkdW5nZW9uIiwiciI6MTUwfV19',
                image: {src: '/whats-new/v2026.12.10/search-my-seed.webp', alt: 'Search my seed on seed 12345: a village within 1,500 blocks of spawn, then a dungeon within 150 blocks of it, with the boss bar at "Searching… 41%" and the first places found'},
                text: 'Already have a seed? Describe the place you want as a chain of steps, such as a village near spawn and then a dungeon near that village, and the Seed finder lists every match in your seed. A step can be a structure, a biome, a cluster of witch huts or monuments for a farm, slime chunks, high ground, an island, or a dungeon, well, fossil or geode, measured from the step before, an earlier step or a fixed place. Before you start, a bar like the game\'s boss bar says how likely you are to find one and how long it will take.',
                steps: ['Open the Seed finder and press Search my seed.', 'Enter your seed, then pick a preset or add your own steps.', 'Press Search, then Open in Explorer or Copy /tp beside any place it finds.']},
            {title: 'Superflat worlds', tool: 'explorer', section: 'view', refs: [14, 47, 48, 64],
                tryUrl: '/explorer/#seed=12345&type=flat&layers=mossy_cobblestone,250*air,obsidian,snow&biome=plains&structures=strongholds,villages&x=320&z=90&dist=80&yaw=0.9&tilt=0.85',
                image: {src: '/whats-new/v2026.12.10/superflat.webp', alt: 'A village on a layer of snow over obsidian, 250 blocks above a mossy cobblestone floor, in the Explorer\'s 3D view, with the world\'s Superflat string in the View panel'},
                text: 'The Explorer now makes Superflat worlds as the game does, from any of its presets or your own layers, villages and strongholds included. Paste the string from the game\'s Superflat screen to see that world, or copy this one to paste into the game.',
                steps: ['Open View in the Explorer\'s panel and set World type to Superflat.', 'Pick a preset under Layers, or paste a string and press Use string.', 'Press Copy to take the string back to the game.']},
            {title: 'Seeds for a Manhunt', tool: 'seed-finder', refs: [13, 40],
                tryUrl: '/seed-finder/',
                image: {src: '/whats-new/v2026.12.10/manhunt.webp', alt: 'The Seed finder\'s Manhunt conditions beside its matches, the best first: a seed scoring 6 of 10, with a stronghold, a village, a ruined portal, a shipwreck and a desert temple near spawn'},
                text: 'The Manhunt preset finds seeds with a stronghold within 2,000 blocks of spawn and lots packed round it: villages, ruined portals, shipwrecks, temples and rare biomes. Each match gets a score and the best come first. Any group of conditions can be ranked like this, so you can make your own.',
                steps: ['Open the Seed finder and press Manhunt.', 'Press Search: the highest scores come to the top.']},
            {title: 'Automatic 3D, or a map that stays 2D', tool: 'explorer', section: 'view', refs: [58, 59],
                tryUrl: '/explorer/#seed=12345&x=-1345&z=-1250&dist=1500',
                image: {src: '/whats-new/v2026.12.10/automatic-3d.webp', alt: 'The Explorer\'s map zoomed right in on a village in 2D, with its outlines and slime chunks showing and Automatic 3D unticked in the View panel'},
                text: 'Zooming in close on the map turns it into the 3D view. Untick Automatic 3D and the map stays 2D however far you zoom in, which is handy for planning with structure outlines and slime chunks. The 3D button still takes you into 3D whenever you want it.',
                steps: ['Open View in the Explorer\'s panel.', 'Untick Automatic 3D, then zoom in.']},
            {title: 'Skins look right from every side', tool: 'skin', refs: [62, 63, 65],
                tryUrl: '/skin/#name=MrDarrenGriffin',
                text: 'In the 3D skin viewer the underside of the head, arms and legs is the right way round, as in the game, and the stray lines along the edges of the head and shoulders are gone. Reported by a player on GitHub.'},
            {title: "Share exactly what you're looking at", tool: 'explorer', refs: [46],
                text: 'The Explorer\'s link now follows the map and camera as you move. Send it to a friend and they see exactly what you see, from the same spot and angle, fly camera included; refreshing the page brings you back there too.'},
            {title: 'Dungeons that might not be there', tool: 'explorer', refs: [61],
                text: 'A few dungeons only appear if the game happens to generate the chunks around them in a certain order. The Explorer and Search my seed now say these "may not be there" instead of promising them.'},
            {title: 'The Seedcraft logo opens the tools menu', refs: [44],
                text: 'Press the Seedcraft logo at the top of any page for the tools menu. It replaces the separate Tools button, so the top bar fits on a phone.'},
        ],
        fixes: [
            {text: 'Sea ice is smooth in 3D, without a stripe along every row of blocks.', tool: 'explorer'},
            {text: 'Pages no longer flicker from a plain look into the game\'s look as they load, the Explorer, Enchant order and Seed finder included.'},
            {text: 'In Superflat worlds more than 320 layers tall, structures stand where the game puts them.', tool: 'explorer'},
            {text: 'The Map button cancels a 3D view that\'s still on its way, so the view can\'t get stuck halfway.', tool: 'explorer'},
            {text: 'Biome matches in the Seed finder no longer show "(undefined)" after their position.', tool: 'seed-finder'},
            {text: 'The Seed finder\'s conditions can be edited while the page is still loading.', tool: 'seed-finder'},
        ],
        technical: [
            {text: 'Seed finder: Search my seed, chains of steps (structures and their variants, biome patches, farm clusters), each measured from the step before, an earlier step, the start or a fixed place', refs: [10, 31]},
            {text: 'Seed finder: an estimate before searching (chance and time), drawn as the game\'s boss bar, with expected matches per step and a progress bar while searching', refs: [35]},
            {text: 'Seed finder: slime chunk and terrain height steps (heights match the server on 16,384 of 16,384 columns); dungeons, wells, fossils and geodes as slower steps; a test against the server\'s /locate (276 of 312 agree, none wrong)', refs: [37, 41]},
            {text: 'Seed finder: ranked "at least k of these" groups and the Manhunt preset (80 of 80 random seeds agree with the full engine, scores included)', refs: [13, 40]},
            {text: 'Explorer: Superflat world type from the game\'s flat presets and from saves; checked against the server (99.9999% of blocks, 18 of 18 /locate)', refs: [14, 47]},
            {text: 'Explorer: read and write the game\'s Superflat string (3,064 of 3,064 strings read as the game reads them); structures in worlds over 320 layers tall at the game\'s height', refs: [48, 64]},
            {text: 'Exact 3D: translucent faces sorted back to front and drawn far to near, so sea ice has no stripes', refs: [15, 45]},
            {text: 'Explorer: the view (map, 3D and fly camera) written into the link as it changes', refs: [46]},
            {text: 'Explorer: an "Automatic 3D" setting; the Map button cancels a pending 3D request', refs: [58, 59]},
            {text: 'Explorer: dungeons that depend on chunk decoration order are checked against their chunk decorated alone and marked', refs: [61]},
            {text: 'Explorer: no field-of-view slider (45°; a saved value is ignored; #fov= still works)', refs: [53]},
            {text: 'Generator tests: warm-ocean reefs checked against the server (99.97% of blocks); no generator change needed', refs: [30, 60]},
            {text: 'Skin viewer: bottom faces textured as the game\'s model cubes; centroid sampling and full precision, so no stray dashes along edges; skins loaded with the game\'s rules (opaque inner layer, true colours, the old-skin conversion, translucent second layer)', refs: [62, 63, 65]},
            {text: 'Site: the Seedcraft wordmark opens the tools menu; no separate Tools button', refs: [44]},
            {text: 'Site: a paint cache, so pages (the Explorer too) show their game look, fonts and icons before the first paint; space held for Enchant order\'s and the Seed finder\'s content', refs: [27, 28, 55, 66]},
            {text: 'Tools: GitHub release notes with pictures, tip boxes and a summary list', refs: [26]},
            {text: 'Repo: issue forms for each kind of report, with area labels', refs: [50]},
            {text: 'Repo: Claude Code worktrees ignored; agent types for building and checking', refs: [56, 57]},
        ]},
    {version: 'v2026.12.09', date: '2026-12-09', title: 'Your own world, and stepping through structures and biomes',
        summary: 'Open your own world in the Explorer and see it as you built it, and find things faster: step from one structure or biome to the next, with every marker where /locate would take you.',
        highlights: [
            {title: 'Step through structures one by one', tool: 'explorer', section: 'structs', refs: [17, 11],
                tryUrl: '/explorer/#seed=12345&x=0&z=0&dist=900',
                image: {src: '/whats-new/v2026.12.09/structures.webp', alt: 'The Explorer\'s Structures list with previous and next buttons beside Village, and a village ringed on the map'},
                text: 'Looking for a village with a blacksmith, or the trial chambers with the best layout? Go to the nearest one, then keep going: each step finds the next nearest you haven\'t seen yet, and you can go back to any you passed. Suggested by a player on GitHub.',
                steps: ['Open Structures in the Explorer\'s panel.', 'Press the pin next to a structure to go to the nearest one.', 'Press › for the next nearest, and ‹ to go back.']},
            {title: 'See your own world in the Explorer', tool: 'explorer', section: 'data', refs: [3],
                tryUrl: '/explorer/',
                image: {src: '/whats-new/v2026.12.09/your-world.webp', alt: "A server town in the Explorer's 3D view: houses on a hill, market stalls, a farm and paths from the save, with the seed's own land around them"},
                text: "Open your own save and the Explorer shows the world as you've built it: your builds, farms and paths in 3D and on the map, with the rest of the seed generated around them. It's all read in your browser; nothing is uploaded.",
                steps: ["Open Game data in the Explorer's panel.", "Under Open your world, choose your world's folder (or a .zip of it).", 'Press Go to beside your name to jump to where you are.']},
            {title: 'Step through biomes too', tool: 'explorer', section: 'biomes', refs: [19],
                tryUrl: '/explorer/#seed=12345&x=0&z=0&dist=2400',
                image: {src: '/whats-new/v2026.12.09/biomes.webp', alt: 'A cherry grove patch highlighted on the Explorer\'s map, with its marker in the middle'},
                text: 'Biomes work the same way. Each step lands in the middle of a different patch, never another corner of one you\'ve already seen, so you can compare every cherry grove or mushroom island nearby.',
                steps: ['Open Biomes and pick one, such as Cherry Grove.', 'Press › to go to the next patch, and ‹ to go back.']},
            {title: 'Markers where /locate takes you', tool: 'explorer', section: 'structs', refs: [21],
                text: 'Structure markers, "go there" and the /tp commands you copy now use exactly the spot the game\'s /locate reports. Copy the /tp, paste it in the game, and you arrive on the marker.'},
            {title: 'Easier to read the nearest list', tool: 'explorer', section: 'structs', refs: [17],
                image: {src: '/whats-new/v2026.12.09/nearest.webp', alt: 'The map dimmed behind ten numbered village pins'},
                text: 'With a structure\'s nearest list open, the map dims so the numbered pins stand out. Click a pin to go straight to it.',
                steps: ['Press a structure\'s name in Structures to open its nearest ten.', 'Click a numbered pin on the map.']},
            {title: 'Skins sit right', tool: 'skin',
                text: 'In the 3D skin viewer the arms now sit at shoulder height, and elytra hang down the back as they do in the game.'},
        ],
        fixes: [
            {text: 'The "Loading 3D" banner shows as soon as you head into 3D, even with a message on screen.', tool: 'explorer'},
            {text: 'Zooming in while 3D is still loading no longer slides the map sideways.', tool: 'explorer'},
            {text: 'Cherry, azalea and pale oak leaves keep their own colours instead of the biome\'s.', tool: 'explorer'},
            {text: 'Worlds saved by 26.x versions now show their own blocks too.', tool: 'explorer'},
        ],
        technical: [
            {text: 'Explorer: "Go to the nearest" steps through new structures, with previous and next; map pin and chevron icons; the map dims while a structure\'s results are open; numbered pins zoom to and select their result; outlines only when "Structure outlines" is ticked', refs: [11, 17]},
            {text: 'Explorer: step through biome patches (flood-filled on the /locate search grid) with previous and next; markers at the patch\'s middle', refs: [18, 19]},
            {text: 'Explorer: structure markers, jumps, coordinates and /tp at the /locate position', refs: [20, 21]},
            {text: 'Explorer: the Loading 3D banner shows from the click and alongside messages; zooming in while 3D loads no longer slides the map', refs: [17]},
            {text: 'Explorer: "Show my world\'s blocks" on by default; 26.x saves\' lower-case chunk status read', refs: [3]},
            {text: 'Explorer: cherry, azalea and pale oak leaves untinted'},
            {text: 'Skin viewer: arms at shoulder height; elytra placed and angled as in the game'},
            {text: 'Site: What\'s new page, dated releases, "What\'s new" button and New tags', refs: [22]},
        ]},
];

export const LATEST = RELEASES[0];

const DAY = 864e5;
/** The day after which a release stops being new (YYYY-MM-DD). */
export const newUntil = (r: Release) => new Date(Date.parse(r.date) + NEW_DAYS * DAY).toISOString().slice(0, 10);

/** Tags for the last NEW_DAYS of releases, as of `now` (the build; pages hide tags that expire later, see Site.astro):
 *  per tool {tag: 'New' | 'Updated', until}, and the Explorer's sections with their dates. */
export function newTags(now = Date.now()) {
    const tools = new Map<string, {tag: 'New' | 'Updated'; until: string}>(), sections = new Map<string, string>();
    for (const r of RELEASES) {
        const until = newUntil(r);
        if (Date.parse(until) < now) continue;
        for (const h of r.highlights) {
            if (h.tool) {
                const had = tools.get(h.tool), tag = h.newTool || had?.tag === 'New' ? 'New' : 'Updated';
                tools.set(h.tool, {tag, until: had && had.until > until ? had.until : until});
            }
            if (h.section && !(sections.get(h.section)! > until)) sections.set(h.section, until);
        }
    }
    return {tools, sections};
}
