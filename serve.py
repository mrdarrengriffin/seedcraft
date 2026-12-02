"""Serve this folder for local development: python serve.py [port] [--prod]  (default 8765).

The explorer uses module workers, which need http:// rather than file://. The COOP/COEP headers make
the page "cross-origin isolated" (SharedArrayBuffer, WebAssembly threads); the explorer doesn't need
them, but it works with them on, so you can experiment.

--prod caches like seedcraft.app (Cloudflare static assets with _headers): demo/* may be reused for 5 minutes, everything else
is revalidated (304 Not Modified when unchanged), so repeat-visit timings (tools/vtest/browser/load-timing.mjs) match the site's.
Without it nothing is cached (no-store): edit, reload, see the change.
"""
import http.server, os, socketserver, sys

ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
PORT = int(ARGS[0]) if ARGS else 8765
PROD = '--prod' in sys.argv


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        if not PROD: self.send_header("Cache-Control", "no-store")
        elif self.path.startswith("/demo/"): self.send_header("Cache-Control", "public, max-age=300, must-revalidate")
        else: self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        super().end_headers()


os.chdir(os.path.dirname(os.path.abspath(__file__)))
class Server(socketserver.ThreadingTCPServer):
    # Python queues only 5 pending connections by default. Eight workers importing dozens of
    # modules at once overflow that on Windows, and the browser reports "Failed to fetch
    # dynamically imported module". Queue plenty, and don't let threads block shutdown.
    request_queue_size = 512
    daemon_threads = True
    allow_reuse_address = True


with Server(("127.0.0.1", PORT), Handler) as httpd:
    print(f"Serving on http://localhost:{PORT}/")
    httpd.serve_forever()
