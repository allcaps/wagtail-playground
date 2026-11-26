import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class BuildEditorTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("build_editor", ROOT / "scripts/build_editor.py")
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.source = Path(self.temporary.name) / "download"
        self.destination = Path(self.temporary.name) / "editor"
        self.worker = Path("out/vs/workbench/services/extensions/worker/webWorkerExtensionHostIframe.html")
        files = {
            "package.json": json.dumps({"version": "1.148.0"}),
            "LICENSE": "Upstream license must be preserved.\n",
            "out/vs/workbench/workbench.web.main.internal.js": f"// sourceMappingURL={self.module.COMMIT}\n",
            str(self.worker): "<meta content=\"script-src 'self' https: http://localhost:*; connect-src 'self' https:\"><script>validateParentOrigin();</script>",
        }
        for name, content in files.items():
            path = self.source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content)

    def test_http_build_preserves_sources_and_license_and_scopes_csp_to_exact_origin(self):
        original = (self.source / self.worker).read_text()
        with contextlib.redirect_stdout(io.StringIO()):
            self.module.build_editor(self.source, self.destination, "http://playground.localhost:8000")
        vendor = self.destination / "vendor"
        self.assertEqual((vendor / "LICENSE").read_bytes(), (self.source / "LICENSE").read_bytes())
        self.assertEqual((self.source / self.worker).read_text(), original)
        modified = (vendor / self.worker).read_text()
        self.assertEqual(modified.count("http://playground.localhost:8000"), 2)
        self.assertIn("validateParentOrigin();", modified)
        info = json.loads((self.destination / "build-info.json").read_text())
        self.assertEqual(info["commit"], self.module.COMMIT)

    def test_https_build_needs_no_worker_csp_changes(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.module.build_editor(self.source, self.destination, "https://learn.example.com")
        self.assertEqual((self.destination / "vendor" / self.worker).read_bytes(), (self.source / self.worker).read_bytes())

    def test_unsafe_or_ambiguous_origins_are_rejected_before_copying(self):
        for origin in ["http://localhost:8000", "https://example.com/path", "https://user:pass@example.com", "https://example.com;", "javascript:alert(1)"]:
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                self.module.build_editor(self.source, self.destination, origin)
        self.assertFalse(self.destination.exists())

    def test_unverified_builds_and_changed_csp_fail_before_copying(self):
        (self.source / self.worker).write_text("<html>upstream format changed</html>")
        with self.assertRaisesRegex(ValueError, "CSP changed"):
            self.module.build_editor(self.source, self.destination, "http://playground.localhost:8000")
        (self.source / "package.json").write_text('{"version":"1.149.0"}')
        with self.assertRaisesRegex(ValueError, "1.148.0"):
            self.module.build_editor(self.source, self.destination, "https://learn.example.com")
        (self.source / "package.json").write_text('{"version":"1.148.0"}')
        (self.source / "out/vs/workbench/workbench.web.main.internal.js").write_text("// other commit\n")
        with self.assertRaisesRegex(ValueError, "pinned commit"):
            self.module.build_editor(self.source, self.destination, "https://learn.example.com")
        self.assertFalse(self.destination.exists())
