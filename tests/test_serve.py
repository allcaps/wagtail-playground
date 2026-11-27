import importlib.util
import io
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PlaygroundServerTests(unittest.TestCase):
    def test_default_headers_support_the_editor_and_embedded_runtime(self):
        spec = importlib.util.spec_from_file_location("playground_server", ROOT / "serve.py")
        server = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(server)
        for path in ["/", "/python-worker.js", "/vscode/index.html", "/vscode-extension/extension.js"]:
            with self.subTest(path=path):
                handler = server.StaticHandler.__new__(server.StaticHandler)
                handler.path = path
                handler.request_version = "HTTP/1.1"
                handler.wfile = io.BytesIO()
                handler.end_headers()
                headers = handler.wfile.getvalue().decode("ascii")
                self.assertIn("Cross-Origin-Embedder-Policy: require-corp", headers)
                self.assertIn("Cross-Origin-Resource-Policy: cross-origin", headers)
                self.assertEqual("Cross-Origin-Opener-Policy: same-origin" in headers, path.startswith("/vscode/"))
                self.assertEqual("Access-Control-Allow-Origin: *" in headers, path.startswith(("/vscode/", "/vscode-extension/")))
