# Wagtail Playground

An exploratory browser-only Python runtime. Phases 1 and 2 of [the plan](plan.md)
are implemented: Python in a dedicated worker, then ordinary browser navigation
handled by Python. Django, Wagtail and WSGI are later phases; the existing
`demosite/` is not loaded yet.

## Run locally

From this directory, with Python 3.9 or later:

```sh
python3 serve.py
```

Open <http://localhost:8000/> for Phase 2 or
<http://localhost:8000/phase-1/> for Phase 1. Use `--port 8001` if needed.
The server serves static files and an application-navigation fallback. It does
not execute application Python: that happens in the browser's worker.

The first load downloads pinned Pyodide 0.29.3 from jsDelivr. Internet access is
required; loading may take a while. There are no package installs or build steps.
Python errors appear in the interface. A stalled interpreter times out and is
terminated; reload the owner page to restart it.

Phase 1 accepts JSON input as Python's `input` variable. Enter Python code and run
it to see stdout and the final expression's value. Try
`raise ValueError("example")` to check error reporting.

Phase 2 keeps its Python worker in the launcher and navigates a child iframe.
Links and **Refresh application** retain Python state. Reloading the launcher
starts a new runtime, retaining the current application path but resetting the
request counter. Tabs have independent runtime IDs and state.

## Checks

Run the dependency-free checks:

```sh
node --test tests/test_service_worker.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

Node 22 or later is recommended. Open <http://localhost:8000/checks.html> for
automated checks using the real browser, service worker and Python interpreter.
This tests worker communication, exception recovery, socket probes, link
navigation, iframe refresh, query strings, HTTP statuses, owner reload and stale
runtime handling. It reports versions and results on the page.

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
compilation. Offline use, hosting under a subpath and browsers other than Chromium
are unverified. No hosted deployment is included.

## Current limits

- Only GET and HEAD are supported. POST and other methods return 405; WSGI,
  request bodies, cookies, redirects and multipart uploads belong to Phase 3.
- Python serves a tiny example with fixed routes, not a general HTTP server.
- State exists only in worker memory. There is no database, persistence or media
  storage yet. Closing/reloading the owner disposes of its state; stale runtime
  requests return 503. Browser history may restore previously rendered documents.
- The same-origin iframe is a navigation boundary, not a security sandbox for
  untrusted applications. Use this proof of concept with trusted example code.
- The cloned WordPress reference and generated artifacts are excluded by
  `.gitignore`. The workspace did not have a root Git repository when implemented.

See [findings and verification](docs/findings.md) for decisions and observed limits.
