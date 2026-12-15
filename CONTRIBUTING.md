# Contributing to Seedcraft

Seedcraft is a static Astro site (`src/`), an engine served as it is (`demo/`) and one small Cloudflare Worker (`worker/`).
[CLAUDE.md](CLAUDE.md) has the architecture map and the hard rules; read its **Hard rules** before your first change.

- [Set up](#set-up)
- [Add a tool page](#add-a-tool-page)
- [Add an icon item](#add-an-icon-item)
- [Change the engine](#change-the-engine)
- [Change the Worker](#change-the-worker)
- [Release checklist](#release-checklist)
- [Conventions](#conventions)
- [Rules](#rules)

## Set up

```sh
npm install
npm run dev            # http://localhost:4321/
```

Node 22.23 or newer; Python 3 for `serve.py`. Work on a branch (or a `git worktree`): `main` deploys to seedcraft.app.

## Add a tool page

Every tool is one Astro page at `/<slug>/`, listed in one registry. Tools run in the visitor's browser.

1. **Registry entry.** In [`src/data/tools.ts`](src/data/tools.ts) find or add the tool: `slug`, `name` (sentence case, never
   "Minecraft"), `category`, `blurb` (one plain British-English sentence), `icon` (a drawn icon), optional `item` (a game
   texture, see [below](#add-an-icon-item)) and `keywords`, and `live: false` while you build it.
2. **Page.** Copy `src/pages/_template.astro` to `src/pages/<slug>/index.astro`. Fill in the `slug` and replace the example with
   the tool. The template's numbered comments are the checklist. Add the tool to
   [`src/data/help.ts`](src/data/help.ts): its title and meta description, written around what people search for, plus a
   short "How to use it", a few honest questions and answers, and related tools. The layout builds the head and the JSON-LD
   from it and shows the help below the tool; `npm test` checks the lengths and the brand rule.
3. **Logic.** Put anything sizeable in `src/lib/<name>.ts` (no DOM where possible, so it can be tested). To use the engine,
   load it at run time from `/demo/…` (`src/lib/engine.ts`, or a `demo/*-api.js` module such as `finder-api.js`,
   `spawn-api.js`, `loot-api.js`); never import `demo/` through Vite.
4. **Run it.** `npm run dev`, open `http://localhost:4321/<slug>/`. Check at 360 px wide: nothing may scroll sideways.
5. **Go live.** Set `live: true`. The landing grid, the tools menu (the Explorer's too), the search box and `sitemap.xml` pick
   it up; `npm run build` fails if a live tool has no page. Add its name and area label to `.github/issue-areas.json` and to
   the "Which tool?" dropdowns of `.github/ISSUE_TEMPLATE/tool-problem.yml` and `idea.yml` (`game-mismatch.yml` too if it
   uses the engine); `npm test` fails if one is missing.
6. **Pretty links** (`/player/<name>`): add a 200 rewrite to `public/_redirects`. `npm run dev` ignores it; test with
   `npm run build` and `python serve.py 8766 --prod` or `npm run dev:worker`.
7. **Tests.** Pure logic gets a `test/<name>.test.ts` (Node's runner, `npm test`) or a `tools/*-test.mjs` script if it needs
   game data.
8. **Social card.** Add the tool's example state (a seed, a name, a click) to `SHOTS` in `tools/og-cards.mjs`, then
   `npm run build`, `python serve.py 8770 --prod` and `node tools/og-cards.mjs <slug>`: it writes `public/og/<slug>.jpg` and
   its alt text in `src/data/og-cards.json`, and the page's `og:image` uses it. Look at the card before you commit it.
9. **Commit** the page, the registry change, the card and any `_redirects` rule together.

## Add an icon item

Game textures are shown as content (never as branding), read in the visitor's browser by `demo/game-icons.js`. To make a
first visit fast, `demo/icon-index.js` lists where each one sits inside Mojang's jar (byte offsets only, no image data).

1. Reference the texture: `item: 'item/…'` (or `block/…`, `entity/player/…`) in `src/data/tools.ts`; or
   `data-item="item/…"` written literally in a page; or a path in `EXTRA` in `tools/icon-index.mjs` for textures a page builds
   at run time.
2. In markup: `<img class="icon" data-icon="<drawn icon>" data-item="item/…" width="16" height="16" alt="">`. The drawn icon
   shows first; the texture replaces it when it arrives. For images your script adds later, call `paintGameIcons(container)`
   from `@/lib/engine`.
3. Run `npm run icons`, then `npm run icons:check`, and commit `demo/icon-index.js` with the change. Both need the network.

New drawn icons (`IconName` in `tools.ts`) are pixel art in `demo/gui-assets.js` (`drawnIcon`). The site's own icon is
`brand/seedcraft-icon.json`; after editing it run `node tools/brand-icons.mjs`.

## Change the engine

The Explorer's engine is `demo/` (plain ES modules, no dependencies, not bundled); the world generator is `demo/vanilla/`.
For engine-only work `python serve.py 8766` serves the repository; the development page is `http://localhost:8766/demo/`.

**Generator changes must stay exact.** The port must match the official server; numbers in the suite must not go down.

1. Read the game's behaviour (decompiled code may be read, never copied), then write the port.
2. Run the exactness suite against the local reference data (gitignored, see
   [`tools/vtest/NOTES.md`](tools/vtest/NOTES.md)):
   ```sh
   TOOLS_DIR=/path/to/tools node tools/vtest/suite.mjs quick
   ```
   and the focused tests for what you touched (`feature-diff.mjs`, `structure-test.mjs`, `dim-diff.mjs`…). Compare with the
   baseline in NOTES.md.
3. Speed-only changes: keep a copy of the old `demo/vanilla/` and run `node tools/vtest/golden-test.mjs <old vanilla dir>`.
   It must be bit-identical.
4. If output changed at all, bump `GENERATOR_VERSION` in `demo/exact.js` (part of every IndexedDB cache key).
5. Added or removed a static import in the Explorer's graph? Run `node tools/modulepreload.mjs`; `npm run check` verifies it.
6. Record what you matched, and the new numbers, in `tools/vtest/NOTES.md`.

Other engine rules: the page never mixes exact and approximate chunks (`main.js` `checkGenerator`); worker answers carry
their generator id; the service worker (`public/sw.js`) switches file generations only on navigation. Keep all three.

## Change the Worker

`worker/index.ts` answers `/api/player/…`, `/api/names/…`, `/api/server/…`, `/api/blocked` and `/api/sound/note/…`; nothing else runs it
(`run_worker_first: ["/api/*"]` in `wrangler.jsonc`).

- Keep the helpers pure and unit-tested (`worker/net.ts` → `test/net.test.ts`, `worker/ping.ts` → `test/ping.test.ts`,
  `worker/mojang.ts` → `test/textures.test.ts`). `npm test` runs them.
- Run it locally: `npm run build`, then `npm run dev:worker` (wrangler dev on port 8785: pages, rewrites and APIs together).
- Every lookup that reaches Mojang or a server is rate-limited (`LIMIT_API`, `LIMIT_PING`) and edge-cached. Server lookups must
  keep refusing private, loopback and link-local targets.
- Never fetch, proxy or cache Mojang's textures or files in the Worker; the browser loads them itself. The one deliberate
  exception is `/api/sound/note/…`, which passes the note block sounds through unchanged (Mojang's sound server sends no CORS
  headers) and keeps nothing. Don't widen it.
- New endpoints go under `/api/<tool>/…`; the service worker never caches `/api/`.

## Release checklist

`main` deploys to seedcraft.app on every push (Cloudflare Workers Builds: `npm run build`, then `npx wrangler deploy`), so
work happens on a branch and reaches `main` through a pull request once it's checked. Every other pushed branch gets its own
preview link. What's new for visitors is published separately, as a release (below).

1. `npm run build` succeeds.
2. `npm test` and `npm run check` pass; `npm run icons:check` if icons changed.
3. Engine changes: the exactness suite and focused tests, no regressions; `GENERATOR_VERSION` bumped if output changed.
4. Browser check on the production build (`python serve.py 8766 --prod` or `npm run dev:worker`): the pages you touched, the
   Explorer if `demo/` changed, desktop and 360 px, no console errors, `crossOriginIsolated` true.
5. Commit in logical steps (`Area: what changed`, body says why), push the branch and open a pull request.
6. When a batch of changes is worth telling people about, add a release at the top of `src/data/releases.ts` (the What's new
   page, footers, the Explorer's About and the GitHub release notes all come from it), merge it, then tag `main` and publish
   the GitHub release (CLAUDE.md, "Releases").

## Conventions

- **Layout:** `src/layouts/Site.astro` gives every page the head (title, description, canonical, Open Graph, JSON-LD), the top
  bar (`src/components/SiteBar.astro`: the brand and tools menu, the seed or tool search box, What's new, coffee and GitHub;
  the Explorer shares it) and the footer with the site map and the disclaimer. Pass `tool="<slug>"`; on the tool's own page the
  title, description, JSON-LD and the help below the tool come from `src/data/help.ts`.
- **Look:** `src/styles/site.css` holds the tokens and building blocks (`.page-head`, `.panel`, `.stack`, `.row`, `.btn`,
  `.field`, `.grid`, `.card`, `.note`, `.tag`). Build interfaces from the shared components too: mode tabs
  (`ModeTabs.astro`), folded sections and presets (`Accordion.astro`), step chains (`Steps.astro`), game-style progress bars
  (`Progress.astro`) and the searchable dropdown (`src/lib/combo.ts`); CLAUDE.md says when to use each. Page-only CSS goes
  in the page's `<style>`.
- **State in the URL:** everything a result depends on goes in the hash or query, read back on load
  (`src/lib/urlstate.ts`), written with `history.replaceState`.
- **Paths:** absolute from the site root (`/explorer/`, `/demo/seed.js`). Static files go in `public/`.
- **Cross-origin isolation** is on for every page: anything from another origin must send CORS or CORP headers (Mojang's
  `piston-meta`, `piston-data` and `textures.minecraft.net` do).
- **Text:** British English, plain and friendly, sentence case.
- **Issues:** each one gets a type label (`bug`, `accuracy`, `feature`, `idea`, `docs`, `housekeeping`), an `area: …` label
  and, while it's open, a status (`needs info`, `planned`, `in progress`, `blocked`, `won't do`). The issue forms set the type
  and `needs info`; `.github/workflows/issue-area.yml` adds the area from the form's "Which tool?" answer.

## Rules

- Never commit, host or proxy Mojang's files (jars, textures, models, sounds, fonts, decompiled code, extracted data, region
  files). Read them in the browser, as the Explorer does.
- Never use Minecraft logos or the logo font. Seedcraft's branding is its own (`brand/`, its pixel font).
- The disclaimer stays exactly: "NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT."
- "Minecraft" never appears in a tool's name.
- No ads, no affiliate links, never ask for Microsoft or Mojang credentials, no searchable directory of players.

## Screenshots

If your change alters how something looks (the interface, the tool grid, the logo, rendering), retake any pictures that show
it in the same pull request: the README's `docs/*.webp`, `public/hero.webp`, `public/explorer-map.webp`, `public/og.jpg` and the tools' cards in `public/og/` (`node tools/og-cards.mjs [slug …]`).
Use a production build, keep the same framing and seed, and update the alt text if it no longer fits.
