# Testing the world generator

How `demo/vanilla/` (the JavaScript port of the 26.3 / 26.4 world generator) is checked against the official game, what each
test does, the numbers it gives today, and what was learned matching each stage. The rule: **generator output matches the
server, and these numbers never go down.**

- [Quick start](#quick-start)
- [Reference data (`TOOLS_DIR`)](#reference-data-tools_dir)
- [Making reference worlds and probe dumps](#making-reference-worlds-and-probe-dumps)
- [Test catalogue](#test-catalogue)
- [Baseline](#baseline)
- [Port notes, stage by stage](#port-notes-stage-by-stage)

## Quick start

```sh
# from the repository root; TOOLS_DIR is the folder that holds the reference data (default: this checkout's tools/)
TOOLS_DIR=/path/to/tools node tools/vtest/suite.mjs quick   # ~4 min: one line per test, `ok` or `FAIL`
TOOLS_DIR=/path/to/tools node tools/vtest/suite.mjs         # adds the slow region-file sweeps
```

- Every line compares with the game (probe dumps or region files). Compare the numbers with the [baseline](#baseline).
- `suite.mjs` always exits 0: read the lines, a `FAIL` doesn't fail the command.
- `biome point path` (`biome-point-test.mjs`) runs the Java probe live (it starts the JDK): it is the one "heavy" step of the
  quick suite. `probe/run.sh` and `probe/runs.sh` run from `TOOLS_DIR/vtest/probe/` (its `classes/` and `classpath.txt`)
  with `TOOLS_DIR`'s own `jdk-25*`, else the one in the checkout's `tools/` (so `TOOLS_DIR=tools/mc-26.4` works too).
- For speed work, also run `golden-test.mjs` against a frozen copy of the previous `demo/vanilla/` (bit-identical or it
  doesn't land), and bump `GENERATOR_VERSION` in `demo/exact.js` whenever output changes.

## Reference data (`TOOLS_DIR`)

Nothing here is committed (`.gitignore`): it is Mojang's code and data, or worlds made by Mojang's server. `tools-dir.mjs`
resolves it from `TOOLS_DIR` (default `tools/`). In a git worktree, set `TOOLS_DIR` to the main checkout's `tools/`; **never
junction or symlink it in** (deleting the worktree can follow the link and wipe the data).

| Path under `TOOLS_DIR` | What | Made by |
|---|---|---|
| `vanilla/data/` | The 26.3 client jar's `data/` (worldgen JSON, tags, structure templates, loot tables) | `node tools/extract.mjs '^data/' <TOOLS_DIR>/vanilla` (range-reads Mojang's 26.3 client jar) |
| `server-26.3.jar` | The official dedicated server (you accept Mojang's EULA yourself) | Download from Mojang (`SERVER_JAR=<file>` picks another) |
| `jdk-25*/` | A Java 25 JDK (26.x needs Java 25) | Unzip a JDK 25 build here |
| `inner/server-inner.jar` | The server's own classes (the jar bundled inside `server-26.3.jar`) | Extract it from the server jar's bundle |
| `server-*/libraries/` | The server's libraries (unpacked on its first run) | Any run of `server-26.3.jar` |
| `datagen/gen/reports/` | Data generator reports (`biome_parameters`, `blocks`, item components) | `java -DbundlerMainClass=net.minecraft.data.Main -jar server-26.3.jar --reports` |
| `server-<seed>-<name>/` | Reference worlds (region files) | The `refgen*` scripts below |
| `vtest/ref/` | Probe dumps (rng, noise, density, chunk volumes, starts, block flags) | `probe/run.sh`, `probe/runs.sh`, `FeatProbe` |
| `vtest/probe/classes/`, `classpath.txt` | Compiled probes | `probe/build.sh` |
| `mc-26.4/` | The same layout for 26.4 (`server-26.4.jar`, the release, since 2026-12-08; `server-26.4-pre-2.jar` before; its data, worlds, probe output) | As above, with the 26.4 jars (see [A fresh machine](#a-fresh-machine)) |
| `client-assets/` | The client jar's `assets/minecraft/blockstates/` and `models/block/` (for `render-states-test.mjs`) | `node tools/extract.mjs '^assets/minecraft/(blockstates\|models/block)/' <TOOLS_DIR>/client-assets` |
| `decompiled*/` | Decompiled game code, **for reading only**; never copied into the port | A decompiler of your choice |

`tools-dir.mjs` also reads `SERVER_JAR` (default: the only `server-*.jar`, or `server-26.3.jar` when there are several) and
`PACK_FORMAT` (data-pack format for the stripping packs; by default from the jar's name: 121 for 26.3, 128 for 26.4-pre-2, 129 for
the 26.4 release, as in each jar's `version.json` `data_major`).

### A fresh machine

Everything below was made from scratch on the owner's main PC on 2026-12-08 (64 GB, 16 threads: three servers at a time,
each ~30–60 s; the whole set took under half an hour of Java). Run the scripts from a worktree with
`TOOLS_DIR=<main checkout>/tools` (on Windows a `C:/…` path: `build.sh` writes it into `classpath.txt` for `java.exe`),
take the heavy lock for each batch of Java runs, and give concurrent servers their own `SERVER_PORT`.

1. Already needed: `vanilla/data/` (`tools/extract.mjs`), `server-26.3.jar`, `jdk-25*/`, `inner/server-inner.jar`.
2. `client-assets/`: `node tools/extract.mjs '^assets/minecraft/(blockstates|models/block)/' <TOOLS_DIR>/client-assets`.
3. Datagen: in `<TOOLS_DIR>/datagen`, `java -DbundlerMainClass=net.minecraft.data.Main -jar ../server-26.3.jar --reports --output gen`.
4. Probes: `TOOLS_DIR=… tools/vtest/probe/build.sh` (needs a `server-*/libraries` folder: any server run makes one), then into
   `<TOOLS_DIR>/vtest/ref/`:
   - `run.sh rng|noise <seed>` for 20261130, 1 and −4172144997902289642 (`rng-<seed>.txt`, `noise-<seed>.txt`);
   - `run.sh df 20261130 minecraft:shift_x minecraft:shift_z minecraft:y minecraft:zero`, every `minecraft:overworld/…` density
     function file (26 of them), and `noise_settings:` barrier, fluid_level_floodedness, fluid_level_spread, lava, exclusion,
     surface_level (`df-20261130.txt`: 2627 values);
   - `run.sh chunk` into `chunks/<seed>_<cx>_<cz>.bin`: 20261130 at 0,0 1,−1 −3,5 10,−7 100,200 −500,300 1874999,−1874999
     −1875000,1874998; seed 1 at 0,0 7,−3 −40,25 1874999,0 −1875000,−1875000; −4172144997902289642 at 0,0 −5,−5 3,3
     1874990,1874990 −1874990,100 (`chunk-test` reads every file of its seed; the far ones take the noise wrap path);
   - `java -cp "classes;$(cat classpath.txt)" FeatProbe order|blocks|classes` → `feature-order.txt`, `block-flags.txt`, `block-classes.txt`;
   - `runs.sh starts` 20261130 −32..31 and −128..127 (`structure-test`, `finder-test`), seeds 1 and −4172144997902289642 −96..95,
     `runs.sh rings 20261130 > rings-20261130.txt`, `DIM=nether runs.sh starts 20261130 -64 -64 63 63` and `DIM=end … -64 -64 127 63`
     (`dims-starts-<dim>-20261130.txt`); the tests also make these themselves when they are missing;
   - `runs.sh beard 20261130 <cx> <cz> <TOOLS_DIR>/vtest/ref/beard/<cx>_<cz>.bin …` for 10,2 11,3 −17,1 −18,2 28,−20 27,−21
     −108,−71 −107,−70 −21,4 33,−20 (villages, trial chambers, ancient city, stronghold, outpost).
5. Suite worlds: `cd <TOOLS_DIR> && node <checkout>/tools/refgen.mjs 20261130 -8 -8 7 7` (the unstripped `server-20261130`);
   `refgen-stripped.mjs 20261130 -8 -8 7 7` (`stripped`), the same with `features,structures` (`no-features-structures`) and
   `carvers` (`no-carvers`); `refgen-stripped.mjs -4172144997902289642 -8 -8 7 7 features,structures`;
   `refgen-areas.mjs 20261130 areas-no-features-structures features,structures <the rectangles of areas.txt>`;
   `refgen-features.mjs 20261130 nostruct structures -8,-8,7,7`.
6. Other worlds (the rectangles used on this PC):
   - `refgen-areas.mjs 20261130 struct features` 6,-4,16,7 -27,-1,-16,8 -2,-71,8,-63 -24,-3,-14,6 8,-21,17,-12 30,-23,35,-18 -27,-12,-24,-9 9,-32,12,-29 23,5,27,8 12,38,16,41 19,30,21,32 -39,0,-37,2 -21,-6,-14,6 13,-11,23,-2 20,-28,35,-13 7,7,9,9 -18,14,-16,17 -33,-21,-30,-19 39,-25,42,-20
     (villages, trial chambers, outpost, camps, shipwrecks, ocean ruins, mineshafts, ancient city, ruined portals, trail ruins);
   - `refgen-areas.mjs 20261130 struct2 features` -26,34,-21,39 -20,78,-15,83 -180,-57,-177,-54 -178,-79,-175,-76 -84,2,-82,4 101,48,103,50 80,86,82,88 3,23,5,25 9,23,11,25 -113,-73,-103,-65 -289,-147,-283,-140 -391,92,-384,98 81,181,83,183
     (monuments, desert pyramids, jungle temple, swamp huts, buried treasure, stronghold, mansions, igloo);
   - `refgen-dims.mjs 20261130 dims-nfs features,structures` and `dims-stripped carvers,features,structures` over `dim-diff.mjs`'s
     `DIM_RECTS`; `dims-feat structures` and `dims-struct none` over `dim-feature-diff.mjs`'s `FEAT_RECTS`; `dims-sf features` over
     the_nether: 2,-9,15,3 12,0,27,11 -8,10,-3,17 -14,-24,-9,-20 1,-5,3,-3 3,-5,5,-3 1,-7,3,-5 7,7,9,10 -18,14,-16,16 and the_end: 63,-22,66,-19 -60,-60,-49,-54 122,18,133,26
     (fortresses, bastions, nether fossils, nether ruined portals, end cities);
   - sweeps: `refgen-features.mjs <seed> sweep-terrain features,structures` and `… sweep none` with every rectangle of
     `sweep-areas-<seed>.txt` on one command line (`$(tr '\n' ' ' < sweep-areas-<seed>.txt)`);
   - `/locate`: `locate-ref.mjs <seed> <TOOLS_DIR>/vtest/ref/locate-<seed>.txt` for the three seeds, and `DIM=nether|end` for 20261130
     (`locate-20261130-<dim>.txt`). Its `server-locate-<seed>` worlds also give `seedfinder/spawn-test.mjs` and `vtest/spawn-test.mjs`
     their level.dat spawns;
   - loot: `node tools/loot/areas.mjs 20261130` (its last line is the JSON), then `loot/ref.mjs 20261130 <areas.json>`.
7. 26.4 (`mc-26.4/`): the server and client jars from Mojang's version manifest
   (`https://piston-meta.mojang.com/mc/game/version_manifest_v2.json`, entry `26.4`; check the sha1s); `server-26.4.jar`;
   `inner/server-inner.jar` = `META-INF/versions/26.4/server-26.4.jar` from it; `vanilla/data/` = the client jar's `data/`
   (`jar xf client.jar data`); datagen as step 3 with `../server-26.4.jar`; with `TOOLS_DIR=<tools>/mc-26.4`:
   `cd mc-26.4 && SERVER_JAR=server-26.4.jar node <checkout>/tools/refgen.mjs 20261130 -8 -8 7 7`, `refgen-stripped.mjs` (`stripped`,
   `features,structures`), `refgen-features.mjs 20261130 nostruct structures -8,-8,7,7` and `… icecaves structures -12,-228,3,-213`;
   `FeatProbe` compiled on its own (`javac … FeatProbe.java` against `mc-26.4/inner` and its libraries) into `mc-26.4/vtest/probe/`,
   its output in `mc-26.4/vtest/ref/`.

## Making reference worlds and probe dumps

All of these start the Java server or JVM: **heavy**. Run one at a time on a low-memory machine, and stop it when done.

### Reference worlds (official server)

Each script writes `server.properties` (offline, peaceful, `eula=true` for local reference generation; `SERVER_PORT=<port>` sets
the port, so several servers can run at once), force-loads the
chunk rectangles, waits until they are saved at status `full`, then stops the server. Output:
`<TOOLS_DIR>/server-<seed>-<name>/world/dimensions/minecraft/<dim>/region/`.

| Script | Use it for |
|---|---|
| `node tools/vtest/refgen-stripped.mjs <seed> <cx0> <cz0> <cx1> <cz1> [strip]` | One rectangle with carvers / features / structures stripped by a data pack (`server-<seed>-stripped` or `-no-<list>`): noise fill + material rules only. |
| `node tools/vtest/refgen-areas.mjs <seed> <name> <strip\|none> <cx0,cz0,cx1,cz1>…` | Several rectangles at once (`areas.txt` is the biome-diverse set). |
| `node tools/vtest/refgen-features.mjs <seed> <name> <strip\|none> <rects…>` | As `refgen-areas`, with ticking frozen (`tick freeze`, random tick speed 0) so saved chunks show generation, not growth or flow. The one to use for feature tests. `EXTRA_PACK=<dir>` adds a data pack (experiments). |
| `node tools/vtest/refgen-seq.mjs <seed> <name> <strip> <delayMs> <rects…>` | One forceload per chunk, in sequence (decoration order is still not fully deterministic, see Features). |
| `node tools/vtest/refgen-dims.mjs <seed> <name> <strip> <dim:cx0,cz0,cx1,cz1>…` | Any dimension: `overworld:…`, `the_nether:…`, `the_end:…`. |
| `node tools/refgen.mjs <seed> <cx0> <cz0> <cx1> <cz1>` | The original full-world script. Run it **from inside the tools folder** (it looks for `server-26.3.jar` and `jdk-25*` in the current directory and writes `server-<seed>/`); it ignores `TOOLS_DIR`. |
| `node tools/locate-ref.mjs <seed> <out.txt> [queries.txt]` | The server's `/locate` answers (for `locate-test`, `finder-api-test`, `strongholds-test`). Reads its folder from `TOOLS` (not `TOOLS_DIR`); `DIM=nether\|end`. |
| `node tools/loot/ref.mjs <seed> <areas.json>` | A loot reference world (`server-loot-<seed>/loot-ref.json`); `tools/loot/areas.mjs <seed>` picks the areas. |

Typical names the tests expect, for seed 20261130: `stripped`, `no-carvers`, `no-features-structures`,
`areas-no-features-structures`, `nostruct` (features on, structures off), `struct`, `struct2`, `dims-nfs` (`dim-diff.mjs`'s
default), `dims-feat`, `dims-sf`, `dims-stripped`, `dims-struct`, and the unstripped `server-20261130` (rectangles: [A fresh
machine](#a-fresh-machine)). Example:

```sh
TOOLS_DIR=/path/to/tools node tools/vtest/refgen-features.mjs 20261130 nostruct structures -8,-8,7,7
```

### Probes (the game's own classes, no server)

`probe/Probe.java` (rng, noise, density functions, chunk fill, point biomes), `probe/StructProbe.java` (structure starts,
heights, rings, beardifier; loads registries with tags the way `WorldLoader` does) and `probe/FeatProbe.java` (block flags,
block classes, feature order) bootstrap the game with `VanillaRegistries.createWorldLookup()`. `probe/TreeProbe.java` (tree
features on a synthetic world, for `tree-probe-test.mjs`) loads registries and tags like StructProbe: without bound block
tags, `logs`, `leaves` and `replaceable_by_trees` are empty and trees fail on anything but air.

```sh
tools/vtest/probe/build.sh                                        # javac against inner/server-inner.jar + the server's libraries
tools/vtest/probe/run.sh rng|noise <seed> > <TOOLS_DIR>/vtest/ref/<mode>-<seed>.txt
tools/vtest/probe/run.sh df <seed> <density fn ids…|noise_settings:<aquifer part>> > <TOOLS_DIR>/vtest/ref/df-<seed>.txt
tools/vtest/probe/run.sh chunk <seed> <cx> <cz> <ABSOLUTE out.bin> …     # final_density float32 + fill codes, Beardifier.EMPTY
tools/vtest/probe/runs.sh starts <seed> x0 z0 x1 z1                       # StructProbe; DIM=nether|end for other dimensions
```

`Probe` and `StructProbe` don't compile against 26.4 (`RandomState.create`, `NoiseChunk`, `getBaseHeight` changed); `FeatProbe`
does.

### Generated tables in `demo/`

| Command | Writes | From |
|---|---|---|
| `node tools/vtest/gen-biome-params.mjs` | `demo/vanilla/biome-parameters.js` | `datagen` report `biome_parameters/minecraft/overworld.json` (+ `mc-26.4` patches) |
| `node tools/vtest/gen-block-defaults.mjs` | `demo/vanilla/block-defaults.js` | `datagen` blocks report |
| `node tools/vtest/gen-block-info.mjs` | `demo/vanilla/features/block-info.js` | `ref/block-flags.txt`, `ref/block-classes.txt` (`FeatProbe blocks`/`classes`) |
| `node tools/loot/items.mjs <reports dir>` | `demo/loot-items.js` | `datagen` item component reports |
| `node tools/vtest/wasm/build.mjs` | `PERLIN_WASM` in `demo/vanilla/noise.js` | `tools/vtest/wasm/perlin.wat` (needs the `wabt` npm package) |

These hold numbers and names only, never Mojang's files.

## Test catalogue

Run from `tools/vtest/` (as `suite.mjs` does; `@areas.txt` arguments are read from the current folder). `[seed]` defaults to
20261130; each script's header comment lists its arguments.

| Area | Script | Compares with |
|---|---|---|
| **Suite** | `suite.mjs [quick]` | Runs the tests marked ✓ below |
| Random | `rng-test.mjs` ✓ | Probe `rng` dump |
| Noise | `noise-test.mjs` ✓ | Probe `noise` dump (layers, `get`, `addToVolume`) |
| Density functions | `df-test.mjs` ✓ | Probe `df` dump (point + volume) |
| Chunk fill | `chunk-test.mjs [seed]` ✓ | Probe `chunk` dumps (final density, fill codes) |
| Biomes | `biome-point-test.mjs [seed]` ✓ (runs Java), `biome-test.mjs [seed] [world]` ✓ | Probe `biomepoint`; region files |
| Terrain | `terrain-diff.mjs [seed]` ✓ (full suite) | Stripped / no-carvers / full worlds |
| Surface, carvers | `surface-diff.mjs [seed] [world] [carvers\|surface] [rects\|@areas.txt]` ✓ | Region files, every block state |
| Features | `feature-diff.mjs [seed] [world\|full] [rects\|@areas.txt] [--structures] [--explain] [--mode=isolated]` ✓ | Tick-frozen worlds |
| Feature order / types | `feature-order-test.mjs`, `feature-types-test.mjs` ✓ | `FeatProbe order`; the data's feature types |
| Tree features | `tree-probe-test.mjs [seeds] [densities] [features…]` (runs Java) | `TreeProbe`: the game's tree code on a synthetic world |
| Decoration order | `deco-order.mjs`, `lent-test.mjs` | Infers server order; lent records vs shared mode |
| Structures | `structure-test.mjs`, `beard-test.mjs`, `structure-blocks-test.mjs` | StructProbe starts / beardifier; `struct` worlds |
| Nether / End | `dim-diff.mjs`, `dim-feature-diff.mjs`, `dim-structure-test.mjs`, `dim-structure-blocks-test.mjs` | `dims-*` worlds, StructProbe with `DIM=` |
| Finder, locate | `finder-test.mjs`, `finds-test.mjs [seed] [world] [rect] [--also=…]`, `locate-test.mjs`, `finder-api-test.mjs` | Probe starts; region files (dungeon spawners and their mobs; see "Finds and decoration order"); `locate-ref.mjs` answers |
| Search my seed | `my-seed-server-test.mjs [--refresh]` (runs the server the first time), `my-seed-estimate.mjs` | Chains of steps on two seeds (an older version: `TOOLS_DIR=<its folder> VERSION=<version>`; 1.21.1 and 1.20.4 on 2026-12-14: 276 of 312 agree, 36 /locate search order, 0 differ, as 26.3), each step's `/locate structure` / `/locate biome` from its start asked of the server (in all three dimensions) and kept in `vtest/ref/my-seed-server-<seed>.json`; the estimate beside real searches; `my-seed-finds-test.mjs [seed] [world] [rect]`: the slower steps' finds job (`demo/finds-job.js`) against a full world's region files. Lava lakes, 2026-12-15: 14 of 14 lakes (12 in `server-20261130` −10..9, 2 in `-det1`) have exactly the server's number of lava blocks in their box, and all 17 feature-placed lava groups there are reported (no surface lake turned up). Ores, 2026-12-15, `server-20261130` −10..9, every block's position: diamond 99.70% (9,829 of 9,845 reported and 9,843 in the server's world at the same block; the rest are veins crossing chunk borders), emerald 99.63%, gold 99.97%, lapis 99.94%; ancient debris (`dims-struct --dim=nether`, 2,-9,15,3 and 12,0,27,11) 200 of 200. 26.4 (`TOOLS_DIR=mc-26.4`, its `server-20261130`): diamond 99.34%, gold 99.22%, lapis 99.99%, emerald 99.83% since 2026-12-17 (#78; 94.42% before: a biome test above the world read the wrong biome, see "Game versions: 26.4"; the one left, −158,31,13, is under a dripstone cluster a neighbouring chunk's decoration puts there, `feature-diff.mjs --explain`); lakes 12 of 12. `my-seed-loot-test.mjs [seed]`: the chest loot step (`lootCount` on the loot tool's scan) against `server-loot-<seed>/loot-ref.json`, container by container, for every item any container table can give (`demo/loot-catalog.js`), enchanted or not and with each enchantment it can have (an order-dependent container against the outcome the server took); and the catalog must allow every item the server put in each container (its "never" answers rest on that). 2026-12-15, seed 20261130: 622 item questions (254 items), 202 server containers, 783 container–item pairs agree, 0 differ, 0 server items the catalog rules out; 2 dungeon chests the loot tool missed (as `tools/loot/verify.mjs` listed), 4 jungle temple containers a block lower, 1 chest minecart that rolled. The first two were decoration order (#78; "Finds and decoration order"): the dungeon at 473,41,−386 (chunk 29,−25) gets its wall openings only from a mineshaft corridor chunk 29,−24 places, so it's there only if 29,−24 is decorated first; the jungle temple at −1328,48 (chunk −83,3) takes its height from the ground under it when its chunk decorates, and a mega jungle tree from chunk −83,2 has its 2 × 2 trunk in that ground (−1325..−1324, 47..48) only when −83,2's own jungle trees aren't changed by a chain of earlier neighbours: 108 with the trunk (the server's world has it), 107 without. Since 2026-12-17 (#78) the scan's third order (a neighbour decorated first, alone: "Loot scan: three decoration orders") finds both: 202 containers, 0 not reported, 1 a block off (the minecart), 10 order-dependent (the server took one of the outcomes shown each time), 795 pairs agree, 0 differ. 26.4 (`TOOLS_DIR=mc-26.4`, its `server-loot-20261130` from the same areas): 199 containers (that 26.4 server didn't make the 473,41,−386 dungeon), 0 not reported, 5 → 1 a block off, 771 pairs agree, 0 differ |
| Spawn, strongholds | `spawn-test.mjs [--full]`, `strongholds-test.mjs`, `triangulate-test.mjs` | `level.dat` spawns; `/locate` answers; synthetic throws |
| Superflat | `FLAT=1\|<preset> flat-test.mjs [seed] [world] [rects]`, `flat-starts.mjs`, `FLAT=1 locate-test.mjs` | `LEVEL_TYPE=flat` worlds (`FLAT_PRESET=` for a preset): every block, stored biomes, saved structure starts; `/locate` answers |
| Slime chunks | `slime-test.mjs` | `slime-vectors.json` (the game's own answers) |
| Terrain heights | `terrain-height-test.mjs [seed] [world] [step]` | The Seed finder's height steps (`demo/my-seed-ops.js`: the noise column's top solid block and water) against a `stripped` world's columns |
| Regression | `golden-test.mjs <old vanilla dir>` | A frozen copy of the earlier generator, bit for bit |
| Sweeps | `find-areas.mjs`, `sweep.mjs`, `user-loc.mjs`, `bone-scan.mjs`, `snowy-scan.mjs` | Far-coordinate reference worlds; spot checks |
| Speed | `bench.mjs`, `stage-bench.mjs`, `feature-bench.mjs`, `pipeline-bench.mjs`, `pipeline-threads.mjs` (`CHECK=2`), `ab-bench.mjs` | Timings (`ab-bench` interleaves an old copy) |
| Renderer states | `render-states-test.mjs [world] [rects]` | Region files: every block's state, as the workers map it onto the renderer's registry (renderKey props kept) |
| Browser | `browser/*.mjs` (`load-timing`, `entry-shots`, `entry-trace`, `demo-bench`, `fps`, `wprof`, `cdp-run`, `probe`, `run-bench`), `ui-audit.mjs` | Headless Chrome (heavy: one at a time) |

Other checks outside `vtest/`: `tools/seedfinder/*-test.mjs` (seed finder shortcuts vs the full engine; `spawn-test` vs server
spawns), `tools/loot/verify.mjs` (loot vs a server world), `tools/calc-test.mjs`, `tools/cracker-test.mjs`,
`tools/schematic-test.mjs`.

## Baseline

`suite.mjs quick` on 2026-12-02 (commit bcaebf0), 26.3 data:

| Test | Result |
|---|---|
| rng | 51/51 exact |
| noise | layers 62/62, layer 314/314, get 496/496, vol 1860/1860 exact |
| density fns | 2627/2627 exact |
| feature types | lists agree (55); no unknown data types |
| chunk fill (seeds 20261130, 1, −4172144997902289642) | density and blocks exact: 786,432 / 491,520 / 491,520 |
| biome point path | 16,336/16,336 vs probe (last run with a JDK; see Quick start) |
| biomes stored | 393,216/393,216 quarts (100%) |
| blocks 256 chunks, carvers | 25,165,736/25,165,824 (99.99965%) |
| blocks seed −417…, carvers | 7,962,624/7,962,624 (100%) |
| features 196 chunks (`nostruct`) | 99.73625% of blocks; feature blocks reproduced 97.573% |
| features + structures (`full`, −4..3) | 99.63833% of blocks |

Determinism (2026-12-08, seed 20261130, the 17 `areas.txt` rectangles plus a jungle at −137,135..−132,140, 300 chunks,
features + structures): the server made the same area three times (`refgen-features.mjs … det1|det2|det3 none …`), and
`parallel-diff.mjs 20261130 det1 --also=det2,det3 --structures` compared the port with them, 12 rectangles at a time
(14 s). 0.134% of blocks differ between the server's own runs (decoration order): set aside. On the blocks every run
agrees on, the port matches 99.97167% (9,900 differ); `--explain` puts most of those down to decoration order the three
runs happened to share (a single neighbour's decoration on its own writes that block). What's left, about 2,750 blocks,
is the port's: icebergs (packed / blue ice, ~1,270, 19,90..26,97), dripstone caves (~880, 21,−22..24,−19), the deep
dark's sculk (~370, −86,6..−83,9), jungle trees, vines and cocoa (~195; decoration-order cascades, not the tree code: see
"Jungles" under Features), and a few ores and plants (~30).

World types (2026-12-08, seed 20261130, chunks −4..3; reference worlds `server-20261130-<type>-terrain` /
`-full` from `LEVEL_TYPE=<type> refgen-features.mjs … features,structures | none`; the port reads the type's noise settings
as the overworld's through `DATA_OVERLAY=<dir>` holding `data/minecraft/worldgen/noise_settings/overworld.json` = a copy of
`<type>.json`, which is what the Explorer's `packLoader` does):

| World type | Terrain + carvers (`surface-diff.mjs … carvers`) | Full, features + structures (`feature-diff.mjs … --structures`) | Control: normal settings vs the type's terrain |
|---|---|---|---|
| Amplified | 99.99995% (3 blocks differ) | 99.81926%; feature blocks 98.651% | 85.32% |
| Large Biomes | 100% | 99.98892%; feature blocks 99.873% | 82.87% |
| Single Biome, plains (`level-type=single_biome_surface`) | 100% | 99.98512%; feature blocks 99.796% | full world: 98.96% |
| Single Biome, desert (a data pack's `dimension/overworld.json` with a fixed desert biome) | 100% (control 95.91%) | 99.98043%; feature blocks 99.738% | |

Single Biome: the port runs with `FIXED_BIOME=<biome>` (loader.mjs). The one thing it needed beyond the fixed biome source:
FeatureSorter works over the biome source's *possible* biomes, so a single-biome world orders (and seeds) only its own biome's
features (features/index.js). Without that, the full world matched 99.40% / 99.52%. The normal world, rechecked after the
change against a fresh `server-20261130-normal-full` (−4..3, features + structures): 99.72979%.

Superflat (2026-12-09, `demo/vanilla/flat.js`; the port runs with `FLAT=1` or `FLAT=<flat_level_generator_preset>`, loader.mjs).
Reference worlds `server-20261130-flat-<name>` from `LEVEL_TYPE=flat [FLAT_PRESET=<preset>] refgen-features.mjs … none <rects>`
(without `FLAT_PRESET` the server's generator-settings are empty and it uses the world type's own settings, with strongholds and
villages); compared by `flat-test.mjs` with structures and decoration as the Explorer makes them:

| Settings | Chunks | Blocks | Structure starts in the chunks |
|---|---|---|---|
| World type's own (`flat-full`: 4,−4..16,8 around a village and −23,−112..−15,−104 around a stronghold) | 250 | 99.99992% (19 differ: fence and iron-bar connections across chunk borders) | 2 of 2 |
| `overworld` preset (features and lakes on; `flat-overworld`, 2,−4..14,12) | 221 | 99.99960% (86: grass and flowers) | 2 of 2 (village, ruined portal) |
| `snowy_kingdom` (a snow layer; `flat-snowy_kingdom`, 2,−4..14,12) | 221 | 100% | 2 of 2 (snowy village, igloo) |

Pasted Superflat strings (2026-12-10, #48; `demo/flat-string.js`, the Explorer's String box). Each string as pasted into a
new Superflat world (the world type's own structures, no features): reference worlds from
`LEVEL_TYPE=flat FLAT_STRING='<string>' refgen-features.mjs 20261130 flat-str-<name> none <rects>`, compared by
`FLAT_STRING='<string>' flat-test.mjs 20261130 flat-str-<name> <rects>` (the port reads the string as the Explorer does,
through its `#layers=…&biome=…` link):

| String | Chunks | Blocks | Structure starts |
|---|---|---|---|
| Desert preset's own: `minecraft:bedrock,3*minecraft:stone,52*minecraft:sandstone,8*minecraft:sand;minecraft:desert` (4,−4..16,8) | 169 | 100% | 1 of 1 (desert village) |
| `minecraft:bedrock,2*minecraft:stone,minecraft:water,minecraft:air,minecraft:oak_leaves,3*minecraft:sand;minecraft:savanna` (4,−4..16,8) | 169 | 100% | 1 of 1 (savanna village) |
| 388 layers, taller than the world: `minecraft:bedrock,380*minecraft:stone,6*minecraft:dirt,minecraft:grass_block;minecraft:plains` (4,−4..16,8 and −23,−112..−15,−104) | 250 | 99.99999% (3 fence connections across chunk borders) | 2 of 2 (village, stronghold) |

The tall one needed a fix: `FlatLevelSource.getBaseHeight` starts at layer index min(layers − 1, the level's top Y), taking
Y 319 as an index, so over 320 layers the game's structures stand on the layer at Y 255 (before the fix: 99.97886%, the
village 64 blocks too high).

The reading itself is checked against the game's own parser: `flat-string-test.mjs` runs `PresetFlatWorldScreen.fromString`
(26.4 client jar, `probe/FlatStringProbe.java`) on the 9 presets' strings, 54 hand-written edge cases and 3,000 random
strings: the same reading for 3,064 of 3,064 (1,459 of them strings the game ignores for its default world), the string
written back the same as the game's box for all 1,605 it reads, the link round trip 1,299 of 1,299, and the six superflat
reference worlds' saves (`save.js` → string → link → world → string) 6 of 6.

`/locate` from six points (`LEVEL_TYPE=flat locate-ref.mjs`, then `FLAT=1 locate-test.mjs`): 18 of 18 (villages and strongholds).
What it took beyond laying the layers: the flat generator's own frame (min Y 0, sea level −63: strongholds and mineshafts move
below that, `ChunkGenerator.getMinY` — 0 here, −64 in a noise world); strongholds' rings from seed 0 with FixedBiomeSource's
biome search (a random spot in the 225-block square); only the `structure_overrides` sets that fit the biome; the biome's
decoration list as `FlatLevelGeneratorSettings.adjustGenerationSettings` makes it (lakes, features minus structure steps, a
fill-layer feature for each layer that doesn't block motion). Snowy kingdom's snow layer: structures see it in the column
(village houses stand on it) but it isn't in the chunk's terrain (paths lie under it), it's laid at decoration where it's air.

Not in the suite (it needs `client-assets/`): `render-states-test.mjs` on 2026-12-07, every block drawn in its own state:
`struct` world 100,073,472/100,073,472 (100%, 729 distinct states), `full` world 39,321,600/39,321,600 (100%, 403 states). Before
the renderer registered every render-relevant state (commit c1188a0) it was 99.99288% / 99.97411%: east_west rails drawn
north_south, stairs facing north, logs upright, lit copper bulbs unlit.

The full suite adds terrain vs stripped worlds (99.99995%), the biome-diverse areas with carvers (99.99969%) and stripped
surface. Per-stage numbers, other seeds, the Nether, the End and 26.4 are in the sections below.

**This PC (the owner's main machine), 2026-12-08, commit ded5504**, every reference rebuilt from scratch ([A fresh
machine](#a-fresh-machine)); `suite.mjs` quick and full, every line `ok`:

| Test | This PC | vs the table above |
|---|---|---|
| rng, noise, density fns, feature types, chunk fill (3 seeds) | identical to the table above | same |
| biome point path | 16,336/16,336 | same |
| biomes stored | 393,216/393,216 | same |
| blocks 256 chunks, carvers | 25,165,736/25,165,824 (99.99965%, 88 differ) | same |
| blocks seed −417…, carvers | 7,962,624/7,962,624 (100%) | same |
| features 196 chunks (`nostruct`) | 99.81256%; feature blocks 98.252% | higher |
| features + structures (`full`, −4..3) | 99.64989% | higher |
| terrain vs stripped (full suite) | stripped 99.9999% (13 differ); carvers only 99.3486%; no carvers 99.7003% / fair 99.9544%; full 99.0496% / fair 99.3079% | stripped same |
| blocks areas carvers (full suite) | 99.99962% (120 differ) | lower: see below |
| blocks stripped surface (full suite) | 25,165,811/25,165,824 (99.99995%) | same |

2026-12-17 (#78, the 26.4 biome fix above the world): `suite.mjs quick` gives every number in this table again (features
99.81256% / 98.252%, features + structures 99.64989%), and `my-seed vs server` 276 of 312 agree, 36 /locate search order, 0
differ. Its `biome point path` line failed inside the suite once (the probe didn't start), and run on its own gave 16,336/16,336.
26.4's numbers for the same change are under "Game versions: 26.4".

The areas world (`refgen-areas.mjs`) isn't tick-frozen, so how much water and lava flows before the save varies run to run:
all 120 blocks are flowing water/lava (level ≠ 0) and one random-tick grass → dirt, the categories listed under "Biomes, material
rules, carvers". A second run of the same command (`server-20261130-areas-nfs-rerun`, kept beside it) gives 99.99984% (50
differ, the same kinds). Not a generator change.

Outside the suite, on the same data: beardifier 983,040/983,040; structure starts 529/529 (−128..127), 31 starts / 2,959 pieces
(−32..31), seeds 1 and −417… 323/323 (29,247 pieces) and 353/353 (28,987); strongholds 128/128 rings; `/locate` 99/99 for each
of the three seeds, Nether 30/30, End 15/15; finder worker 69/69; strongholds-test 0 wrong; spawn (seed finder and level.dat)
all match; feature order 171/171; Nether / End: terrain 100% (`dims-nfs`, `dims-stripped`), features 99.90296% / 97.857%
(Nether, 332 chunks) and 100% (End, 401), with structures 99.88316% (Nether) and 100% (End); Nether starts 290/290 (2,653
pieces), End 4/4 in the default range; structure blocks Nether 100% (316,558), End cities 100% (71,352); `struct` world (1,982
chunks) 99.7013% inside structure boxes, `struct2` (1,075 chunks) 99.9349%; render states 100% (`struct`, `full`); sweeps:
terrain 99.9993–100% in all 26 areas; loot 294/300 slot for slot (the abandoned-camp and stronghold-library cases of the
backlog, and two dungeons the scan doesn't report). Since #88 (copper chests in templates take their loot seed): 296/300,
and a second loot world of 16 abandoned camps (`SETS=abandoned_camp node tools/loot/areas.mjs 1 16`, then `loot/ref.mjs 1`;
`server-loot-1`) 143/143.

**Loot scan: three decoration orders** (2026-12-17, #78). The scan decorates each chunk on its block's shared world after its
neighbours in the list, and alone before any of them; a container the two disagree on is marked (`order`). Neither tries a
neighbour decorated first on its own when that neighbour comes later in the list or sits in another block, or when its own
decoration was changed by chunks before it. So the scan records where each chunk's alone decoration opens or closes blocks
(solid or not, air or not), and where each container could be changed (its reach): a code-built piece's box within the chunk
that places it (a piece fitted to the ground, a jungle temple or desert pyramid: every height), the blocks round the container,
a dungeon's room, and every dungeon try a neighbour could complete (walls with no opening: a wall block opened at both heights;
more than five openings: one closed; up to 24 open floor or ceiling blocks: all of them written). Where a neighbour's writes
meet a chunk's reach, the pair is decorated again, the neighbour alone and then the chunk (on the alone world itself when it's
the first chunk that neighbour meets). A neighbour not decorated in the block (in another block, or a chunk without loot when
dungeons aren't asked for) is decorated alone only where one of its code-built pieces (mineshaft, stronghold, fortress…) meets a
reach, or next to a piece fitted to the ground, and then its writes decide. Template, data-marker and suspicious-block
containers take their place and seed from the piece alone, so they have no reach. What the third order changes is marked as
before: `shared` (only there after that neighbour), `alone` (gone after it), `seed` (another seed: `alt`). `verify.mjs
--two-orders` leaves it out, to compare.

| | before (two orders) | after (three) |
|---|---|---|
| `loot/verify.mjs 20261130` (26.3) | 296/300 slot for slot, 298 found, order-independent 290/290 | **298/300**, **300** found, 290/290 (the 2 left: stronghold libraries, the other order matches) |
| same, 26.4 (`TOOLS_DIR=mc-26.4`; its `server-loot-20261130` new, from 26.3's `areas.json`) | 295/297, 297 found, 290/290 | 295/297, 297 found, 290/290 |
| `loot/verify.mjs 1` (16 camps) | 143/143 | 143/143 |
| `my-seed-loot-test.mjs 20261130` (26.3; 202 containers) | 2 not reported, 5 a block off, 783 pairs agree, 0 differ | **0** not reported, **1** a block off (the minecart that rolled), 795 agree, 0 differ |
| same, 26.4 (199 containers) | 0 not reported, 5 a block off, 771 agree, 0 differ | 0, **1** (the minecart), 771 agree, 0 differ |
| `loot/pool-test.mjs` (473,−380 ±160 with dungeons, 1/2/3/6 workers; 4000,4000 ±512, 1/6) | | identical answers |

The two known cases: the dungeon at 473,41,−386 (chunk 29,−25; its corridor neighbour 29,−24 is in the next block) is now
reported, marked `shared`, with the server's seeds; the 26.4 server didn't make it, and the 26.3 one did. The jungle temple at
−1328,48 is reported at both heights in every area tried (the reference rectangle, the one 16 blocks wider that missed it
before, and the page's 256 × 256 and 512 × 512 around it, dungeons off): 104/105 marked `alone`, 105/106 (the server's) `shared`.

Cost, as work (`work()` on the scan: no-features chunks built and decorations, priced at their unit times measured in the same
process, about 17 and 10.5 ms; wall and CPU time on this PC varied by up to 40% between identical runs while other work ran): 2000,−1500
±256 (223 chunks) +4.4% (16 pairs, 14 neighbours in other blocks decorated for nothing), −3000,2500 ±256 +1.5%, −1322,55 ±256 (121 chunks, the jungle temple) +7.0%, 0,0 ±512 (796
chunks) +3.4% (65 pairs), 4000,4000 ±512 (1,034 chunks) +2.9% (65 pairs, 30), 0,0 ±256 with dungeons (1,225 chunks) +0.6%. The
bookkeeping (recording writes, testing reaches) is under 1% of a profile. In the browser (`tools/loot/timing.mjs`, production
build, desktop, three alternating rounds each, medians of the page's own times): 512 × 512 at 2000,−1500 4.5 → 4.6 s, at
−3000,2500 3.5 → 3.4 s; 1,024 × 1,024 at 0,0 10.4 → 10.8 s, at 4000,4000 10.3 → 12.2 s (+18%: one block with many pairs
finishes last).

Loot in older versions (2026-12-14, #77; `TOOLS_DIR=~/seedcraft-mc-data/mc-<v> VERSION=<v> node tools/loot/verify.mjs 20261130`,
each version's own loot world from `loot/ref.mjs 20261130 <26.3's areas.json>`): before 26.3 a loot table's item modifiers are
a `functions` list of `{function}` and its conditions a `conditions` list of `{condition}` (`loot.js` modernTable writes them
as 26.3's `modifier` / `condition`), and a treasure map is an empty `minecraft:map` the exploration_map function fills. A goat
horn with its default instrument (ponder) is saved without it. Every container whose seed doesn't depend on decoration order
matches slot for slot in every version; what's left is the known two (stronghold libraries next to a neighbour's decoration,
dungeons the scan doesn't report):

| Version | slot for slot | order-independent |
|---|---|---|
| 26.2 | 294 / 299 | 292 / 292 |
| 26.1.2 | 293 / 297 | 292 / 292 |
| 1.21.11 | 295 / 297 | 292 / 292 |
| 1.21.10 | 293 / 298 | 292 / 292 |
| 1.21.8 | 295 / 297 | 292 / 292 |
| 1.21.5 | 295 / 297 | 292 / 292 |
| 1.21.4 | 293 / 297 | 292 / 292 |
| 1.21.3 | 295 / 297 | 292 / 292 |
| 1.21.1 | 297 / 301 | 295 / 295 |

26.3 is unchanged (296 / 300). 1.20 isn't offered: before 1.21 the enchantments are the game's code, not data.

---

## Port notes, stage by stage

What the port had to match, and how it was verified. Dates are when a stage was matched; numbers are seed 20261130 unless noted.

### Noise, density functions and terrain fill (26.3) — `demo/vanilla/{random,noise,density,terrain}.js`

Reference values from `probe/Probe.java`. Tests: `rng-test.mjs`, `noise-test.mjs`, `df-test.mjs`, `chunk-test.mjs [seed]`,
`terrain-diff.mjs [seed]` (vs stripped / carvers-only / no-carvers / full worlds), `bench.mjs` (steady-state ms/chunk).

#### 26.x behaviour that differs from 1.18–1.21
- **Noise is float32.** `PerlinNoise` computes relative coords (cast from double), gradient dots, smoothstep and
  lerps in `float`; `NoiseStack` accumulates `value += amp * noise` in float; density functions are float.
  Coordinates (wrap, offsets, `block * scale * freq`) stay double. Every float op is `Math.fround`ed.
- **Two noise paths with different rounding**: `get()` dots as `(gx*rx + gy*ry) + gz*rz`; bulk
  `addToVolume()` as `(gx*rx + gz*rz) + gy*ry` and scales coords as `block * (scale*freq)` vs `(block*scale)*freq`.
  Chunk fill samples `final_density` with `sampleVolume` (bulk); plain `noise` nodes use `addToVolume`,
  but **shifted noise (`shift_x/z`, e.g. continents/erosion/ridges/temperature) uses `get()` even in bulk**.
  Aquifer barrier/floodedness/spread/lava, find_top_surface probing and biome climate use the point path.
- **NormalNoise rebuilt**: octave list (`OctaveInfo`) from `base_octave`/`octave_count`/`amplitude_modifiers`
  (zero modifiers skipped), normalization from an estimated deviation (0.2702247831245211 per unit amplitude,
  target `sum|amp|/3`, `DoubleStream.sum` = Kahan-compensated); `base_amplitude` in the JSON already holds the
  parity factor. `create(random)` forks two positional factories; octave seeds are `fromHashOf("octave_<index>")`;
  stack layers interleave first/second (second at freq × 1.0181268882175227), both with
  `(float)(normFactor * amplitude)`. `LEGACY` normalization exists but no vanilla noise uses it.
- **old_blended_noise** = three `NoiseStack`s of `SmearedPerlinNoise` (16/16/8 octaves, created freq 1 → 2^-k,
  random = `fromHashOf("minecraft:terrain")`) compiled to `lerp(clamp(main+0.5,0,1), min, max)`; the /512, /128,
  /10 factors are folded into the per-layer amplitudes. Smearing (`computeFudgeY`) uses `(double)1.0E-7F`.
- **No flat_cache / cache_2d / cache_once / cache_all_in_cell any more**: one `cache` type, de-duplicated by
  structural equality of its input, plus an automatic **slice** pass (`SLICE_UNIFORM_AXES`) that samples
  sub-trees on fewer axes. Climate noises are now evaluated per block (no quart quantization in the DF graph).
- **Caching semantics**: a cache cell keeps the last *volume* buffer; a later point query inside that volume
  returns the bulk value. Harmless for vanilla terrain (no point query hits a cached bulk-vs-point-different
  node), but the next stages must reuse the chunk's context (`fillChunk(..., {keepContext:true}).ctx`) to match
  the game where NoiseChunk.cachingSamplers() is reused (material rules, carvers).
- **interpolated** (cell 4×8): corners sampled as a strided volume; filled z-lerp → x-lerp → y by *accumulating*
  `value += step` (float), not per-y lerp. The point path uses `lerp3` of the 8 corners — different rounding.
- **New DF types used by the overworld**: `gradient` (axis+tiling; replaces y_clamped_gradient), `lerp`, `sub`,
  `div`, `negate`, `interval_select` (spaghetti/caves), `find_top_surface` (preliminary_surface_level), `slice`.
  Compiler shortcuts: const-operand samplers, `sub x c → add x -c`, `div x c → mul x (1/c)`, min/max drop a side
  when ranges can't overlap (never happens in vanilla data — the server logs no warning). Point `mul`/`div`
  return 0 when the left side is 0.
- **Router** has only temperature, vegetation, continents, erosion, depth, ridges, chunk_surface_level,
  final_density. Aquifer functions moved to `noise_settings.aquifers`; ore veins moved to `material_rule`
  (they are no longer part of the noise fill).
- **Aquifer rewritten**: surface level from `aquifers.surface_level` (= preliminary_surface_level, a
  find_top_surface) sampled at quart-quantized x/z (bulk pre-fill of the whole grid, then point misses), +8
  adjustment; 13 chunk-offset surface probes; random positions from
  `fromHashOf("minecraft:aquifer").forkPositional().at(gridX, gridY, gridZ)`; spread noise sampled at
  (x/16, y/40, z/16) cell coords and `(float)value * 10F`; lava noise at (x/64, y/40, z/64).
- **Random**: unchanged algorithms; `nextDouble` multiplier `(double)1.110223E-16F` is exactly 2^-53.
- **Final density** = `squeeze(interpolated(blend_density(…) * 0.64))` min noodle + `beardifier` (now a
  context-bound sampler; `Beardifier.EMPTY` without structures).

#### Verification
- rng 51/51, noise (all 62 overworld noises: layers, get, addToVolume) exact, density functions
  (30 overworld fns + 6 aquifer fns, point + 3 volume shapes) 2556/2556 exact at the time (2627/2627 in today's suite).
- chunk fill vs the game's NoiseChunk+Aquifer: final density and block codes bit-exact for 8 chunks of seed
  20261130 and 5 chunks each of seeds 1 and -4172144997902289642 (incl. |x| ≈ 30M, noise wrap path).
- vs real region files (256 chunks): stripped world 99.99995% — the 13 differing blocks are water that flowed
  after generation (level=1 / new sources from scheduled fluid ticks). Carvers explain 163,928 blocks (0.65%);
  features/structures the rest of the full-world gap.

#### Approximate / not ported
- Blending with old chunks (`blend_density`, `blend_alpha/offset`) — pass-through (no Blender), as for new worlds.
- Beardifier — supplied via `fillChunk(cx, cz, { beardifier })` by the structure stage; default 0.
- min/max interval-range compile shortcuts and the range-based point short-circuit are not computed (no effect on
  vanilla data). `pow` uses JS `Math.pow` (Java's may differ in the last double bit before the float cast; unused in vanilla).
- Nether legacy biome noise (`createForLegacyNetherBiome`), SimplexNoise, end islands: not ported at this stage; all three
  were ported with the Nether and the End (see that section).
- `shouldScheduleFluidUpdate` is computed but the post-generation fluid ticking it triggers is not simulated.

### Biomes, material rules, carvers (26.3) — `demo/vanilla/{biomes,surface,carvers,chunkgen}.js`
```
node gen-biome-params.mjs / gen-block-defaults.mjs   # regenerate demo/vanilla/biome-parameters.js / block-defaults.js from datagen reports
node biome-test.mjs [seed]                            # stored chunk biomes vs region files
node biome-point-test.mjs [seed]                      # point-path biomes vs probe `biomepoint` (createUncachedResolver)
node refgen-areas.mjs <seed> <name> <strip|none> <cx0,cz0,cx1,cz1>…   # multi-rectangle reference worlds (areas.txt = biome-diverse set)
node surface-diff.mjs [seed] [world] [carvers|surface] [rects|@areas.txt]   # full block-state diff incl. properties
```
- **Biome table**: the datagen report `biome_parameters/minecraft/overworld.json` is in ParameterList order and its
  printed floats re-quantise exactly (`(long)((float)v * 10000F)`), so it is used as-is (7594 entries, 56 biomes).
  RTree = `Climate.RTree` (19 children, stable sorts, `(min+max)/2` Java long division, bucket size
  `19^floor(log(n-0.01)/log 19)`), searched with the `lastResult` seed candidate (strict `>` comparisons → ties keep
  the earlier leaf / last result). Offset is a 7th dimension (target 0).
- **Two biome paths**: chunks store biomes from `createResolverForChunk` = **bulk** `sampleVolume` of the six climate
  functions over 4×96×4 quarts (step 4); `/locate`, the carver biome and the carver grass fix-up use the **point**
  path (`createUncachedResolver`, `sampleValue`). They differ at ~0.04% of quarts (float rounding). Fill order per
  section x→y→z. `BiomeManager.getBiome` (zoom) seed = first 8 bytes LE of sha256(seed LE); fiddles depend only on
  the corner quart and are memoised.
- **Material rules** (`material_rule`/`material_condition` registries replace surface rules): rules are compiled
  against a `MaterialRuleContext`; ore veins (`ore_vein` rule: density/richness **prefilled in bulk** over the chunk
  volume narrowed to the highest non-empty section, filler_gap point-sampled, random `fromHashOf("minecraft:ore")
  .forkPositional().at(x,y,z)` → nextFloat ≤ density, nextFloat < richness && gap < 0, nextFloat < raw chance) run
  before surface rules. `above_preliminary_surface` = `blockY >= floor(chunk_surface_level bulk at y 0) +
  surfaceDepth - 8`. Prefill/preliminary sampling uses the noise fill's caching context in the game's order.
  `getSurfaceDepth = (int)(surface.get(x,0,z)*2.75 + 3 + random.at(x,0,z).nextDouble()*0.25)` with the RandomState's
  root positional factory. Biome conditions use the zoomed stored biome at each block. Temperature condition =
  `Biome.coldEnoughToSnow` (legacy SimplexNoise seeds 1234/2345/3456, float maths). Eroded badlands pillars and
  frozen-ocean icebergs as before; the WORLD_SURFACE_WG heightmap is updated live by every setBlockState (gradients
  for `steep` read it as the x→z column loop proceeds). Region palettes store default states as a bare name.
- **Carvers**: 17×17 source chunks (±8, range constant is 4 but the loop uses 8); carver list from the source
  chunk's biome at block (minX, 0, minZ) via the point path; `setLargeFeatureSeed(seed + index, sx, sz)`;
  `nextFloat() <= probability`. Cave `count` is an int provider (very_biased_to_bottom 0..14), `weird_thickness_bias`
  (1/10: thickness *= nextFloat()*nextFloat()*3+1). Carving only marks a `CarvingMask` (minY+1 .. maxY-7); the mask is
  then applied column by column (x, then z, runs top→bottom): skip bedrock (#uncarvable), state =
  `aquifer.computeSubstance(x,y,z, 0)` (null/barrier → untouched; AIR is plain air, no cave_air), grass/mycelium above
  exposed dirt → `MaterialSystem.topMaterial` (1×1×1 volume, point-path zoomed biome, stone depth 1/1).
  `Mth.sin/cos` are the 65536-entry float table.
- **Verification** (seed 20261130 unless noted; ours vs server with features+structures off):
  carvers on, 256 chunks −8..7: 25,165,736/25,165,824 (99.99965%); 17 biome-diverse rectangles (badlands ×3,
  eroded pillars, frozen/deep frozen ocean icebergs, peaks, swamp, desert, warm ocean, beaches, mushroom, sulfur/lush
  caves, ice spikes; 320 chunks): 99.99969%; seed −4172144997902289642, 80 chunks: 100%. Carvers off vs stripped
  worlds: 99.99995% / 99.99965%. Stored biomes 100% everywhere; point path 16336/16336 vs probe.
  **Every remaining difference is post-generation ticking**, not generation: flowing water/lava (level≠0, new sources
  from `markPosForPostProcessing` fluid updates), obsidian where flowing water met lava, ice from random-tick
  freezing on a snowy beach, one grass→dirt under water (grass placed by the carver fix-up dies on random tick).
- Speed: ~35–40 ms/chunk for biomes + fill + rules + carvers (fill ~15, rules ~13, carvers ~2–3, RTree build 65 ms once).
- Not ported / approximate: fluid post-processing ticks; nether/end material rules untested (nether legacy biome noise
  missing); `Mth.sin` table built with JS `Math.sin` (Java's may differ in a last bit before the float cast — no effect
  seen); OCEAN_FLOOR_WG heightmap not maintained; RTree `lastResult` is per biome source (ThreadLocal per worker
  thread in the game, so exact-tie outcomes there are thread-schedule dependent anyway).
- For features: decoration seed = `WorldgenRandom.setDecorationSeed(worldSeed, minBlockX, minBlockZ)` then
  `setFeatureSeed(decorationSeed, index, step)` (= `seed + index + 10000*step`), both on a Legacy-wrapped
  WorldgenRandom; features see zoomed stored biomes (`biomeAt`) and need WORLD_SURFACE_WG + OCEAN_FLOOR_WG
  (motion-blocking) heightmaps after carving, plus the fluid post-processing positions.

### Structures (demo/vanilla/structures/)
Files: `index.js` (createStructureGenerator: placement, starts, references, beardifier), `placement.js` (random_spread /
concentric_rings / frequency reducers / exclusion zones), `jigsaw.js` (pools, aliases, JigsawPlacement), `mineshaft.js`,
`stronghold.js`, `simple.js` (buried treasure, swamp hut, desert pyramid, jungle temple, igloo, shipwreck, ocean ruins, ruined
portals, monument building), `beardifier.js`, `place.js` (decoration-stage block placement: templates + processors, per-step
order and random), `piecewriter.js` + `mineshaft-place.js` (code-built pieces), `blockstate.js` (rotate/mirror), `climate.js`
(biome temperature + legacy SimplexNoise for the ruined-portal `cold` flag), `tags.js`, `util.js`.

Ground truth: `probe/StructProbe.java` (`probe/runs.sh`), which loads registries **with tags** from the vanilla data pack the
way WorldLoader does (RegistryDataLoader over a MultiPackResourceManager) and calls `Structure.generate` like
`ChunkGenerator.createStructures`. Modes: `starts <seed> x0 z0 x1 z1` (JSON of `StructureStart.createTag`), `height`, `biome`,
`biomegrid`, `rings`, `beard <seed> cx cz out.bin`. Its starts are identical to the server's chunk NBT (checked on the
20261130 reference world). Tests: `node structure-test.mjs [seed] [x0,z0,x1,z1] [regex]`, `node beard-test.mjs`,
`node structure-blocks-test.mjs <seed> <world> [rects]` against `refgen-areas.mjs <seed> struct features <rects>` (features
stripped, structures on).

26.x / port details worth knowing:
- Heights for structure placement come from `generator.baseColumn` (a 1x384x1 noise column, no beardifier) — matches
  `NoiseBasedChunkGenerator.getBaseHeight`. Biome checks use the point path (`getNoiseBiome`), memoised per quart.
- `MaxDistance` given as a plain int sets vertical = horizontal (villages: 80/80). The free-space VoxelShape of
  JigsawPlacement is an integer box minus placed boxes (deflate(0.25) ⇒ "all target cells free"). Placement queue =
  SequencedPriorityIterator (max priority, FIFO). Missing templates (ancient city `intact_horizontal_wall_stairs_5`) are
  empty templates (size 0, no jigsaws), like StructureTemplateManager.getOrCreate.
- Jigsaw junction/ground-delta bookkeeping, expansion hack, pool aliases (`RandomSource.create(seed).forkPositional().at(pos)`,
  legacy LCG) all as in the game; template jigsaw order = block entities sorted (y, x, z).
- Strongholds: ring positions need only the cheap main-random sequence; each ring's 112-block biome search (its own fork)
  is resolved lazily when a nearby chunk asks. Monument: only the building piece is stored in the start.
- References use `StructureStart.getBoundingBox()` = piece box inflated by 12 when terrain_adaptation != none.
- **Decoration-stage heightmaps**: in 26.x the chunk's persisted status while decorating is TERRAIN, whose heightmapsAfter()
  are the final types, so WORLD_SURFACE_WG / OCEAN_FLOOR_WG stay frozen at end-of-terrain during structure placement
  (gravity processor / terrain_matching paths, shipwreck & igloo & ocean-ruin heights, mineshaft isInterior). place.js
  snapshots them (`freezeWorldgenHeightmaps(chunk, B)` — call before any writes).
- Decoration random: `WorldgenRandom(new XoroshiroRandomSource)` — Legacy (BitRandomSource) algorithms over
  `next(bits) = xoroshiro.nextLong() >>> (64-bits)`; `setDecorationSeed(seed, minX, minZ)`; per structure
  `setFeatureSeed(decoSeed, index, step)` with index = position among *all* registry structures of that step (identifier
  order, nether/end ones included). Several starts of one structure in a chunk are placed in fastutil LongOpenHashSet
  iteration order of their packed chunk positions and share the random.
- ProtoChunk.setBlockState only ignores exactly `minecraft:air` in an all-air section; cave_air is written (surface.js
  setBlock skips every air-like state — place.js works around it). Mineshaft isInInvalidLocation uses the zoomed biome
  (BiomeManager), not the quart biome. Ruined portals are placed whole by the chunk holding their box centre (writes into
  neighbours) and read neighbour heightmaps. Fences/torches/ladders placed by code-built pieces are shape-updated when the
  chunk becomes full (needs neighbour chunks: `finishChunk(world)` with `world.outside`).

Status (seed 20261130 unless noted):
- Starts + pieces vs the game: 529/529 starts, 49,386/49,386 pieces identical in chunks -128..127² (every overworld type
  except woodland mansions); seed 1 and seed -4172144997902289642 (chunks -96..95²): 323/323 and 353/353 starts,
  29,247/29,247 and 28,987/28,987 pieces. Starts cost ~0.3 ms/chunk (36,864 chunks in ~10 s; first stronghold query adds the
  lazy ring search). Beardifier: 983,040/983,040 values (10 chunks)
  bit-exact (villages beard_thin, trial chambers encapsulate, ancient city beard_box, stronghold bury).
- Blocks inside structure piece boxes vs the struct world (1018 chunks): trial chambers, outposts, camps, shipwrecks, ocean
  ruins 100%; mineshafts 99.90%; villages 99.72% and ancient cities 99.48% (the gap is feature_pool_elements — trees,
  flowers, hay piles, sculk — which need `world.placeFeature`); ruined portals 97.6% (100% after the knownShape updates below). Whole chunks incl. beardified terrain
  99.98%.
- Code-built pieces (round 2, struct2 world: `refgen-areas.mjs 20261130 struct2 features <rects>`): monuments 100% (232k blocks:
  room graph + fitters + wings/penthouse, sponge room, gold core), desert pyramids 100% (incl. suspicious sand afterPlace),
  jungle temples 99.97%, swamp huts 99.8%, buried treasure 100%, strongholds 99.81% (every miss is flowing water from post-gen
  fluid ticks: room-crossing fountains / aquifer water), mansions: starts + pieces exact (4 mansions, 2245 pieces incl. seed 1),
  blocks 99.91% (remaining misses are leaf distances set by post-gen ticks). Round-1 world re-run: monuments 100%,
  ruined portals 100%. 26.x ChestBlock.mirror keeps the chest type (only facing turns).
- Decoration-stage details found on the way: scattered pieces fit to MOTION_BLOCKING_NO_LEAVES (live) and the first chunk that
  places them fixes the height (desert pyramids also roll `-random.nextInt(3)` every call); the desert-pyramid cellar and
  mansion allay markers use `WorldGenRegion.getRandom()` = positional "minecraft:worldgen_region_random" at the centre chunk;
  TemplateStructurePieces are placed with knownShape=false, so placed voxels get updateShapeAtEdge + updateFromNeighbourShapes
  (structures/shapes.js: fences, bars/panes, walls incl. tall/low + post, stairs shape, chests; anything else falls back to
  `world.shapes` = the features stage's updateShape; crops fail canSurvive because there is no light yet).
- Remaining known gaps: leaf distance / flowing water after generation (scheduled ticks run by the server later, not
  generation); feature_pool_elements need `world.placeFeature(id, pos, random)` from the features stage; water-fill
  propagation of template waterlogging (`toFill`) approximated.


### Features / decoration step (26.3) — `demo/vanilla/decorate.js`, `demo/vanilla/features/*`
```
node feature-order-test.mjs                 # FeatureSorter port vs the game's per-step order (ref/feature-order.txt, FeatProbe order): 171/171
node gen-block-info.mjs                     # demo/vanilla/features/block-info.js from ref/block-flags.txt + ref/block-classes.txt (FeatProbe blocks/classes)
node refgen-features.mjs <seed> <name> <strip> <rects…>   # like refgen-areas.mjs but `tick freeze` + random tick speed 0 (no growth/flow after gen)
node refgen-seq.mjs <seed> <name> <strip> <delayMs> <rects…>   # one forceload per chunk (does NOT make the order deterministic, see below)
node feature-diff.mjs [seed] [world|full] [rects|@areas.txt] [--structures] [--explain] [--mode=isolated] [--prewarm=rect]
node deco-order.mjs [seed] [world] [rect]   # infers which neighbour decoration ran later from overlapping ore writes
node feature-bench.mjs [seed] [cx0] [cz0] [n]
node tree-probe-test.mjs [seeds] [densities] [features…]   # tree features vs probe/TreeProbe.java (the game's classes, synthetic world): 3600/3600
probe/FeatProbe.java: blocks (per-state flags: air/replaceable/legacy solid/solid render/full collision/BE/liquid, sturdy faces
  FULL/CENTER/RIGID, collision- and occlusion-face fullness), classes (block class chains), order (featuresPerStep)
```
- **API**: `createDecorator(chunkGen, loader, { structures: {sg, placer}, templatePlacer, mode, cacheChunks })` →
  `decorateChunk(cx, cz)` → `{ blocks, states, blockAt, heightmaps{WORLD_SURFACE, OCEAN_FLOOR, MOTION_BLOCKING,
  MOTION_BLOCKING_NO_LEAVES, *_WG}, biomeAt }`; `requiredChunks(cx, cz)` = the 5×5 no-features chunks it needs;
  `setStructures({sg, placer})`: structures/place.js `placeStep` runs for every step before that step's features (the game's
  interleaving), feature-pool elements use the adapter's `placeFeature` hook, base chunks get `sg.beardifier`.
- **Seeding/order** (ChunkGenerator.applyBiomeDecoration): origin = (minBlockX, **minY = -64**, minBlockZ); WorldgenRandom over
  **Xoroshiro** (LegacyRandomSource algorithms on `nextLong() >>> (64 - bits)`; `setSeed` re-seeds the xoroshiro but keeps the
  Marsaglia gaussian spare across features); `setDecorationSeed`, then per step: structures by registry index, then the step's
  features present in any biome of the **3×3 chunks' stored biomes**, sorted by global index, `setFeatureSeed(dec, index, step)`.
  Global indices = FeatureSorter (TreeMap by (step, first-seen index), DFS, reversed) over the possible biomes in parameter-list
  order. FeaturePlacer applies modifiers depth-first (a modifier's outputs are all computed, then recursed in order). The
  `biome` filter = the placed feature is listed in the zoomed stored biome at the position.
- **WorldGenRegion**: writes only inside the 3×3 (else dropped). ProtoChunk.setBlockState updates only the heightmaps of its
  persisted status: TERRAIN/FEATURES → WORLD_SURFACE, OCEAN_FLOOR, MOTION_BLOCKING(_NO_LEAVES) live (tags
  `blocks_motion_in_heightmap(_no_leaves)` + fluid); **WORLD_SURFACE_WG / OCEAN_FLOOR_WG are frozen at the end of terrain**.
  OreFeature writes sections directly (no heightmaps/post-processing). Post-process marks: mushrooms (self), magma/soul sand
  (above), multiface growth/spread, markAboveForPostProcessing (disks, lakes, fallen logs); at FULL (`postProcessChunk`) marked
  blocks get updateFromNeighbourShapes (W,E,N,S,D,U) and water sources over magma/soul sand become bubble columns.
- **Java collections matter**: trees iterate `HashSet<BlockPos>` (decorator random draws, leaf BFS) → `javaset.js` emulates
  HashMap iteration order incl. resizes, 9-bins resizing below capacity 64, red-black tree bins (treeify, insert after parent,
  moveRootToFront, split/untreeify); identical to a JVM HashSet for 40 random position sets (20–900 entries).
- **Block behaviour** comes from the game (block-info.js, 53 KB, flags keyed by the minimal property subset) + class chains
  (canSurvive/updateShape dispatch in survive.js/shapes.js; 26.x support rules are `supports_*` tags). Optional codec defaults
  matter (large_dripstone's floor_to_ceiling_search_range = 30 is absent from the data). Light is not computed: mushroom/crop
  `rawBrightness` is 0 (they always survive).
- **Feature types** (every overworld one): ore, scattered_ore, simple_block (double plants, mossy carpet), random/simple/weighted/
  boolean selectors, sequence, overlay, no_op, block_column, block_pile, disk, freeze_top_layer, tree (straight, giant,
  mega_jungle, forking, dark_oak, bending, fancy, cherry, upwards_branching, poplar trunks; blob, bush, fancy, spruce, pine,
  mega_pine, acacia, dark_oak, jungle, random_spread, cherry, poplar foliage; mangrove roots; two/three-layer sizes; trunk_vine,
  leave_vine, cocoa, beehive (bee random draws), alter_ground, attached_to_leaves/logs, place_on_ground, pale_moss,
  creaking_heart, shelf_mushroom; leaf-distance BFS + updateShapeAtEdge), fallen_tree, lake, spring_feature, monster_room (chest
  loot-seed draw), multiface_growth + MultifaceSpreader, sculk_patch (SculkSpreader worldgen mode), underwater_magma, speleothem,
  speleothem_cluster, large_dripstone, geode, (waterlogged_)vegetation_patch, root_system, vines, bamboo, block_blob, huge
  mushrooms, iceberg, blue_ice, spike, coral_claw, coral_tree, fossil and template (via structures/place.js templates; its
  processors use positional randoms, not the feature random → fossil rot/coal blocks approximate). Placement: count,
  count_on_every_layer, in_square, height_range (all height providers), heightmap, biome, rarity_filter, random_chance,
  block_predicate_filter, surface_water_depth_filter, surface_relative_threshold_filter, environment_scan, noise_based_count,
  noise_threshold_count, offset, randomly_selected, fixed_placement, cuboid.
- **Decoration order is not reproducible**: a chunk is decorated once its 3×3 reached TERRAIN; a ChunkGenerationTask
  decorates its 3×3 x-major, but which task gets there first depends on async terrain futures and ticket propagation (even one
  forceload per chunk generates a 5×5 FULL / 7×7 decorated area). Overlaps (ore blobs, trees across borders, petals placed
  before trees flipping surface_water_depth_filter → the rest of that chunk's tree attempts diverge) differ run to run;
  deco-order.mjs finds no consistent total order. `shared` mode (default): each chunk decorated once, in request order
  (undecorated 3×3 neighbours x-major) — deterministic for a request sequence. `isolated` mode (fresh 5×5, 9 decorations per
  chunk) is request-order independent but 9× the work.
- **Finds and decoration order** (2026-12-09): a dungeon needs a solid floor and ceiling and 1–5 wall openings when its chunk
  decorates, so a neighbour decorated first can make or break it. `finds-test.mjs` (default area, −7..6) used to report one
  dungeon the game doesn't have, −70,−54,−4 (deep, spider): its ceiling at −71,−50,−7 is air unless chunks −6,−3, −5,−3 and
  −5,−2 have decorated first, in that order: their deep dark sculk then puts a vein there (sculk veins are legacy-solid). No one
  of them does it alone. The shared order had decorated all three before −5,−1; the server hadn't. Each dungeon the Explorer
  reports is now checked on its chunk decorated alone, before any neighbour (`vanilla/alone.js`, an order the game can take
  too; exact.js `takeFinds`): where that gives no dungeon or another mob, the find carries it and the finder says it depends
  on the order. `finds-test.mjs` scores only the unmarked dungeons and lists the marked ones with what each server run has.
  Over every features-on world here (`nostruct` −7..6, `full` −8..7, `normal-full`, `det1` with `det2,det3` over the 18
  determinism rectangles, the 26 sweep areas of three seeds): every unmarked dungeon is at a game spawner with its mob; two are
  marked (−70,−54,−4: not in the game; 3,824,649,−9,−9,867,630 in seed 1's sweep: in the game); one sweep chunk would have a
  dungeon only if it went first (−347,362,−41,627,873, seed 20261130: not in the game, and not reported); and one game dungeon
  is missed: 1,499,596,−37,8,563,044 (seed 1's sweep), where none of the chunk's 14 dungeon attempts lands (not an order
  effect; open).
  The loot scan (`demo/loot-scan.js`) tries a third order since #78: a neighbour decorated first, alone, then the chunk, where
  the neighbour's writes meet a container's or a dungeon try's reach ("Loot scan: three decoration orders").
- **Verification** (ours vs tick-frozen worlds with structures off): 17 biome-diverse rectangles (320 chunks): blocks 99.934%,
  feature blocks (ref ≠ no-features) 99.38% reproduced; 2/3 of the remaining 20.6k mismatches are order-explained (the reference
  block is what a single neighbour decoration writes there). Spawn rectangle (256 chunks, cherry grove with many cross-border
  trees): 99.76% / 97.8%. Full world with structures (server-20261130, not tick-frozen, 196 interior chunks): 99.805% / 98.1%
  (plus leaf-distance ticks, fluid flow). Remaining by category (areas): trees 3.5k, caves (sculk/dripstone) 1.5k, ice/snow 1.3k
  (iceberg overlaps), plants 0.2k, ores 0.16k. Not exact: decoration order; light-dependent survival (mushrooms, crops);
  fossil/template processor randomness; fluid ticks during post-processing; HashMap tree-bin removal in the leaf BFS.
- **Speed** (node, shared mode, 10×10 block): ~45–60 ms per final chunk incl. the amortised no-features generation of the
  neighbour ring (25–35 ms of it); a decoration alone ~10–20 ms (sculk/geode chunks more). One chunk record = 196 KB;
  `cacheChunks` (default 1024) bounds it; only finalised records are evicted (decorations never touch a final chunk again).
- **Warm-ocean reefs** (2026-12-09, issue #30): in 26.x there are no `coral_mushroom` or `sea_pickle` feature types any more.
  `warm_ocean_vegetation` picks one of 15 shapes (5 corals × tree, claw, mushroom); the mushroom is the coral block feature
  placed through `offset` + `cuboid` (hollow, no edges) + `random_chance` 0.9 + a water/coral filter, and `sea_pickle` is a
  `simple_block` with a `randomized_int` pickles provider (also one of `coral/block_decoration`'s picks). The port has all of
  them (K.missing stays empty in a reef). None of the suite's worlds has a warm ocean, so three tick-frozen runs of one were made:
  `refgen-features.mjs 20261130 warm|warm2|warm3 structures -204,-52,-196,-44` (81 chunks around −3,200, −768). `feature-diff.mjs
  20261130 warm -204,-52,-196,-44 --also=warm2,warm3`: the runs differ from each other at 20,263 blocks (0.254%, set aside); on the
  blocks they agree on the port matches 99.96889% (2,471 differ); feature blocks 99.772% reproduced. 2,385 of those 2,471 are in
  the reef (y 30–69), and 2,230 of them come out as the game has them when the same chunks are requested in another order
  (reversed, or rows instead of columns): corals overwrite corals ("water or coral" is their filter), so the reef depends on
  which neighbour decorated first. Block counts at y 30–63 (three runs / port): coral blocks 8,221 / 8,044 / 8,002 / 8,025;
  wall fans 5,023 / 4,935 / 4,884 / 4,911; fans 754 / 697 / 690 / 711; corals 712 / 666 / 648 / 671; sea pickles 361 / 349 /
  364 / 354 (1 to 4 a block in like shares). 26.4 (`mc-26.4/server-20261130-warm`, one run): 99.84662% of blocks (26.3, one run:
  99.86052%).

### Nether and End (2026-12-01) — `createChunkGenerator(seed, loader, {dimension: 'nether' | 'end'})`
```
node refgen-dims.mjs <seed> <name> <strip> <dim:cx0,cz0,cx1,cz1>…   # reference worlds in any dimension (TOOLS_DIR=<dir> puts them elsewhere)
node dim-diff.mjs <nether|end> [seed] [world] [carvers|surface] [rects]    # biomes + terrain/surface/carvers vs region files
node dim-feature-diff.mjs <nether|end> [seed] [world] [rects] [--structures] [--explain] [--mode=isolated]
DIM=nether probe/runs.sh starts <seed> x0 z0 x1 z1                    # StructProbe for the nether / end generator
node dim-structure-test.mjs <nether|end> [seed] [range] [regex]        # starts + pieces vs the probe
node dim-structure-blocks-test.mjs <nether|end> [seed] [world] [rects] # blocks in piece boxes vs a features-stripped world
```
- demo/vanilla/dimensions.js: settings (nether / end noise settings), chunk range from the dimension type (0..255) while the
  noise fill covers the noise settings' range (0..127, NoiseSettings.clampToHeightAccessor; `gen.genDepth` = 128). Vertical anchors
  (surface rules, carvers, features, fossils) resolve against WorldGenerationContext = max(chunk min y, generator min y),
  min(chunk height, gen depth), sea level — `relative_to_sea_level` anchors exist (basalt columns' lava check).
- Biomes: the nether preset is five points (datagen report biome_parameters/minecraft/nether.json) through the same RTree;
  temperature / vegetation are `createForLegacyNetherBiome` noises (LegacyFbmInitializer: octave -7..-6 from a legacy random
  seeded seed+0 / seed+1, skipped octaves consume 262 draws, two stacks, second at ×1.0181268882175227). TheEndBiomeSource: the_end
  within 64 chunks, else erosion (= end/islands) at the chunk centre (point sample on both paths: no resolver for chunks).
- end_outer_islands (EndIslandFunction): SimplexNoise(LegacyRandomSource(seed) after 17292 draws), `getHeightValue(x/8, z/8)` with
  Java int division, float maths; memoised per 8×8 section. distance_to_point was already there.
- Nether/End have no aquifers (Aquifer.createDisabled; the carver mask uses it too). Nether material rules needed nothing new.
- Features: random_neighbor_spread, single_block_pillar, projected_random_patchy_square, stepped_column_cluster,
  netherrack_replace_blobs, delta_feature (BlockPos.withinBoxByManhattanDistance order), huge_fungus; end_spike (sizes = 0..9
  shuffled by Util.toShuffledList with a legacy random seeded by `new SingleThreadedRandomSource(seed).nextLong() & 65535`, the
  crystal's yaw draws one float), end_platform, end_gateway, chorus_plant, end_island. Nether roots / fungi / sprouts survive on
  their own supports_<block> tags.
- Structures: per-dimension structure sets (ChunkGeneratorStructureState.possibleStructureSets): nether = nether_complexes,
  nether_fossils, ruined_portals; end = end_cities. Bastions are jigsaw (no change needed), nether ruined portals add
  BlackstoneReplaceProcessor, fortresses are code-built (fortress.js / fortress-place.js; the start piece's id is nebcr),
  nether fossils read the noise column (air over the default block, above sea level) and may add a dried ghast (positional
  random at the template box centre), end cities: EndCityPieces generators with the collision rule on genDepth tags, ship once.
  Wall banners pop without solid support (shapes.js).
- Verification (seed 20261130): terrain + biomes 100% (nether 320 chunks, end 420 chunks, carvers on and off). Features vs
  tick-frozen worlds: end 401 chunks 100%; nether 332 chunks 99.77% blocks / 94.9% feature blocks — decoration-order cascades in
  crimson/warped forests (each fungus's draws shift the next): with fungi made sparse by a data-pack overlay 99.997% / 99.85%.
  End gateway (chunk 93,3) 100%. Structures vs StructProbe: nether chunks -64..63 290/290 starts, 2653/2653 pieces; end
  chunks -200..199 38/38 end cities, 2121/2121 pieces. Blocks in piece boxes: fortress 49,780, bastion 130,626, nether fossil
  479, ruined portal 700 — all 100%; end cities 42,367/42,369 (two stair shapes across a chunk border, order-dependent).
  Full pipeline with structures vs full server worlds: end 162 chunks 100%, nether 227 chunks 99.72%.
- Not ported: the dragon fight's exit portal / obsidian platform written when a player enters (not world generation).

### Game versions: 26.4 (2026-12-02) — `demo/vanilla/version.js`
```
TOOLS_DIR=<tools>/mc-26.4 node <any test>       # the same tests against 26.4 files: tools/mc-26.4/{vanilla/data, inner, datagen,
                                                 # server-26.4-pre-2.jar, server-<seed>-<name>/, vtest/ref, vtest/probe}
node gen-biome-params.mjs / gen-block-defaults.mjs / gen-block-info.mjs   # also merge tools/mc-26.4 (patches, new blocks)
node feature-types-test.mjs                      # version.js SUPPORTED_FEATURE_TYPES = features/index.js; data types known
node bone-scan.mjs [seed] [x] [z] [r]            # full pipeline around a point, bone blocks above y 40
```
- Version from the data: 26.4 noise settings have no `default_block`. Checked against 26.4-pre-2; pre-3's worldgen data is
  byte-identical and its levelgen/Mth classes are unchanged (only Blocks / SmallDripleafBlock differ).
- Code-side changes ported: `upscale` DF (PolymorphicUpscaler float order; DensityVolume is x-major now but values are
  pointwise); Mth.sin/cos round to nearest and are symmetric; ChunkTerrainBuilder (carving mask first, one pass per noise
  column: fluids, rules, carving, carved-top dirt re-evaluated as surface, gradients from the noise columns, rule prefill volume
  up to the top noise block); per-block stored biomes (zoom sum x+y+z) and Climate.Parameter.distance with exclusive max
  (target - max + 1); ice_caves in the biome table (biome-parameters.js PATCHES); ores written column-major with the first
  matching target ending the loop; leaf distances by level BFS stopping at closer leaves; speleothem placement_options and
  height cuts; large_speleothem; cuboid 0..size-1; crevasse; one fluid per liquid (+ `state.source`); below_heightmap.
- Not needing code: structures (data only: ice_caves biome tags, 16 templates incl. the snowy shepherd house jigsaw fix);
  StraightTrunkPlacer `trunk_width` (unused by vanilla data; width 1 = 26.3 behaviour); corner_constraint (unused).
- Verification (seed 20261130, 26.4-pre-2 worlds): stripped 99.99995%, carvers 99.99965% (256 chunks; the same fluid-tick
  blocks as 26.3), stored biomes 100%, features (tick-frozen, 196 chunks) spawn 99.784% blocks / 98.06% feature blocks, ice
  caves (-11..2, -227..-214) 99.888% / 98.83%, features + structures (64 chunks) 99.646%.
- **26.4 release** (2026-12-08, this PC): its worldgen data and tags are byte-identical to pre-2's and its structure templates
  differ only in DataVersion; the generated tables (`gen-biome-params`, `gen-block-defaults`, `gen-block-info`) come out
  unchanged. Against release worlds: stripped 99.99995%, carvers 99.99965%, stored biomes 100%, features spawn 99.81906% /
  98.307%, ice caves 99.92193% / 99.221% (`icecaves` world), features + structures 99.67499%, feature order 197/197, feature
  types agree (55). Its data packs need format 129 (pre-2: 128).
- **A biome asked for above or below the world** (2026-12-17, #78; `biomes.js` `zoomed`): 26.4's chunk keeps a biome for each
  of its blocks, and `getBiome` first moves y into the world (−64..319), then reads that block's biome. Up to 26.3 the fuzzy
  zoom ran at the y asked for and only the quart it chose was moved into range, which can land on another column. Emerald ore
  tries heights up to 480 behind a `biome` filter, and one attempt that passes or fails wrongly shifts every later draw of that
  chunk's emerald stream. Before → after on the release worlds: `my-seed-finds-test.mjs` emerald 94.42% → 99.83% (569 → 579
  of 580 at the same block), features spawn 99.81906% → 99.81918% / 98.307% → 98.308%, ice caves 99.92193% → 99.92198% /
  99.221% → 99.222%, features + structures 99.67499% → 99.67500%, stored biomes 100% (unchanged). 26.3 and older are
  untouched (their path doesn't move y).
- The probe (Probe/StructProbe) doesn't compile against 26.4 (RandomState.create, NoiseChunk, getBaseHeight changed); FeatProbe
  does (block flags/classes for the new blocks).

### Older versions (#77) — `demo/vanilla/legacy/`
```
node tools/version-facts.mjs <version> [--no-datagen]   # the official jars (Mojang's manifest, sha1 checked), inner jar, data/, datagen
                                                        # reports and facts.json into ~/seedcraft-mc-data/mc-<version>/ (outside the
                                                        # repo; SEEDCRAFT_VERSIONS=<dir> moves it); facts.json lists the data's
                                                        # density function, feature and carver types and its data pack format
TOOLS_DIR=~/seedcraft-mc-data/mc-<version> JAVA=<a java.exe> node tools/vtest/refgen-features.mjs …   # its reference worlds
TOOLS_DIR=~/seedcraft-mc-data/mc-<version> node tools/vtest/surface-diff.mjs | feature-diff.mjs | starts-diff.mjs …
node tools/vtest/gen-biome-params.mjs                   # also writes each older version's biome table as a patch (PATCHES)
```
Every test reads the version's data through `loader.mjs`, which notices data from before 26.3 (`surface_rule` in the noise
settings) and wraps it in `legacy/data.js`; `chunkgen.js` then hands it to `legacy/chunkgen.js`. `VERSION=<id>` names the
version when it matters (the data alone reads as 26.2). The tools (`refgen*`, `regionPath`) find the old save layout
(`world/region`) by themselves; the data pack format comes from `facts.json`.

What 26.3 changed in code, so the older generator has its own modules:
- **Noise and density functions in doubles** (`legacy/noise.js`, `legacy/density.js`): ImprovedNoise, PerlinNoise (octave
  seeds `octave_<n>` from a positional factory; BlendedNoise's three stacks with the old sequential initialisation),
  NormalNoise (value factor 1/6 / (0.1 (1 + 1/(span + 1)))). One evaluation path: a value depends only on its position,
  except where NoiseChunk wraps a function. A function runs with one of three contexts: the router as RandomState holds it
  (markers do nothing), a wrapped function asked at a single point (flat_cache answers from its per-chunk quart grid, sampled
  at y 0), or the NoiseChunk itself (interpolated answers from its cell corners: Mth.lerp3, x then y then z, while the cell is
  being filled — the final density — and step by step, y then x then z, in the block loop — the ore veins). cache_2d,
  cache_once and cache_all_in_cell never change a value. add/mul with an inline constant is MulOrAdd (no zero shortcut).
  1.18–1.21's weird_scaled_sampler is in; end_islands is ported but the End isn't checked yet.
- **The noise router holds everything** (`legacy/terrain.js`): final density, the aquifer's noises (barrier with the NoiseChunk
  context, floodedness/spread/lava at single points; the deep dark exclusion is OverworldBiomeBuilder.isDeepDarkRegion on
  erosion and depth) and the ore veins, which are part of the fill (vein toggle/ridged interpolated step by step; 0.4F etc.
  as floats widened to double). The preliminary surface level is NoiseChunk's (find_top_surface at quart-quantised x/z, y 0).
  `baseColumn` is iterateNoiseColumn's one-cell NoiseChunk (its aquifer is the cell's chunk's).
- **Surface rules** (`legacy/surface.js`): `surface_rule` (the same condition types as 26.3's material rules), but they only
  replace blocks that are still the default block (ore-vein granite and tuff stay), and the preliminary surface is
  interpolated between the corners of the block's 16 × 16 cell (Mth.lerp2, float fractions).
- **Carvers** (`legacy/carvers.js`): `configured_carver`; each block is carved as its tunnel is traced (no mask pass): below
  `lava_level` lava, else the aquifer's substance, only for blocks in the `replaceable` tag; cave count
  nextInt(nextInt(nextInt(15) + 1) + 1), thickness with the 1-in-10 bias in code, tunnel y scale 1; the grass fix-up per
  ellipsoid column. Nether caves: lava up to 31 above the bottom, cave air above.
- **Biomes**: the version's own parameter table (a patch in `biome-parameters.js`) and `Climate.RTree` with 6 children a node
  (19 from 26.3). The climate sampler casts each value to float.
- **Features**: `legacy/data.js` reads `configured_feature` as 26.3's `feature` (config unwrapped, `random_offset` → `offset`,
  states `{Name, Properties}` → `{id, properties}`); the types 26.3 replaced with data have their old code
  (`legacy/features.js`, `legacy/features-nether.js`: coral tree/claw/mushroom, kelp, seagrass, sea pickles, the desert well,
  glowstone, basalt, weeping and twisting vines, nether forest vegetation); the heightmap tags 26.3 introduced
  (`blocks_motion_in_heightmap…`) are worked out as the old code did (`blocks.js` CODE_TAGS).
- **Structures**: the same code (26.3's structure classes are refactors of 26.2's); sets a version doesn't have are skipped;
  the beardifier in doubles (`beardifier.js` compute).

#### 26.2 (2026-12-11, this PC) — `TOOLS_DIR=~/seedcraft-mc-data/mc-26.2`
Reference worlds made by the 26.2 server as for 26.x (`refgen-features.mjs`; the names as above), seed 20261130:

| Test | 26.2 | 26.x for comparison |
|---|---|---|
| stripped, 256 chunks (`surface-diff … stripped surface`) | 25,165,811 / 25,165,824 (99.99995%, the same 13 flowing-water blocks) | 26.3: the same |
| carvers, 256 chunks (`no-features-structures`) | 25,165,735 / 25,165,824 (99.99965%, 89 differ: fluid ticks) | 26.3: 99.99965% (88) |
| areas with carvers, 320 chunks (`areas-no-features-structures @areas.txt`) | 99.99988% (39 differ: flowing water / lava) | 26.3: 99.99962% |
| stored biomes | 100% (393,216 + 491,520 quarts) | 100% |
| features, 256 chunks (`nostruct`, −8..7) | 99.79348%; feature blocks 98.248%; not order-dependent (`--explain`) 18,898 | 26.3 same rectangle: 99.83904%, 98.457%, 16,896 |
| determinism set, features + structures (`det1 --also=det2,det3`, areas.txt + jungle, 300 chunks) | runs differ at 0.142%; fixed blocks 99.97264% (9,560 differ) | 26.3 today: 0.134%; 99.97675% (8,124) |
| structure starts (`starts-diff.mjs`, the `struct` rectangles, 1,214 chunks) | 27 / 27 | |

| Nether / End terrain (`dim-diff.mjs`, `dims-nfs`) | 100% / 100% (320 / 420 chunks, stored biomes 100%) | 100% / 100% |
| Nether / End features (`dim-feature-diff.mjs`, `dims-feat`) | 99.90938% (feature blocks 97.754%) / 100% | 99.90296% (97.857%) / 100% |
| with structures (`dims-sf`, features on) | Nether 99.74790% (fortresses' nether bricks 100%; the rest crimson / warped forests and basalt deltas, decoration order); End with its cities 100% | |
| the Explorer (`#version=26.2`, production build) | "26.2 · exact": map, 3D, Nether, End at 1400 and 360 px, no errors | |

The 26.x suite (`suite.mjs quick`) and the 26.3 determinism diff are unchanged by these changes (99.97675%, 8,124 differ, before
and after).

What is left is mostly the deep dark's sculk (~5,000 blocks of the 9,560, in 21,−22..24,−19 and −86,6..−83,9): sculk patches
spread a little differently from the server's; the rest is the decoration-order noise every version has (trees, vines).

#### 26.1.x (2026-12-11, this PC) — `TOOLS_DIR=~/seedcraft-mc-data/mc-26.1.2 VERSION=26.1.2`
26.1, 26.1.1 and 26.1.2 have byte-identical worldgen data (the same fingerprint) and identical classes under
`world/level/{levelgen,biome,chunk,block}` and the value providers (`tools/vtest/data`-style jar comparison of CRCs), so 26.1.2's
server stands for all three. In code 26.1.x is 26.2 with `weird_scaled_sampler` instead of `interval_select` (the caves) and
dripstone's own features before 26.2 made them `speleothem*` (`legacy/data.js` writes `pointed_dripstone`, `dripstone_cluster`,
and the lake's and large dripstone's code-side checks in 26.2's form). Its biome table is a patch of its own (`26.1.2`).

| Test | 26.1.2 |
|---|---|
| stripped, 256 chunks | 99.99995% (the same 13 flowing-water blocks) |
| carvers, 256 chunks | 99.99965% (89, fluid ticks) |
| stored biomes | 100% |
| determinism set, features + structures (3 runs) | runs differ at 0.095%; fixed blocks 99.97876% (7,425 differ: mostly the deep dark's sculk and a dripstone cave) |
| Nether / End terrain | 100% / 100% |
| Nether / End features | 99.96812% (feature blocks 98.861%) / 100% |

#### 1.21.11 (2026-12-11, this PC) — `TOOLS_DIR=~/seedcraft-mc-data/mc-1.21.11 VERSION=1.21.11`
The first obfuscated version: its classes were read through Mojang's own mappings (`server_mappings.txt`, from the version's
manifest entry). What it does differently from 26.1, all switched by version:
- **Feature data from before 26.1** (`legacy/data.js`): the features 26.1 rewrote as data are translated into their 26.1 form:
  `random_patch`, `flower`, `no_bonemeal_flower` (`legacy/features.js`), trees' `dirt_provider` / `force_dirt` (below-trunk
  rule), huge mushrooms' soil, `disk`'s state provider, `forest_rock` (block blob), `ice_spike`.
- **Block tags 26.1 made out of code** (which blocks support a cactus, kelp, nether roots…): `legacy/code-tags.js`, generated by
  `tools/vtest/gen-code-tags.mjs` from 26.1.2's tags (names only), is used where the data has no such tag. Not the bubble
  column ones: in 1.21 a finished chunk's water over magma stays water.
- **Lakes** start at their origin (26.1 moved them by −8, −8).
- **The Nether's climate**: its router reads the overworld's `temperature`, `vegetation` and `offset` noises; a legacy random
  source swaps them in code for the legacy noises (seed + 0, seed + 1; first octave −7, two octaves of 1) and a flat offset.
- The old save layout (`world/region`, `world/DIM-1`, `world/DIM1`) is found by the tools (`dims-common.mjs`, `refgen-dims.mjs`).

| Test | 1.21.11 |
|---|---|
| stripped, 256 chunks | 99.99995% (the same 13 flowing-water blocks) |
| carvers, 256 chunks | 99.99965% (89, fluid ticks); stored biomes 100% |
| determinism set, features + structures (3 runs) | runs differ at 0.157%; fixed blocks 99.97183% (9,842 differ: the deep dark's sculk and the jungle canopy at −86,6, decoration order) |
| structure starts (`struct`, 1,214 chunks) | 27 / 27 |
| Nether / End terrain | 100% / 100% (stored biomes 100%) |
| Nether / End features | 99.96302% (feature blocks 98.619%; the rest crimson / warped forest order) / 100% |

#### 1.21.9 and 1.21.10 (2026-12-14, this PC) — `TOOLS_DIR=~/seedcraft-mc-data/mc-<version> VERSION=<version>`
They share one worldgen fingerprint (1012629874), not 1.21.11's: their worldgen data differs from 1.21.11's only in the
biomes' effects (colours and sounds as numbers, before 1.21.11's environment attributes; `assets.js` reads both), and their
biome parameter tables are the same as 1.21.11's and 26.1.2's (`gen-biome-params.mjs` now keeps only the oldest of a run of
identical older tables, so the patch is stored as `1.21.9`). No code change was needed. Each was checked against its own
server with the same worlds as 1.21.11 (`stripped`, `no-features-structures`, `struct`, `det1..3`, `dims-nfs`, `dims-feat`):

| Test | 1.21.9 | 1.21.10 |
|---|---|---|
| stripped, 256 chunks | 99.99995% (the same 13 flowing-water blocks) | the same |
| carvers, 256 chunks; stored biomes | 99.99965% (89, fluid ticks); 100% | the same |
| determinism set, features + structures (3 runs) | runs differ at 0.141%; fixed blocks 99.96000% (13,980 differ) | 0.131%; 99.96819% (11,119) |
| structure starts (`struct`, 1,214 chunks) | 27 / 27 | 27 / 27 |
| Nether / End terrain (stored biomes 100%) | 100% / 100% | 100% / 100% |
| Nether / End features (`dims-feat`, every `FEAT_RECTS` rectangle) | 99.84670% / 100% | 99.91427% / 100% |

What differs is the same as in 1.21.11: the deep dark's sculk (21,−22..24,−19: 10,424 in 1.21.9's runs, 4,914 in 1.21.10's;
1.21.11's runs had 4,072 there and 4,660 at −86,6) and decoration order in the jungle (−137,135) and the Nether's forests.
How much of it shows depends on the order the server's threads happened to decorate in, which the three runs share by
chance. The Nether's lower figure is the basalt deltas at 41,−59..46,−54, which 1.21.11's `dims-feat` world is missing
(36 chunks): there the server's own runs differ by about 2% from each other (three 1.21.9 runs), and the port matches each
run at 99.06–99.47% (1.21.9), 99.79% (1.21.11, a run made now) and 99.47–99.60% (26.2, two runs); 26.3 99.99%. Basalt
columns and the delta feature cross chunk borders, so their result is the decoration order's.

#### 1.21 to 1.21.8 (2026-12-14, this PC) — `TOOLS_DIR=~/seedcraft-mc-data/mc-<version> VERSION=<version>`
Five sets of worldgen data: 1.21 = 1.21.1, 1.21.2 = 1.21.3, 1.21.4, 1.21.5, 1.21.6 = 1.21.7 = 1.21.8. The versions in a set
have the same worldgen classes too (by Mojang's mappings: every method's name, signature and source
line span under `levelgen` and `biome`), so one server stands for its set (1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.8). What
changed, all switched by version or by the data:
- **The router before 1.21.9** has `initial_density_without_jaggedness` instead of `preliminary_surface_level`:
  NoiseChunk.computePreliminarySurfaceLevel walks down from the top of the noise in cell-height steps to the first y where it
  is above 0.390625, else Integer.MAX_VALUE (`legacy/terrain.js` initialSurface; the int sums that use it wrap as in Java).
  The aquifer then samples every height (its skip above the highest surface came with 1.21.9).
- **Before 1.21.2** a biome's carvers are `{air: [...]}`, and `seagrass_simple` is placed on the carving mask of the liquid
  carvers, which no biome has: always empty (`legacy/data.js`: a count of 0). The spawn search's fitness weighed distance
  differently: (long) (10000F² × ((x² + z²) / 2500²)²) + the climate's fitness, not × 2048² + x² + z²
  (`seedfinder/spawn.js` spawnFitness).
- **1.21.5's place_on_ground decorator** (leaf litter around trees) doesn't check the heightmap; 1.21.6 added that.
- **alter_ground** (podzol under big spruces) replaced only `#dirt` before 26.1 made the check data (Feature.isGrassOrDirt;
  `legacy/data.js`). This also fixes 1.21.9 to 1.21.11 (1.21.11's determinism set 99.97183% → 99.97242%).
- Biome tables: 1.21–1.21.3, 1.21.4, and 1.21.5–26.1.2 (stored as patches `1.21`, `1.21.4`, `1.21.5`).
- The `refgen-*` scripts write `pack_format` before 1.21.9 and an empty carver map before 1.21.2 (`tools-dir.mjs` packVersion).

| Test | 1.21.1 | 1.21.3 | 1.21.4 | 1.21.5 | 1.21.8 |
|---|---|---|---|---|---|
| stripped / carvers, 256 chunks | 99.99995% / 99.99965% | the same | the same | the same | the same |
| stored biomes | 100% | 100% | 100% | 100% | 100% |
| determinism set (3 runs) | 99.96052% | 99.96810% | 99.95090% | 99.98130% | 99.96988% |
| structure starts (1,214 chunks) | 27 / 27 | 27 / 27 | 27 / 27 | 27 / 27 | 27 / 27 |
| Nether / End terrain | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% | 100% / 100% |
| Nether / End features | 99.86981% / 100% | 99.89739% / 100% | 99.89251% / 100% | 99.93637% / 100% | 99.90210% / 100% |
| spawn chunk / exact x, z (9 seeds) | 9 / 9, 9 / 9 | 9 / 9, 9 / 9 | 9 / 9, 9 / 9 | 9 / 9, 9 / 9 | 9 / 9, 9 / 9 |
| finder vs `/locate` | 66 / 66 (seed 1) | | | 66 / 66 (20261130) | |

What differs is the same as in 1.21.9–1.21.11: the deep dark's sculk (21,−22: 5,970 to 11,280 depending on the runs), the
jungle's and the Nether forests' decoration order, and up to 1.21.4 some granite / diorite / andesite blobs where two
chunks' ores meet (−194,−46, 19,96, −130,42: every block of them is order-dependent). Seed finder: `logic-test.mjs` 25 / 25
on 1.21.1. Determinism sets of the versions already supported: 26.3 99.97675%, 26.2 99.97264%, 26.1.2 99.97876% (unchanged),
1.21.11 99.97242%, 1.21.10 99.96878%, 1.21.9 99.96058% (the podzol fix). Spawn checks of 26.2, 26.1.2 and 1.21.11 with the
same nine seeds: chunks 9 / 9, x and z 9 / 9 each; y is one of the server's own values (the runs disagree on 3 of them).

#### 1.20.x (2026-12-14, this PC) — `TOOLS_DIR=~/seedcraft-mc-data/mc-<version> VERSION=<version>`
Four sets of worldgen data, each with the same worldgen classes (by Mojang's mappings): 1.20 = 1.20.1, 1.20.2, 1.20.3 =
1.20.4, 1.20.5 = 1.20.6. The generator needed nothing new; reading their data did:
- **Folders**: before 1.21 the data folders are plural (`structures/`, `tags/blocks/`, `tags/fluids/`). `demo/jar.js` lists a
  jar's entries under the 1.21 names (modernName), and `tools/version-facts.mjs` extracts them that way.
- **Providers**: before 1.20.5 bounded int and float providers wrap their bounds in `value` (`legacy/data.js`).
- **Short grass** is `minecraft:grass` before 1.20.3: the block registry (`surface.js` STATES.id) and the region reader take the
  new name, and the renderer draws an older jar's `grass` model for it (`exact.js` resolveName).
- Biome table: 1.20 to 1.21.3 share one (patch `1.20.1`).

Checked against each set's server (seed 20261130; worlds as for 1.21): stripped and carvers as 1.21 (99.99995% / 99.99965%;
1.20.2 and older 99.99964%, one more fluid-tick block), stored biomes 100%, structure starts 25 / 25 (no trial chambers
before 1.21), Nether / End terrain 100%.

Features match chunk by chunk, but the determinism set is lower than 1.21's because **the 1.20 server decorates chunks in
another order**. Decorated alone, the port's trees, ores and plants in the chunks that differ are the server's exactly. The
inferred order (`deco-order.mjs`): 1.21's servers decorate the later of two neighbours mostly at +x / +z, i.e. in request
order, as the port does; 1.20's order is close to symmetric (deterministic enough that all three runs often share it). Example: a jungle tree at
−2191, 63, 2163 stands on gravel in 1.20.4 and 1.20.6 (the tree was placed first, a neighbour's gravel blob replaced the dirt
under it later), and isn't there in 1.21 or in the port (the gravel came first, so the sapling check fails). Requesting the
chunks in the order of a hash set of their positions (`--prewarm … --porder=hash`) brings the jungle from 16,150 to 12,197
mismatches, so the 1.20 order isn't simply that either. The **stable** score (`feature-diff.mjs --stable`) leaves out blocks
the port itself gets differently when decorated in another order (rectangles backwards, neighbours z-major), on top of the
blocks the server runs disagree on:

| Version | determinism set (fixed blocks) | stable blocks |
|---|---|---|
| 1.20.6 | 99.85874% (49,291 differ) | 99.96621% (11,766) |
| 1.20.4 | 99.88645% (39,603) | 99.97453% (8,865) |
| 1.20.2 (`--leafdist=off`) | 99.87249% (44,481) | 99.96717% (11,426) |
| 1.20.1 (`--leafdist=off`) | 99.89123% (37,935) | 99.97833% (7,543) |
| 1.21.1 for comparison | 99.96052% (13,793) | 99.98858% (3,979) |

Nether features (`dims-feat`): 1.20.6 99.61478%, 1.20.4 99.63463%, 1.20.2 99.63605%, 1.20.1 99.67991% (1.21.1: 99.86981%).
Most of it is huge crimson and warped fungi standing elsewhere: their placement (`count_on_every_layer`) reads blocks that
neighbouring decorations wrote, and HugeFungusFeature / NetherForestVegetationFeature are the same code as 1.21's. End:
100% (1.20.1: 3 fire blocks with another age). Spawns: chunk 9 / 9 and the exact block's x, z 9 / 9 for each of the four
(y as in 1.21: one of the server's own). Finder vs `/locate`: 63 / 63 (1.20.4 seed 1, 1.20.1 seed 20261130).

What the stable score still counts is order too: the jungle, the deep dark's sculk and ore blobs at chunk borders, as in
1.21. Before 1.20.3 the server can't freeze ticks (`/tick freeze` came in 1.20.3), so its leaves update their distance after
generation: `--leafdist=off` compares leaves without it.

The Explorer generates an older version exactly only once it is listed in `version.js` EXACT_LEGACY_VERSIONS (by the
fingerprint of its worldgen data, `exact.js` worldgenFingerprint: the data can't name its version), after it matched its
server at the level 26.x does. The other engine tools (structure finders, seed finder, spawn, speedrun) offer the same
versions (`src/data/versions.ts`, which lists each version people pick, including those that share data).

#### World spawn and the tools before 26.3 (2026-12-14)
Climate.SpawnFinder (1.21.x; read through Mojang's mappings) is the same search as 26.3's NoiseSpawnFinder (0, 0, then the
spirals 512..2048 by 512 and 32..512 by 32, fitness × 2048² + x² + z²), with `spawn_target` points of climate parameters
instead of density functions: the router's climate functions are sampled (cast to float), depth is asked as 0 and the
point's offset adds offset². MinecraftServer.setInitialSpawn's 11 × 11 spiral and PlayerSpawnFinder.getSpawnPosInChunk are
the same as 26.3's. `seedfinder/spawn.js` legacySpawnSource maps the parameters; `demo/spawn.js` and the seed finder's
SeedCtx use it, and the seed finder samples the older climate functions itself (legacy/density.js, one at a time).

Checked with fresh worlds of nine seeds per version (`refgen-features.mjs <seed> spawn none`: start, stop, read level.dat):
- `tools/seedfinder/spawn-test.mjs` (VERSION=, TOOLS_DIR=): the spawn chunk 9 / 9 in 1.21.9 and in 1.21.10; the pruned
  search = the plain one for 20 random seeds.
- `tools/vtest/spawn-test.mjs --full` (the /spawn/ tool's and the Explorer marker's exact block): x and z match every
  level.dat; y matches unless the server's own runs disagree with each other. The block's height is the top of the column when
  the server picks it, and a neighbouring chunk's tree may or may not have been placed by then: seed 2026 gave y 118 in one
  run and 123 in another, seed 42 gave 71 and 80, and 20261130 gave 111 and 122. The port always gives one of the server's
  values (123, 80, 111).
- `tools/seedfinder/logic-test.mjs` (the seed finder's shortcuts against the full older engine): 40 / 40 seeds, 20 / 20 with
  scores (`k`), 6 / 6 in exact-spawn mode.
- `/locate` (`locate-ref.mjs` now skips structures and biomes the version's data doesn't have, such as 26.x's abandoned camps;
  it runs the folder's own server jar): `finder-api-test.mjs` (VERSION=) 1.21.9 seed 20261130: 66 / 66;
  1.21.10 seeds 1 and −4172144997902289642: 66 / 66 each (all in the nearest-5 list too).

### Browser integration (demo/exact.js)
First written for the 2026-12-01 integration; the later sections (Performance, the 3D pipeline, integrity) supersede it where
they differ: features and structures are now on by default (`#nofeatures`, `#nostructures` turn them off), the exact pipeline's
jobs are handed out by `demo/conductor.js`, and 26.4 data runs the exact generator.
- jar.js fetches `data/minecraft/worldgen/**` + `tags/{block,fluid,worldgen/*}` (`CACHE_VERSION` in jar.js, 6 today; an older
  cache is topped up, ~1300 files / 0.4 MB). main.js packs `data/**` into one buffer (exact.js `packWorldgen`) for the workers' sync loader.
- assets.js registers every block's default state + every state spelled out in the worldgen JSON, reduced to render-relevant
  properties (`renderKey`, `payload.renderProps`), and (since 2026-12-07) every combination of those properties (`renderStates`);
  quads are shared between states with the same model (29.6k states, 93k quads; was 2224 / 18.7k, when states set by code fell
  back to the default look). Faces hold a 15-bit quad index plus 12 more bits for quads at or above `QUAD_LOW` (assets.js
  `quadCode`, shaders' `quadOf`). Workers map vanilla STATES ids → renderer ids (exact key, else best property match).
- Workers: 'gen' jobs (by 4x4-chunk region) make a chunk once and return its 4 edge strips; the mesh job runs on the worker
  holding the chunk once its 8 neighbours exist, with their strips from the main thread. Tint table: column 16 + vanilla biome
  id, per-chunk 16-entry palette uniform (`uPal`). LOD heights: final_density at cell corners every 8+ blocks (~0.3 ms/column;
  preliminary_surface_level is cheaper but up to ~15 blocks low). Map: point-path surface biome per pixel + 9x9 height grid.
- `#approx` forces the approximate generator. (At the time `#features` turned on demo/vanilla/decorate.js; it is on by default now.)
- Check: `__demo.column(x, z)` in the page returns a column's states as the workers generate it (6/6 columns = Node = server).

### Performance (2026-12-01) — every change bit-exact (suite.mjs + golden-test.mjs against a frozen copy of the earlier code)
```
node suite.mjs [quick]                 # the whole exactness suite, one line per test (incl. feature-diff with/without structures)
node golden-test.mjs <old vanilla dir>  # blocks / heightmaps / biomes / final density / router / base columns / point biomes vs a frozen copy
node stage-bench.mjs [seed] [n]         # steady ms/chunk per stage (VANILLA=<dir> benches another copy; X=, Z= move the area)
browser/: make-pack.mjs + bench.html?workers=N[&w=deco-worker] (generator only, in Chrome workers), demo-bench.mjs (time to a full
view of the real demo; COLD=1 forgets the IndexedDB chunk cache), fps.mjs (frame times), wprof.mjs (CPU profiles of every worker)
run against headless Chrome with --remote-debugging-port=9333 and serve.py on :8799.
```
- density.js: pointwise sub-trees (unary/binary/const/clamp/range_choice/lerp/interval_select/round) are wrapped in FusedSampler:
  one generated loop (new Function) per sub-tree; interpolated leaves sharing a cell grid are filled cell by cell inside that loop
  (same z→x→y-accumulation rounding as fillCell), other leaves are sampled in the per-node order, so cache cells see the same
  volumes. Point path unchanged. Without eval (CSP) the per-node path runs.
- noise.js: perlin.wat (tools/vtest/wasm, `node build.mjs` re-embeds it) — bulk octave loop and NoiseStack.get in WebAssembly f32/f64
  arithmetic (Java float rounding natively, same operation order). y terms hoisted per call in the JS fallback (NO_WASM=1).
- biomes.js: RTree searched over flat typed arrays; chunkZoom(cx, cz) for the material rules (per-chunk fiddle/neighbour tables, lazy
  neighbour chunk biomes in the old order so RTree lastResult ties are unchanged) + biome-presence bitsets per quart column.
- surface.js: runs of biome conditions in a sequence become one biome switch; biome conditions skip the zoom for block columns whose
  reachable quart columns hold none of the set. carvers.js skips unmarked mask columns. beardifier.js culls pieces > 12 blocks away
  per column (their terms are exactly 0).
- ms/chunk (Node, one thread, base chunk = biomes+fill+rules+carvers): 35–40 → ~15 (fill 15 → 6, rules 13 → 5, carvers 3 → 2.5).
- Browser: worker count min(8, cores/2) (#workers=N): the decorated pipeline stops scaling at ~6 workers (memory bandwidth), more
  workers only starve the main thread. LOD heights sample one corner-grid volume (SamplerContext cornerGrid) instead of a column
  each (3–5× faster, identical values). Finished chunks persist in IndexedDB (demo/chunk-cache.js; key = GENERATOR_VERSION + data
  fingerprint + seed + pipeline flags; #nochunkcache disables) — bump GENERATOR_VERSION in exact.js whenever output changes.
- Features/structures in the browser: decorate.js shared mode with bounded memory (features/world.js packs idle records per section,
  4/8-bit palettes, ~27 KB; ≤ 200 records, 12 unpacked per worker); a chunk whose record was evicted after neighbours wrote into it
  is rebuilt in isolation (never re-decorated in the shared world). Gen jobs are routed by 8×8-chunk region in features mode.
- Browser loading details: worker jobs run strictly one after another (worker.js queue), so a job's IndexedDB read can't be undone by
  another job evicting what it read; reads are batched per 8×8-chunk region in one transaction; mesh/relight jobs always try the disk
  for their own chunk (another worker may have made it); the feature-stage set-up is only awaited when a job must generate; the
  data pack is sorted so the cache fingerprint doesn't depend on how the files were loaded. Relights wait until all wanted
  neighbours are on the GPU (≈1 per chunk, 6–15 ms). The page shows a neutral loading screen until the real data is installed (the
  procedural stand-in world only if that fails / #procedural, labelled); old map tiles stay drawn until new ones cover the view.
  Game data whose overworld density functions this port doesn't implement (exact.js unsupportedWorldgen; at the time
  26.4's `upscale`, ported since: see Game versions) gets the approximate generator with a status line.

### 2D map speed (2026-12-08)
```
node map-exact.mjs <old demo dir>       # map tiles (ids, heights, pixels) + point biomes vs a frozen copy of demo/: must be identical
node map-profile.mjs [seed] [bpp,...]   # a tile's time: height grid, climate functions, biome search, pixels; distinct quarts
node map-ab.mjs / map-parts.mjs         # batched climate path vs the per-point one; noise batches vs search
node map-startup.mjs · tree-share-test.mjs · map-threads.mjs · map-saved-bench.mjs · noise-many-bench.mjs
browser/map-timing.mjs <label>          # served build: first full screen, full detail, 10-screen pan there and back, memory
```
- A tile is 64x64 point samples (one per pixel) + a 9x9 height grid. At 4 blocks a pixel (the default view at 1080p) ~16 ms:
  climate ~60% (Perlin octaves in WebAssembly ~70% of that), heights ~25%, RTree search 10-20% (55% zoomed far out).
- Batched climate (density.js prepareMany, noise.js getMany, perlin.wat stackMany: lattice-cell reuse, 4-lane SIMD corners):
  1.1-1.3x per tile, bit-identical. A per-point memo keeps the point path as the fallback (misses: 0).
- Browser (1920x1080, 16 threads, machine shared with other agents, 2-3 runs each): first full screen ~0.5-0.75 s after the
  world generator's data, full detail ~2.0-2.6 s, both builds (worker start-up, ~400 ms to the first tile, dominates); pan of 10
  screens, each waited until at full detail: 1270-1420 frames before, 730-820 after; the pan back made 996 tiles again before,
  0-37 after (LRU, 0 fill-in frames). Repeat visit (saved tiles): full screen ~110-230 ms, full detail ~160-230 ms.
- Map-only workers start only after the first full screen and the block assets (earlier, they delayed the assets by >1 s).
- Round 2 (2026-12-08), each step checked with map-exact.mjs (26.3 and DATA=mc-26.4/vanilla), golden-test and suite quick:
  climate ties settled as the game stores them (map-tie-test.mjs: all 94 ties in the reference world's area = the server's
  stored biome; map-exact reports tie pixels apart); levels of 4^k blocks a sample, the coarsest at most ~3 CSS px;
  climate-batch-test.mjs (batched = point path, bit for bit); stackMany4 (4 points per SIMD lane, 4.7-7 ns an octave);
  spline as generated code; nearest biome from a 59,535-cell table (tree for 0.1-3% of samples); height columns cached
  between tiles and levels (map-heights-test.mjs). Node, one thread: biomes 5.0-5.8 ms a tile, tile with heights 7-9 ms;
  4 threads 1.5 M samples/s. Worker bundles (integrations/passthrough.mjs) and the shared cell tables: first full screen
  ~0.68x origin/main's in the same browser runs. Chrome workers on this PC run 3-5x slower than Node for the same code
  (a plain Math.fround loop: 2x), so judge absolute speed in a focused desktop Chrome.

### The 3D pipeline: one proto-chunk store (2026-12-02) — `demo/conductor.js`
```
node pipeline-bench.mjs [seed] [cx] [cz] [r] [workers]    # the pool simulated on one thread, per-stage times (PIPE=conductor: the store)
node pipeline-threads.mjs [seed] [cx] [cz] [r] [threads]  # the store with real worker threads; CHECK=2 replays the job order (must be 100%)
node lent-test.mjs [seed] [cx] [cz] [n] [--structures]    # decorate.js lent records vs shared mode, same order (identical)
node ab-bench.mjs <old vanilla dir> [seed] [cx] [cz] [n]  # an old copy of the generator vs this one, interleaved per chunk (noisy machines)
browser/entry-shots.mjs <label>                            # the way into 3D: zoom in on the map, screenshot + progress every SHOT ms
browser/load-timing.mjs: CLEARCHUNKS=1 forgets the finished-chunk cache (a first visit to the spot)
```
- Before: each worker decorated its own 8x8-chunk regions on its own proto-chunk world. A radius-10 view (317 chunks, 405 with the
  mesh ring) made 2331 proto chunks for 605 distinct ones (3.9x), 1159 decorations for 501, 317 terrain-stage previews on top,
  and left workers idle (regions hash unevenly; one worker had 0 of them). A mesh job whose chunk had left a worker's 64-chunk
  cache rebuilt it in isolation (25 proto chunks + 9 decorations).
- Now the main thread keeps the records (conductor.js) and lends the 3x3 around a decoration to whichever worker is idle (buffers
  transferred). Proto chunk once, decoration once; finals once their 9 decorations ran; stored biomes handed round; one shared
  block-state registry (surface.js STATES.share over a SharedArrayBuffer: the records' ids mean the same in every worker; needs a
  cross-origin isolated page, else the old path). The view's outer ring of chunks is meshed with its own edge standing in for the
  neighbours outside the view (re-meshed when those come): 501 proto chunks, 405 decorations, 317 finals for the view.
- Order: the decorator's shared mode in the page's order (dispatch order); pipeline-threads CHECK=2 shows the threaded result is
  exactly a sequential replay of that order. Decorations/finals are picked before proto chunks, nearest target first; a lent
  job only goes to an idle worker (one queued behind a map tile or far-view node held its records for seconds).
- Records and decorations start once the world generator data with all structure templates is in (before the block assets);
  zoomed in under 1800 on the map the target's chunks are made ahead. The 3D view opens (at 500 or closer) once every final
  chunk within 6.5 chunks of the target is on the GPU; meanwhile the map shows "Loading 3D... n%". Map tiles are cancellable
  mid-run and called off while it waits; far-view nodes only on idle workers (none while waiting, two in 3D).
- Node, seed 20261130, chunk (9, 1), r10, 8 simulated workers: CPU 88 s -> 28 s, slowest worker 43 s (10.7 s without the
  cache-miss rebuilds) -> 3.6 s. Browser (this shared, loaded machine): link into 3D, done 43.5 s -> 15.4 s from navigation;
  done - assets 35.8 s -> 1.7 s; the way in from the map: complete view 50 s -> 17 s after the zoom began.
- Left: the per-worker structure starts (each worker generates the village jigsaw etc. for the area: ~20% of CPU with 8 workers),
  JIT warm-up per worker, and the proto chunk itself (noise ~40%, material rules ~25%, carvers + aquifer ~25%).

### Entry, reveal, cave faces, far-view faces (2026-12-03)
```
browser/entry-shots.mjs <label>         # LINK=1 the 3D link from navigation, FLY=1 a fly view, KEEPCACHE=1 keeps the HTTP cache; prints the
                                        # first final chunk, in 3D, complete, the longest frame, job times per type and the page's memory
browser/cave-check.mjs [view…]          # each view drawn with / without the cave faces (__demo.caveDiff) and the far view whole / culled
                                        # (__demo.lodDiff): must be 0 differing pixels wherever the page hides them
browser/zoom-frames.mjs <label> [dist…] # orbit cost at 130 / 500 / 1000 / 1500: intervals, GPU per pass (#gputime), tris, calls, far-view diff
starts-bench.mjs, world-setup-bench.mjs # a worker's structure starts for a view; a worker's ExactWorld set-up, cold
```
- Measuring on this PC: runs are bimodal. With ~1 GB of RAM free the page pages to disk and jobs take 10-20x longer (proto
  chunks 0.7-1.4 s instead of ~100 ms, CPU near idle); and with the HTTP cache cleared, 8 starting workers' ~100 module requests
  each can stall on the local server for tens of seconds. entry-shots waits for free RAM (scratch memgate), KEEPCACHE=1, and
  prints `jobs`: compare only runs whose proto average is ~100-130 ms.
- What the visitor waits for (desktop, before -> after, ms; zoom: from the zoom's start; link: from navigation):

  | | first final chunk | 3D opens | view complete | longest frame |
  |---|---|---|---|---|
  | zoom in from the map | 5491 -> 5917 | 10981 -> 7895 | 12573 -> 13373 | 100 -> 50 |
  | 3D link | 8870 -> 7044..8474 | 16957 -> 13793..15139 | 16262 -> 16167..21402 | 867 -> 851 |
  | fly link | 8401 -> 7293 | (fly) | 15434 -> 15475 | 617 -> 700 |
  | phone link (412 px, CPU x4) | 81077 -> 74446 | 85426 -> 78836 | 84001 -> 107225 | 851 -> 784 |

  The hand-off now waits for the 39 chunks within 3.5 chunks (was 133 within 6.5) and the far view around the target (made
  alongside on 2 reserved workers, half the pool once those chunks are in); the rest dissolve in nearest first. Where the
  time goes (jobs, link): proto 61 s of worker CPU, far view 29-37 s, deco 17 s, meshes 15 s, finder 5 s, map 3 s: 8 workers
  are busy ~15 s. The whole radius isn't faster: that needs less work per proto chunk (below).
- "Chunky" was the pop: the far view dissolved out under a new chunk while the chunk itself (trees, houses) appeared at once,
  chunk by chunk in the order the workers finished. Both now dissolve with complementary screen-space patterns on one clock
  (every pixel shows one of the two: no gap, no pop; off under prefers-reduced-motion). Frame sequences: scratch shots-f2-*.
- Cave faces (world.js CAVE_KEY): per chunk, flood-fill from every cell with sky light through non-opaque cells; faces open only
  to other air are keyed apart; connection through a neighbour comes back through the relight ring (innerConn / padConn). Skipped
  unless the camera is underground or within 10 blocks above the ground under it. From above 0 differing pixels (hero, hills,
  nether, End); 4-6% fewer faces from above (the section BFS already hid most cave sections); in the fly cave view they are drawn.
  Nether and End aren't split.
- Far view: nodes were already cave-free (lod-voxel fills unlit air). Quads come face by face, so only directions that can
  face the eye are drawn (4-8% fewer triangles), and nodes clear of every exact chunk use the plain shader. 0 differing pixels.
  Zoomed out (desktop) the GPU frame is ~25-35 ms: far view 14-24 ms (noisy), exact chunks still on the GPU ~8 ms.
- "The world goes weird" (2026-12-07; seed -5200902169464733161, 5670, -2223, dist 220, tilt 0.9, yaw 0.3): not the cave
  faces (caveDiff 0 there) nor the far view (lodDiff 0) but the section walk (7a272a2): columns without a chunk past the
  render radius counted as closed, so an orbit camera swung out past the disc of loaded chunks (its own column empty) seeded
  nothing, drew no chunk, and the far view was hidden under them: sky with dark bits. Empty columns are now always open.
  cave-check.mjs has the spot at 6 yaws and `__demo.cullDiff` (all sections vs walked) in every view: before, 5 of 6 yaws
  drew 0 faces (~1.03M px differ); after, 0 px. Open: `out` shows ~100-140 px of caveDiff as 1-px lines on the seam
  between the outermost exact chunks and the far view (cave faces seen through the crack); pre-existing, not a hole.
- Left: structure starts are made in every worker (Node, 8 simulated workers vs 1: 83 s vs 63 s of CPU for the r10 view; a start
  is a graph of piece objects with template references: sharing needs a serialiser per piece type); the density / aquifer core
  in WebAssembly; JIT warm-up per worker; occlusion for the far view (HiZ from the last frame's depth) and a cheaper far-view
  fragment shader; dropping exact chunks from the draw when zoomed far out.

### Generator integrity + far-coordinate sweep (2026-12-01, the "desert disk" report)
- Report: seed 20261130 at x −2,490,822 z 11,496,765 showed a circular desert inside forest. Not reproducible with the current
  generator: Node, the browser workers (fresh profile, reload from IndexedDB) and the server all give forest/plains/river there
  (server diff of 16×16 chunks: terrain 99.99993%, full pipeline 99.81%). The user's downloaded client.jar is **26.4-pre-2**
  (minecraft:upscale → approximate stand-in, correctly labelled). The page could, however, show chunks that were not made by
  the current exact generator: (1) the IndexedDB chunk cache was keyed by a hand-bumped GENERATOR_VERSION — today's many
  generator edits (served live by the dev server) kept the same key, so chunks stored by an intermediate build were shown
  forever, in the disk of chunks loaded at that time; (2) a worker whose ExactWorld constructor threw silently became an
  approximate world, and its mesh/relight jobs painted approximate chunks among exact ones; (3) a failed feature-stage set-up
  (dynamic import) silently produced undecorated chunks that were cached as final.
- Fixes: cache key = version tag + **fingerprint of the generator source** (demo/code-fp.js crawls exact.js's import graph;
  comment lines are skipped when finding imports, but the hash covers every module's whole text, comments too) + full-byte data fingerprint + seed + flags; every entry carries its full key and is checked on read (malformed /
  foreign entries ignored). world.js makeWorld never falls back: UnavailableWorld answers `exactUnavailable`; runJob tags every
  answer with the generator id; main.js checkGenerator drops answers from any other generator and switches the whole page to
  the approximate world with a status line when a worker can't run exact. Feature set-up retries, then reports unavailable.
- Seeds are 64-bit decimal strings end to end (demo/seed.js: Long.parseLong rules, else String.hashCode; the approximate
  generator folds to 32 bits).
- Sweep (`find-areas.mjs`, `sweep.mjs`, `refgen-features.mjs <seed> sweep[-terrain] …`): 26 areas, |x|,|z| up to 29M, seeds
  20261130, 1, −4172144997902289642 — results in evidence/sweep-*.md. Terrain/surface/carvers 99.9993–100% everywhere.
- **Jungles: decoration order, not the tree code** (2026-12-08; full pipeline 99.0–99.5%, feature blocks 90–96%). An earlier
  overlay experiment (trees_jungle with only trunk_vine or only cocoa: "the random sequence diverges after the first decorated
  tree") pointed at the decorators' draw count (trunk_vine: 4 × logs; cocoa: 1 + 4 per log within 2 of the lowest). The Java
  trace rules that out: `tree-probe-test.mjs` (probe/TreeProbe.java) places jungle_tree, mega_jungle_tree, jungle_bush,
  jungle_tree_no_vine, fancy_oak and birch_bees_0002 with the game's own classes on a synthetic world (flat, and with hashed
  logs, leaves incl. persistent ones, vines, grass, stone in the way), the port on the same world: 3,600/3,600 trees identical
  in placed-or-not, random numbers drawn (WorldgenRandom.getCount) and every block written. So Context.logs() (the trunk set
  incl. the below-trunk dirt when it is placed, ObjectArrayList sorted stably by y), leaves(), the HashSet orders, the
  foliage/trunk placers, cocoa/trunk_vine/leave_vine and updateLeaves all match; nothing shuffles or re-sorts the positions.
  Heightmaps match too: on the 4,898 columns of −137,135..−132,140 where every block agrees with all three server runs, all
  four saved heightmaps equal the port's. What's left is order: a jungle chunk tries 50–51 trees_jungle positions on one
  random stream, and each try's draws depend on what is already there (OCEAN_FLOOR heightmap on a neighbour's canopy, the
  would_survive filters, mega trees failing getMaxFreeTreeHeight on a neighbour's log or vine), so one neighbour decorated
  earlier or later changes every later tree of that chunk (and the birch trees after them in mixed chunks). Traced in
  −135,138: our trees_jungle sequence matches all three runs for five trees, including a full jungle tree at local 11,66,4
  (275 draws, every block equal), then the runs part from each other as well as from us; −134,139: our trees_jungle
  positions land on a mega jungle canopy a neighbour placed first (no tree), the server's on the ground (a tree), and the
  chunk's birch trees then shift. `--explain` only counts single-block, single-neighbour writes, so these cascades stay in
  "the port's" column (~2,200 of the jungle rectangle's fixed-block mismatches, ~195 of them tree/vine/cocoa blocks); they
  are the same class as the rest of the order differences, not a port bug. Making them match would need the server's
  decoration order, which isn't reproducible (see Decoration order above).

