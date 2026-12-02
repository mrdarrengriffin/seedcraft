// src/lib/cracker/lift-worker.ts — the seed cracker's 64-bit end: the exact world generator (demo/vanilla, loaded at run time
// from /demo/, never bundled or changed) checks full seeds against what the visitor saw.
//
//   {init: files}                          the game data (Map of jar path → bytes: worldgen JSON, tags, structure-start templates)
//   {op: 'verify', id, seed, obs, biomes}  → {id, structures: [{ok, got}], biomes: [{ok, got}]}: every structure's start
//                                            (locate.js startAt: placement, biome check, pieces) and every biome (F3's biome:
//                                            BiomeManager's fuzzy zoom, biomes.js biomeAt), with the real generator
//   {op: 'sweep', id, s48, from, to, biomes, columns}
//                                          → {id, progress} now and then, then {id, done, survivors: [upper…]}: the upper 16 bits
//                                            in [from, to) whose climate (only the six climate noises are built: ~1 ms a seed)
//                                            allows every biome seen and every structure's biome check at its chunk centre
type Files = Map<string, Uint8Array>;
// a plain dynamic import that no bundler rewrites (Vite's dev server would add its client, which needs a page, to a worker)
const load = new Function('u', 'return import(u)') as (u: string) => Promise<any>;

let files: Files | null = null, mods: any = null, loader: any = null, version = '26.3', settings: any = null;
const dec = new TextDecoder();

async function setup() {
    if (mods) return;
    const [terrain, biomes, density, ver, structures, locate, tags, nbt, inflate] = await Promise.all([
        load('/demo/vanilla/terrain.js'), load('/demo/vanilla/biomes.js'), load('/demo/vanilla/density.js'), load('/demo/vanilla/version.js'),
        load('/demo/vanilla/structures/index.js'), load('/demo/vanilla/structures/locate.js'), load('/demo/vanilla/structures/tags.js'),
        load('/demo/nbt.js'), load('/demo/inflate.js')]);
    mods = {terrain, biomes, density, ver, structures, locate, tags, nbt, inflate};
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
            reply({id: m.id, structures, biomes});
        } else if (m.op === 'sweep') {
            const s48 = BigInt(m.s48), survivors: number[] = [];
            let last = performance.now();
            for (let up = m.from; up < m.to; up++) {
                if (m.skip?.includes(up)) continue;
                const seed = BigInt.asIntN(64, (BigInt(up) << 48n) | s48), bs = climateSource(seed);
                if (m.biomes.every((b: any) => biomeCouldBe(bs, b)) && m.columns.every((c: any) => columnAllows(bs, c))) survivors.push(up);
                if (performance.now() - last > 250) { last = performance.now(); reply({id: m.id, progress: up + 1 - m.from, survivors: survivors.length}); }
            }
            reply({id: m.id, done: true, count: m.to - m.from, survivors});
        }
    } catch (err) {
        reply({id: m.id, error: String((err as Error)?.message ?? err)});
    }
};
