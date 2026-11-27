import keyword
import os
import sys
import tempfile
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlsplit


def create_project(config):
    source = Path(config["sourceDirectory"])
    if source.is_dir():
        return False
    name = config["projectName"]
    if (
        not name.isascii() or name != name.lower() or not name.isidentifier()
        or keyword.iskeyword(name) or name in {"home", "search"}
    ):
        raise ValueError("Use a lowercase Python project name; home and search are reserved apps.")
    from wagtail.bin.wagtail import CreateProject

    # Publish the source only after Wagtail has generated the complete starter.
    with tempfile.TemporaryDirectory(prefix="starter-", dir=source.parent) as directory:
        generated = Path(directory) / "source"
        generated.mkdir()
        command = CreateProject()
        command.run(project_name=name, dest_dir=str(generated), template=command.default_template_path)
        generated.rename(source)
    return True


def configure(config):
    origin = urlsplit(config["origin"])
    os.environ["PLAYGROUND_PREFIX"] = config["prefix"]
    os.environ["PLAYGROUND_HOST"] = origin.hostname
    os.environ["PLAYGROUND_ORIGIN"] = config["origin"]
    os.environ["DJANGO_SETTINGS_MODULE"] = "education_settings"
    os.environ["PLAYGROUND_PROJECT_NAME"] = config["projectName"]
    if config.get("dataDirectory"):
        data_directory = Path(config["dataDirectory"])
        os.environ["DEMO_DATABASE"] = str(data_directory / "db.sqlite3")
        os.environ["DEMO_MEDIA_ROOT"] = str(data_directory / "media")
    if sys.platform == "emscripten":
        # All interpreter operations and WSGI requests are serialized.
        os.environ["DJANGO_ALLOW_ASYNC_UNSAFE"] = "true"
    return origin


def initialize(config):
    sys.path.insert(0, config["sourceDirectory"])
    origin = configure(config)
    new_database = not (Path(config["dataDirectory"]) / "db.sqlite3").exists()

    import django
    import wagtail
    from django.core.wsgi import get_wsgi_application
    from django.core.management import call_command

    application = get_wsgi_application()
    if new_database:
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
        "database": f"SQLite; {config['projectName']} saved database",
        "persistence": "Source, database and uploads saved in this browser",
        "credentials": "admin / changeme",
        "image_and_validation_packages": {
            name: version(name) for name in ("Pillow", "pillow-heif", "pydantic", "pydantic-core")
        },
    }


def prepare_storage_sync():
    # Finish SQLite writes and close connections before IDBFS saves the files.
    from django.db import connections
    connections.close_all()
