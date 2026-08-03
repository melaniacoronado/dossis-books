#!/usr/bin/env python3
"""Servidor local para desarrollo.

Igual que `python3 -m http.server`, pero pidiendo al navegador que no guarde
nada en cache. Sin esto, http.server solo manda Last-Modified y el navegador
se queda con la version vieja de app.js o style.css despues de cada cambio.

Uso:  python3 tools/servidor.py [puerto]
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
        # Solo lo que importa: errores.
        if not args or not str(args[1]).startswith("2"):
            super().log_message(formato, *args)


if __name__ == "__main__":
    puerto = int(sys.argv[1]) if len(sys.argv) > 1 else 4173
    manejador = partial(SinCache, directory=str(RAIZ))
    print(f"Dossis Books en http://localhost:{puerto}  (sin cache)")
    ThreadingHTTPServer(("", puerto), manejador).serve_forever()
