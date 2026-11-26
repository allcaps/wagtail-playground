import importlib.util
import json
from pathlib import Path
import unittest


class HttpExampleTests(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).resolve().parents[1] / "web/examples/http.py"
        spec = importlib.util.spec_from_file_location("http_example", path)
        self.example = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.example)

    def request(self, path):
        return json.loads(self.example.handle_request(json.dumps({
            "method": "GET", "path": path, "prefix": "/app/test-runtime",
        })))

    def test_nested_page_preserves_query_and_escapes_html(self):
        response = self.request('/nested/page/?q=<script>"&')
        self.assertEqual(response["status"], 200)
        self.assertIn("A nested Python page", response["body"])
        self.assertIn("q=&lt;script&gt;&quot;&amp;", response["body"])
        self.assertNotIn("<script>", response["body"])
        self.assertIn('href="/app/test-runtime/"', response["body"])

    def test_requests_share_state_within_one_interpreter(self):
        self.assertIn('id="request-count">1<', self.request("/")["body"])
        self.assertIn('id="request-count">2<', self.request("/nested/page/")["body"])

    def test_missing_page_has_real_404_status(self):
        response = self.request("/does-not-exist/")
        self.assertEqual(response["status"], 404)
        self.assertIn("Page not found", response["body"])

    def test_exception_does_not_prevent_next_request(self):
        with self.assertRaisesRegex(RuntimeError, "Intentional HTTP example error"):
            self.request("/error/")
        self.assertEqual(self.request("/")["status"], 200)


if __name__ == "__main__":
    unittest.main()
