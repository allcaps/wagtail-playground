import importlib.util
import json
from pathlib import Path
import unittest


def load_bridge():
    path = Path(__file__).resolve().parents[1] / "web/wsgi_bridge.py"
    spec = importlib.util.spec_from_file_location("wsgi_bridge", path)
    bridge = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bridge)
    return bridge


class WsgiBridgeTests(unittest.TestCase):
    def setUp(self):
        self.bridge = load_bridge()

    def request(self, **overrides):
        request = {
            "method": "GET", "url": "https://example.test:8443/app/test/",
            "prefix": "/app/test", "path": "/", "headers": [], "body": [],
        }
        request.update(overrides)
        return json.loads(self.bridge.handle_wsgi_request(json.dumps(request)))

    def test_environ_and_binary_round_trip(self):
        seen = {}

        def application(environ, start_response):
            seen.update(environ)
            start_response("201 Created", [("Content-Type", "application/octet-stream")])
            return [environ["wsgi.input"].read()]

        self.bridge.application = application
        response = self.request(
            method="POST", path="/caf%C3%A9/?q=a%20b", body=[0, 128, 255],
            headers=[["Content-Type", "application/octet-stream"], ["Content-Length", "100"], ["X-Test", "yes"]],
        )
        self.assertEqual(response["status"], 201)
        self.assertEqual(response["body"], [0, 128, 255])
        self.assertEqual(seen["SCRIPT_NAME"], "/app/test")
        self.assertEqual(seen["PATH_INFO"].encode("latin-1").decode(), "/café/")
        self.assertEqual(seen["QUERY_STRING"], "q=a%20b")
        self.assertEqual(seen["CONTENT_LENGTH"], "3")
        self.assertEqual(seen["CONTENT_TYPE"], "application/octet-stream")
        self.assertEqual(seen["HTTP_X_TEST"], "yes")
        self.assertEqual(seen["HTTP_HOST"], "example.test:8443")

    def test_write_iterable_close_and_repeated_headers(self):
        closed = []

        def application(environ, start_response):
            write = start_response("200 OK", [("Set-Cookie", "a=1"), ("Set-Cookie", "b=2")])
            write(b"first")

            class Body:
                def __iter__(self):
                    yield b"second"

                def close(self):
                    closed.append(True)

            return Body()

        self.bridge.application = application
        response = self.request()
        self.assertEqual(bytes(response["body"]), b"firstsecond")
        self.assertEqual(response["headers"], [["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"]])
        self.assertEqual(closed, [True])

    def test_non_bytes_response_is_rejected(self):
        def application(environ, start_response):
            start_response("200 OK", [])
            return ["not bytes"]

        self.bridge.application = application
        with self.assertRaisesRegex(TypeError, "bytes"):
            self.request()
