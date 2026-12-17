// src/data/help.ts — what search engines and newcomers read about each tool: the page's <title> and meta description, the
// schema.org description, a short "How to use it", a few honest questions and answers, and related tools. Site.astro reads it
// for every tool's own page (/<slug>/): the head, the JSON-LD (WebApplication, FAQPage, BreadcrumbList) and, below the tool,
// src/components/ToolHelp.astro. test/help.test.ts checks the lengths and the brand rule.
//
// Rules: British English, plain and friendly. Titles under about 60 characters and descriptions under about 155, written
// around what people search for ("slime chunk finder"). "Minecraft" may be in a title, never first and never as part of the
// tool's name. Answers must be true of what the tool really does: read its code. FAQ answers are plain text (the same words go
// into the FAQPage JSON-LD).

export interface ToolHelp {
    /** The full <title>, " · Seedcraft" included. */
    title: string;
    /** Meta description (and Open Graph / Twitter). */
    description: string;
    /** schema.org WebApplication name (default: the tool's name in tools.ts). */
    appName?: string;
    /** schema.org WebApplication description (" Unofficial; …" is added). */
    app: string;
    /** schema.org operatingSystem (default 'Any'). */
    os?: string;
    browserRequirements?: string;
    featureList?: string[];
    /** "How to use it": short steps, in order. */
    howTo: string[];
    /** Questions and answers, shown on the page and written as FAQPage. */
    faq: [string, string][];
    /** Related tools' slugs, shown as a row of links. */
    related: string[];
}

const WEBGL = 'Any (a browser with WebGL 2)';

export const HELP: Record<string, ToolHelp> = {
    explorer: {
        title: 'Seed map for Minecraft: Java Edition 26.4, in 3D · Seedcraft',
        description: 'A seed map for Minecraft: Java Edition 1.20 to 26.4: biomes and structures on one map, then 3D down to single blocks, caves, the Nether and the End.',
        appName: 'Seedcraft Explorer',
        app: 'A seed map and 3D world viewer for Minecraft: Java Edition, every version from 1.20 to 26.4: the whole world on one map with every biome and structure, a 3D view down to single blocks, caves, the Nether and the End, from an exact port of the game\'s world generator.',
        os: WEBGL, browserRequirements: 'Requires JavaScript and WebGL 2',
        featureList: ['2D biome and structure map', 'Height map: shaded relief, contour lines or elevation colours', '3D view and fly camera', 'X-ray in 3D and as a height slice of the 2D map', 'Chunk borders', 'Overworld, Nether and End', 'Every version from 1.20 to 26.4', 'Large Biomes, Amplified, Single Biome and Superflat worlds', 'Structure and biome finder', 'Open your own world save'],
        howTo: [],   // the Explorer's page is an app shell: no help section (see src/pages/explorer/index.astro)
        faq: [],
        related: ['seed-finder', 'finder', 'spawn', 'slime-chunks'],
    },
    'seed-finder': {
        title: 'Seed finder for Minecraft: Java Edition · Seedcraft',
        description: 'Find Minecraft: Java Edition seeds with the structures and biomes you want: a village at spawn, quad witch huts, a fortress near 0, 0. Exact, 1.20 to 26.4.',
        app: 'Search Minecraft: Java Edition seeds for villages, witch huts, temples, biomes, fortresses, bastions, End cities and more, or search your own seed for places, with exact world generation for every version from 1.20 to 26.4, in the browser.',
        howTo: [
            'Start from a preset, such as "Village at spawn" or "Quad witch huts", or add your own conditions: a structure, a biome or the world spawn, and how far from a point it may be.',
            'Pick the game version and world type, and how many threads your computer can spare.',
            'Press Search. Matches appear as they are found; each one opens in the Explorer at the right spot.',
            'Copy link saves the whole search, so you can share it or carry on later from "Resume from".',
            'Already have a world? Press "Search my seed" and type its seed to find places in it instead: a structure, a biome, a lava lake, ores or a chest holding the item you want, step by step from spawn.',
        ],
        faq: [
            ['Are the seeds right for my version?',
                'Yes, as long as you pick your version above. Every version from 1.20 to the latest release and snapshot is offered, and seeds are checked with that version\'s own world generation. Structure positions and biomes change between versions, so a seed found for one may not match in another, and versions before 1.20 aren\'t covered.'],
            ['How are distances measured?',
                'Flat distance (x and z only) to the spot the game\'s /locate command reports for a structure. Nether distances are in Nether blocks. Spawn conditions measure from the exact world spawn block, worked out as the game does it in the version you pick: its spawn search, then the first dry block in the spawn chunk, with trees and buildings in place. That takes a second or two, so it is only done for seeds that already match everything else.'],
            ['Why is the search slower with biome conditions?',
                'Where a structure may go can be worked out from the seed very quickly. Biomes, and whether a structure can really generate where it is placed, need the game\'s climate noise, which takes much longer per seed. A structure condition or two narrows the search, so fewer seeds need that slower check.'],
            ['Does it work for Bedrock Edition?',
                'No. It follows Java Edition\'s world generation. Bedrock places many structures differently, so the same seed number can give a different world.'],
        ],
        related: ['explorer', 'finder', 'speedrun', 'slime-chunks'],
    },
    finder: {
        title: 'Structure finders for Minecraft: Java Edition · Seedcraft',
        description: 'Find the nearest village, stronghold, monument, mansion, trial chamber, fortress or End city to any spot in a seed. Exact for 1.20 to 26.4.',
        appName: 'Structure finders',
        app: 'Find the nearest structures to any spot in a Minecraft: Java Edition seed: villages, strongholds, ocean monuments, woodland mansions, trial chambers, ancient cities, Nether fortresses, bastions, End cities and more.',
        howTo: [
            'Pick the structure you want from the lists above: Overworld, Nether or End.',
            'Type your seed (the /seed command shows it) and the spot to search from, such as your base or 0, 0.',
            'You get the nearest ones with their coordinates, distance and a /tp command; open any of them in the Explorer to look around.',
        ],
        faq: [
            ['How does it know where structures are?',
                'It runs the game\'s own structure placement for your seed: the same regions, spacing and random numbers, and the same checks on biomes and terrain that decide whether a structure can generate there.'],
            ['Which versions does it cover?',
                'Every Java Edition version from 1.20 to 26.4: pick yours from the Version list. Structures move between versions, so pick the one your world was made in. A structure that came later, such as trial chambers before 1.21, isn\'t in older versions at all.'],
            ['Why is a structure in a different spot from /locate?',
                'This finder lists the nearest ones by flat distance. The game\'s /locate answers with the first one its search reaches, going out region by region, and that isn\'t always the nearest.'],
            ['Can I find a stronghold from the seed?',
                'Yes: the stronghold finder lists the nearest, and the spawn and strongholds tool shows all 128 strongholds ring by ring, with an eye of ender triangulator for when you don\'t know the seed.'],
        ],
        related: ['explorer', 'spawn', 'seed-finder', 'loot'],
    },
    'slime-chunks': {
        title: 'Slime chunk finder for Minecraft: Java Edition · Seedcraft',
        description: 'Every slime chunk in any Minecraft: Java Edition seed on a map you can pan and zoom, with the best spots for a slime farm and seeds with slime clusters.',
        app: 'A map of the slime chunks in any Minecraft: Java Edition seed, the best spots for a slime farm and seeds with big slime chunk clusters.',
        howTo: [
            'Type your seed (the /seed command shows it) and, if you like, the X and Z to centre on.',
            'Press "Show slime chunks". Drag the map to move it, scroll or pinch to zoom, and point at a chunk for its coordinates.',
            'Press "Find clusters" for the spots with the most slime chunks within 128 blocks: the place to build a slime farm.',
            'No seed yet? "Find seeds with slime clusters" searches for seeds with lots of slime chunks right at 0, 0.',
        ],
        faq: [
            ['How do I find slime chunks?',
                'One chunk in ten is a slime chunk, chosen by the world seed and the chunk\'s position. Enter your seed here to see them all. Without the seed you can only find them by waiting for slimes to spawn below y 40.'],
            ['Do slime chunks change between versions?',
                'No. In Java Edition the sum that picks slime chunks has stayed the same for years, and it depends only on the seed, not on the version, biomes or terrain. Bedrock Edition uses a different rule, so this map is for Java Edition.'],
            ['Where do slimes spawn in a slime chunk?',
                'Below y 40, in any light level, in almost any biome. Mushroom fields and the deep dark spawn no monsters at all. Slimes also spawn in swamps and mangrove swamps at night, slime chunk or not.'],
            ['How big should a slime farm be?',
                'Slimes only spawn at least 24 blocks from you and despawn beyond 128, so stand where as many slime chunks as possible are inside a 128-block circle. "Find clusters" ranks spots by exactly that.'],
        ],
        related: ['explorer', 'seed-finder', 'finder', 'circles'],
    },
    spawn: {
        title: 'Stronghold finder and world spawn for Minecraft · Seedcraft',
        description: 'Find strongholds from your seed: all 128, ring by ring, plus the exact world spawn of any seed, an eye of ender triangulator and the End gateways.',
        appName: 'Spawn and strongholds',
        app: 'The exact world spawn of a Minecraft: Java Edition seed, for every version from 1.20 to 26.4, all 128 strongholds, an eye of ender triangulator and the End gateways.',
        howTo: [
            'Type your seed and pick the game version: you get the exact world spawn and all 128 strongholds, ring by ring.',
            'No seed? Throw an eye of ender, press F3 + C, walk a few hundred blocks to the side and do it again, then paste both lines into the triangulator.',
            'Open any spot in the Explorer to see the terrain around it, or jump to the End for its gateways.',
        ],
        faq: [
            ['How does Minecraft choose the world spawn?',
                'It searches the climate noise around 0, 0 for land that is well inland and away from rivers and valleys, preferring spots near 0, 0. In the chunk it picks, it takes the first column a player can stand on that isn\'t under water. That block is the world spawn.'],
            ['Are spawn chunks still loaded?',
                'Not since Java Edition 1.21.9: the spawn chunks are gone, and so is the spawnChunkRadius game rule. Nothing stays loaded at spawn when no player is near. In 1.21.8 and earlier, a small square of chunks around the spawn stays loaded. To keep chunks loaded now, use /forceload or an ender pearl in flight.'],
            ['Why don\'t I appear exactly on the world spawn?',
                'Players appear at a random safe spot within the respawn_radius game rule (10 blocks by default) of the world spawn, so anywhere in a 21 by 21 block square around it.'],
            ['How many strongholds are there?',
                'There are 128 strongholds in 8 rings around 0, 0. The first ring has 3, then 6, 10, 15, 21, 28 and 36, and the last ring has 9.'],
            ['How do I find a stronghold with eyes of ender?',
                'Throw an eye, press F3 + C while you look where it flew, then walk a few hundred blocks to the side and do it again. Paste both lines here. The stronghold is where the two lines cross.'],
        ],
        related: ['finder', 'speedrun', 'nether-portal', 'explorer'],
    },
    speedrun: {
        title: 'Speedrun practice seeds for Minecraft Java · Seedcraft',
        description: 'Practice seeds for Minecraft: Java Edition speedruns, filtered for a fast start: a village or shipwreck at spawn, a bastion, a fortress and the route.',
        appName: 'Speedrun seeds',
        app: 'Practice seeds for Minecraft: Java Edition speedruns, on any version from 1.20 to 26.4: filtered-seed presets in the style of MCSR Ranked and FSG, a route with bastion, fortress and stronghold coordinates, and a Nether coordinate converter.',
        howTo: [
            'Pick a filter, such as a village or shipwreck start, and the game version.',
            'Press "New practice seed". Each seed comes with its route: what is by spawn, the bastion and fortress, and the stronghold.',
            'Copy the seed into a new world and practise. The Coordinates section converts between the Overworld and the Nether as you go.',
        ],
        faq: [
            ['What is a filtered seed?',
                'A seed picked because it has a fast start: a village, shipwreck or temple by spawn, a ruined portal to light, and a bastion and a fortress close together in the Nether. Filtered Seed Glitchless (FSG) runs and MCSR Ranked matches use filtered seeds, so practising on similar ones builds the right habits.'],
            ['Can I submit a run on one of these seeds?',
                'Not to speedrun.com\'s FSG board: it needs seeds from its own filter, on the game version its rules name. These seeds are for practice. A random seed (RSG) run is fine on any seed you didn\'t choose in advance.'],
            ['Which version are these seeds for?',
                'The Java Edition version picked above: 26.3 by default, or any version from 1.20 to 26.4. Structures and spawn depend on the version, so a seed found for one may not suit another. MCSR Ranked and the FSG board play 1.16.1, where the same seed number is a different world.'],
            ['How are the distances measured?',
                'Flat distance (x and z) from the world spawn to the spot /locate reports. Nether distances are Nether blocks from the spawn\'s Nether side (spawn x and z divided by 8), where a portal lit at spawn takes you.'],
            ['How does an eye of ender pick a stronghold?',
                'It always flies towards the stronghold nearest to where you throw it. So once you leave the Nether close to the stronghold you want, one throw tells you the direction and a second, from a few hundred blocks to the side, pins it down.'],
        ],
        related: ['seed-finder', 'spawn', 'nether-portal', 'explorer'],
    },
    'seed-cracker': {
        title: 'Seed cracker for Minecraft: Java Edition · Seedcraft',
        description: 'Find the seed of a Minecraft: Java Edition world or server from what you have seen in it: structures, a dungeon or the bedrock floor. Runs in your browser.',
        app: 'Recover the world seed of a Minecraft: Java Edition world from the positions of structures seen in game, with a dungeon, the bedrock floor or biomes for the last 16 bits, in the browser.',
        howTo: [
            'In game, press F3 and stand in the middle of a structure you find: a desert pyramid, jungle temple, swamp hut, igloo, outpost, village, shipwreck or ruined portal.',
            'Add each one here with its type and its X and Z. Six to eight is usually enough; the meter shows when you have plenty.',
            'If the game didn\'t pick the seed and it wasn\'t typed as text or a short number, add a dungeon (its spawner, size and floor), a patch of the bedrock floor or a few biomes. The second meter shows when they are enough.',
            'Press "Crack the seed". Every seed it finds has a match score, the best first.',
            'Open any of them in the Explorer to check it against what you remember.',
        ],
        faq: [
            ['How can I find the seed of a server I play on?',
                'Write down where you have seen structures such as villages, desert pyramids, swamp huts, igloos, pillager outposts, shipwrecks and ruined portals, using the coordinates on the F3 screen. Enter six to eight of them here and the seed cracker works out the world seed in your browser.'],
            ['How many structures do I need?',
                'Usually six to eight. Each structure tells the cracker about 7 to 10 bits of the seed, and it needs 48 bits for the part of the seed that places structures. Desert pyramids, jungle temples, swamp huts, igloos and pillager outposts help the most, because they make the search much faster.'],
            ['Why does it ask for a dungeon, bedrock or biomes?',
                'Structure positions only depend on the lower 48 bits of the seed. Seeds the game picked itself and seeds typed as text or a short number are found without anything else. For any other seed, the cracker tries all 65,536 seeds that share those 48 bits against what you add. One dungeon with its floor marked is enough on its own; a bedrock patch tells less than its size suggests, so pair it with a dungeon or a few biomes from the F3 screen.'],
            ['Why didn\'t it find my seed?',
                'Usually a structure is wrong: a mistyped coordinate, the wrong structure type, or a structure from the Nether or from a world made before 1.18. Remove anything you\'re unsure of and try again. A few wrong dungeon floor or bedrock blocks only lower the true seed\'s match score. Servers with mods or data packs that move structures can\'t be cracked this way.'],
            ['Is what I enter sent anywhere?',
                'No. The search runs in your browser, on your computer. Only the game\'s data files are read from Mojang\'s servers.'],
        ],
        related: ['explorer', 'finder', 'seed-finder', 'schematic'],
    },
    loot: {
        title: 'Chest loot finder for Minecraft: Java Edition · Seedcraft',
        description: 'What\'s in every chest of a Minecraft seed before you open it: temples, shipwrecks, villages, bastions, End cities. Find enchanted golden apples.',
        appName: 'Seed-aware loot',
        app: 'The exact contents of every chest in a Minecraft: Java Edition seed, for every version from 1.21 to 26.4: desert pyramids, shipwrecks, buried treasure, villages, bastions, End cities and more, with a finder for enchanted golden apples, Mending books and other loot.',
        howTo: [
            'Type your seed, pick the version and dimension, and the X, Z and area to search around.',
            'Press "Find chests". The structures in the area are built with the game\'s own generator and every chest is filled as the game would fill it.',
            'Type an item into Find, such as enchanted golden apple or Mending, to see only the chests that have it, then pick a dot on the map for its chest.',
        ],
        faq: [
            ['Is chest loot decided by the seed?',
                'Yes. When a structure is generated, the game gives each of its chests a loot table and a 64-bit loot seed taken from the world generation. The items are rolled from that seed the first time anyone opens the chest, so the contents are fixed by the world seed before you ever get there.'],
            ['Why does a chest I opened show something else?',
                'Check the seed, version and dimension first. A chest that was broken, opened by a hopper, or placed by a mod or data pack can differ, and a data pack that changes loot tables changes everything. Loot tables change between versions, so pick the one the world was made in; versions before 1.21 aren\'t covered.'],
            ['Why does a chest say it depends on chunk order?',
                'The game builds a chunk\'s structures and features once the chunks around it have terrain, in whatever order its threads get there. Usually that changes nothing, but sometimes a tree, lake or cave from the chunk next door decides how high a temple sits or where a dungeon fits. This tool builds those chunks both ways, and when the answers differ it shows both.'],
            ['Does luck or Looting change chest loot?',
                'No. The Luck effect only changes tables that use quality or bonus rolls, and no chest table does. Looting and Fortune do nothing to chests.'],
            ['Which chests does it cover?',
                'Desert pyramids, jungle temples, buried treasure, shipwrecks, igloos, villages, pillager outposts, ruined portals, strongholds, mineshaft chest minecarts, dungeons, ancient cities, woodland mansions, trail ruins and ocean ruins (their suspicious sand and gravel too), bastions, fortresses and End cities.'],
            ['Where do the treasure maps point?',
                'A buried treasure map points at the buried treasure the game finds from the chest, searching up to 50 chunks away the way /locate does. If it finds none, the game leaves the map out of the chest, and so does this tool. Explorer maps in abandoned camps work the same way.'],
        ],
        related: ['finder', 'explorer', 'enchant-order', 'seed-finder'],
    },
    player: {
        title: 'Player UUID lookup for Minecraft: Java Edition · Seedcraft',
        description: 'Look up any Minecraft: Java Edition player by name or UUID: their UUID, skin in 3D, cape, past names and a /give command for their head.',
        appName: 'Player lookup',
        app: 'Look up a Minecraft: Java Edition player: UUID, skin in 3D, cape, past names and a /give command for their head.',
        os: WEBGL,
        howTo: [
            'Type a Java player\'s name or UUID and press Enter.',
            'Copy their UUID, with or without dashes, and turn their skin round in 3D: pose it, show the cape or an elytra.',
            'Download the skin or cape, or copy the /give command for their head into chat or a command block.',
        ],
        faq: [
            ['How do I find a player\'s UUID?',
                'Type their name here. The UUID comes from Mojang\'s own profile service, and you can copy it with or without dashes. A UUID never changes, even when the player changes their name.'],
            ['Can I look up Bedrock players?',
                'No. This looks up Java Edition accounts only. Bedrock players have an Xbox gamertag and a different kind of ID.'],
            ['Why are some past names missing?',
                'Mojang no longer shares name history. Past names come from Crafty.gg, which only knows names from when it started following an account, and leaves out names a player has hidden there.'],
            ['How do I get a player\'s head?',
                'Copy the /give command shown under "Their head" and run it in a 26.x world, in chat or a command block. The version by UUID keeps working if the player changes their name.'],
        ],
        related: ['skin', 'server', 'motd', 'blocked'],
    },
    skin: {
        title: '3D skin viewer for Minecraft: Java Edition · Seedcraft',
        description: 'Preview a Minecraft skin in 3D from a PNG, a player name or a texture link: poses, slim or classic arms, layers, screenshots, head avatars and an editor.',
        appName: '3D skin viewer',
        app: 'View any Minecraft: Java Edition skin in 3D from a file, a player name or a texture link: poses, classic or slim arms, layers, screenshots, head avatars and a labelled skin layout with a pixel editor.',
        os: WEBGL,
        howTo: [
            'Open a skin PNG (or drop it on the page), or type a player\'s name or a texture link.',
            'Drag to turn it round. Pick a pose, classic or slim arms, and which outer layers to show.',
            'Take a screenshot or save a head avatar, and use the skin layout below to see which part of the file is which.',
        ],
        faq: [
            ['What size is a skin file?',
                'A skin is a 64×64 PNG. Older skins are 64×32: the game copies their right arm and leg to the left, and this viewer does the same, so they look as they do in the game.'],
            ['What is the difference between classic and slim arms?',
                'Classic (Steve) arms are 4 pixels wide; slim (Alex) arms are 3. The skin file looks almost the same either way, so the model is chosen when the skin is uploaded. Here it is picked automatically from the player\'s profile or the unused pixels, and you can switch it.'],
            ['What is the second layer?',
                'Every body part has an outer layer just above the first: the hat, jacket, sleeves and trouser legs. Transparent pixels in it show the layer underneath. You can turn each part\'s outer layer off, as in the game\'s skin customisation settings.'],
            ['Is my skin uploaded anywhere?',
                'No. A file you open is read in your browser and never sent to Seedcraft. Player skins load straight from Mojang\'s texture server.'],
        ],
        related: ['player', 'schematic', 'motd', 'server'],
    },
    server: {
        title: 'Server status check for Minecraft: Java Edition · Seedcraft',
        description: 'Is a Minecraft server online? See its MOTD as the multiplayer screen shows it, its version, players, icon and latency, and whether Mojang has blocked it.',
        appName: 'Server status',
        app: 'Check whether a Minecraft server is online: MOTD, version, players, icon and latency, and whether Mojang has blocked it.',
        howTo: [
            'Type the server\'s address, as you would in the game\'s multiplayer screen (add :port if it isn\'t the usual one).',
            'Pick Java or Bedrock, and press Enter.',
            'You see whether it\'s online, its MOTD, version, players, icon and latency, and whether its address is on Mojang\'s blocklist. Share the result with its link.',
        ],
        faq: [
            ['How does it check a server?',
                'For Java Edition it does what the multiplayer screen does: it follows the address\'s SRV record when no port is given, connects on port 25565 (or yours) and asks for the server list status. Bedrock servers (port 19132) are checked through mcstatus.io.'],
            ['Why does it say a server is offline when I can join?',
                'Some servers block status requests from data centres, hide behind a proxy that only answers players, or are only reachable on a local network. Private and local addresses aren\'t checked at all.'],
            ['How fresh is the status?',
                'Each answer is kept for about a minute, so checking again straight away can show the same result. Player counts and the MOTD come from the server itself and may be whatever it chooses to report.'],
            ['What does "blocked by Mojang" mean?',
                'Mojang keeps a list of server addresses the Java game refuses to join. If an address is on it, players can\'t connect to it. The blocked check explains how the list works.'],
        ],
        related: ['blocked', 'motd', 'player', 'versions'],
    },
    blocked: {
        title: 'Blocked server check for Minecraft: Java Edition · Seedcraft',
        description: 'Has Mojang blocked a Minecraft server? Check an address the way the game does, with every wildcard form and its SHA-1 hash.',
        appName: 'Blocked check',
        app: 'Find out whether Mojang has blocked a Minecraft server address, checked the way the game checks it.',
        howTo: [
            'Type the server\'s address, such as play.example.net (a port makes no difference).',
            'Press Enter. You see every form the game checks, the address itself and each wildcard above it, with its hash and whether it\'s on the list.',
        ],
        faq: [
            ['What is Mojang\'s server blocklist?',
                'A list Mojang publishes of servers the Java Edition game refuses to join. It holds only SHA-1 hashes, not names, so it can\'t simply be read; an address can only be checked against it.'],
            ['How does the game check an address?',
                'It hashes the lower-case address and checks it against the list, then does the same for each wildcard form above it: for play.example.net, also *.example.net and *.net. For an IP address it checks wildcard forms of the first numbers too. This tool does exactly the same.'],
            ['Does it work for Bedrock servers?',
                'No. The blocklist is checked by Java Edition only.'],
            ['How up to date is the list?',
                'It is fetched from Mojang\'s own address, the same one the game uses, and kept for a few minutes at a time.'],
        ],
        related: ['server', 'motd', 'player', 'versions'],
    },
    motd: {
        title: 'MOTD generator and preview for Minecraft servers · Seedcraft',
        description: 'Write a Minecraft server MOTD with colour codes or JSON, see it as the multiplayer screen shows it, then copy it into server.properties.',
        appName: 'MOTD preview',
        app: 'Write a Minecraft server MOTD with colours and formatting and see it exactly as the multiplayer screen shows it.',
        howTo: [
            'Type your MOTD. Use the colour and formatting buttons, or type § codes (or & codes, which are turned into §).',
            'Check the preview: it shows the two lines as the server list draws them, and warns you when it runs past two lines.',
            'Copy it out the way your server needs it: escaped for server.properties, as a JSON text component, or as § codes.',
        ],
        faq: [
            ['How do I add colours to my server\'s MOTD?',
                'Put a § code before the text: §a for green, §6 for gold, §l for bold, §r to reset. Pick them with the buttons here, then copy the server.properties version, which writes § as \\u00A7 so the file\'s encoding can\'t break it.'],
            ['How long can an MOTD be?',
                'The server list shows two lines. A long line wraps onto the next, and anything past the second line doesn\'t show, so the preview measures every line with the game\'s character widths and tells you how much room is left.'],
            ['What do & codes do?',
                'Many server plugins write colour codes with & instead of §. With "Treat & as §" ticked, this page reads them the same way; untick it to keep a plain &.'],
            ['Why does my MOTD show strange characters?',
                'server.properties is read as plain text, so a § typed straight into it can be mangled. Use the escaped version this page gives you.'],
        ],
        related: ['server', 'blocked', 'player', 'noteblock'],
    },
    'nether-portal': {
        title: 'Nether portal calculator for Minecraft Java · Seedcraft',
        description: 'Convert Overworld and Nether coordinates, and check which nether portal links to which before you build, with the game\'s real portal search.',
        app: 'Convert Overworld and Nether coordinates, and see which nether portal links to which in Minecraft: Java Edition, using the game\'s own portal search.',
        howTo: [
            'Type Overworld coordinates to get the Nether ones, or the other way round: X and Z are divided or multiplied by 8, Y stays the same.',
            'Add your portals, each at its bottom block on the west or north end (press F3 while standing in it).',
            'The list and the map from above show where each trip lands, and warn you when two portals would share one in the other dimension.',
        ],
        faq: [
            ['How do I work out Nether coordinates?',
                'Divide the Overworld X and Z by 8. Going back, multiply the Nether X and Z by 8. Y stays the same in both directions.'],
            ['Why does my portal go to the wrong portal?',
                'The game looks for the closest portal to the converted point, within 16 blocks in the Nether or 128 in the Overworld. If another portal is closer than yours, you arrive there. Build the Nether portal at the exact converted coordinates and keep Overworld portals more than about 128 blocks apart.'],
            ['Does the height matter?',
                'Yes. The closest portal is measured in a straight 3D line, so a portal at a very different height can lose to one that is further away across the ground.'],
            ['Is it exact?',
                'It follows the portal search as described for Java Edition 1.21 and later, with default dimension settings. It doesn\'t account for the world border.'],
        ],
        related: ['spawn', 'speedrun', 'explorer', 'circles'],
    },
    'enchant-order': {
        title: 'Enchant order calculator for Minecraft Java · Seedcraft',
        description: 'The cheapest order to combine enchanted books on an anvil, step by step, without Too Expensive. Exact search with the game\'s own enchantment data.',
        appName: 'Enchant order calculator',
        app: 'Work out the cheapest order to combine enchanted books on an anvil in Minecraft: Java Edition, with the level cost of every step.',
        howTo: [
            'Pick the item you are enchanting, and how many times it has been on an anvil already.',
            'Tick the enchantments you want and their levels, or press "Best set".',
            'Follow the steps in order: each one shows what goes in the left and right slots of the anvil and how many levels it costs.',
        ],
        faq: [
            ['Why does the order of enchanting matter?',
                'Every time an item or book goes through an anvil, its prior work penalty roughly doubles: 0, 1, 3, 7, 15, 31 levels. A bad order piles the penalty onto the expensive steps; a good one keeps every step cheap.'],
            ['How do I avoid "Too Expensive!"?',
                'Outside Creative, any anvil step of 40 levels or more is refused. This tool looks for an order where every step stays under 40, and if every order has a step that is too expensive, it says so.'],
            ['Is levels or experience cheaper?',
                'Levels higher up cost more experience, so the order with the fewest levels isn\'t always the least experience. Choose "experience" to minimise that instead; it assumes each step starts from an empty bar.'],
            ['Is the enchantment data up to date?',
                'Yes. Which items take which enchantments, maximum levels, costs and clashes are read from the game\'s own data files, for the latest release or snapshot, in your browser.'],
        ],
        related: ['loot', 'circles', 'noteblock', 'versions'],
    },
    circles: {
        title: 'Circle and sphere generator for Minecraft · Seedcraft',
        description: 'Pixel circles, ovals, spheres, domes and tori for Minecraft builds, block by block: filled or hollow, layer by layer, with block counts in stacks of 64.',
        appName: 'Circle and sphere generator',
        app: 'Block-by-block plans for circles, ovals, spheres, domes and tori, layer by layer, with block counts in stacks.',
        os: 'Any',
        howTo: [
            'Pick a shape (circle, ellipse, sphere, dome or torus) and type its size.',
            'Choose filled, thick wall or thin wall.',
            'Step through the layers with the arrows, or switch to 3D. The counts show how many blocks each layer and each row needs.',
        ],
        faq: [
            ['How do I build a circle in Minecraft?',
                'Pick Circle, type the diameter and copy the plan row by row. "Row by row on this layer" lists each row\'s blocks, so you can count them out from one edge to the other.'],
            ['What is the difference between thick and thin walls?',
                'A thick wall keeps every block that touches the outside, even at a corner, so there are no gaps to see or walk through. A thin wall steps diagonally and uses fewer blocks.'],
            ['Should my circle be an odd or even size?',
                'Odd sizes have a single middle block, which makes it easy to centre the build on one spot. Even sizes have a 2-block middle.'],
            ['How big can a shape be?',
                'Up to 512 blocks across, and up to 192 blocks high for spheres and domes.'],
        ],
        related: ['schematic', 'noteblock', 'enchant-order', 'nether-portal'],
    },
    noteblock: {
        title: 'Note block music maker for Minecraft Java · Seedcraft',
        description: 'Write tunes for note blocks on a piano roll, hear them in your browser, and get the clicks and the block beneath for every note. Opens .nbs and MIDI files.',
        appName: 'Note block music maker',
        app: 'Write music for note blocks, play it in the browser, and see the right-clicks and blocks each note needs. Opens Note Block Studio and MIDI files.',
        howTo: [
            'Click on the grid to place notes, or open a Note Block Studio (.nbs) or MIDI file, or pick a community song.',
            'Press Space to play it. Change instruments and tempo until it sounds right.',
            'Follow the build guide: for each note, how many times to right-click the note block and which block to put beneath it.',
            'Share it as a link or save it as a .nbs file.',
        ],
        faq: [
            ['How many notes can a note block play?',
                'Two octaves: 25 pitches, from 0 to 24 right-clicks. One more click goes back to 0. The block beneath picks the instrument, and each instrument sits in its own range.'],
            ['Which block gives which instrument?',
                'Wood gives the bass, sand or gravel the snare, glass the clicks, stone the bass drum, gold the bell, clay the flute, wool the guitar, and so on; copper gives a trumpet. Point at a block in the build guide to see it.'],
            ['Can I turn a MIDI file into note block music?',
                'Yes. Open or drop the .mid file. Each part gets the nearest instrument, parts move by octaves to fit the note blocks\' range, drums go to the bass drum, snare and clicks, and the notes are lined up on redstone-tick steps.'],
            ['Why is my song\'s tempo limited?',
                'Each step lasts a whole number of redstone ticks (0.1 s each), because repeaters delay in redstone ticks. So the fastest steady beat is ten steps a second.'],
        ],
        related: ['circles', 'motd', 'schematic', 'enchant-order'],
    },
    versions: {
        title: 'Patch notes and versions for Minecraft Java · Seedcraft',
        description: 'Every Minecraft: Java Edition release and snapshot with its date, jar details and patch notes, from Mojang. Search them and open any in the Explorer.',
        appName: 'Java Edition versions and patch notes',
        app: 'Every Minecraft: Java Edition release and snapshot, with its release date, jar details and patch notes, straight from Mojang.',
        howTo: [
            'Search for a version (such as 26.4) or a word from the patch notes, or filter to releases or snapshots.',
            'Pick a version for its patch notes, release date and jar details.',
            'Press "Open the Explorer with this version" to see its worlds.',
        ],
        faq: [
            ['What is the latest Minecraft: Java Edition version?',
                'The list starts with the newest release and snapshot, read from Mojang\'s own version list when you open the page, so it is always current.'],
            ['Where do the patch notes come from?',
                'From the Minecraft Launcher\'s own patch notes feed. Some old versions have none, and "Only versions with patch notes" hides those.'],
            ['What is the difference between a release, a snapshot and a pre-release?',
                'Releases are the full updates everyone gets. Snapshots, pre-releases and release candidates are test builds of the next release, with features that can still change.'],
        ],
        related: ['explorer', 'server', 'schematic', 'seed-finder'],
    },
    schematic: {
        title: 'Schematic viewer for Minecraft: Java Edition · Seedcraft',
        description: 'Open .schem, .litematic and structure .nbt files in 3D with the game\'s own textures, layer by layer, with a materials list. Reads level.dat and worlds too.',
        app: 'Open .schem, .litematic and structure .nbt files in 3D with the game\'s own textures, layer by layer, with a materials list. Reads level.dat and worlds too. Nothing is uploaded.',
        browserRequirements: 'Requires WebGL 2',
        featureList: ['Sponge .schem v1–v3', 'Litematica .litematic', 'Structure .nbt', 'level.dat', 'Region .mca and worlds', 'Layer slider', 'Materials list as CSV', 'Screenshots'],
        howTo: [
            'Open a .schem, .litematic or .nbt file, or drop it on the page. A level.dat, region file, world folder or zipped world works too.',
            'Drag to turn the build round, and use the layer slider to see it floor by floor.',
            'Point at a block for its full block state, and scroll down for the materials list.',
        ],
        faq: [
            ['Which files can it open?', 'Sponge schematics (.schem, versions 1 to 3, from WorldEdit, FAWE and Amulet), Litematica files (.litematic, every region), structure block files (.nbt), a world\'s level.dat, region files (.mca), a world folder and a zipped world. Old MCEdit .schematic files from before 1.13 use numeric block IDs and aren\'t supported: open them in WorldEdit or Amulet on a newer version and save them as .schem.'],
            ['Is my file uploaded?', 'No. The file is read by your browser on your device and never leaves it. The game\'s textures and models are read from Mojang\'s own servers (or a .jar you pick) and kept in your browser for next time.'],
            ['How do I get a materials list?', 'Open the file and scroll to Materials. It counts every block, with stacks of 64 (doors and beds count once, double slabs twice). Copy it, or download it as a CSV file for a spreadsheet.'],
            ['Can I see inside a build?', 'Yes. Use the layer slider: “Up to” shows every layer up to the one you pick, “One layer” shows just that layer, like a floor plan in 3D.'],
            ['Where is the seed in level.dat?', 'Before 26.1 it\'s in level.dat. Since 26.1 the game keeps it in data/minecraft/world_gen_settings.dat in the world folder: open the whole folder (or a zip of it), or pick level.dat and that file together.'],
        ],
        related: ['circles', 'explorer', 'skin', 'versions'],
    },
};

export const helpFor = (slug: string | undefined): ToolHelp | undefined => slug ? HELP[slug] : undefined;
