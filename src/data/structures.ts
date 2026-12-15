// src/data/structures.ts — the structure finders (/finder/<slug>/): one page per structure, built from this list by
// src/pages/finder/[structure].astro (getStaticPaths), listed on /finder/ and in sitemap.xml.
//
// The search itself is the Explorer's (demo/finder-api.js → demo/finder-job.js, demo/vanilla/structures/locate.js), on the
// game data the visitor's browser reads from Mojang. `set` and `ids` are the game's structure set and structure ids (the
// same as demo/finder.js SETS); a variant is either a structure id or a detail only the start shows (finder-job.js filter).
//
// The words: what the game data says (structure sets, biome tags, loot tables of 26.3 / 26.4) and long-standing game
// behaviour. The finders also take older versions (back to 1.20), where a structure that came later isn't in the data at all
// (src/lib/finder-page.ts says so). Numbers only where the data has them (a placement's spacing and separation, in chunks). British English.
import type {IconName} from './tools';

export type Dim = 'overworld' | 'nether' | 'end';
export interface Variant { key: string; label: string; ids?: string[]; field?: string; re?: string }
export interface Structure {
    /** /finder/<slug>/ */
    slug: string;
    /** Sentence case, singular ("Woodland mansion"). */
    name: string;
    /** Plural, lower case, for running text ("woodland mansions"). */
    plural: string;
    dim: Dim;
    /** Other dimensions the page can also search (ruined portals: the Nether too), with their own set/ids. */
    alsoIn?: {dim: Dim; set: string; ids: string[]; variants?: Variant[]}[];
    /** The game's structure set (data/minecraft/worldgen/structure_set). */
    set: string;
    /** The structures of the set this page is about (the whole set when it is all of them). */
    ids: string[];
    /** The /locate argument for "any" (a structure tag or id). */
    locate: string;
    variants?: Variant[];
    /** Swappable in one place: the project's own drawn icons for now (src/data/tools.ts IconName). */
    icon: IconName;
    underground?: boolean;
    /** Meta description, under ~160 characters. */
    description: string;
    /** One or two sentences under the title. */
    lede: string;
    where: string;
    biomes: string;
    rarity: string;
    contains: string;
    /** Optional extra tip. */
    tip?: string;
}

const id = (s: string) => 'minecraft:' + s;
const ids = (...s: string[]) => s.map(id);
const v = (key: string, label: string, ...structs: string[]): Variant => ({key, label, ids: structs.length ? ids(...structs) : [id(key)]});
const CAMPS = 'bamboo_jungle birch_forest cherry_grove dappled_forest flower_forest forest meadow old_growth_birch_forest old_growth_pine_taiga old_growth_spruce_taiga pale_garden savanna snowy_taiga sparse_jungle swamp taiga windswept_forest wooded_badlands'.split(' ');
const title = (s: string) => s.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
const PORTALS = ['ruined_portal', 'ruined_portal_desert', 'ruined_portal_jungle', 'ruined_portal_swamp', 'ruined_portal_mountain', 'ruined_portal_ocean', 'ruined_portal_nether'];

export const STRUCTURES: Structure[] = [
    // ---- the Overworld ----
    {slug: 'village', name: 'Village', plural: 'villages', dim: 'overworld', set: id('villages'), icon: 'map',
        ids: ids('village_plains', 'village_desert', 'village_savanna', 'village_snowy', 'village_taiga'), locate: '#minecraft:village',
        variants: [v('village_plains', 'Plains'), v('village_desert', 'Desert'), v('village_savanna', 'Savanna'), v('village_snowy', 'Snowy'), v('village_taiga', 'Taiga'),
            {key: 'zombie', label: 'Zombie (abandoned)', field: 'start', re: '/zombie/'}],
        description: 'Find the nearest villages to any spot in a seed, with coordinates, distance and a /tp command. Plains, desert, savanna, snowy, taiga and zombie villages.',
        lede: 'The nearest villages to any spot in your world, with their coordinates and how far away they are.',
        where: 'Villages are built on the surface in the Overworld. Each one grows out from a central building (a meeting point with a bell, or a well) along paths, so a village can spread a long way from the spot listed here.',
        biomes: 'Each style has its own biomes: plains villages in plains and meadows, desert villages in deserts, savanna villages in savannas, snowy villages in snowy plains and taiga villages in taigas. A small share of villages of every style are zombie villages: abandoned, with zombie villagers instead of villagers.',
        rarity: 'Common. The world is split into regions of 34 × 34 chunks, and each region gets one try at a village, at a random spot that is never within 8 chunks of the next region. The try only works if the biome there suits a village, so open grassland and deserts have far more of them than oceans and mountains.',
        contains: 'Houses, farms and workplaces with villagers to trade with, beds, a bell, and iron golems to guard them. Some buildings have a chest, such as the weaponsmith, toolsmith, armourer, cartographer, temple and the houses of each style.',
        tip: 'Pick a style under "Type" to find only plains, desert, savanna, snowy, taiga or zombie villages.'},
    {slug: 'pillager-outpost', name: 'Pillager outpost', plural: 'pillager outposts', dim: 'overworld', set: id('pillager_outposts'), icon: 'map',
        ids: ids('pillager_outpost'), locate: 'minecraft:pillager_outpost',
        description: 'Find the nearest pillager outposts in any seed: coordinates, distance and a /tp command, from the game\'s own world generation.',
        lede: 'The nearest pillager outposts to any spot in your world, with their coordinates and how far away they are.',
        where: 'Outposts stand on the surface in the Overworld: a dark oak watchtower with pillagers around it, never within 10 chunks of a village.',
        biomes: 'Deserts, plains, savannas, snowy plains, taigas, meadows, cherry groves, groves, snowy slopes and the frozen, jagged and stony peaks.',
        rarity: 'Uncommon. The world is split into regions of 32 × 32 chunks with one try each, but only one try in five goes ahead, and then only in a suitable biome and away from villages.',
        contains: 'Pillagers (they keep coming back around the tower), a chest at the top of the tower, and sometimes cages holding an allay or an iron golem, tents, logs and targets nearby.'},
    {slug: 'woodland-mansion', name: 'Woodland mansion', plural: 'woodland mansions', dim: 'overworld', set: id('woodland_mansions'), icon: 'map',
        ids: ids('mansion'), locate: 'minecraft:mansion',
        description: 'Find the nearest woodland mansions in any seed, with coordinates, distance and a /tp command. Mansions are rare: this finds them in seconds.',
        lede: 'The nearest woodland mansions to any spot in your world. They are rare and often far away, so this saves a long hunt.',
        where: 'Mansions are huge buildings of dark oak and cobblestone on the surface of the Overworld, two or three floors high.',
        biomes: 'Dark forests and pale gardens only.',
        rarity: 'Rare. The world is split into big regions of 80 × 80 chunks (1,280 blocks across) with one try each, and the try only works in a dark forest or pale garden. Many worlds have none within thousands of blocks of spawn.',
        contains: 'Dozens of rooms, some of them secret, with vindicators and evokers (an evoker drops a totem of undying), allays in cells, and chests. A cartographer villager\'s woodland explorer map leads to one too.'},
    {slug: 'ocean-monument', name: 'Ocean monument', plural: 'ocean monuments', dim: 'overworld', set: id('ocean_monuments'), icon: 'map',
        ids: ids('monument'), locate: 'minecraft:monument',
        description: 'Find the nearest ocean monuments in any seed: coordinates, distance and a /tp command. Exact, from the game\'s own world generation.',
        lede: 'The nearest ocean monuments to any spot in your world, with their coordinates and how far away they are.',
        where: 'Monuments are large prismarine buildings on the sea floor of the Overworld\'s deep oceans.',
        biomes: 'Deep oceans of any temperature: deep frozen, deep cold, deep and deep lukewarm oceans. The game also checks the area around a monument is ocean before building it.',
        rarity: 'Fairly common in deep ocean. The world is split into regions of 32 × 32 chunks with one try each; the try works when it lands in deep ocean.',
        contains: 'Guardians, three elder guardians (they give you Mining Fatigue), prismarine and sea lanterns, wet sponges in sponge rooms, and eight blocks of gold hidden in the core. There are no chests.'},
    {slug: 'stronghold', name: 'Stronghold', plural: 'strongholds', dim: 'overworld', set: id('strongholds'), icon: 'compass', underground: true,
        ids: ids('stronghold'), locate: 'minecraft:stronghold',
        description: 'Find the nearest strongholds and their End portals in any seed: coordinates, distance and a /tp command. All 128, exactly as the game places them.',
        lede: 'The nearest strongholds to any spot in your world: where the End portal is, without throwing eyes of ender.',
        where: 'Strongholds are underground mazes of stone brick in the Overworld. Unlike other structures, they are not spread over a grid: the game places 128 of them in rings around the centre of the world, three in the first ring and more in each ring further out.',
        biomes: 'Each ring position is nudged towards a suitable biome before the stronghold is placed, and almost every Overworld biome (oceans, mushroom fields and the deep dark included) can hold one.',
        rarity: 'Every world has 128 stronghold positions, in rings that get wider and fuller further out. The three in the first ring are the closest to the centre of the world, so the nearest is never right at spawn but rarely very far away.',
        contains: 'The End portal room with its portal frame and a silverfish spawner, libraries with chests and bookshelves, store rooms, prisons and corridors. Eyes of ender thrown in the game lead to the nearest one.',
        tip: 'The list is sorted by straight-line distance. In the game, /locate and eyes of ender pick the nearest by the stronghold\'s starting chunk, which is nearly always the same one.'},
    {slug: 'ancient-city', name: 'Ancient city', plural: 'ancient cities', dim: 'overworld', set: id('ancient_cities'), icon: 'chest_minecart', underground: true,
        ids: ids('ancient_city'), locate: 'minecraft:ancient_city',
        description: 'Find the nearest ancient cities in any seed: coordinates, distance and a /tp command. Deep dark cities, from the game\'s own world generation.',
        lede: 'The nearest ancient cities to any spot in your world, with their coordinates and how far away they are.',
        where: 'Ancient cities lie deep underground in the Overworld, near the bottom of the world, inside the deep dark. The coordinates are the city\'s centre; dig down (carefully) to find it.',
        biomes: 'The deep dark only, which forms under mountains and hills.',
        rarity: 'Uncommon. The world is split into regions of 24 × 24 chunks with one try each, and the try only works where the deep dark is.',
        contains: 'Sculk, sculk sensors and sculk shriekers that call the warden, a great reinforced deepslate frame at the centre, and chests that can hold enchanted golden apples, Swift Sneak books, echo shards and music disc fragments.'},
    {slug: 'trial-chambers', name: 'Trial chambers', plural: 'trial chambers', dim: 'overworld', set: id('trial_chambers'), icon: 'comparator', underground: true,
        ids: ids('trial_chambers'), locate: 'minecraft:trial_chambers',
        description: 'Find the nearest trial chambers in any seed: coordinates, distance and a /tp command, exactly as the game places them.',
        lede: 'The nearest trial chambers to any spot in your world, with their coordinates and how far away they are.',
        where: 'Trial chambers are big underground complexes of copper and tuff in the Overworld, well below the surface.',
        biomes: 'Almost every Overworld biome, except the deep dark.',
        rarity: 'Common. The world is split into regions of 34 × 34 chunks with one try each, and nearly every biome is allowed.',
        contains: 'Trial spawners that test you with waves of mobs (breezes among them), vaults that open with trial keys and ominous trial keys, decorated pots, and the rewards: among them the heavy core for a mace.'},
    {slug: 'desert-pyramid', name: 'Desert pyramid', plural: 'desert pyramids', dim: 'overworld', set: id('desert_pyramids'), icon: 'map',
        ids: ids('desert_pyramid'), locate: 'minecraft:desert_pyramid',
        description: 'Find the nearest desert pyramids (desert temples) in any seed: coordinates, distance and a /tp command.',
        lede: 'The nearest desert pyramids (desert temples) to any spot in your world.',
        where: 'Desert pyramids are sandstone temples on the surface of the Overworld\'s deserts.',
        biomes: 'Deserts only.',
        rarity: 'Uncommon. The world is split into regions of 32 × 32 chunks with one try each, and the try only works in a desert.',
        contains: 'A hidden room under the floor with four chests, guarded by a TNT trap set off by a pressure plate. Suspicious sand in and around the pyramid can be brushed for pottery sherds and other finds.'},
    {slug: 'jungle-temple', name: 'Jungle temple', plural: 'jungle temples', dim: 'overworld', set: id('jungle_temples'), icon: 'map',
        ids: ids('jungle_pyramid'), locate: 'minecraft:jungle_pyramid',
        description: 'Find the nearest jungle temples in any seed: coordinates, distance and a /tp command, from the game\'s own world generation.',
        lede: 'The nearest jungle temples (jungle pyramids) to any spot in your world.',
        where: 'Jungle temples are mossy cobblestone temples on the surface of the Overworld\'s jungles.',
        biomes: 'Jungles and bamboo jungles.',
        rarity: 'Uncommon. The world is split into regions of 32 × 32 chunks with one try each, and the try only works in a jungle or bamboo jungle.',
        contains: 'Two chests, a lever puzzle that opens a hidden one, and tripwires that fire arrows from dispensers.'},
    {slug: 'swamp-hut', name: 'Swamp hut', plural: 'swamp huts', dim: 'overworld', set: id('swamp_huts'), icon: 'map',
        ids: ids('swamp_hut'), locate: 'minecraft:swamp_hut',
        description: 'Find the nearest swamp huts (witch huts) in any seed: coordinates, distance and a /tp command. Handy for witch farms.',
        lede: 'The nearest swamp huts (witch huts) to any spot in your world: the place to build a witch farm.',
        where: 'Swamp huts are small spruce huts on stilts in the Overworld\'s swamps.',
        biomes: 'Swamps only (not mangrove swamps).',
        rarity: 'Uncommon. The world is split into regions of 32 × 32 chunks with one try each, and the try only works in a swamp.',
        contains: 'A witch and a black cat, a crafting table, a cauldron and a flower pot. There is no chest; the hut is wanted because witches keep spawning inside its area.'},
    {slug: 'igloo', name: 'Igloo', plural: 'igloos', dim: 'overworld', set: id('igloos'), icon: 'map',
        ids: ids('igloo'), locate: 'minecraft:igloo',
        description: 'Find the nearest igloos in any seed: coordinates, distance and a /tp command, from the game\'s own world generation.',
        lede: 'The nearest igloos to any spot in your world, with their coordinates and how far away they are.',
        where: 'Igloos are small snow domes on the surface of the Overworld\'s snowy biomes.',
        biomes: 'Snowy taigas, snowy plains and snowy slopes.',
        rarity: 'Uncommon. The world is split into regions of 32 × 32 chunks with one try each, and the try only works in a snowy biome.',
        contains: 'A bed, a furnace and a crafting table. Some igloos hide a trapdoor and a ladder down to a basement with a villager and a zombie villager in cells, a brewing stand with a potion of weakness, and a chest that may hold a golden apple.'},
    {slug: 'trail-ruins', name: 'Trail ruins', plural: 'trail ruins', dim: 'overworld', set: id('trail_ruins'), icon: 'map', underground: true,
        ids: ids('trail_ruins'), locate: 'minecraft:trail_ruins',
        description: 'Find the nearest trail ruins in any seed for archaeology: coordinates, distance and a /tp command.',
        lede: 'The nearest trail ruins to any spot in your world, for brushing up sherds and armour trims.',
        where: 'Trail ruins are mostly buried: only a few blocks of terracotta or a roof show at the surface of the Overworld. Dig around the spot listed here.',
        biomes: 'Taigas, snowy taigas, old growth pine and spruce taigas, old growth birch forests and jungles.',
        rarity: 'Uncommon. The world is split into regions of 34 × 34 chunks with one try each, and the try only works in those biomes.',
        contains: 'Suspicious gravel to brush with a brush: pottery sherds, armour trims, dyes, a music disc and more. The ruins are made of terracotta, mud bricks, stained glass and cobblestone.'},
    {slug: 'abandoned-camp', name: 'Abandoned camp', plural: 'abandoned camps', dim: 'overworld', set: id('abandoned_camp'), icon: 'map',
        ids: CAMPS.map(b => id('abandoned_camp_' + b)), locate: '#minecraft:abandoned_camp',
        variants: CAMPS.map(b => v('abandoned_camp_' + b, title(b))),
        description: 'Find the nearest abandoned camps in any seed: coordinates, distance and a /tp command, for each of the 18 biomes they appear in.',
        lede: 'The nearest abandoned camps to any spot in your world, with their coordinates and how far away they are.',
        where: 'Abandoned camps are small campsites with tents on the surface of the Overworld. Each biome has its own style of camp.',
        biomes: 'Forests, flower forests, birch and old growth birch forests, dappled forests, taigas, snowy taigas, old growth pine and spruce taigas, windswept forests, wooded badlands, savannas, sparse jungles, bamboo jungles, cherry groves, meadows, pale gardens and swamps.',
        rarity: 'Fairly common in wooded biomes. The world is split into regions of 37 × 37 chunks with one try each, and the try only works in one of the camp biomes.',
        contains: 'Tents and a campsite with chests of two kinds: a common chest with camping gear (copper tools and armour, a bow and arrows, a fishing rod, a spyglass, a bundle and the like) and a secret chest that can hold iron gear, diamonds and explorer maps to other structures.'},
    {slug: 'ruined-portal', name: 'Ruined portal', plural: 'ruined portals', dim: 'overworld', set: id('ruined_portals'), icon: 'map',
        ids: PORTALS.map(id), locate: '#minecraft:ruined_portal',
        variants: [v('ruined_portal', 'Standard'), v('ruined_portal_desert', 'Desert'), v('ruined_portal_jungle', 'Jungle'), v('ruined_portal_swamp', 'Swamp'),
            v('ruined_portal_mountain', 'Mountain'), v('ruined_portal_ocean', 'Ocean'), {key: 'giant', label: 'Giant portal', field: 'template', re: 'giant_portal'}],
        alsoIn: [{dim: 'nether', set: id('ruined_portals'), ids: ids('ruined_portal_nether'), variants: [{key: 'giant', label: 'Giant portal', field: 'template', re: 'giant_portal'}]}],
        description: 'Find the nearest ruined portals in any seed, in the Overworld or the Nether: coordinates, distance and a /tp command, giant portals too.',
        lede: 'The nearest ruined portals to any spot in your world, in the Overworld or the Nether.',
        where: 'Ruined portals are broken Nether portals of obsidian and crying obsidian, with netherrack and magma around them. They appear in both the Overworld and the Nether; some are buried, some sit on the surface, some are high on mountains or under water.',
        biomes: 'Nearly everywhere. The style follows the biome: desert, jungle, swamp, mountain and ocean portals each have their own look, and the standard kind covers the rest. In the Nether they can appear in every biome.',
        rarity: 'Common. The world is split into regions of 40 × 40 chunks with one try each, in both dimensions. Giant portals are a rare, larger kind.',
        contains: 'A chest of mostly gold loot (golden tools, armour, carrots and apples, sometimes an enchanted golden apple), obsidian you can mine, and often enough of the frame to finish a working portal.',
        tip: 'Choose the Nether under "Dimension" to search the Nether\'s ruined portals.'},
    {slug: 'shipwreck', name: 'Shipwreck', plural: 'shipwrecks', dim: 'overworld', set: id('shipwrecks'), icon: 'chest_minecart',
        ids: ids('shipwreck', 'shipwreck_beached'), locate: '#minecraft:shipwreck',
        variants: [v('shipwreck', 'In the ocean'), v('shipwreck_beached', 'On a beach')],
        description: 'Find the nearest shipwrecks in any seed, in the ocean or on a beach: coordinates, distance and a /tp command.',
        lede: 'The nearest shipwrecks to any spot in your world, in the ocean or washed up on a beach.',
        where: 'Shipwrecks lie on the sea floor of the Overworld\'s oceans or on its beaches. They can be whole ships or broken parts, upright, on their side or upside down.',
        biomes: 'Every kind of ocean, and beaches and snowy beaches for beached wrecks.',
        rarity: 'Common. The world is split into regions of 24 × 24 chunks with one try each, and the try works in any ocean or on a beach.',
        contains: 'Up to three chests: a map chest that often holds a buried treasure map, a supply chest with food, leather armour and TNT, and a treasure chest with iron, gold, emeralds and diamonds.'},
    {slug: 'ocean-ruin', name: 'Ocean ruin', plural: 'ocean ruins', dim: 'overworld', set: id('ocean_ruins'), icon: 'chest_minecart',
        ids: ids('ocean_ruin_cold', 'ocean_ruin_warm'), locate: '#minecraft:ocean_ruin',
        variants: [v('ocean_ruin_cold', 'Cold'), v('ocean_ruin_warm', 'Warm')],
        description: 'Find the nearest ocean ruins in any seed, cold or warm: coordinates, distance and a /tp command.',
        lede: 'The nearest ocean ruins to any spot in your world, cold (stone brick) or warm (sandstone).',
        where: 'Ocean ruins are underwater ruins of stone brick or sandstone on the sea floor of the Overworld, often in clusters.',
        biomes: 'Cold ruins in frozen, cold and normal oceans (deep ones too); warm ruins in lukewarm, warm and deep lukewarm oceans.',
        rarity: 'Common. The world is split into regions of 20 × 20 chunks with one try each, and the try works in almost any ocean.',
        contains: 'Drowned, chests that can hold buried treasure maps, and suspicious sand or gravel to brush: warm ruins can give a sniffer egg, cold ones pottery sherds.'},
    {slug: 'buried-treasure', name: 'Buried treasure', plural: 'buried treasures', dim: 'overworld', set: id('buried_treasures'), icon: 'chest_minecart', underground: true,
        ids: ids('buried_treasure'), locate: 'minecraft:buried_treasure',
        description: 'Find the nearest buried treasure in any seed without a map: coordinates, distance and a /tp command. Heart of the sea included.',
        lede: 'The nearest buried treasure chests to any spot in your world, without needing a treasure map.',
        where: 'Buried treasure is a single chest under the sand of the Overworld\'s beaches, always in the middle of its chunk (the coordinates here are that block column).',
        biomes: 'Beaches and snowy beaches.',
        rarity: 'Common along coasts. Every chunk gets a one-in-a-hundred chance of a treasure, and it only appears where the chunk is beach.',
        contains: 'A heart of the sea (for a conduit) every time, with iron, gold, emeralds, diamonds, prismarine crystals, cooked fish, TNT, a potion of water breathing and sometimes a weapon, a leather chestplate or nautilus armour.'},
    {slug: 'mineshaft', name: 'Mineshaft', plural: 'mineshafts', dim: 'overworld', set: id('mineshafts'), icon: 'chest_minecart', underground: true,
        ids: ids('mineshaft', 'mineshaft_mesa'), locate: '#minecraft:mineshaft',
        variants: [v('mineshaft', 'Normal'), v('mineshaft_mesa', 'Badlands')],
        description: 'Find the nearest mineshafts in any seed, normal or badlands: coordinates, distance and a /tp command.',
        lede: 'The nearest abandoned mineshafts to any spot in your world, normal or badlands.',
        where: 'Mineshafts are long, branching tunnels of wooden supports and rails underground in the Overworld. Badlands mineshafts are built of dark oak and can reach the surface.',
        biomes: 'Nearly every Overworld biome, oceans included. The badlands kind is in badlands, eroded badlands and wooded badlands; the deep dark has neither.',
        rarity: 'Very common. Every chunk gets a small chance (4 in 1,000) of a mineshaft, so they are everywhere underground.',
        contains: 'Rails, minecarts with chests, cobwebs and cave spider spawners, and often exposed ores along the tunnels.'},
    // ---- the Nether ----
    {slug: 'nether-fortress', name: 'Nether fortress', plural: 'Nether fortresses', dim: 'nether', set: id('nether_complexes'), icon: 'compass',
        ids: ids('fortress'), locate: 'minecraft:fortress',
        description: 'Find the nearest Nether fortresses in any seed: coordinates, distance and a /tp command. Blaze rods and wither skulls start here.',
        lede: 'The nearest Nether fortresses to any spot in the Nether: blaze spawners, wither skeletons and Nether wart.',
        where: 'Fortresses are great bridges and corridors of Nether brick in the Nether, at many heights, often half buried in netherrack.',
        biomes: 'Every Nether biome: Nether wastes, soul sand valleys, crimson and warped forests and basalt deltas.',
        rarity: 'Common in the Nether. Fortresses share their placement with bastion remnants: the Nether is split into regions of 27 × 27 chunks, each region gets one try, and the game picks a fortress or a bastion, weighted 2 to 3 in the bastion\'s favour. In basalt deltas, where bastions can\'t go, it is always a fortress.',
        contains: 'Blazes and their spawners, wither skeletons (for wither skulls), Nether wart growing on soul sand, and chests with gold, iron, diamonds, saddles and horse armour.',
        tip: 'Nether coordinates are an eighth of the Overworld\'s: divide by 8 to plan a portal near a fortress.'},
    {slug: 'bastion-remnant', name: 'Bastion remnant', plural: 'bastion remnants', dim: 'nether', set: id('nether_complexes'), icon: 'chest_minecart',
        ids: ids('bastion_remnant'), locate: 'minecraft:bastion_remnant',
        description: 'Find the nearest bastion remnants in any seed: coordinates, distance and a /tp command. Piglins, gold and netherite upgrades.',
        lede: 'The nearest bastion remnants to any spot in the Nether, with their coordinates and how far away they are.',
        where: 'Bastions are large blackstone fortresses in the Nether, held by piglins.',
        biomes: 'Nether wastes, soul sand valleys and crimson and warped forests (never basalt deltas).',
        rarity: 'Common in the Nether. Bastions share their placement with fortresses: each region of 27 × 27 chunks gets one try, and the game picks a bastion or a fortress, weighted 3 to 2 in the bastion\'s favour (never in basalt deltas).',
        contains: 'Piglins and piglin brutes, hoglin stables, bridges and housing units, gold blocks, and chests with netherite upgrade templates, ancient debris and more. The treasure kind has the richest chests.'},
    {slug: 'nether-fossil', name: 'Nether fossil', plural: 'Nether fossils', dim: 'nether', set: id('nether_fossils'), icon: 'compass',
        ids: ids('nether_fossil'), locate: 'minecraft:nether_fossil',
        description: 'Find the nearest Nether fossils in soul sand valleys in any seed: coordinates, distance and a /tp command.',
        lede: 'The nearest Nether fossils to any spot in the Nether: bone block skeletons in soul sand valleys.',
        where: 'Nether fossils are skeletons of bone blocks lying in the Nether, at the ground of soul sand valleys.',
        biomes: 'Soul sand valleys only.',
        rarity: 'Very common in soul sand valleys: the Nether is split into small regions of just 2 × 2 chunks, each with one try.',
        contains: 'Bone blocks (nine bone meal each when crafted). Nothing else.',
        tip: 'In the game /locate answers with the first fossil its search meets, which isn\'t always the nearest; the list here is sorted by real distance.'},
    // ---- the End ----
    {slug: 'end-city', name: 'End city', plural: 'End cities', dim: 'end', set: id('end_cities'), icon: 'elytra',
        ids: ids('end_city'), locate: 'minecraft:end_city',
        variants: [{key: 'ship', label: 'With a ship', field: 'ship', re: 'ship'}],
        description: 'Find the nearest End cities in any seed, and which have an End ship with an elytra: coordinates, distance and a /tp command.',
        lede: 'The nearest End cities to any spot in the End, and which of them have a ship.',
        where: 'End cities are towers of purpur on the End\'s outer islands, beyond the gap around the main island. Take an End gateway from the main island to reach them.',
        biomes: 'The End highlands and End midlands: the larger outer islands.',
        rarity: 'Common on the outer islands. The End is split into regions of 20 × 20 chunks with one try each; the try works where the island is big and high enough. Only some cities have a ship.',
        contains: 'Shulkers (shulker shells for shulker boxes), chests with enchanted diamond and iron gear, and sometimes an End ship with an elytra, a dragon head and more chests.'},
    {slug: 'end-ship', name: 'End city with a ship', plural: 'End cities with a ship', dim: 'end', set: id('end_cities'), icon: 'elytra',
        ids: ids('end_city'), locate: 'minecraft:end_city',
        description: 'Find the nearest End ships (End cities with a ship) in any seed: where to get an elytra. Coordinates, distance and a /tp command.',
        lede: 'The nearest End cities that have a ship: where the elytra is.',
        where: 'End ships float beside some End cities on the End\'s outer islands. This page lists only the cities that have one.',
        biomes: 'The End highlands and End midlands, as for every End city.',
        rarity: 'Only some End cities get a ship, so the nearest ship can be several cities away. The game decides it while building the city: this page builds each city the same way to see.',
        contains: 'An elytra in an item frame, a dragon head on the bow, two chests and a brewing stand with potions of healing, guarded by shulkers.',
        tip: '/locate can\'t ask for a ship in the game; it only finds the nearest End city.'},
];
/** The End ship page searches End cities for the ship only. */
export const FIXED_FILTER: Record<string, Variant> = {'end-ship': {key: 'ship', label: 'With a ship', field: 'ship', re: 'ship'}};

export const DIM_NAMES: Record<Dim, string> = {overworld: 'Overworld', nether: 'Nether', end: 'End'};
export const structureUrl = (s: Structure) => `/finder/${s.slug}/`;
