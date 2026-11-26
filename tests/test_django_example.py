import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

from test_wsgi_bridge import load_bridge


@unittest.skipUnless(importlib.util.find_spec("django"), "Run with .venv/bin/python for Django tests")
class DjangoExampleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        os.environ["DEMO_DATABASE"] = str(Path(cls.temporary.name) / "db.sqlite3")
        cls.bridge = load_bridge()
        cls.bridge.initialize_application(json.dumps({
            "directory": str(Path(__file__).resolve().parents[1] / "web/examples/django"),
            "entrypoint": "django_demo.bootstrap", "prefix": "/app/django-test", "origin": "http://localhost:8000",
        }))

    @classmethod
    def tearDownClass(cls):
        from django.db import connections
        connections.close_all()
        cls.temporary.cleanup()

    def setUp(self):
        from django.test import Client
        from notes.models import Note
        Note.objects.all().delete()
        self.client = Client(enforce_csrf_checks=True, HTTP_HOST="localhost:8000")

    def test_templates_database_form_and_csrf(self):
        from notes.models import Note
        response = self.client.get("/")
        self.assertContainsText(response, "Django in your browser")
        self.assertEqual(self.client.post("/", {"message": "rejected"}).status_code, 403)
        token = self.client.cookies["csrftoken"].value
        response = self.client.post("/", {"message": "saved", "csrfmiddlewaretoken": token})
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response["Location"], "/app/django-test/")
        self.assertEqual(Note.objects.get().message, "saved")

    def assertContainsText(self, response, text):
        self.assertEqual(response.status_code, 200)
        self.assertIn(text, response.content.decode())

    def test_login_authenticated_navigation_admin_and_logout(self):
        self.assertEqual(self.client.get("/private/").status_code, 302)
        self.client.get("/accounts/login/")
        token = self.client.cookies["csrftoken"].value
        response = self.client.post("/accounts/login/", {
            "username": "admin", "password": "changeme", "csrfmiddlewaretoken": token,
        })
        self.assertEqual(response.status_code, 302)
        self.assertContainsText(self.client.get("/private/"), "Signed in as admin")
        self.assertContainsText(self.client.get("/admin/"), "Site administration")
        token = self.client.cookies["csrftoken"].value
        self.assertEqual(self.client.post("/accounts/logout/", {"csrfmiddlewaretoken": token}).status_code, 302)
        self.assertEqual(self.client.get("/private/").status_code, 302)

    def test_admin_static_assets_through_wsgi_are_binary_safe(self):
        response = json.loads(self.bridge.handle_wsgi_request(json.dumps({
            "method": "GET", "url": "http://localhost:8000/app/django-test/static/admin/css/base.css",
            "prefix": "/app/django-test", "path": "/static/admin/css/base.css", "headers": [], "body": [],
        })))
        self.assertEqual(response["status"], 200)
        self.assertIn(b"body", bytes(response["body"]))
        self.assertIn(["Content-Type", "text/css"], response["headers"])
