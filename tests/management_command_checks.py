"""Integration checks using a fresh interpreter and temporary project for each command.

Run with .venv/bin/python tests/management_command_checks.py.
"""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]

SCRIPT = """
import json, sys
from pathlib import Path
root, action, config = json.loads(sys.stdin.read())
sys.path.insert(0, str(Path(root) / 'playground/education'))
if action == 'create':
    from education_bootstrap import create_project
    print(json.dumps({'created': create_project(config)}))
elif action == 'bootstrap':
    from education_bootstrap import create_project, initialize
    create_project(config)
    initialize(config)
    from django.db import connection
    from wagtail.models import Page
    # Retain learner content while generating/applying schema changes.
    page = Page.objects.get(pk=3)
    page.title = 'My saved lesson'
    page.save(update_fields=['title'])
    with connection.cursor() as cursor:
        columns = [row[1] for row in cursor.execute('PRAGMA table_info(home_homepage)')]
    print(json.dumps({'columns': columns, 'title': Page.objects.get(pk=3).title}))
else:
    from education_management import run
    print(json.dumps(run(config, action)))
"""


class ManagementCommandChecks(unittest.TestCase):
    def test_tutorial_migrations_preserve_content_and_report_failures(self):
        with tempfile.TemporaryDirectory() as directory:
            data = Path(directory)
            source = data / "source"
            config = {
                "directory": str(ROOT / "playground/education"), "projectName": "management_lesson",
                "sourceDirectory": str(source), "dataDirectory": str(data),
                "prefix": "/app/check", "origin": "http://playground.localhost:8000",
            }

            def run(action):
                process = subprocess.run(
                    [sys.executable, "-c", SCRIPT], input=json.dumps([str(ROOT), action, config]),
                    text=True, capture_output=True, timeout=90, check=True,
                )
                return json.loads(process.stdout.splitlines()[-1])

            self.assertTrue(run("create")["created"])
            self.assertTrue((source / "management_lesson/settings/base.py").is_file())
            baseline = run("bootstrap")
            self.assertNotIn("body", baseline["columns"])
            model = source / "home/models.py"
            original = model.read_text()
            model.write_text(original.replace("    pass", "    body = models.TextField(blank=True)"))
            self.assertFalse(run("create")["created"], "Opening saved source must not regenerate the starter")
            self.assertIn("body =", model.read_text())
            generated = run("makemigrations")
            self.assertTrue(generated["success"], generated["output"])
            self.assertIn("Add field body", generated["output"])
            self.assertTrue(list((source / "home/migrations").glob("0003*.py")))
            pending = run("bootstrap")
            self.assertNotIn("body", pending["columns"], "Restart must not apply pending migrations")
            migrated = run("migrate")
            self.assertTrue(migrated["success"], migrated["output"])
            after = run("bootstrap")
            self.assertIn("body", after["columns"])
            self.assertEqual(after["title"], "My saved lesson")
            checked = run("check")
            self.assertTrue(checked["success"], checked["output"])

            saved = model.read_text()
            model.write_text(saved + "\ninvalid syntax !!!\n")
            failed = run("check")
            self.assertFalse(failed["success"])
            self.assertIn("SyntaxError", failed["output"])
            model.write_text(saved + "\n    required = models.CharField(max_length=30)\n")
            prompt = run("makemigrations")
            self.assertFalse(prompt["success"])
            self.assertIn("default", prompt["output"])


if __name__ == "__main__":
    unittest.main()
