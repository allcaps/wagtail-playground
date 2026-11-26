"""Buffered WSGI transport, shared by the plain WSGI and Django examples."""

import importlib
import io
import json
import sys
from urllib.parse import unquote_to_bytes, urlsplit

application = None
application_module = None


def initialize_application(config_json):
    global application, application_module
    config = json.loads(config_json)
    sys.path.insert(0, config["directory"])
    application_module = importlib.import_module(config["entrypoint"])
    application, info = application_module.initialize(config)
    return json.dumps(info)


def checkpoint_application():
    checkpoint = getattr(application_module, "prepare_storage_sync", None)
    if checkpoint is not None:
        checkpoint()


def handle_wsgi_request(request_json):
    request = json.loads(request_json)
    url = urlsplit(request["url"])
    path = urlsplit(request["path"])
    body = bytes(request.get("body", []))
    environ = {
        "REQUEST_METHOD": request["method"],
        "SCRIPT_NAME": request["prefix"],
        "PATH_INFO": unquote_to_bytes(path.path).decode("latin-1"),
        "QUERY_STRING": path.query,
        "SERVER_NAME": url.hostname,
        "SERVER_PORT": str(url.port or (443 if url.scheme == "https" else 80)),
        "SERVER_PROTOCOL": "HTTP/1.1",
        "HTTP_HOST": url.netloc,
        "CONTENT_LENGTH": str(len(body)),
        "wsgi.version": (1, 0),
        "wsgi.url_scheme": url.scheme,
        "wsgi.input": io.BytesIO(body),
        "wsgi.errors": sys.stderr,
        "wsgi.multithread": False,
        "wsgi.multiprocess": False,
        "wsgi.run_once": False,
    }
    for name, value in request.get("headers", []):
        name = name.upper().replace("-", "_")
        if name == "CONTENT_LENGTH":
            continue  # Use the length of the body actually passed to Python.
        key = name if name == "CONTENT_TYPE" else "HTTP_" + name
        environ[key] = value

    response = {}
    chunks = []

    def write(data):
        if not isinstance(data, bytes):
            raise TypeError("WSGI applications must return bytes")
        chunks.append(data)

    def start_response(status, headers, exc_info=None):
        if response:
            if exc_info is None:
                raise AssertionError("start_response called twice without exc_info")
            if chunks:
                raise exc_info[1].with_traceback(exc_info[2])
        response.update(status=int(status.split(" ", 1)[0]), headers=headers)
        return write

    iterable = application(environ, start_response)
    try:
        for chunk in iterable:
            write(chunk)
    finally:
        if hasattr(iterable, "close"):
            iterable.close()
    if not response:
        raise AssertionError("WSGI application did not call start_response")
    response["body"] = list(b"".join(chunks))
    return json.dumps(response)
