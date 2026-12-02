"""Serve this folder for local development: python serve.py [port] [--prod]  (default 8765).

The explorer uses module workers, which need http:// rather than file://. The COOP/COEP headers make
the page "cross-origin isolated" (SharedArrayBuffer, WebAssembly threads); the explorer doesn't need
them, but it works with them on, so you can experiment.

--prod caches like seedcraft.app (Cloudflare static assets with _headers): demo/* may be reused for 5 minutes, everything else
is revalidated (304 Not Modified when unchanged), so repeat-visit timings (tools/vtest/browser/load-timing.mjs) match the site's.
Without it nothing is cached (no-store): edit, reload, see the change.

Like the site, it follows the rewrites (status 200) and redirects in _redirects, and answers a missing file with 404.html.
"""
import http.server, os, socketserver, sys, urllib.parse

ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
PORT = int(ARGS[0]) if ARGS else 8765
PROD = '--prod' in sys.argv


def load_redirects():
    """_redirects (Cloudflare's format): [(from, to, status)]; a trailing * in from matches the rest of the path."""
    rules = []
    try:
        for line in open("_redirects", encoding="utf-8"):
            parts = line.split("#", 1)[0].split()
            if len(parts) >= 2: rules.append((parts[0], parts[1], int(parts[2]) if len(parts) > 2 else 302))
    except OSError: pass
    return rules


def match(rule_from, path):
    if rule_from.endswith("*"): return path[len(rule_from) - 1:] if path.startswith(rule_from[:-1]) else None
    return "" if path == rule_from else None


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm"}

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        if not PROD: self.send_header("Cache-Control", "no-store")
        elif self.path.startswith(("/demo/", "/site/")): self.send_header("Cache-Control", "public, max-age=300, must-revalidate")
        else: self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        super().end_headers()

    def send_head(self):
        url = urllib.parse.urlsplit(self.path)
        for src, dst, status in load_redirects():
            splat = match(src, url.path)
            if splat is None: continue
            dst = dst.replace(":splat", splat)
            if status == 200: self.path = dst + ("?" + url.query if url.query else ""); break
            self.send_response(status); self.send_header("Location", dst); self.end_headers(); return None
        if not os.path.exists(self.translate_path(self.path)) and os.path.exists("404.html"):
            body = open("404.html", "rb").read()
            self.send_response(404); self.send_header("Content-Type", "text/html; charset=utf-8"); self.send_header("Content-Length", str(len(body))); self.end_headers()
            import io; return io.BytesIO(body)
        return super().send_head()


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
