import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


class PackageRuntimeTests(unittest.TestCase):
    def test_bundle_contains_only_browser_modules_and_is_reproducible(self):
        spec = importlib.util.spec_from_file_location("package_runtime", ROOT / "scripts/package_runtime.py")
        package = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(package)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            modules = {"education_bootstrap.py", "education_management.py", "education_settings.py", "education_urls.py"}
            overlays = root / "playground/education"
            overlays.mkdir(parents=True)
            for name in modules:
                (overlays / name).write_text(f"# {name}\n")
            (overlays / "__pycache__").mkdir()
            (overlays / "__pycache__/cached.pyc").write_bytes(b"not a runtime module")
            package.ROOT = root
            package.OUTPUT = root / "web/education/runtime.zip"
            with contextlib.redirect_stdout(io.StringIO()):
                package.main()
                original = package.OUTPUT.read_bytes()
                package.main()
            self.assertEqual(original, package.OUTPUT.read_bytes())
            with ZipFile(package.OUTPUT) as archive:
                self.assertEqual(set(archive.namelist()), modules)
                self.assertEqual(archive.read("education_bootstrap.py"), b"# education_bootstrap.py\n")

    def test_manifest_pins_the_runtime_and_uses_no_packaged_starter(self):
        manifest = json.loads((ROOT / "web/education/manifest.json").read_text())
        self.assertIn("wagtail==8.1", manifest["packages"])
        self.assertIn("Django==6.1.3", manifest["packages"])
        self.assertEqual(manifest["archive"], "runtime.zip")
        self.assertEqual(manifest["entrypoint"], "education_bootstrap")
        self.assertEqual(manifest["storage"], "educational-demoproject-v1")


if __name__ == "__main__":
    unittest.main()
