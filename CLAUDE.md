# CLAUDE.md

Guidance for AI coding agents (and humans) working on this repository. Read it before you change anything.

## What this is

Seedcraft ([seedcraft.app](https://seedcraft.app/), [github.com/mrdarrengriffin/seedcraft](https://github.com/mrdarrengriffin/seedcraft))
is a free, open-source, unofficial toolkit for Minecraft: Java Edition: 19 tools for seeds, worlds, players and servers. It is
an Astro static site on Cloudflare Workers static assets, plus one small Worker for `/api/*`. Its core is the **Explorer**
(`/explorer/`): an exact JavaScript port of the 26.3 and 26.4 world generator (`demo/vanilla/`; 1.20 to 26.2 too, `demo/vanilla/legacy/`), checked block by block against
the official server, with a WebGL2 renderer and module workers (`demo/`). Several other tools (seed finder, structure finders,
spawn, loot, seed cracker, schematic viewer) reuse the same engine. Game data is read from Mojang's jar **in the visitor's
browser**; nothing of Mojang's is stored or hosted by the project.

## Commands

Node ≥ 22.23 (`.node-version`: 24; the tests import `.ts` directly, so Node needs type stripping). Python 3 for `serve.py`.

| Command | What it does |
|---|---|
| `npm install` | Dev dependencies only (Astro, Wrangler, Workers types). The engine in `demo/` has no dependencies. |
| `npm run dev` | `astro dev` on http://localhost:4321/: the site with hot reload; `/demo/…` is served straight from the repo. Doesn't apply `public/_redirects`. |
| `python serve.py [port]` | Serves the repository as it is (default port 8765), no build: the engine's development page is `/demo/`. Use it for engine-only work. |
| `npm run build` | `astro build` → `dist/` (the whole static site; `demo/` copied verbatim, its module workers then bundled). Fails if a tool is `live` without its page. |
| `npm run preview` | `astro preview` of `dist/`. |
| `python serve.py [port] --dist` | Serves `dist/`, follows `_redirects`, answers 404s with `404.html`, no caching. |
| `python serve.py [port] --prod` | As `--dist`, with seedcraft.app's caching (`/demo/*` always revalidated, `/_astro/*` immutable, `/build.json` never cached). Use for load-timing and service-worker checks. |
| `npm run dev:worker` | `wrangler dev --port 8785`: after `npm run build`, serves `dist/` with Cloudflare's own asset server, `_headers`, `_redirects` and the `/api/*` Worker together. |
| `npm test` | Unit tests (`node --test "test/*.test.ts"`): Worker helpers, MOTD text, blocklist, speedrun filters. Needs no game data. |
| `npm run check` | `tools/modulepreload.mjs --check`: fails if the Explorer's `<link rel="modulepreload">` list is stale. `node tools/modulepreload.mjs` rewrites it. |
| `npm run icons` / `npm run icons:check` | `tools/icon-index.mjs`: writes / checks `demo/icon-index.js` (byte offsets of game icons inside Mojang's jar; numbers only). Needs the network (reads Mojang's manifest and jar index). |
| `node tools/og-cards.mjs [slug …]` | Makes each tool's social card, `public/og/<slug>.jpg` (and `src/data/og-cards.json`), from its page on a production build served by `python serve.py 8770 --prod`. Headless Chrome with WebGL (heavy). |
| `node tools/brand-icons.mjs` | Rebuilds `public/favicon.svg`, `favicon.ico`, `apple-touch-icon.png`, `icon-512.png` and `brand-mark.svg` from `brand/seedcraft-icon.json`. |
| `node tools/vtest/suite.mjs quick` | The exactness suite (~4 min), one line per test, `ok` or `FAIL` (`quick` skips the slow region-file sweeps). Exits non-zero if any test fails. Its `biome point path` test starts the Java probe (heavy). Needs the reference data below. |

**Reference data (`TOOLS_DIR`).** The exactness tests compare against the official game, so they need local, gitignored files
under `tools/` (see `.gitignore`): `vanilla/data/` (the client jar's `data/`), `inner/server-inner.jar`, `datagen/` reports,
`server-26.3.jar`, a `jdk-25*` folder, reference worlds `server-<seed>-<name>/`, probe dumps `vtest/ref/`, and `mc-26.4/` (the same
layout for 26.4). They are never committed. `tools/vtest/tools-dir.mjs` reads them from `TOOLS_DIR` (default: this checkout's
`tools/`). In a worktree, point `TOOLS_DIR` at the folder that holds them instead of copying or linking it:

```sh
TOOLS_DIR=/path/to/main-checkout/tools node tools/vtest/suite.mjs quick
```

`tools/vtest/probe/run.sh` / `runs.sh` and `tools/locate-ref.mjs` honour `TOOLS_DIR` too; `tools/refgen.mjs` works in the
current directory.
`tools/vtest/NOTES.md` is the testing guide (every test, how to regenerate reference worlds, the baseline numbers).

## Architecture map

### Site vs engine

| Part | Where | Built how |
|---|---|---|
| Site: landing page, tool pages, layout, sitemap | `src/` (Astro, TypeScript) | Bundled by Astro/Vite into `dist/` |
| Engine: Explorer and shared modules | `demo/` (plain ES modules, no dependencies) | **Not bundled**, except its module workers in the build. `integrations/passthrough.mjs` serves `/demo/…` untouched in `astro dev` and copies `demo/` verbatim to `dist/demo/` (the page uses `new URL(…, import.meta.url)`, which bundling the whole engine would break); then each worker entry there (`worker.js`, `*-worker.js`, `seedfinder/worker.js`) is replaced by an esbuild bundle, with shared chunks `wb-*.js` beside it, so a worker starts with a few files instead of ~70 modules. Edit `demo/`, never the bundles |
| Static files | `public/` (`_headers`, `_redirects`, `sw.js`, icons, `og.jpg`, `og/`) | Copied to `dist/` |
| API | `worker/` (Cloudflare Worker) | `wrangler deploy` with `dist/` as assets |

Site code loads engine modules at run time with `import(/* @vite-ignore */ '/demo/…')` (`src/lib/engine.ts`), never through Vite.
`src/pages/explorer/index.astro` is a shell: `demo/app.js` builds the interface (`ui.js`) and then starts `main.js`.

### The Explorer's data flow

```mermaid
flowchart LR
    jar[("Mojang's client jar<br/>or the visitor's copy")] -->|"jar.js: HTTP range reads"| files["worldgen JSON, tags,<br/>templates, models, textures"]
    files <--> idb1[("IndexedDB<br/>voxel-demo-gamefiles")]
    files -->|"exact.js packWorldgen"| pool["Worker pool<br/>worker.js → world.js → exact.js"]
    files -->|"assets.js"| gpu["Quad table,<br/>texture array, tints"]
    cond["conductor.js<br/>proto-chunk store, job order"] <-->|"proto / deco / final jobs"| pool
    pool -->|"demo/vanilla: biomes → noise → surface →<br/>carvers → structures → features"| chunks["Final chunks"]
    chunks <--> idb2[("IndexedDB exact-chunks<br/>chunks, map tiles, LOD voxels")]
    chunks -->|"world.js meshChunk: light + 12-byte faces"| gl["main.js WebGL2 renderer"]
    gpu --> gl
    pool -->|"lod-voxel.js"| lod["Far view nodes"] -->|"lod-view.js"| gl
    pool -->|"biome + height tiles"| map["2D map"]
```

| Stage | Files | Notes |
|---|---|---|
| Game data | `jar.js`, `assets.js`, `entities.js`, `gui-assets.js`, `pixelfont.js`, `fallback.js` | `jar.js` range-reads only the entries it needs (worldgen data first, ~0.4 MB, so the map starts early). Cached in IndexedDB `voxel-demo-gamefiles` under keys ending `:v${CACHE_VERSION}`. Without data, `fallback.js` gives a procedural stand-in world. Data packs (#29, `#packs=<id>,…`): `datapack.js` reads, checks and merges the visitor's packs over these files the way the game loads them (`main.js` `withPacks`, 26.3 and 26.4 only); kept in IndexedDB `seedcraft-datapacks` (`pack-store.js`), never uploaded; `sample-pack.js` is the project's own sample pack. |
| Worker pool | `main.js` (pool, scheduler), `worker.js`, `world.js` (`runJob`, mesher, approximate generator) | Jobs: gen, mesh, relight, map tiles, LOD. Cancellable via a shared `Int32Array` epoch when cross-origin isolated. |
| Conductor | `conductor.js` | Main thread keeps proto-chunk records and lends the 3×3 around a decoration to an idle worker (buffers transferred). Each proto chunk and decoration runs once. |
| Exact generator | `exact.js` (`ExactWorld`), `demo/vanilla/` | `vanilla/version.js` detects 26.3 vs 26.4 from the data, and an older release (1.20 to 26.2, `legacy/`) by its worldgen data's fingerprint (`EXACT_LEGACY_VERSIONS`). Data it can't generate gets the approximate generator, with a status line; the page never mixes the two (`main.js` `checkGenerator`). |
| Meshing and rendering | `world.js` `meshChunk`, `main.js` WebGL section | One quad = 12 bytes in an RGB32UI texture, expanded in the vertex shader. |
| Far view (LOD) | `lod-voxel.js` (workers), `lod-view.js` (quadtree, GPU), `lod-trees.js` | Coarse voxels of real block states (one state per voxel), from final density at noise-cell corners. |
| Map and finder | `main.js`, `finder.js`, `finder-job.js`, `vanilla/structures/locate.js`, `vanilla/biome-locate.js`, `height-map.js`, `xray-map.js` | Structure icons, `/locate`, biome finder. The height map redraws tiles from the heights they already carry (nothing generated again). The 2D x-ray cuts final chunks (made through the conductor; `slice` jobs then send each chunk's columns once per mode) at any height on the main thread; never on the Server map. |
| Service worker | `public/sw.js`, registered by `demo/app.js` and `Site.astro` | App shell, one **generation** per deploy (see Hard rules): each page load asks for `/build.json` (a hash of the build, `integrations/build-id.mjs`) uncached; a new id means that load gets the new deploy from the network. Skips `/api/`, Range requests and `/_blob/`. Locally only with `#sw`; `#nosw` unregisters it. |

**Cache keys.** Chunks, map tiles and LOD voxels live in IndexedDB `exact-chunks` (`chunk-cache.js`). Keys come from
`exact.js` `generatorId` / `mapKeyOf`: `GENERATOR_VERSION` + the **code fingerprint** (`code-fp.js`: a hash of `exact.js` and
every module it imports) + a fingerprint of every byte of the game data + seed + pipeline flags + dimension. LOD keys also hash
`lod-voxel.js` (`lodFingerprint`). Every entry carries its full key and is checked on read. The fingerprint hashes each
module's whole text, comments included: any edit under `demo/vanilla/` or `exact.js`'s imports, even a comment, makes
returning visitors regenerate their cached chunks and map tiles. Game icons are cached in
IndexedDB `seedcraft-game-icons` (`game-icons.js`).

### Tool pages and the registry

- `src/data/tools.ts` is the only list of tools (slug, name, category, blurb, icon, `item`, `live`). The landing grid, the
  tools menu (the Explorer's too), the search box (`src/lib/search.ts`) and `sitemap.xml` all come from it.
- Each tool is `src/pages/<slug>/index.astro` on `src/layouts/Site.astro` (head, top bar, footer with the disclaimer).
  `finder/[structure].astro` makes one page per structure from `src/data/structures.ts`.
- Page logic lives in `src/lib/*.ts`. Engine-backed tools talk to `demo/*-api.js` modules: `finder-api.js`, `spawn-api.js`,
  `loot-api.js`, `schematic-view.js`, and the seed finder's `demo/seedfinder/`.
- **Shared interface pieces.** Build tool interfaces from `src/styles/site.css`'s building blocks and these components (the
  seed finder's look; each file's top comment says how to use it; their CSS is in `site.css`, never page-local):
  - `ModeTabs.astro` (+ `src/lib/mode-tabs.ts`): a page's modes as big tabs, each with a one-line description; arrow keys,
    Home and End; `role="tablist"`/`tab`/`tabpanel`; the page keeps the mode in its link.
  - `Accordion.astro` (+ `src/lib/accordion.ts`): a panel folded to one line. With `choices`, the line names the current
    choice (", changed" once edited) and opens into described cards (presets); without, a foldable section ("How it works",
    a settings group; `level` makes its title a heading), closed by default, a `<details>` (keyboard, screen readers and
    Ctrl+F work; printing shows the body); `quiet` for long small print folded under a muted line.
  - `Steps.astro` (+ `src/lib/steps.ts`): a chain of steps on a numbered line from a start, each a card headed by a plain
    sentence that opens to edit it, with add and remove; `drawSteps()` keeps the focus through a redraw.
  - `Progress.astro` (+ `src/lib/progress.ts`): one game-style bar (a boss bar) per job that never starts over: a coloured
    chunk per step (the boss bar's colours), each as wide as the step's usual time (`ms`, measured), steps to come dim. The
    current step's name and counts are centred above it in the pixel font, the steps' names in a row under it. `start(steps)`,
    `at(step, title, done, total)` (fills from real counts; a step without counts fills at its usual pace and never ends on
    its own), `loading(step, message)` (a game-data loader's MB), `note()`, `idle(text)`. One step: the full width, no names,
    the percentage in the title; `busy(title)` for work that can't know its length (a sliding chunk, still under reduced
    motion). Leave out steps already done (cached data). `role="progressbar"` with `aria-valuetext`; `createProgress()` for
    markup a page draws.
  - `src/lib/combo.ts` `combo()`: a searchable dropdown for one of many options (more than a dozen) in a form a script builds:
    a `.field` showing the choice and its icon; a click, tap, ↓ or typing opens its list (grouped, icons, narrowed as you
    type), ↑/↓/Home/End move, Enter picks, Escape closes; a WAI-ARIA 1.2 combobox with a listbox, as the top bar's search
    (`HeaderSearch.astro`). Short lists stay a plain `<select>`. `multi: true` picks several (removable chips over the field,
    the list stays open, `pattern()` can offer what was typed, e.g. a wildcard). Its CSS is `src/styles/combo.css` (imported
    by `Site.astro`, and by the Explorer's page, which hands `combo` to `demo/ui.js` as `globalThis.__siteUi`).

### Cloudflare Worker (`worker/`)

`wrangler.jsonc` sets `run_worker_first: ["/api/*"]`: only these requests run the Worker; everything else is a static asset.

| Endpoint | Does | Code |
|---|---|---|
| `GET /api/player/<name or UUID>` | UUID, name, skin URL and model, cape (Mojang, PlayerDB fallback) | `worker/mojang.ts` |
| `GET /api/names/<UUID>` | The player's past names, newest first (Crafty.gg's public API; names a player hid are left out; kept a day). Uses the `CRAFTY_TOKEN` secret when set (`.dev.vars` locally). | `worker/names.ts` |
| `GET /api/server/<host[:port]>[?edition=bedrock]` | Java server list ping over TCP (Bedrock via mcstatus.io) | `worker/ping.ts`, `worker/net.ts` |
| `GET /api/blocked` | Mojang's blocklist of server-address hashes | `worker/index.ts`, `src/lib/blocked.ts` |
| `GET /api/sound/note/<name>` | One of the game's note block sounds (.ogg), passed through from Mojang's sound server (it sends no CORS headers) via the latest release's asset index. Only `note/…` names. Nothing stored in the repo. | `worker/index.ts`, `src/lib/noteblock-audio.ts` |

Answers are edge-cached (Cache API) and rate-limited per IP (`LIMIT_API`, `LIMIT_PING`). Private, loopback and link-local
targets are refused. Textures are never fetched or proxied by the Worker.

## Hard rules

1. **No Mojang assets in the repo or on the site.** Never commit, host, proxy or cache server-side jars, textures, models,
   sounds, fonts, decompiled code, extracted `data/` or `assets/`, or region files. Game files are read at run time in the
   visitor's browser only (Mojang's CDN with CORS, or the visitor's own jar). **One deliberate exception, the owner's
   decision:** `/api/sound/note/<name>` passes the note block sounds through from Mojang unchanged (their sound server sends
   no CORS headers); nothing is stored. Don't widen it. The note block page's community songs (flytegg/nbs-songs) are
   likewise only fetched from GitHub at run time, never copied into the repo. `.gitignore` covers `tools/` data and any
   `assets/minecraft/` or `data/minecraft/` folder; keep it that way. Generated tables such as `demo/icon-index.js` and
   `demo/loot-items.js` hold numbers only.
2. **Decompiled code is for reading, never copying.** Use it to understand behaviour, then write the port in your own words.
3. **Exactness.** Generator output must match the official server. `node tools/vtest/suite.mjs` numbers must not go down
   (baseline in `tools/vtest/NOTES.md`). For speed work, also run `golden-test.mjs` against a frozen copy of the old
   `demo/vanilla/`: bit-identical or it doesn't land.
4. **Bump `GENERATOR_VERSION`** (`demo/exact.js`) whenever generator output changes. The code fingerprint also invalidates
   caches, but the version tag is the deliberate signal and it guards loads where the fingerprint can't be computed.
5. **Brand.** The disclaimer text is exactly
   `NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.` (`DISCLAIMER` in
   `src/data/tools.ts`, shown in every footer). "Minecraft" is never in a tool's name and never leads a title. Branding is
   original only: the pixel-art icon in `brand/` (built by `tools/brand-icons.mjs`) and the project's own pixel font; no
   Minecraft logos, logo font or game textures as branding. Game textures may appear as content (`item:` icons), read at run
   time. No ads, no affiliate links, never ask for Microsoft or Mojang credentials, no searchable directory of players.
6. **Cross-origin isolation stays on.** COOP `same-origin` and COEP `require-corp` on every page (`public/_headers`,
   `astro.config.mjs`, `integrations/passthrough.mjs`, `serve.py`). SharedArrayBuffer, the shared block-state registry and job
   cancelling depend on it. Anything cross-origin must send CORS or CORP.
7. **Service-worker generations.** `public/sw.js` serves one generation (one deploy, named by `/build.json`'s id) per page and
   its workers, picked at the page's load, so a page and its workers never run two deploys; a new deploy shows at the next load. Never fill a generation's miss from another generation,
   never cache `/api/`, and keep the `reset-shell` message path (`main.js` uses it if a worker reports different generator
   code).
8. **After changing imports** in the Explorer's static graph (`demo/app.js`, `demo/main.js` and what they import), run
   `node tools/modulepreload.mjs` (and `npm run check`). **After adding an icon** (`item:` in `tools.ts`, `data-item=` in
   `src/`, or `EXTRA` in `tools/icon-index.mjs`), run `npm run icons`.

## Working conventions

- **British English** in UI copy, plain and friendly, sentence case ("colour", "centre", "licence").
- **Commits:** subject `Area: what changed, in plain words` (e.g. `Seed finder: …`, `Exact 3D: …`, `Worker: …`), then a body
  that says why, wrapped near 120 columns, ending with the `Co-Authored-By:` trailer the session asks for. One logical change
  per commit.
- **Issue labels:** a type (`bug`, `accuracy`, `feature`, `idea`, `docs`, `housekeeping`), an `area: …`, and while open a
  status (`needs info`, `planned`, `in progress`, `blocked`, `won't do`). Label issues you open the same way.
- **`main` auto-deploys to seedcraft.app** (Workers Builds: `npm run build`, then `npx wrangler deploy`). Push to `main` only
  verified work. Work on a branch or worktree; merge when it's checked.
- **Branch previews.** Every other branch pushed to GitHub is built and deployed by Workers Builds to its own preview URL
  (Cloudflare Previews, `npx wrangler preview`; the link is on the branch's check on GitHub). `wrangler.jsonc` `previews`
  gives them their own rate limiters; secrets are separate from production's. Real headers and `/api/` Worker, but no edge
  cache and no analytics. For a feature the owner should try, push its branch, share the
  preview link, and merge to `main` only after they've seen it.
- **Releases (what's new).** Versions are dates: `v<year>.<month>.<day>` (`.2` for a second one that day). A release is a
  batch of changes visitors would notice, published when it's worth telling people, not one per merge. `src/data/releases.ts`
  is the one source: the What's new page (`/whats-new/`), the version in footers and the Explorer's About, the "New" /
  "Updated" tags on tool cards and Explorer panel sections (for `NEW_DAYS`), and the GitHub release notes. To release: add the
  entry at the top of `RELEASES` in a PR (with the work, or on its own), merge it, then tag main and publish:
  `gh release create <version> --target main --title "<title>" --notes "$(node tools/release-notes.mjs <version>)"`.
- **Keep screenshots current. Every change that alters what a page looks like must also update the pictures that show it,
  in the same branch, before it merges.** Check each one and retake any that no longer match:
  - `docs/*.webp`: README hero, 2D map, caves, phone and tool grid (the hero, caves and tool grid made by
    `node tools/readme-shots.mjs [hero caves tools]`, with `python serve.py 8770 --prod` running; heavy; the 3D views in a fixed decoration order, so their blocks come out the same every run);
  - `public/hero.webp`: the landing page background;
  - `public/explorer-map.webp`: the landing page's map preview;
  - `public/og.jpg`: the social card (the landing page and pages without their own);
  - `public/og/<slug>.jpg`: each tool's social card, made from the tool's own page on a production build by
    `node tools/og-cards.mjs [slug …]` (with `python serve.py 8770 --prod` running; heavy). It also writes their alt text to
    `src/data/og-cards.json`, which `Site.astro` and the Explorer's head read. Rerun it for a tool whose page, name or blurb
    changes;
  - any picture a tool page or the README links to.
  Typical triggers are interface, layout or styling changes, new or renamed tools (the tool grid), the logo, and rendering
  changes. Keep each shot's framing, link and seed (see the README links). Make them on a production build, and update alt
  text that no longer describes the picture. If a shot can't be retaken (no heavy slot, say), add it to the backlog issue
  (#2); don't leave it silently stale.
- **Verify in a real browser on a production build** (`npm run build`, then `python serve.py 8766 --prod` or
  `npm run dev:worker`), not only in `astro dev`. Check at 360 px wide as well as desktop.
- **Multi-agent safety:**
  - Each agent works in its own `git worktree` on its own branch.
  - **Never junction, symlink or hard-link into the main checkout.** Point at shared data with `TOOLS_DIR`.
  - **Never `git worktree remove --force`** (or a recursive delete) on a folder that might hold links: on Windows it follows
    junctions and has wiped the gitignored `tools/` data (JDK, decompiled game, 26.4 data) before.
  - **One heavy process at a time.** The development PC has 16 GB of RAM; headless Chrome with WebGL (~1 GB each) and the Java
    server are "heavy". Agree with the other agents who holds the heavy slot before starting one (a shared lock, for example
    an atomic `mkdir` of an agreed lock folder, removed when done), close the browser or server after each measurement, and
    never kill the user's own Chrome.
  - Use a port other than 8765 for your own servers (the user's own `serve.py` often runs there).

## Starting a Seedcraft session

Several Claude Code sessions (and their background agents) can work on Seedcraft at once, one topic each:

- Start in the repo, in a worktree of its own, named for the topic: `claude -w seed-cracker -n "Seedcraft: seed cracker"`
  (from the repo's folder). `claude -w #<n>` opens a worktree on **pull request** #<n>'s branch (not an issue).
  Worktrees live in `.claude/worktrees/` (gitignored). Work on a branch there and open a PR; never on `main`.
- Pick a port for your own servers that no one else is using (never 8765, and never 8790: the owner's soundboard).
- One heavy process at a time (the Java server, headless Chrome): the shared lock folder (`%TEMP%/seedcraft-heavy.lock`,
  taken with an atomic `mkdir`, removed when done). If another session holds it, ask it (sessions on this PC can message
  each other); a short run alongside is often fine on this PC.
- One session acts as the coordinator (issues, reviews, merges, releases); topic sessions hand their PRs to it or to the owner.

## Adding a tool page (brief)

1. Add or find the entry in `src/data/tools.ts` with `live: false`.
2. Copy `src/pages/_template.astro` to `src/pages/<slug>/index.astro`; its comments are the checklist.
3. Build it, keeping state in the URL hash; check it at 360 px.
4. Set `live: true`; run `npm run icons` if you added an `item`. Add the tool to `.github/issue-areas.json` and the issue
   forms' "Which tool?" dropdowns (`npm test` checks).
5. `npm run build`, browser check; make its social card (`SHOTS` in `tools/og-cards.mjs`, then `node tools/og-cards.mjs <slug>`).
6. Commit page + registry + card (+ `_redirects` rule) together.

Full steps: [CONTRIBUTING.md](CONTRIBUTING.md).

## Known gaps and backlog

| Area | State |
|---|---|
| Seed finder / speedrun spawn | Conditions measured from spawn are checked from the exact spawn block (`demo/seedfinder/exact-spawn.js`, after a first pass over the spawn chunk). A seed whose spawn chunk is all water (the game moves the spawn to another chunk) can be missed, never wrongly shown. Queries with nothing measured from spawn report the spawn chunk only. |
| Decoration order | Where neighbouring chunks' decorations meet (jungle canopies, dripstone clusters, sculk patches, Nether fungi), the game's result depends on which chunk was decorated first, which its threads decide; the port's tree, dripstone and sculk code match the game's own exactly (NOTES.md "Determinism", "Jungles: decoration order"). Full pipeline in such areas: 99.0–99.9%. The 1.20 server decorates in a different order from 1.21's (close to symmetric rather than request order), so 1.20's determinism sets are lower (99.86–99.89%, against about 99.96% for 1.21.x) although its generator matches. Counting only blocks the port gets the same in two decoration orders (`feature-diff.mjs --stable`): 99.966–99.978%, against 99.989% for 1.21.1 (NOTES.md "1.20.x"). |
| Loot | Stronghold library chests (and other chests next to cross-chunk features) depend on the server's chunk order, so both outcomes are shown. An area is decorated in blocks of 8 × 8 chunks shared out between up to 6 workers (desktop: ~4–5 s for 512 × 512, ~10 s for 1,024 × 1,024); a block decorates on its own world, so chests at block borders are checked against their own block only. |
| Speed | The noise core in WebAssembly (beyond today's `perlin.wat` octave kernel) is the next generator speed step; 3D far-view (LOD) performance needs work. The 2D x-ray needs whole final chunks: a 3,300-chunk view's first cut takes about 20 s on a quiet desktop and a few minutes on a busy one (a later visit, from the chunk cache: about 2 s). A band-only generator would save only about a quarter of a proto chunk, so it isn't built (#134, #148). |
| Seed cracker | Structures give the lower 48 bits; dungeons and bedrock patches settle the last 16 (`src/lib/cracker/upper.ts`, replayed for all 65,536). A dungeon sharing its chunk with an earlier one can't be replayed (its draws depend on the terrain), so it only partly matches; the dungeon's mob type isn't used; bedrock tells far less than its size (counted as half its blocks' bits, at most 12 a patch, 14 in all). Nether bedrock and End pillars: #16's "Later" list. |
| World types | Large Biomes, Amplified, Single Biome and Superflat (`#type=`, `&biome=`, `&preset=` or `&layers=`; exact.js `packLoader`, `vanilla/flat.js`; the game's Superflat strings both ways, `flat-string.js`): checked against server worlds of those types (NOTES.md "World types"). A superflat world's spawn isn't worked out; the Seed finder doesn't search Superflat. |
| Data packs | World-generation data packs in the Explorer (Game data → Data packs, or a world's own `datapacks` folder via Open your world), for 26.3 and 26.4: a pack's namespaces, biomes, dimension files, structures and tags. Checked against the server with the sample pack (NOTES.md "Data packs"); community packs load but are not yet checked. Not yet: the Seed finder and the other tools, older versions, mods (never: their generation is their own code). |
| Older versions | Every release from 1.20 to 26.4 is exact (`src/data/versions.ts`); earlier ones get the stand-in world. The loot tool (and Search my seed's chest step) works from 1.21 only: before, enchantments were the game's code rather than its data. Structures that came later (trial chambers before 1.21, abandoned camps before 26.3) aren't in older versions' data; the structure finders say so. |
| Not generated | Post-generation ticks (fluid flow, leaf distances, random-tick ice/snow), light-dependent survival, the dragon fight's exit portal. |

## Where to find things

| Path | Purpose |
|---|---|
| `src/data/tools.ts` | The tool registry, `DISCLAIMER`, `SITE`, `REPO` |
| `src/pages/<slug>/index.astro` | One page per tool; `_template.astro` is the starting point |
| `src/layouts/Site.astro` | Shared head, top bar (`src/components/SiteBar.astro`, which the Explorer shares), footer |
| `src/styles/site.css` | Tokens and building blocks (`.panel`, `.btn`, `.field`…), and the shared components' CSS |
| `src/components/ModeTabs.astro`, `Accordion.astro`, `Steps.astro`, `Progress.astro`, `src/lib/combo.ts` | Shared interface pieces: mode tabs, accordion (presets, folded sections), step chain, progress bar, searchable dropdown |
| `src/lib/` | Page logic (`engine.ts` loads `/demo/` modules; `search.ts`, `enchant.ts`, `cracker/` (`core.ts` the lower 48 bits, `upper.ts` dungeons and bedrock)…) |
| `demo/app.js`, `demo/ui.js`, `demo/main.js` | Explorer entry, interface, scheduler + renderer |
| `demo/jar.js`, `demo/assets.js` | Game data from the jar; compiling it for the GPU and workers |
| `demo/exact.js`, `demo/conductor.js`, `demo/worker.js`, `demo/world.js` | Exact world in workers, job store, worker entry, mesher |
| `demo/chunk-cache.js`, `demo/code-fp.js` | IndexedDB cache, generator code fingerprint |
| `demo/lod-voxel.js`, `demo/lod-view.js`, `demo/lod-trees.js` | Far view |
| `demo/vanilla/` | The 26.3 / 26.4 world generator port (`version.js`, `chunkgen.js`, `density.js`, `noise.js`, `features/`, `structures/`); `legacy/`: the generator before 26.3 (every release from 1.20 to 26.2, #77; the list of exact versions for the site's tools is `src/data/versions.ts`; `tools/version-facts.mjs` sets a version up) |
| `demo/*-api.js`, `*-worker.js` | Engine entry points for other tools (finder, spawn, loot, schematic) |
| `demo/seedfinder/` | Seed finder query, search, 48-bit RNG, spawn |
| `demo/game-icons.js`, `demo/icon-index.js` | Game icons read from Mojang at run time; generated offsets |
| `integrations/passthrough.mjs` | Serves and ships `demo/` untouched |
| `public/_headers`, `public/_redirects`, `public/sw.js` | Isolation and caching headers, pretty-link rewrites, service worker |
| `worker/` | `/api/*` Worker |
| `wrangler.jsonc` | Cloudflare config (assets, rate limits) |
| `test/` | `npm test` unit tests |
| `tools/vtest/` | Exactness tests, benches, `browser/` headless-Chrome scripts, `probe/` Java probes, `NOTES.md` |
| `tools/loot/`, `tools/seedfinder/` | Loot and seed-finder checks against the server or the full engine |
| `tools/*.mjs` | `modulepreload`, `icon-index`, `brand-icons`, `refgen`, `locate-ref`, `og-cards`, `anvil` (region reader), `extract`, `calc-test`, `cracker-test`, `schematic-test` |
| `brand/seedcraft-icon.json` | Source of the project's icon |
| `serve.py` | Local static server with COOP/COEP, `--dist`, `--prod` |
