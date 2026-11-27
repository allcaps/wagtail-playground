import os
from importlib import import_module

PLAYGROUND_PROJECT_NAME = os.environ["PLAYGROUND_PROJECT_NAME"]
base = import_module(f"{PLAYGROUND_PROJECT_NAME}.settings.base")
globals().update({name: value for name, value in vars(base).items() if name.isupper()})

PREFIX = os.environ.get("PLAYGROUND_PREFIX", "")
DEBUG = True
SECRET_KEY = "browser-only-educational-wagtail-project"
ALLOWED_HOSTS = [os.environ.get("PLAYGROUND_HOST", "localhost"), "localhost", "127.0.0.1"]
FORCE_SCRIPT_NAME = PREFIX
ROOT_URLCONF = "education_urls"
DATABASES["default"]["NAME"] = os.environ.get("DEMO_DATABASE", str(BASE_DIR / "db.sqlite3"))
MEDIA_ROOT = os.environ.get("DEMO_MEDIA_ROOT", str(BASE_DIR / "media"))
STATIC_URL = PREFIX + "/static/"
MEDIA_URL = PREFIX + "/media/"
SESSION_COOKIE_PATH = PREFIX + "/"
CSRF_COOKIE_PATH = PREFIX + "/"
X_FRAME_OPTIONS = "SAMEORIGIN"
WAGTAILADMIN_BASE_URL = os.environ.get("PLAYGROUND_ORIGIN", "http://localhost:8000") + PREFIX
WAGTAILDOCS_SERVE_METHOD = "serve_view"
WAGTAIL_GRAVATAR_PROVIDER_URL = None
WAGTAIL_ENABLE_UPDATE_CHECK = False
MAILERS = {"default": {"BACKEND": "django.core.mail.backends.locmem.EmailBackend"}}
