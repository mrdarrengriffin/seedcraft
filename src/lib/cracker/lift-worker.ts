// src/lib/cracker/lift-worker.ts — the seed cracker's 64-bit end: the exact world generator (demo/vanilla, loaded at run time
// from /demo/, never bundled or changed) checks full seeds against what the visitor saw.
//
//   {init: files}                          the game data (Map of jar path → bytes: worldgen JSON, tags, structure-start templates)
//   {op: 'verify', id, seed, obs, biomes, bedrock, dungeons}
//                                          → {id, structures: [{ok, got}], biomes: [{ok, got}], clues: [ClueScore]}: every
//                                            structure's start (locate.js startAt: placement, biome check, pieces) and every
//                                            biome (F3's biome: BiomeManager's fuzzy zoom, biomes.js biomeAt), with the real
//                                            generator, and the underground clues (upper.ts)
//   {op: 'sweep', id, s48, from, to, biomes, columns, bedrock, dungeons}
//                                          → {id, progress} now and then, then {id, done, survivors: [{up, score}…]}, the best
//                                            first: the upper 16 bits in [from, to) that match the underground clues (a few
//                                            microseconds a seed) and the biomes well enough (SWEEP_KEEP of what they're worth:
//                                            one wrong block or biome doesn't lose the seed), and whose climate (only the six
//                                            climate noises are built: ~1 ms a seed) allows every structure's biome check at its
//                                            chunk centre
import {upperChecker, dungeonOrder, clueFraction, BIOME_BITS, type DungeonOrder} from './upper';

type Files = Map<string, Uint8Array>;
// a plain dynamic import that no bundler rewrites (Vite's dev server would add its client, which needs a page, to a worker)
const load = new Function('u', 'return import(u)') as (u: string) => Promise<any>;

let files: Files | null = null, mods: any = null, loader: any = null, version = '26.3', settings: any = null;
let order: DungeonOrder | null | undefined;
const dec = new TextDecoder();

async function setup() {
    if (mods) return;
    const [terrain, biomes, density, ver, structures, locate, tags, nbt, inflate, random, rand, placement] = await Promise.all([
        load('/demo/vanilla/terrain.js'), load('/demo/vanilla/biomes.js'), load('/demo/vanilla/density.js'), load('/demo/vanilla/version.js'),
        load('/demo/vanilla/structures/index.js'), load('/demo/vanilla/structures/locate.js'), load('/demo/vanilla/structures/tags.js'),
        load('/demo/nbt.js'), load('/demo/inflate.js'),
        load('/demo/vanilla/random.js'), load('/demo/vanilla/features/rand.js'), load('/demo/vanilla/features/placement.js')]);
    mods = {terrain, biomes, density, ver, structures, locate, tags, nbt, inflate,
        E: {Xoroshiro: random.Xoroshiro, DecoRandom: rand.DecoRandom}, sortFeatures: placement.sortFeatures};
    order = undefined;
    const cache = new Map<string, unknown>();
    loader = {
        json(path: string) {
            let v = cache.get(path);
            if (v === undefined) { const b = files!.get('data/' + path); if (!b) throw new Error('not found: data/' + path); v = JSON.parse(dec.decode(b)); cache.set(path, v); }
            return v;
        },
        has: (path: string) => files!.has('data/' + path),
        bytes: (path: string) => files!.get('data/' + path),
    };
    version = ver.detectWorldgenVersion(loader);
    settings = loader.json('minecraft/worldgen/noise_settings/overworld.json');
}

const templates = (id: string) => {
    const [ns, p] = id.includes(':') ? id.split(':') : ['minecraft', id], f = `${ns}/structure/${p}.nbt`;
    return loader.has(f) ? mods.nbt.parseNBT(mods.inflate.gunzipSync(loader.bytes(f))) : null;
};

/** The six climate functions only (MultiNoiseBiomeSource needs nothing else): a biome source in ~1 ms instead of ~10 */
function climateSource(seed: bigint) {
    mods.ver.useWorldgenVersion(version);
    const dc = mods.density.createDensityContext(seed, loader, {legacyRandom: !!settings.legacy_random_source});
    const router: Record<string, {sampler: unknown}> = {};
    for (const k of ['temperature', 'vegetation', 'continents', 'erosion', 'depth', 'ridges']) router[k] = {sampler: dc.getSampler(settings.noise_router[k])};
    return mods.biomes.createBiomeSource({seed, router, minY: settings.noise.min_y, height: settings.noise.height, version});
}

/** Whether F3's biome at a block can be `biome`: BiomeManager.getBiome picks one of the 8 quarts around (x-2, y-2, z-2) */
function biomeCouldBe(bs: any, b: {biome: string; x: number; y: number; z: number}) {
    const qx = (b.x - 2) >> 2, qy = (b.y - 2) >> 2, qz = (b.z - 2) >> 2;
    const qMin = settings.noise.min_y >> 2, qMax = qMin + (settings.noise.height >> 2) - 1;
    // the quart the block is in first: the likeliest pick
    const order = [[(b.x >> 2) - qx, (b.y >> 2) - qy, (b.z >> 2) - qz]];
    for (let i = 0; i < 8; i++) { const d = [i & 1, (i >> 1) & 1, (i >> 2) & 1]; if (d.some((v, k) => v !== order[0][k])) order.push(d); }
    for (const [dx, dy, dz] of order) {
        const y = Math.min(qMax, Math.max(qMin, qy + dy));
        if (bs.getNoiseBiome(qx + dx, y, qz + dz) === b.biome) return true;
    }
    return false;
}

/** Structure.onTopOfChunkCenter's first check (couldExistOnTopOfChunkCenter): some quart of the chunk centre's column, from
 *  below the world to its top, has one of the structure's biomes. Searched outward from sea level. */
function columnAllows(bs: any, c: {x: number; z: number; biomes: string[]}) {
    const lo = (settings.noise.min_y - 1) >> 2, hi = (settings.noise.min_y + settings.noise.height) >> 2, mid = 16;
    const qx = c.x >> 2, qz = c.z >> 2, want = new Set(c.biomes);
    for (let d = 0; d <= Math.max(mid - lo, hi - mid); d++) {
        if (mid + d <= hi && want.has(bs.getNoiseBiome(qx, mid + d, qz))) return true;
        if (d && mid - d >= lo && want.has(bs.getNoiseBiome(qx, mid - d, qz))) return true;
    }
    return false;
}

/** monster_room's place in the decoration order: the same for every seed (the biome source's biome list) */
const dungeonPlace = () => order !== undefined ? order : (order = dungeonOrder(mods.sortFeatures, climateSource(0n).names, p => loader.json(p)));
const checker = (m: any) => upperChecker(mods.E, m.dungeons?.length ? dungeonPlace() : null, m.bedrock ?? [], m.dungeons ?? []);
/** a seed survives the sweep with at least this share of what its clues and biomes are worth */
const SWEEP_KEEP = 0.75;

const reply = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent) => {
    const m = e.data;
    try {
        if (m.init) { files = m.init; mods = null; await setup(); reply({ready: true, version}); return; }
        await setup();
        if (m.op === 'biomeSets') {   // structure set → the biomes its structures can start in (tags resolved)
            const tags = mods.tags.createTags(loader), out: Record<string, string[]> = {};
            for (const set of m.sets as string[]) {
                const json = loader.json(`minecraft/worldgen/structure_set/${set.slice(10)}.json`), all = new Set<string>();
                for (const s of json.structures) for (const b of tags.biomeSet(loader.json(`minecraft/worldgen/structure/${s.structure.slice(10)}.json`).biomes)) all.add(b);
                out[set] = [...all];
            }
            reply({id: m.id, sets: out});
        } else if (m.op === 'verify') {
            const seed = BigInt(m.seed), generator = mods.terrain.createGenerator(seed, loader), bs = mods.biomes.createBiomeSource(generator);
            const sg = mods.structures.createStructureGenerator({seed, loader, generator, biomeSource: bs, templates});
            const L = mods.locate.createLocator(sg);
            const structures = (m.obs as {set: string; cx: number; cz: number; ids: string[]}[]).map(o => {
                const st = L.startAt(o.set, o.cx, o.cz);
                return {ok: !!st && o.ids.includes(st.id), got: st ? st.id : null, x: st?.x, y: st?.y, z: st?.z};
            });
            const biomes = (m.biomes as {biome: string; x: number; y: number; z: number}[]).map(b => {
                const got = bs.biomeAt(b.x, b.y, b.z);
                return {ok: got === b.biome, got};
            });
            reply({id: m.id, structures, biomes, clues: checker(m).score(seed)});
        } else if (m.op === 'sweep') {
            const s48 = BigInt(m.s48), survivors: {up: number; score: number}[] = [], ch = checker(m);
            const nb = m.biomes.length, biomeW = nb * BIOME_BITS;
            let last = performance.now();
            const tick = (up: number) => { if (performance.now() - last > 250) { last = performance.now(); reply({id: m.id, progress: up + 1 - m.from, survivors: survivors.length}); } };
            for (let up = m.from; up < m.to; up++) {
                if (m.skip?.includes(up)) continue;
                const seed = BigInt.asIntN(64, (BigInt(up) << 48n) | s48);
                // the underground clues first (microseconds): too poor a match even if every biome were right → the next seed
                const cl = ch.clues ? clueFraction(ch.score(seed)) : {weight: 0, matched: 0};
                if ((cl.matched + biomeW) / (cl.weight + biomeW || 1) < SWEEP_KEEP) { tick(up); continue; }
                const bs = climateSource(seed);
                if (!m.columns.every((c: any) => columnAllows(bs, c))) { tick(up); continue; }
                const okB = nb ? m.biomes.filter((b: any) => biomeCouldBe(bs, b)).length : 0;
                const score = cl.weight + biomeW ? (cl.matched + okB * BIOME_BITS) / (cl.weight + biomeW) : 1;
                if (score >= SWEEP_KEEP) survivors.push({up, score});
                tick(up);
            }
            survivors.sort((a, b) => b.score - a.score);
            reply({id: m.id, done: true, count: m.to - m.from, survivors: survivors.slice(0, 400)});
        }
    } catch (err) {
        reply({id: m.id, error: String((err as Error)?.message ?? err)});
    }
};
