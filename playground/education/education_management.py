"""Run the small, noninteractive command set offered by the browser editor."""

import contextlib
import io
import sys
import traceback
from pathlib import Path

from wagtail_bootstrap import configure


def run(config, command):
    if command not in {"makemigrations", "migrate", "check"}:
        raise ValueError("Unsupported management command.")
    output = io.StringIO()
    success = False
    django_ready = False
    with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
        try:
            sys.path.insert(0, str(Path(config["sourceDirectory"])))
            configure({**config, "settingsModule": "education_settings"})
            import django
            from django.core.management import call_command

            django.setup()
            django_ready = True
            options = {"verbosity": 1, "no_color": True}
            if command in {"makemigrations", "migrate"}:
                options["interactive"] = False
            call_command(command, **options)
            success = True
        except (Exception, SystemExit):
            traceback.print_exc()
        finally:
            # Close SQLite before the worker commits source and data to IDBFS.
            from django.conf import settings

            if settings.configured:
                from django.db import connections

                connections.close_all()
    return {"command": command, "success": success, "output": output.getvalue(), "djangoReady": django_ready}
