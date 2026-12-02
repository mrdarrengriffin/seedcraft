// integrations/passthrough.mjs — folders served and shipped exactly as they are in the repo, outside Astro and Vite.
// The Explorer's engine (demo/) uses module workers and new URL(…, import.meta.url); Vite's transforms and bundling would
// break it, and other work (node tests, the dev page demo/index.html) imports demo/*.js straight from the repo.
//   astro dev:    GET /demo/… is answered from ./demo/ before Vite sees it (no transforms), with the isolation headers;
//   astro build:  ./demo/ is copied verbatim to dist/demo/.
// Phase 2 (later) moves the engine into Astro/Vite properly; until then, add a folder to `dirs` rather than to public/.
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';

const MIME = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
    '.wasm': 'application/wasm', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain'};

export default function passthrough({dirs = ['demo']} = {}) {
    let root = process.cwd();
    return {
        name: 'seedcraft-passthrough',
        hooks: {
            'astro:config:setup': ({config}) => { root = fileURLToPath(config.root); },
            'astro:server:setup': ({server}) => {
                server.middlewares.use((req, res, next) => {
                    let p;
                    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return next(); }
                    const top = p.split('/')[1];
                    if (!dirs.includes(top) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
                    const base = path.join(root, top);
                    let file = path.join(root, p);
                    if (p.endsWith('/')) file = path.join(file, 'index.html');
                    if (file !== base && !file.startsWith(base + path.sep)) return next();
                    fs.stat(file, (err, st) => {
                        if (err || !st.isFile()) return next();
                        res.setHeader('Content-Type', MIME[path.extname(file)] ?? 'application/octet-stream');
                        res.setHeader('Content-Length', st.size);
                        res.setHeader('Cache-Control', 'no-store');
                        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
                        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
                        if (req.method === 'HEAD') return res.end();
                        fs.createReadStream(file).pipe(res);
                    });
                });
            },
            'astro:build:done': ({dir, logger}) => {
                const out = fileURLToPath(dir);
                for (const d of dirs) {
                    fs.cpSync(path.join(root, d), path.join(out, d), {recursive: true, dereference: true});
                    logger.info(`copied ${d}/ verbatim`);
                }
            },
        },
    };
}
