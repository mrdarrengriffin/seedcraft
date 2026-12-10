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
            {title: 'Share exactly what you're looking at', tool: 'explorer', refs: [46],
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
