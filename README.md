<div align="center">

# 🌱 Seedcraft

**Free, open-source tools for Minecraft: Java Edition seeds, worlds, players and servers, built on an exact port of the 26.x world generator that runs in your browser.**

The first tool is the **Explorer**: any seed in your browser, with a map of the whole world, a 3D view down to single blocks, and a camera that flies into caves. More are on the way: a seed finder, structure finders, slime chunks, player and server lookups, and calculators.

[![Open Seedcraft](https://img.shields.io/badge/▶_Open_Seedcraft-3b8a3e?style=for-the-badge)](https://seedcraft.app/)
[![Open the Explorer](https://img.shields.io/badge/Open_the_Explorer-262a30?style=for-the-badge)](https://seedcraft.app/explorer/)

[![MIT licence](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Built with Astro](https://img.shields.io/badge/site-Astro-bc52ee)
![Engine dependencies: 0](https://img.shields.io/badge/engine%20dependencies-0-success)
![WebGL 2](https://img.shields.io/badge/WebGL-2-990000)
![Minecraft 26.3 and 26.4](https://img.shields.io/badge/world%20generation-26.3%20%7C%2026.4-62b47a)

<a href="https://seedcraft.app/explorer/#seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7">
  <img src="docs/hero.webp" alt="A plains village beside a river, cherry groves on the left, in the 3D view" width="100%">
</a>

<sub>Seed <code>20261130</code>, the village at 150, 30. <a href="https://seedcraft.app/explorer/#seed=20261130&x=150&z=30&dist=130&tilt=0.3&yaw=0.7">Open this view →</a></sub>

</div>

> [!NOTE]
> **Unofficial.** Not an official Minecraft product, and not approved by or associated with Mojang or Microsoft.
> Minecraft is a trademark of Mojang. This repository contains **no game files**: see [Game data](#-game-data).

## 🧰 The tools

| | |
|---|---|
| **Seeds and worlds** | [Explorer](https://seedcraft.app/explorer/) · seed finder, structure finders, slime chunks, spawn and strongholds, speedrun seeds, seed cracker, seed-aware loot (coming soon) |
| **Players** | player lookup (UUID, skin in 3D, cape, `/give` for their head); a stand-alone 3D skin viewer (coming soon) |
| **Servers** | server status, blocked check, MOTD preview |
| **Calculators and more** | nether portal, enchant order, circles and spheres, versions and notes, schematic viewer (coming soon) |

## ✨ The Explorer

<table>
<tr>
<td width="50%" valign="top">

### 🗺️ The whole world on one map
Zoom from single blocks out to the 60-million-block world border. Every structure is placed exactly where the game puts it for your seed, with its biome checks.

</td>
<td width="50%" valign="top">

### 🧊 Real 3D, real blocks
The terrain comes from a port of the game's **26.3 and 26.4 world generators** (whichever version the game data is): noise, biomes, surface rules, caves, ores, trees, plants and jigsaw structures. It's checked block by block against the official server.

</td>
</tr>
<tr>
<td valign="top">

### 🦇 Fly into caves
Press <kbd>F</kbd> and fly underground through cheese caves, aquifers, lush caves, dripstone and the deep dark.

</td>
<td valign="top">

### 📱 Works on phones
Pinch to zoom, twist to turn, slide two fingers to tilt, and use the on-screen pad to fly.

</td>
</tr>
<tr>
<td valign="top">

### 🔎 Find structures
Villages, outposts, mansions, monuments, temples, ruins, shipwrecks, portals and more. Jump to the nearest one in one click.

</td>
<td valign="top">

### 🔗 Share any view
Every view has its own link: seed, position, zoom, angle, even a fly camera.

</td>
</tr>
</table>

<table>
<tr>
<td width="62%"><img src="docs/map.webp" alt="The 2D biome map with structure labels"></td>
<td width="38%" rowspan="2" align="center"><img src="docs/mobile.webp" alt="A village in the 3D view on a phone" width="260"></td>
</tr>
<tr>
<td><img src="docs/caves.webp" alt="A lush cave, seen from the fly camera"></td>
</tr>
</table>

## 🚀 Quick start

**Online:** open **https://seedcraft.app/** for every tool, or **https://seedcraft.app/explorer/**, type a seed, and explore.

## 🛠️ Develop

The site around the Explorer (the landing page, the tool pages, the shared layout, the sitemap) is built with [Astro](https://astro.build/). You need Node.js 22.23 or newer and a browser with WebGL 2.

```sh
git clone https://github.com/mrdarrengriffin/seedcraft.git
cd seedcraft
npm install
npm run dev              # → http://localhost:4321/ (the Explorer: /explorer/), reloads as you edit
npm run build            # → dist/, the whole static site
npm run preview          # serves dist/
```

The Explorer's engine (`demo/`) isn't bundled: it is served as it is and copied verbatim into `dist/demo/` (`integrations/passthrough.mjs`). Working on the engine alone needs no Node at all: `python serve.py` serves the repository with the right headers and the engine's development page is at http://localhost:8765/demo/. `python serve.py 8765 --prod` serves the built `dist/` with the site's caching.

Adding a tool: see [CONTRIBUTING.md](CONTRIBUTING.md).

> [!TIP]
> The site is static apart from three small JSON APIs. seedcraft.app is served by Cloudflare Workers static assets (`wrangler.jsonc`: `dist/`, headers from `public/_headers`, rewrites from `public/_redirects`); `worker/index.ts` answers only `/api/*` (player lookups, server pings, Mojang's blocklist). Any static host that can send the COOP/COEP headers can serve the rest; locally, `npm run build` then `npm run dev:worker` runs it all. Module workers need `http://`, so opening a page as a `file://` won't work.

## ⌨️ Controls

| | Mouse / keyboard | Touch |
|---|---|---|
| **Pan** | Drag, or <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> | Drag with one finger |
| **Zoom** | Wheel, or <kbd>+</kbd> <kbd>−</kbd> | Pinch |
| **Turn** | Right-drag or <kbd>Shift</kbd>-drag, or <kbd>Q</kbd> <kbd>E</kbd> | Twist two fingers |
| **Tilt** | Right-drag up and down | Slide two fingers up or down |
| **Map · 3D · Fly** | <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd>, or <kbd>F</kbd> to fly | Buttons at the bottom |
| **Fly** | Mouse looks, <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move, <kbd>Space</kbd> / <kbd>Shift</kbd> up and down, hold <kbd>R</kbd> for speed | Drag to look; pad to move |
| **Interface** | <kbd>P</kbd> panel · <kbd>F1</kbd> hide all · <kbd>F2</kbd> screenshot · <kbd>F3</kbd> debug · <kbd>Esc</kbd> close | Controls sheet |

<details>
<summary><b>🔗 Link parameters</b></summary>

<br>

Everything after `#` in the URL, for example `#seed=123&x=200&z=-40&dist=300`:

| Param | Meaning |
|---|---|
| `seed` | World seed: a signed 64-bit number, or any text (hashed the way the game does it, with Java's `String.hashCode`) |
| `x`, `z`, `dist`, `yaw`, `tilt` | Camera position, distance, heading and extra tilt |
| `dim` | `overworld` (default), `nether` or `end`. Nether x/z are overworld x/z ÷ 8; the Nether is cut at `cut` so its roof doesn't hide the caverns |
| `fly=x,y,z,yaw,pitch` | Start in the fly camera |
| `fov` | 3D field of view, 30–110 |
| `far` | Far view in chunks: `0` (off), `32`, `64`, `128`, `256` or `512` (default 256; 128 on phones) |
| `cut` | Nether only: leave out everything above this Y (default 100), so the roof doesn't hide the caverns |
| `version` | `release`, `snapshot` or a version id to read from Mojang |
| `workers` | Number of worker threads |
| `procedural` | The procedural stand-in world (no game data) |
| `approx` | The approximate generator, even when game data is loaded |
| `tint`, `nofeatures`, `nostructures`, `nochunkcache`, `norelight`, `nocull` | Debugging switches (`nocull`: draw every section, no occlusion culling) |
| `gputime` | GPU time per render pass, in `__demo.gpuMs` |

</details>

## 🧱 Game data

The explorer draws the world with the game's own block textures, models and structure templates, and generates terrain from the game's world-generation data. **None of those files are in this repository.** At runtime the browser reads them from the official client jar in one of two ways:

- **From Mojang's servers.** `demo/jar.js` reads the jar's table of contents, then fetches only the entries it needs with HTTP range requests: about 7 MB of a roughly 40 MB jar.
- **From your own copy.** Pick or drop `.minecraft/versions/<version>/<version>.jar` on the page.

The world generator's data (about 0.4 MB) is read first, so the 2D map starts drawing while the rest downloads. What it extracts is cached in your browser's IndexedDB and never uploaded anywhere. Without game data the explorer still works: it shows a procedural stand-in world with its own textures and pixel font.

## ⚙️ How it works

```mermaid
flowchart LR
    jar[("Client jar<br/><sub>Mojang or your copy</sub>")] -->|HTTP range reads| assets["Block models, textures,<br/>worldgen JSON, templates"]
    assets --> idb[("IndexedDB")]
    seed(["Seed"]) --> workers
    assets --> workers["Worker pool<br/><sub>exact 26.3 / 26.4 generator</sub>"]
    workers -->|"biomes → noise → surface → carvers<br/>→ features → structures"| chunks["Chunks"]
    chunks --> cache[("Chunk cache")]
    chunks --> mesh["Light + mesh<br/><sub>12-byte instanced faces</sub>"]
    mesh --> gl["WebGL 2 renderer"]
    workers -->|"climate + heights"| map["2D map tiles"]
    workers -->|"density at noise-cell corners"| lod["Far terrain<br/><sub>voxel LOD, 2–64-block voxels</sub>"]
    lod --> idb
    lod --> gl
```

<details>
<summary><b>🧬 The exact generator, and how it's checked</b></summary>

<br>

`demo/vanilla/` is a JavaScript port of the game's 26.3 and 26.4 world generation. `vanilla/version.js` tells the two apart from
the loaded data (26.4: `upscale` density functions, no `default_block`) and switches the code-side differences: the one-pass
terrain builder, ice caves (biome table, crevasses, icicles), ore write order, leaf distances, `Mth.sin` rounding and more.
Other versions get the approximate generator.

- random sources and noise (float-exact)
- the density-function router and aquifers
- biomes, surface rules and carvers
- features in the game's exact decoration order
- structures (placement, jigsaw assembly, the beardifier, mansions, strongholds and monuments)

`demo/exact.js` runs it in Web Workers with the game's own worldgen JSON, with a WebAssembly noise kernel, and `demo/chunk-cache.js` keeps finished chunks in IndexedDB.

It's verified against the official game, not by eye:

| Stage | 26.3 | 26.4 (checked on 26.4-pre-2; pre-3's worldgen code and data are identical) |
|---|---|---|
| Noise, density functions | bit-exact | (same code paths, `upscale` added) |
| Stored biomes | 100% | 100% |
| Terrain + surface / + carvers | 99.99995% / 99.99965% of blocks | 99.99995% / 99.99965% of blocks |
| Full pipeline with features | 99.7–99.998% of blocks | 99.78% (spawn), 99.89% (ice caves) |
| Features + structures | 99.64% of blocks | 99.65% of blocks |
| Structure starts and pieces | 100% | (unchanged code; checked through the block diffs) |

**Expected differences.** What's left is the server's own nondeterminism or work done after generation, not generation:
- **Decoration order.** A chunk is decorated once its 3×3 neighbours have terrain, but which neighbour gets there first
  depends on the server's thread scheduling, and decorations that reach across a chunk border (big trees, ore blobs, dense
  crimson and warped huge fungi, two End city stair shapes at chunk borders) then overlap differently. Repeated server runs
  differ from each other the same way. The explorer decorates in a fixed order (each chunk once, undecorated neighbours x-major),
  so its result is deterministic and matches the server wherever the order doesn't matter.
- **Ticks after generation.** Flowing water and lava, water that met lava (obsidian), leaf distances and random-tick ice/snow.

- `tools/refgen.mjs` runs the official dedicated server for a seed, force-loads an area and saves it. `tools/anvil.mjs` reads the resulting region files.
- `tools/vtest/` compares the port with that reference, block by block, and covers RNG, noise, biomes, terrain, features and structures. Low-level reference values come from `tools/vtest/probe/`, which calls the game's own classes. `tools/vtest/NOTES.md` records how each stage was matched.

You supply the server jar and accept Mojang's EULA yourself. None of it is committed.

</details>

<details>
<summary><b>🏔️ The far view</b></summary>

<br>

Beyond the exact chunks the terrain is drawn the way [Voxy](https://github.com/MCRcortex/voxy) does it: coarse voxels of real
block states, out to the **Far view** distance (View panel, or `#far=`). They come straight from the world generator, without
generating chunks:

- The dimension's final density is read at the noise-cell corners every few blocks (where the game's interpolation needs no
  work), blended in between, and every voxel is solid, the sea (the Nether's lava sea) or air. Cliffs, overhangs, arches and
  the End's floating islands keep their shape (an End voxel is solid if any point inside it is, so small islands survive far
  away); caves the sky can't reach are filled in.
- Every voxel holds a block state: the column's top block (a per-biome stand-in for the surface rules), its under-layer, then
  stone or deepslate; water, lava and ice; leaves over forests (trees close up, a canopy layer further out).
- Six detail levels, voxels of 2 to 64 blocks, in a quadtree around the camera, picked by how big a voxel would look on screen.
  A node is 32 × 32 voxel columns, meshed into merged rectangles of one block state.
- The rectangles are drawn with the blocks' own textures and biome tints, tiled once per block, with the mip level taken from
  the untiled coordinates (as Voxy's shader does), so distant faces fade to the texture's average instead of shimmering. Water
  is translucent over its floor, as in the exact chunks.
- A node takes 2–25 ms in a worker. Nodes in view load first, before the exact chunks; the rest after them. The voxels are kept
  in IndexedDB, so a revisit only meshes.
- Exact chunks replace the far terrain where they are drawn, pixel by pixel; skirt faces close the seams where the exact ground
  is lower, and where a neighbouring node of another detail level is.

</details>

<details>
<summary><b>📁 Project layout</b></summary>

<br>

```text
src/                     the site (Astro)
├── data/tools.ts        the tool registry: the landing grid, the tools menu, the search box and sitemap.xml come from it
├── layouts/Site.astro   every page but the Explorer: head and meta, top bar, footer with the disclaimer
├── components/          ToolsMenu, ToolGrid, ToolCard, SearchBox, Wordmark
├── lib/                 search.ts (what the search box understands), engine.ts (the engine's modules at run time)
├── pages/               index.astro (/), explorer/index.astro (/explorer/), 404, sitemap.xml, _template.astro
└── styles/site.css      shared look (the Explorer's tokens)
public/                  copied as-is: _headers, _redirects, sw.js, icons, og.jpg, robots.txt, site.webmanifest
integrations/            passthrough.mjs: serves and ships demo/ untouched
serve.py                 local static server (COOP/COEP; --prod serves dist/)
demo/                    the Explorer's engine, served at /demo/ (index.html: its development page)
├── ui.js, ui.css        interface: top bar, panel / bottom sheet, map controls, fly pad
├── main.js              scheduler, worker pool, WebGL 2 renderer, 2D map, cameras, input
├── jar.js               range-reads the client jar; IndexedDB cache
├── assets.js            block models and textures → GPU quad tables
├── exact.js             runs the exact generator in workers
├── lod-voxel.js         far terrain: voxel LOD nodes straight from the world generator (workers)
├── lod-view.js          far terrain: which nodes the view wants, their GPU buffers, the draw
├── vanilla/             the 26.3 / 26.4 world-generation port
│   ├── features/        trees, plants, ores, lakes, geodes, dripstone…
│   └── structures/      placement, jigsaw, mansion, stronghold, monument…
├── world.js             approximate generator (other versions, no game data)
└── seed.js, brand.js    seed parsing; name and version
tools/                   reference worlds and comparison tests; modulepreload.mjs (the Explorer's preload list)
```

</details>

## 🙏 Credits

Built on what open-source seed tools taught everyone: [Cubiomes](https://github.com/Cubitect/cubiomes) (biome and structure generation) and [Amidst](https://github.com/toolbox4minecraft/amidst) (the seed map and its colours).

## 📄 Licence

[MIT](LICENSE). The licence covers this project's code and artwork only, not Minecraft's assets or data.
