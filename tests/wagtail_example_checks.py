"""Run separately: Django settings cannot switch projects within one interpreter."""

import io
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "demosite"), str(ROOT / "playground/wagtail")]


class WagtailExampleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        os.environ["DEMO_DATABASE"] = str(Path(cls.temporary.name) / "db.sqlite3")
        os.environ["DEMO_MEDIA_ROOT"] = str(Path(cls.temporary.name) / "media")
        from wagtail_bootstrap import initialize
        initialize({"prefix": "/app/wagtail-test", "origin": "http://localhost:8000"})

    @classmethod
    def tearDownClass(cls):
        from django.db import connections
        connections.close_all()
        cls.temporary.cleanup()

    def setUp(self):
        from django.contrib.auth import get_user_model
        from django.test import Client
        self.client = Client(enforce_csrf_checks=True, HTTP_HOST="localhost:8000")
        self.client.force_login(get_user_model().objects.get(username="admin"))

    def test_frontend_and_page_publish(self):
        from bs4 import BeautifulSoup
        from home.models import HomePage
        page = HomePage.objects.get()
        self.assertEqual(self.client.get("/").status_code, 200)
        response = self.client.get(f"/admin/pages/{page.pk}/edit/")
        self.assertEqual(response.status_code, 200)
        soup = BeautifulSoup(response.content, "html.parser")
        form = soup.select_one("#page-edit-form")
        data = {
            field["name"]: field.get("value", "")
            for field in form.select("input[name]")
            if field.get("type") not in {"checkbox", "radio", "submit", "file"}
        }
        data.update(title="Published browser demo", **{"action-publish": "Publish"})
        response = self.client.post(f"/admin/pages/{page.pk}/edit/", data)
        self.assertEqual(response.status_code, 302, response.content[:1000])
        self.assertIn(b"Published browser demo", self.client.get("/").content)

    def test_image_upload_rendition_and_media(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image as PillowImage
        from wagtail.images import get_image_model
        from wagtail.models import Collection
        content = io.BytesIO()
        PillowImage.new("RGB", (120, 80), "#00676b").save(content, format="PNG")
        self.client.get("/admin/images/add/")
        response = self.client.post("/admin/images/add/", {
            "title": "Test image", "collection": Collection.get_first_root_node().pk,
            "csrfmiddlewaretoken": self.client.cookies["csrftoken"].value,
            "file": SimpleUploadedFile("test-image.png", content.getvalue(), content_type="image/png"),
        })
        self.assertEqual(response.status_code, 302, response.content[:1000])
        image = get_image_model().objects.get(title="Test image")
        rendition = image.get_rendition("width-40")
        self.assertEqual(rendition.width, 40)
        response = self.client.get("/media/" + rendition.file.name)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(b"".join(response.streaming_content).startswith(b"\x89PNG"))

    def test_document_upload_and_download(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from wagtail.documents import get_document_model
        from wagtail.models import Collection
        self.client.get("/admin/documents/add/")
        response = self.client.post("/admin/documents/add/", {
            "title": "Test document", "collection": Collection.get_first_root_node().pk,
            "csrfmiddlewaretoken": self.client.cookies["csrftoken"].value,
            "file": SimpleUploadedFile("test-document.txt", b"Browser document contents", content_type="text/plain"),
        })
        self.assertEqual(response.status_code, 302, response.content[:1000])
        document = get_document_model().objects.get(title="Test document")
        url = document.url.removeprefix("/app/wagtail-test")
        response = self.client.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b"".join(response.streaming_content), b"Browser document contents")


if __name__ == "__main__":
    unittest.main()
