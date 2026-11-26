import os
import sys
from urllib.parse import urlsplit


def initialize(config):
    os.environ["PLAYGROUND_PREFIX"] = config["prefix"]
    os.environ["PLAYGROUND_HOST"] = urlsplit(config["origin"]).hostname
    if sys.platform == "emscripten":
        # Pyodide always has an event loop. This worker serializes all Python
        # operations and runs each WSGI request synchronously, including the ORM.
        os.environ["DJANGO_ALLOW_ASYNC_UNSAFE"] = "true"
    from django_demo.wsgi import application
    import django
    from django.contrib.auth import get_user_model
    from django.core.management import call_command

    call_command("migrate", interactive=False, verbosity=0)
    User = get_user_model()
    if not User.objects.filter(username="admin").exists():
        User.objects.create_superuser("admin", "admin@example.test", "changeme")
    return application, {
        "framework": "Django", "django": django.get_version(),
        "database": "SQLite; migrations applied in the browser",
        "persistence": "Disposable MEMFS; database and sessions reset with the launcher",
        "credentials": "admin / changeme",
    }
