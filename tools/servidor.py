#!/usr/bin/env python3
"""Local development server.

Same as `python3 -m http.server`, but asking the browser not to cache anything.
Without this, http.server only sends Last-Modified and the browser keeps the old
app.js or style.css after every change.

Usage:  python3 tools/servidor.py [port]
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


class SinCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, formato, *args):
        # Only what matters: errors.
        if not args or not str(args[1]).startswith("2"):
            super().log_message(formato, *args)


if __name__ == "__main__":
    puerto = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    manejador = partial(SinCache, directory=str(RAIZ))
    print(f"Dossis Books at http://localhost:{puerto}  (no cache)")
    ThreadingHTTPServer(("", puerto), manejador).serve_forever()
