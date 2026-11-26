import html
from http.cookies import SimpleCookie


def application(environ, start_response):
    prefix = environ["SCRIPT_NAME"]
    path = environ["PATH_INFO"]
    if path == "/set-cookie/":
        start_response("302 Found", [
            ("Location", prefix + "/"),
            ("Set-Cookie", f"demo=remembered; Path={prefix}/; HttpOnly; SameSite=Lax"),
            ("Set-Cookie", f"second=present; Path={prefix}/; SameSite=Lax"),
        ])
        return [b""]
    if path == "/echo/":
        content_type = "application/octet-stream"
        if environ.get("CONTENT_TYPE", "").startswith("application/x-www-form-urlencoded"):
            content_type = "text/plain; charset=utf-8"
        start_response("200 OK", [("Content-Type", content_type)])
        return [environ["wsgi.input"].read()]
    cookies = SimpleCookie(environ.get("HTTP_COOKIE", ""))
    content = f"""<!doctype html><html lang="en"><meta charset="utf-8">
<link rel="stylesheet" href="/style.css"><title>WSGI example</title>
<main><h1>Plain Python WSGI</h1><p id="cookie">Cookie: {html.escape(str(cookies.get('demo', 'missing')))}</p>
<a href="{prefix}/set-cookie/">Set two cookies and redirect</a>
<form method="post" action="{prefix}/echo/"><label>Message <input name="message" value="Hello WSGI"></label><button>POST</button></form>
</main></html>"""
    start_response("200 OK", [("Content-Type", "text/html; charset=utf-8")])
    return [content.encode()]


def initialize(config):
    return application, {"framework": "WSGI", "persistence": "Disposable worker memory"}
