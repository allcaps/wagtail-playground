# Wagtail Playground

See the [educational environment implementation plan](docs/educational-environment-plan.md)
for the phased VS Code and tutorial workspace work on `educational-vs-code`.

An exploratory browser-only Python runtime with examples for Phases 1–5 of
[the plan](plan.md): a Python worker, browser HTTP navigation, WSGI and vanilla
Django, then the existing Wagtail project in `demosite/`.

## Run locally

From this directory, with Python 3.9 or later:

```sh
python3 scripts/package_demosite.py
python3 scripts/package_education.py
python3 serve.py
```

Open <http://localhost:8000/?example=wagtail> for Wagtail, or select an earlier
example from the launcher. Phase 1 is at <http://localhost:8000/phase-1/>,
Phase 2 at <http://localhost:8000/> and plain WSGI at
<http://localhost:8000/?example=wsgi>. Use `--port 8001` if needed.
The educational tutorial starter is at <http://localhost:8000/?example=education>.
The server serves static files and an application-navigation fallback. It does
not execute application Python: that happens in the browser's worker.

The first load downloads pinned Pyodide 0.29.3 from jsDelivr. Internet access is
required; loading may take a while. Earlier examples need no packaging. Wagtail
uses a source archive built by the command above with Python's standard library.
No local package installation is required to serve any example.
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

Use **Application path** above the iframe to navigate within the running demo.
Enter a path such as `/admin/` or `/search/?query=test`, then press Enter or **Go**.
The leading slash is optional; an empty value opens `/`. Links, redirects and
fragment changes update the bar. Query strings and fragments are preserved when
reopening a path. Full URLs and paths outside the current demo are rejected.
Address-bar navigation keeps the current Python runtime, data and login session.
Ordinary clicks on links to this demo that request a new tab or top-level window
(including Wagtail's **Live** link) stay in the iframe. External links, downloads
and explicit Ctrl/Cmd-clicks retain their normal behavior.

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

In the earlier Django example, SQLite and sessions live in worker memory. Application refresh retains them;
reloading or closing the launcher discards them. **Restart demo** returns the
selected example to its initial page in a fresh runtime. Every launch starts
from the packaged baseline. Database changes and uploads are intentionally
session-only. The educational Wagtail example below saves database and media state.

## Wagtail example

The packaging command reads the existing `demosite/` source and the browser
configuration in `playground/wagtail/`, producing the ignored static asset
`web/examples/wagtail/application.zip`. Rebuild it after editing the demosite or
browser configuration. It excludes local settings, databases, uploads and bytecode.
The standard Wagtail scaffold is used directly; its files are not duplicated or
modified for the browser.

Wagtail's manifest pins Wagtail 8.1, Django 6.1.3 and its Python dependencies.
Pyodide supplies compatible compiled builds of Pillow 11.3.0, pillow-heif 1.1.1,
Pydantic 2.12.5 and pydantic-core 2.41.5. These differ from the local environment's
versions and satisfy Wagtail's declared requirements. All package installation,
migrations and administrator creation happen in the worker.

Open the **Admin Interface** link on the welcome page and sign in with
**admin / changeme**. Edit and publish the Home page, upload images and documents,
and inspect image renditions. The scaffold's HomePage has no content fields;
publishing a new title changes the frontend document title.

On the `educational-vs-code` branch, the database and uploaded media are saved
in this browser using IndexedDB. They survive browser reloads, closing/reopening
the page and **Restart preview**. **Reset project** asks before deleting the saved
data and restoring Home and empty image/document libraries. Login cookies are
session-only, so sign in again after restarting. Source-code editing and saving
source files are not implemented yet.

The default saved project is `tutorial`. Use `/?example=wagtail&project=my-lesson`
for an independent project; IDs accept letters, numbers, underscores and hyphens.
The launcher's direct link includes this project ID. Each saved project can be
open in one tab at a time; another tab reports that the project is already open.
Different project IDs can run independently. Saved data belongs to the current
browser profile and origin (including port), and can be lost if site data is
cleared or evicted. Storage failures are reported rather than falling back to a
temporary project.

The worker restores the persistent filesystem before migrations and saves after
startup and each completed application request. SQLite connections are closed
before saving. Responses are not acknowledged until the save completes; there
is no asynchronous page-close save to depend on. An operation interrupted before
completion is not guaranteed to be saved.

The browser settings use Wagtail's existing views and Django's static/media
serving views with the runtime URL prefix. Remote avatars and Wagtail update
checks are disabled; email uses Django's in-memory backend. No framework internals
are patched, and Wagtail-specific code stays outside the shared runtime.

## Educational tutorial starter

Open <http://localhost:8000/?example=education> to use the fresh default project
in `demoproject/`. It was generated with `wagtail start demoproject` using
Wagtail 8.1 and Django 6.1.3, matching the pinned browser runtime. The generated
source is unchanged, including `HomePage(Page): pass`, `manage.py`, requirements,
settings, templates, static assets and starter migrations. The database and
**admin / changeme** account are initialized in the browser, ready for
[Extend the HomePage model](https://docs.wagtail.org/en/stable/getting_started/tutorial.html#extend-the-homepage-model).

Run `python3 scripts/package_education.py` after changing the starter or browser
overlay. It packages the full learner tree under `source/` in
`web/examples/education/application.zip`, with browser-only modules from
`playground/education/` and the shared Wagtail bootstrap outside that tree.
Local settings, databases, uploads, collected static files and bytecode are excluded.
The archive is deterministic and excluded from Git. Hosting needs the generated
archive as well as the other `web/` files.

This starter saves its database and media under `educational-demoproject-v1`,
separate from the original demosite's `educational-wagtail-v1` storage. Both
examples can use the same project ID without sharing data. For example,
`/?example=education&project=my-lesson` selects an independent tutorial project.
Restart preview retains its data; Reset project restores the default starter and
initialized database. Existing demosite projects remain available at
`/?example=wagtail`. Source editing and persistence are planned in later phases;
source currently reloads from the packaged baseline on every launch.

## Checks

Run the dependency-free checks:

```sh
node --test tests/*.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

To include the Django integration tests, use the existing environment:

```sh
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
.venv/bin/python tests/wagtail_example_checks.py
WAGTAIL_EXAMPLE=education .venv/bin/python tests/wagtail_example_checks.py
```

Without Django installed, those three tests are skipped; the other Python tests
need only the standard library.
The four Wagtail integration tests run in a separate interpreter for each starter
because Django cannot switch projects after initialization. They use the installed Wagtail/Pillow
versions and temporary databases/media, so the browser suite remains the check for
Pyodide's native packages.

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

Open <http://localhost:8000/wagtail-checks.html> for Wagtail checks: frontend,
login, admin assets, page publishing, PNG upload, stored thumbnail generation,
image resizing, iframe refresh, document upload/download, persistence across
restart/reload/reopening, and Reset project cleanup. Each run uses an isolated
project ID. Package the demosite before running this page.
Use <http://localhost:8000/wagtail-checks.html?example=education> to run the same
checks against the educational starter. Package that starter first.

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
application server is needed. Build the Wagtail archive before uploading `web/`.
Preserve MIME types for JavaScript and WebAssembly.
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

- The original Phase 2 example still supports only GET and HEAD. WSGI, Django and Wagtail
  receive methods, headers, query strings and binary bodies through a buffered
  bridge. Streaming responses and large uploads are not optimized or validated.
- Cookies are held in a per-runtime jar, with expiry, path, deletion and Secure
  handling. Non-HttpOnly cookies are mirrored for application JavaScript;
  HttpOnly cookies stay in the launcher jar. This is not a native browser cookie
  implementation: parent-domain cookies and cross-site SameSite behavior are
  unsupported, and application JavaScript cookie writes do not update the jar.
- Wagtail database/media persist in browser storage on this educational branch;
  the earlier examples remain disposable. Cookies and source changes are not
  persisted. Closing/reloading the owner ends its runtime; stale runtime URLs
  return 503. Reopening the saved project restores its database/media.
- Wagtail's browser checks cover a small PNG and text document. Other formats,
  bulk uploads, every admin feature and large files remain unverified.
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
