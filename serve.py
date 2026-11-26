"""Static development server with the same navigation fallback needed on hosting."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit


class StaticHandler(SimpleHTTPRequestHandler):
    editor = False

    def do_GET(self):
        if urlsplit(self.path).path.startswith("/app/"):
            self.path = "/index.html"
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        if self.editor:
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
            if urlsplit(self.path).path.startswith("/vscode/"):
                self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            if urlsplit(self.path).path.startswith(("/vscode-extension/", "/vscode/")):
                self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--editor", action="store_true", help="Enable headers for the VS Code integration proof.")
    args = parser.parse_args()
    StaticHandler.editor = args.editor
    directory = Path(__file__).parent / "web"
    server = ThreadingHTTPServer(("127.0.0.1", args.port), partial(StaticHandler, directory=str(directory)))
    print(f"Playground: http://playground.localhost:{args.port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
