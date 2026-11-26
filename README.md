# Wagtail Playground

An exploratory browser-only Python runtime with examples for Phases 1–4 of
[the plan](plan.md): a Python worker, browser HTTP navigation, WSGI and vanilla
Django. The Wagtail project in `demosite/` remains separate and is not loaded yet.

## Run locally

From this directory, with Python 3.9 or later:

```sh
python3 serve.py
```

Open <http://localhost:8000/?example=django> for Django, or select an earlier
example from the launcher. Phase 1 is at <http://localhost:8000/phase-1/>,
Phase 2 at <http://localhost:8000/> and plain WSGI at
<http://localhost:8000/?example=wsgi>. Use `--port 8001` if needed.
The server serves static files and an application-navigation fallback. It does
not execute application Python: that happens in the browser's worker.

The first load downloads pinned Pyodide 0.29.3 from jsDelivr. Internet access is
required; loading may take a while. There are no local package installs or build steps.
Django's manifest installs Django 6.1.3, asgiref 3.13.0 and sqlparse 0.6.1 in the
browser using micropip. It also loads Pyodide's SQLite, hashlib and timezone data.
The browser must reach PyPI and files.pythonhosted.org as well as jsDelivr.
Python errors appear in the interface. A stalled interpreter times out and is
terminated; reload the owner page to restart it.

Phase 1 accepts JSON input as Python's `input` variable. Enter Python code and run
it to see stdout and the final expression's value. Try
`raise ValueError("example")` to check error reporting.

Phase 2 keeps its Python worker in the launcher and navigates a child iframe.
Links and **Refresh application** retain Python state. Reloading the launcher
starts a new runtime, retaining the current application path but resetting the
request counter. Tabs have independent runtime IDs and state.

## Django example

The example is a small standalone Django project in `web/examples/django/`.
Its manifest lists source files and pinned packages. The worker copies the files
into its virtual filesystem, loads Django's standard WSGI application, applies
migrations to SQLite and creates the demo administrator: **admin / changeme**.

Add notes with a CSRF-protected form, log into the account page, and use Django
admin to edit notes and users. Templates, sessions, authentication, CSRF validation,
redirects and admin are Django's existing implementations. Application and admin
static files pass through the same browser request bridge using Django's
development static-file view.

The plain WSGI example demonstrates a binary POST endpoint (`echo/`) and setting
two cookies before a redirect. The buffered WSGI bridge is framework-agnostic;
Django configuration and bootstrapping stay inside the example project.

SQLite and sessions live in worker memory. Application refresh retains them;
reloading or closing the launcher discards them. **Restart demo** returns the
selected example to its initial page in a fresh runtime. Every launch starts
from the packaged baseline. Database changes and future uploads are intentionally
session-only; cross-launch persistence is outside the planned scope.

## Checks

Run the dependency-free checks:

```sh
node --test tests/*.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

To include the Django integration tests, use the existing environment:

```sh
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
```

Without Django installed, those three tests are skipped; the other Python tests
need only the standard library.

Node 22 or later is recommended. Open <http://localhost:8000/checks.html> for
automated checks using the real browser, service worker and Python interpreter.
This tests worker communication, exception recovery, socket probes, link
navigation, iframe refresh, query strings, HTTP statuses, owner reload and stale
runtime handling. It reports versions and results on the page.

Open <http://localhost:8000/django-checks.html> for WSGI and Django checks. These
exercise binary bodies, cookies across redirects, repeated cookies, templates,
SQLite writes, valid and rejected CSRF submissions, login, authenticated admin,
admin model creation, static files, logout and database reset. These checks may
take longer because they initialize fresh Django runtimes.

Also perform these navigation checks in a fresh Chromium profile or incognito
window with no existing service-worker registration:

1. Open `/` and verify that a Python-generated page loads on the first visit.
2. Follow **Nested page**, then **Refresh application**. The counter increases
   and the nested URL's query string remains visible.
3. Open **Open this application path in a new tab**. The nested page appears
   inside a new launcher with its own counter starting at 1.
4. In another fresh context, enter
   `/app/first-visit/nested/page/?from=direct` directly. The static fallback must
   bootstrap a launcher and display that path, even without a registered worker.
5. Reload the launcher. The nested page remains selected and the counter resets.

## Static hosting

Serve **the contents of `web/` at the origin root** over HTTPS. No Python
application server is needed. Preserve MIME types for JavaScript and WebAssembly.
Configure an internal rewrite from `/app/*` to `/index.html` with status 200,
preserving the browser URL. `web/_redirects` supplies this rule for Netlify-style
hosts. On other hosts configure the equivalent rule explicitly. Existing launcher
files, `/phase-1/`, and Python source files must remain ordinary static resources.

The service worker is `/sw.js`, with scope `/`. It intercepts only same-origin
`/app/<runtime-id>/...` requests. Other requests, including Pyodide CDN downloads,
pass through to the network. A top-level application navigation receives the
launcher; iframe application requests are forwarded to the matching launcher
and then to its Python worker. The service worker asks live window clients to
identify their runtime; it does not rely on client URLs reflecting history updates.
Service-worker eviction does not require persisted runtime mappings.

No custom isolation headers are required for these phases. If adding a Content
Security Policy, permit the pinned jsDelivr runtime, its fetches and WebAssembly
compilation, plus PyPI and files.pythonhosted.org for Django package installation.
Offline use, hosting under a subpath and browsers other than Chromium
are unverified. No hosted deployment is included.

## Current limits

- The original Phase 2 example still supports only GET and HEAD. WSGI and Django
  receive methods, headers, query strings and binary bodies through a buffered
  bridge. Streaming responses and large uploads are not optimized or validated.
- Cookies are held in a per-runtime jar, with expiry, path, deletion and Secure
  handling. Non-HttpOnly cookies are mirrored for application JavaScript;
  HttpOnly cookies stay in the launcher jar. This is not a native browser cookie
  implementation: parent-domain cookies and cross-site SameSite behavior are
  unsupported, and application JavaScript cookie writes do not update the jar.
- SQLite exists only in worker memory. There is no persistence or media storage
  yet. Durable application storage is outside scope; media uploads in Phase 5
  will use the same disposable filesystem. Closing/reloading the owner disposes of its state; stale runtime
  requests return 503. Browser history may restore previously rendered documents.
- The same-origin iframe is a navigation boundary, not a security sandbox for
  untrusted applications. Use this proof of concept with trusted example code.
- The cloned WordPress reference and generated artifacts are excluded by
  `.gitignore`.

Runtime-scoped cookie mirrors are session cookies and are deleted on restart or
normal page disposal. Page lifecycle cleanup is best effort if the browser crashes.
Restoring a launcher from browser history starts a new runtime. Downloaded files
may remain in the browser's HTTP cache, and service-worker registration remains;
neither stores the demo database or uploaded media.

See [findings and verification](docs/findings.md) for decisions and observed limits.
