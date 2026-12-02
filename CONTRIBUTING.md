# Adding a tool to Seedcraft

Every tool is one Astro page at `/<slug>/`, listed in one registry. The site is static: tools run in the visitor's browser.

## Steps

1. **Find or add the tool's entry** in [`src/data/tools.ts`](src/data/tools.ts): `slug`, `name`, `category`, `blurb`, `icon`,
   and `live: false` while you build it.
2. **Copy the template**: `src/pages/_template.astro` → `src/pages/<slug>/index.astro`. Fill in the title, description,
   `slug` and the JSON-LD; replace the example with the tool. Its comments are the checklist.
3. **Run it**: `npm run dev`, open `http://localhost:4321/<slug>/`. Check at 360 px wide too.
4. **Go live**: set `live: true` in `src/data/tools.ts`. The landing page's grid, the tools menu (also in the Explorer), the
   search box and `sitemap.xml` all pick it up; `npm run build` fails if a live tool has no page.
5. **Commit** the page, the registry change and any `public/_redirects` rule together.

## Conventions

- **Layout**: `src/layouts/Site.astro` gives every page the head (title, description, canonical, Open Graph, Twitter,
  JSON-LD), the top bar (wordmark, tools menu, GitHub) and the footer with the disclaimer. Pass `tool="<slug>"`.
- **Look**: `src/styles/site.css` has the tokens (the Explorer's colours, type, spacing) and building blocks (`.page-head`,
  `.panel`, `.stack`, `.row`, `.btn`, `.field`, `.grid`, `.card`, `.note`, `.tag`). Page-only CSS goes in the page's `<style>`.
- **State in the URL**: everything a result depends on goes in the hash or query and is read back on load, so results can be
  shared and bookmarked. Use `history.replaceState` while typing.
- **Client code**: a `<script>` in the page (TypeScript, bundled by Astro) or modules in `src/lib/`. The Explorer's engine
  (`demo/`) is not bundled: load its modules at run time from `/demo/…` (see `src/lib/engine.ts`).
- **Paths**: absolute from the site root (`/explorer/`, `/demo/seed.js`, `/og.jpg`). Static files go in `public/`.
- **Pretty links** (`/player/<name>`): add a 200 rewrite to `public/_redirects`. `npm run dev` doesn't apply it; test with
  `npm run build` and `python serve.py 8765 --prod`.
- **Server-side code**: one Cloudflare Worker, `worker/index.ts`, answers under `/api/<tool>/…` (player, server, blocked);
  everything else is served as static assets without running it (`run_worker_first: ["/api/*"]` in `wrangler.jsonc`). The
  service worker never caches `/api/`. Run it locally with `npm run build` and then `npm run dev:worker` (wrangler dev on
  port 8785: the pages, the rewrites and the APIs together). Unit tests (`test/`, Node's own runner): `npm test`.
- **Cross-origin isolation** is on for every page (`public/_headers`): anything loaded from another origin must send CORS or
  CORP headers. Mojang's `piston-meta`, `piston-data` and `textures.minecraft.net` do.
- **Text**: British English, plain and friendly, sentence case. "Minecraft" never leads a tool's name.

## Rules

- Never commit, host or proxy Mojang's files (textures, models, sounds, fonts, jars). Read them in the browser, as the
  Explorer does.
- Never use Minecraft logos or the logo font. The wordmark uses the project's own pixel font.
- The footer's disclaimer stays exactly: "NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR
  MICROSOFT."
- No ads, no affiliate links, never ask for Microsoft or Mojang credentials, no searchable directory of players.
