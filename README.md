# Seedcraft Explorer

A free, open-source explorer for Minecraft: Java Edition seeds that runs entirely in the browser.
Type a seed and look at the world it makes: a 2D biome map of the whole world, a 3D view down to
single blocks, a free-flying camera that goes into caves, and a finder for the nearest structures.
It opens straight onto the map, with a top bar, a side panel and map controls drawn with the game's own
widgets (buttons, sliders, checkboxes, tooltips, font) when your game data is loaded.

> **Unofficial.** This is not an official Minecraft product. It is not approved by or associated
> with Mojang or Microsoft. Minecraft is a trademark of Mojang. No game assets are included here:
> see [Game data](#game-data).

The name lives in one constant, `demo/brand.js` (also update the `<title>` in `index.html` and
`demo/index.html`).

## Run it locally

No build step and no dependencies. You need Python 3 (or any static file server) and a browser
with WebGL 2.

    python serve.py            # http://localhost:8765/
    python serve.py 8766       # another port

Module workers need `http://`, not `file://`. The site is fully static, so GitHub Pages (or any
static host) serves it as is: publishing the repository root is enough. `index.html` (project root) and `demo/index.html` are
the same app.

### Link parameters

Everything after `#` in the URL, e.g. `#seed=123&x=200&z=-40&dist=300`:

| Param | Meaning |
|---|---|
| `seed` | world seed: a signed 64-bit number as decimal text; any other text is hashed like the game does (Java `String.hashCode`) |
| `x`, `z`, `dist`, `yaw`, `tilt` | camera position, distance, heading, extra tilt |
| `fly=x,y,z,yaw,pitch` | start in the fly camera |
| `fov` | 3D field of view, 30–110 |
| `version` | `release`, `snapshot` or a version id to read from Mojang |
| `workers` | worker count |
| `procedural` | the procedural stand-in world (no game data) |
| `approx` | the approximate generator even with game data |
| `tint`, `nofeatures`, `nostructures`, `nochunkcache`, `norelight` | debugging switches |

### Controls

Everything is in the side panel (View, Structures, Game Data, Advanced, About) and on the map
(view switcher, zoom buttons, cursor readout with a scale bar). Mouse: drag to pan, wheel to zoom,
right-drag or Shift-drag to turn and tilt. Keyboard extras: `WASD` move, `Q`/`E` turn, `1`/`2`/`3`
map, 3D, fly (`F` also flies; `Space`/`Shift` up and down, hold `R` for speed), `P` panel, `F1` hide
the interface, `F2` screenshot, `F3` debug overlay, `Esc` close or leave fly. At 700 px wide and
below the panel becomes a bottom sheet.

## Game data

The explorer draws the world with the game's block textures, models and structure templates,
generates terrain from the game's world-generation data, and dresses its interface in the game's
GUI sprites and bitmap font. **None of these files are in this repository.** At runtime the
browser reads them from the official client jar, either:

- straight from Mojang's servers: `demo/jar.js` reads the jar's table of contents and then only the
  entries it needs (about 7 MB of a ~40 MB jar) with HTTP range requests, or
- from the user's own copy (`.minecraft/versions/<version>/<version>.jar`, picked or dropped on the page).

The extracted files are cached in the browser's IndexedDB and never uploaded. Without them the
app still works: a procedural stand-in world, and a hand-drawn CSS look-alike interface with this
project's own pixel font (`demo/pixelfont.js`) and icons (`demo/gui-assets.js`).

The GUI uses the jar's `assets/minecraft/textures/gui/sprites/**` (buttons, sliders, text fields,
tooltip, hotbar, XP bar, slots; nine-slice borders come from each sprite's `.mcmeta`), menu
backgrounds and separators, a few item textures as icons, and `assets/minecraft/font/*.json` with
`textures/font/*.png`, which `demo/pixelfont.js` turns into a web font in memory.

When the page is published as a claude.ai artifact with the `db` and `assets` capabilities, an editor
can attach game data extracted from their own jar on the Game Data screen so every visitor uses it;
that code (`demo/attach.js`) only runs when `window.claude` exists.

## How the exact generator works and how it is checked

`demo/vanilla/` is a JavaScript port of the game's 26.3 world generation: random sources, noise,
the density-function router, aquifers, biomes, surface rules, carvers, features and structures.
`demo/exact.js` drives it in Web Workers with the game's own worldgen JSON (read from the jar like
everything else), and `demo/chunk-cache.js` keeps finished chunks in IndexedDB.

It is verified against the official game, not by eye:

- `tools/refgen.mjs` (and `refgen-*.mjs` in `tools/vtest/`) runs the official dedicated server for a
  seed, force-loads an area and saves it; `tools/anvil.mjs` reads the resulting region files.
- `tools/vtest/` compares the port with that reference: RNG and noise values, density functions,
  biomes, terrain with and without carvers, features and structures, block by block
  (`chunk-test.mjs`, `terrain-diff.mjs`, `feature-diff.mjs`, `structure-test.mjs`, …). Low-level
  reference values come from `tools/vtest/probe/`, which calls the game's own classes.
  `tools/vtest/NOTES.md` records what differs from older versions and how each stage was matched.

You supply the server jar and accept Mojang's EULA yourself; none of it is committed (see `.gitignore`).

## Layout

- `index.html`, `demo/index.html` – the page (a shell; `demo/app.js` builds and starts everything)
- `demo/ui.js`, `demo/ui.css` – the interface: top bar, side panel / bottom sheet, structure list,
  map controls, F3 overlay, tooltips, GUI scale
- `demo/seed.js` – seed parsing (signed 64-bit, text seeds via `String.hashCode`)
- `demo/gui-assets.js`, `demo/pixelfont.js` – GUI sprites and font from the jar, and the fallbacks
- `demo/brand.js` – name and version
- `demo/main.js` – scheduler, worker pool, WebGL 2 renderer, 2D map, cameras
- `demo/jar.js` – range-reads the client jar, IndexedDB cache, game-data bundles
- `demo/assets.js`, `demo/entities.js` – block models and textures, block entities
- `demo/exact.js`, `demo/vanilla/` – the exact generator; `demo/world.js`, `demo/structures.js`,
  `demo/fallback.js` – the approximate generator and procedural stand-ins
- `tools/` – reference-world generation and comparison tests (you supply the server jar)

## Credits

Built on what open-source seed tools taught everyone: [Cubiomes](https://github.com/Cubitect/cubiomes)
(biome and structure generation) and [Amidst](https://github.com/toolbox4minecraft/amidst) (the seed map
and its colours).

## License

MIT, see [LICENSE](LICENSE). The license covers this project's code and artwork only, not Minecraft's
assets or data.
