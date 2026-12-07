// integrations/build-id.mjs — dist/build.json: {"id": a hash of every file the build wrote}. The service worker (public/sw.js)
// fetches it, uncached, at each page load: a new id means a new deploy, whose files it then serves from the network at once.
// A content hash (not a time) so a rebuild that changes nothing keeps visitors' saved copies. Runs after passthrough
// (integration order), so the engine under dist/demo/ counts.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {fileURLToPath} from 'node:url';

export default function buildId() {
    return {
        name: 'seedcraft-build-id',
        hooks: {
            'astro:build:done': ({dir, logger}) => {
                const root = fileURLToPath(dir), files = [];
                (function walk(d) { for (const e of fs.readdirSync(d, {withFileTypes: true})) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } })(root);
                const h = crypto.createHash('sha256');
                for (const f of files.map(f => path.relative(root, f).split(path.sep).join('/')).sort()) {
                    if (f === 'build.json') continue;
                    h.update(f + '\0'); h.update(fs.readFileSync(path.join(root, f))); h.update('\0');
                }
                const id = h.digest('hex').slice(0, 16);
                fs.writeFileSync(path.join(root, 'build.json'), JSON.stringify({id}) + '\n');
                logger.info(`build.json: ${id} (${files.length} files)`);
            },
        },
    };
}
