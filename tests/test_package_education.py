import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]


class PackageEducationTests(unittest.TestCase):
    def test_full_source_archive_excludes_local_state_and_is_reproducible(self):
        spec = importlib.util.spec_from_file_location("package_education", ROOT / "scripts/package_education.py")
        package = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(package)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source_files = {
                "manage.py", "requirements.txt", "Dockerfile", ".dockerignore",
                "demoproject/settings/base.py", "demoproject/settings/dev.py",
                "home/models.py", "home/migrations/0002_create_homepage.py",
                "home/templates/home/home_page.html", "search/views.py",
                "demoproject/static/css/demoproject.css", "home/static/css/welcome_page.css",
            }
            excluded_files = {
                "db.sqlite3", "db.sqlite3-wal", "db.sqlite3-shm", "db.sqlite3-journal",
                "media/uploads/photo.png", "static/collected.css",
                "home/__pycache__/models.pyc", "demoproject/settings/local.py",
                ".venv/lib/python.py", ".git/config", ".DS_Store",
            }
            for name in source_files | excluded_files:
                path = root / "demoproject" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(name)
            overlays = {"education_bootstrap.py", "education_settings.py", "education_urls.py"}
            for name in overlays:
                path = root / "playground/education" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(name)
            bootstrap = root / "playground/wagtail/wagtail_bootstrap.py"
            bootstrap.parent.mkdir(parents=True, exist_ok=True)
            bootstrap.write_text("# shared startup\n")
            package.ROOT = root
            package.OUTPUT = root / "web/examples/education/application.zip"
            with contextlib.redirect_stdout(io.StringIO()):
                package.main()
                original = package.OUTPUT.read_bytes()
                package.main()
            self.assertEqual(original, package.OUTPUT.read_bytes())
            with ZipFile(package.OUTPUT) as archive:
                self.assertEqual(set(archive.namelist()), {
                    *("source/" + name for name in source_files),
                    *overlays, "wagtail_bootstrap.py",
                })
                self.assertEqual(archive.read("source/requirements.txt"), b"requirements.txt")

    def test_starter_manifest_keeps_runtime_pins_but_separates_saved_projects(self):
        existing = json.loads((ROOT / "web/examples/wagtail/manifest.json").read_text())
        educational = json.loads((ROOT / "web/examples/education/manifest.json").read_text())
        self.assertEqual(educational["packages"], existing["packages"])
        self.assertEqual(educational["pyodidePackages"], existing["pyodidePackages"])
        self.assertNotEqual(educational["storage"], existing["storage"])
        self.assertEqual(educational["entrypoint"], "education_bootstrap")
