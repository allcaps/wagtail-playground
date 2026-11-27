from importlib import import_module

from django.conf import settings
from django.contrib.staticfiles.views import serve as serve_static
from django.urls import path
from django.views.static import serve as serve_media

site_urls = import_module(f"{settings.PLAYGROUND_PROJECT_NAME}.urls").urlpatterns

urlpatterns = [
    path("static/<path:path>", serve_static, {"insecure": True}),
    path("media/<path:path>", serve_media, {"document_root": settings.MEDIA_ROOT}),
] + site_urls
