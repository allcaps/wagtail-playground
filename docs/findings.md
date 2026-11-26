# Phases 1 and 2 findings

## Architecture and reuse

Use Pyodide's loader, Python execution API and standard `Worker` messages. The
runtime serializes operations because there is one interpreter per worker. JSON
forms the input boundary; results and stdout return as text. No external Python
packages, framework changes, bundler or RPC library are needed.

The service worker uses `fetch` events and `Response` objects. A one-use
`MessageChannel` routes each application request through its owning launcher to
Python. Runtime IDs in application URLs select the owner, avoiding cross-tab
HTTP request broadcasts. Runtime discovery asks live window clients to identify
their runtime using reply ports. It does not rely on service-worker global state,
which can disappear on worker eviction, or on `Client.url` reflecting history
updates. Browser testing found that URL-based discovery could not locate the
launcher after `history.replaceState()`; the identity handshake fixes this case.

This follows the browser infrastructure pattern in the cloned WordPress
Playground, especially `packages/playground/remote/src/lib/shared-runtime-service-worker.ts`:
navigation changes documents, so request handling needs a separately owned runtime
and explicit client routing. We use a dedicated worker and persistent launcher,
not WordPress's shared-runtime implementation or its dependencies.

The [existing Wagtail demo article](https://wagtail.org/blog/a-wagtail-demo-in-your-browser/)
describes the later combination of Pyodide, request interception, WSGI, SQLite and
persisted files. It is the closest reference for later framework integration.
Its hosted demo could not be inspected through the available web tool, so its
dependency compatibility is not assumed here.

## Socket experiment

In Chromium, using Pyodide 0.29.3 / Python 3.13.2, both `http.server` and
`socketserver` imported. Instantiating either `http.server.HTTPServer` or
`socketserver.TCPServer` on loopback with an automatically allocated port failed:

```text
OSError: [Errno 138] Not supported
```

No listening server or `serve_forever()` loop is used. Browser navigation reaches
Python through messages instead. These observations concern conventional TCP
listeners in this browser runtime; they do not rule out other networking APIs.
The socket experiment is rerunnable from the launcher and browser checks.

## Lifecycle and hosting

The launcher owns the worker. Application iframe navigation and refresh retain
the interpreter; owner reload creates a new runtime with disposable state.
Top-level application URLs bootstrap a launcher, both through the installed
service worker and through the static host's `/app/*` fallback on a first visit.

Service-worker installation uses `skipWaiting()` and activation uses
`clients.claim()` so first visits do not require a manual refresh. The launcher
waits for a newly installed worker to activate and take control before loading
its iframe. Only `/app/` requests are intercepted;
launcher assets, Python sources and CDN files cannot recurse through Python.

Serve at the origin root on localhost or HTTPS. No shared-memory features or
cross-origin isolation headers are required. Pyodide is CDN-hosted and pinned;
this is not yet an offline distribution. Other browsers remain unverified.

## Verification

- JavaScript syntax checks and Python compilation passed.
- Five Node service-worker tests passed: static/CDN pass-through, top-level
  launcher delivery, missing owners, method rejection, correct owner routing,
  query/status/header preservation, HEAD and Python error responses.
- Four Python example tests cover escaped nested paths, shared request state,
  real 404 status and recovery after an exception.
- Actual worker component checks passed in Chrome 158.0.0.0 on macOS, with
  Pyodide 0.29.3 and Python 3.13.2: JavaScript input, result 42, stdout, Python
  exception delivery, recovery, socket probes and repeated HTML generation.
  The browser harness supplied the local Python files as fixtures; it did not
  exercise the local static host or service-worker navigation.
- After the user started the local static server, all 13 checks in
  `web/checks.html` passed in Chrome: worker input/output and recovery, nested
  path/query handling, ordinary links, iframe refresh, 404, HEAD, 405, Python
  errors and recovery, owner reload and stale runtime handling.
- Fresh browser contexts successfully loaded both `/` and a direct nested
  application URL without an existing service worker. Phase 1's interface
  displayed results, showed a Python exception and recovered on the next run.
- Browser checks issue fetches from the controlled launcher window. Their
  outer test document may be uncontrolled when registration occurs in its child.
- HTTPS hosting behavior and other browsers have not been verified. The shell
  sandbox cannot start a local server; localhost verification used the server
  started by the user.

## Later phases

The existing demo requests Django 6.1 and Wagtail 8.1. Neither is loaded or tested
in these phases. Package compatibility, native extensions and version alignment
need verification before framework integration; the existing demo proves the
general approach, not this exact dependency combination.

Cookies require explicit investigation rather than blind response-header
forwarding. The WordPress reference has a separate cookie store at
`packages/php-wasm/universal/src/lib/http-cookie-store.ts`. WSGI, cookies,
redirects, request bodies, binary responses and persistence are deliberately
deferred to their planned phases.

References: [Pyodide workers](https://pyodide.org/en/stable/usage/webworker.html),
[service-worker fetch events](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/fetch_event),
[cookie header restrictions](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie).
