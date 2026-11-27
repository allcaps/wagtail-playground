import os
import sys
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlsplit


def configure(config):
    origin = urlsplit(config["origin"])
    os.environ["PLAYGROUND_PREFIX"] = config["prefix"]
    os.environ["PLAYGROUND_HOST"] = origin.hostname
    os.environ["PLAYGROUND_ORIGIN"] = config["origin"]
    os.environ["DJANGO_SETTINGS_MODULE"] = config.get("settingsModule", "wagtail_settings")
    if config.get("dataDirectory"):
        data_directory = Path(config["dataDirectory"])
        os.environ["DEMO_DATABASE"] = str(data_directory / "db.sqlite3")
        os.environ["DEMO_MEDIA_ROOT"] = str(data_directory / "media")
    if sys.platform == "emscripten":
        # All interpreter operations and WSGI requests are serialized.
        os.environ["DJANGO_ALLOW_ASYNC_UNSAFE"] = "true"
    return origin


def initialize(config):
    origin = configure(config)

    import django
    import wagtail
    from django.core.wsgi import get_wsgi_application
    from django.core.management import call_command

    application = get_wsgi_application()
    if config.get("initializeDatabase", True):
        call_command("migrate", interactive=False, verbosity=0)
    from django.contrib.auth import get_user_model
    from wagtail.models import Site

    User = get_user_model()
    if not User.objects.filter(username="admin").exists():
        User.objects.create_superuser("admin", "admin@example.test", "changeme")
    Site.objects.filter(is_default_site=True).update(
        hostname=origin.hostname,
        port=origin.port or (443 if origin.scheme == "https" else 80),
        site_name="Wagtail Playground",
    )
    return application, {
        "framework": "Wagtail", "wagtail": wagtail.__version__, "django": django.get_version(),
        "database": f"SQLite; {config.get('projectName', 'demosite')} migrations applied in the browser",
        "persistence": "Database and uploads saved in this browser" if config.get("dataDirectory") else "Disposable worker memory",
        "credentials": "admin / changeme",
        "image_and_validation_packages": {
            name: version(name) for name in ("Pillow", "pillow-heif", "pydantic", "pydantic-core")
        },
    }


def prepare_storage_sync():
    # Finish SQLite writes and close connections before IDBFS saves the files.
    from django.db import connections
    connections.close_all()
