# Playground findings

The educational branch now saves Wagtail database/media per project in browser
storage. Earlier proof-of-concept examples remain disposable; the original
session-only decision below describes those milestones. Current persistence
behavior is documented in the educational storage section.

## Architecture and reuse

Use Pyodide's loader, Python execution API and standard `Worker` messages. The
runtime serializes operations because there is one interpreter per worker. JSON
forms the input boundary; execution results and stdout return as text. Phases 1
and 2 use no external Python packages. No framework changes, bundler or RPC
library are needed.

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
its iframe. Hard reload can bypass an already active worker, so an uncontrolled
launcher asks that worker to claim clients again before loading the application.
Only `/app/` requests are intercepted;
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

## WSGI and Django

Phase 4 needs the Phase 3 transport, so both were added together while retaining
the dependency-free plain WSGI demonstration. The WSGI bridge constructs
`SCRIPT_NAME`, PEP 3333 path encoding, query strings, method, host/scheme, headers
and a binary `wsgi.input`. It buffers byte output and preserves repeated response
headers before adapting them to browser `Response` objects. Iterables are closed;
streaming responses and large uploads have not been validated.

A declarative application manifest lists source files, Pyodide packages, pinned
Python dependencies and a bootstrap entrypoint. The runtime contains no Django
imports. The Django example uses its normal WSGI application and middleware,
SQLite migrations, templates, model forms, authentication, database sessions and
admin. Django's development static-file view serves installed admin assets and
example assets through the bridge. Framework internals are unchanged.

The pinned versions are Django 6.1.3, asgiref 3.13.0 and sqlparse 0.6.1, matching
the installed environment. PyPI metadata confirmed pure-Python wheels compatible
with Python 3.13. SQLite, hashlib and timezone data load from Pyodide 0.29.3's
distribution. Package installation happens in-browser; this still needs network
access to PyPI, files.pythonhosted.org and jsDelivr.

Observed browser compatibility issue: Pyodide's running event loop triggers
Django's `SynchronousOnlyOperation` guard during migrations. The Django bootstrap
sets `DJANGO_ALLOW_ASYNC_UNSAFE` only on Emscripten. This is appropriate for this
runtime because all Python operations are serialized, and each WSGI request and
its database work complete synchronously. Adding concurrent Python request
execution would require revisiting this decision. The standard PBKDF2 password
hasher remains enabled; no weaker demo hasher is substituted.

## Cookie transport

Synthetic service-worker responses cannot be treated as ordinary network
`Set-Cookie` responses. A jar in each launcher consumes each repeated cookie
header and injects the appropriate `Cookie` header before Python handles the next
request, including a redirect target. This follows the explicit-store approach
of WordPress's `packages/php-wasm/universal/src/lib/http-cookie-store.ts`.

The jar supports host-only cookies, path boundaries, expiry, Max-Age precedence,
deletion and Secure matching. Cookie paths are scoped to the virtual runtime.
Non-HttpOnly cookies are mirrored into `document.cookie` for application scripts;
HttpOnly cookies stay in the launcher jar. Native HttpOnly isolation is not
provided by this JavaScript store. Parent-domain cookies, cross-site SameSite
semantics and syncing application JavaScript cookie writes back to the jar are
outside this proof of concept. Django's normal forms use hidden CSRF tokens and
the jar's cookie, so CSRF protection is retained.

## Original demo storage policy

The Django database is a file in Pyodide's default MEMFS. It survives application
navigation while its owner worker lives, and disappears on owner restart. Media
storage is not implemented in Phase 4.

The initial behavior was session-only state for demonstrations and PR previews.
Every launch restores the packaged baseline; edits, sessions and future media
uploads existed only in MEMFS. That remains the behavior of the earlier demos.
Application iframe refresh retains the live runtime. Launcher reload, close or
**Restart demo** disposes of it. Restart returns to the selected example's initial
page. A launcher restored from the browser's back/forward cache starts fresh.

The launcher clears its cookie jar and deletes native cookie mirrors on restart
or `pagehide`. Mirrors are session cookies even when the virtual server cookie
has a longer expiry; that expiry is honored only within the runtime jar. Cleanup
cannot be guaranteed after a browser crash. HTTP caching of code and the retained
service-worker registration are separate from application state; neither stores
the database or uploaded media. Cross-refresh persistence was omitted from the
original demo milestone; the educational branch now adds it for learners.
See [Pyodide's filesystem documentation](https://pyodide.org/en/0.29.3/usage/file-system.html).

## Educational storage

### Default tutorial starter (educational Phase 1)

`demoproject/` was generated by `.venv/bin/wagtail start demoproject` with
Wagtail 8.1 and Django 6.1.3. The default template is unchanged, including the
empty HomePage model, starter migrations, requirements, development/production
settings, Docker files, templates and static assets.

`scripts/package_education.py` packages the full source tree under `source/`
in `web/examples/education/application.zip`. Browser configuration lives outside
that tree in `playground/education/`, sharing only the Wagtail initialization and
SQLite checkpoint code with the original demo. Local settings, database files
and SQLite journals, uploaded media, collected static files and Python caches
are excluded. Packaging is deterministic and needs only the standard library.

Open `/?example=education` (optionally with `&project=my-lesson`). Its manifest
retains all existing runtime package pins and uses the separate storage namespace
`educational-demoproject-v1`. The original `/?example=wagtail` still uses
`educational-wagtail-v1`, so its existing saved projects are preserved. Source
still loads from the packaged baseline each launch; editable saved source is
Phase 3. The new starter uses the existing administrator initialization,
request transport, persistence, restart and reset behavior.

Verification on Chromium 158, Pyodide 0.29.3, Python 3.13.2, Wagtail 8.1 and
Django 6.1.3:

- All 22 browser checks passed for the educational starter, including welcome
  page, administrator login/assets, publishing, Live navigation, uploads,
  renditions, restart/reload/reopening, reset and persisted deletion of uploads.
- All 22 browser checks passed again for the original demosite.
- All 16 Node checks and 13 Python discovery checks passed. The Python checks
  include full-source packaging, state exclusions, reproducibility and separate
  namespace/equal runtime dependency validation.
- All four Wagtail integration checks passed for each starter in separate native
  interpreters. The educational checks load the built archive, verify the
  unextended model and complete migrations, then exercise publishing and uploads.

### Named educational projects and launcher

The main launcher at `/` now offers only educational projects. It asks for a
display name when creating a workspace and lists existing projects, ordered by
their most recent opening/creation time. Opening the chooser does not start a
Python worker. Selecting a project opens the Wagtail preview; **All projects**
returns to the list. The address bar, iframe navigation, restart and reset remain.
Runtime versions are available under **Runtime details** instead of the earlier
socket-probe output.

`web/project-catalog.js` stores metadata in the IndexedDB database
`wagtail-educational-projects`. Display names allow spaces and Unicode; new IDs
are UUIDs. Duplicate names use independent IDs. Catalog writes wait for the
transaction's commit and report failures. Metadata is separate from each
project's IDBFS data, so resetting database/media retains the name and list entry.
Direct legacy educational links retain their IDs and gain catalog entries.

The chooser also uses `indexedDB.databases()` to discover earlier educational
IDBFS mounts, listing them by their original IDs until named-project metadata is
available. It ignores the original demosite namespace. Metadata updates read and
write within a single transaction, so opening old links cannot overwrite a
project name set by another tab. The project worker still owns the exclusive
data lock; catalog access does not bypass it.

Proof-of-concept examples use the archived `/poc.html` launcher and are not linked
from the educational interface. Their Python/HTTP and Django regression pages
now launch that archive. A top-level `/app/...` URL without a project ID shows
the chooser and carries its application path into the selected project instead
of silently creating a new workspace.

Chromium 158 verification: all 13 project-catalog/chooser checks passed, including
invalid names/IDs, duplicate and HTML-like names, concurrent metadata operations,
transaction failure, legacy discovery and avoiding worker startup on the chooser.
All 26 educational Wagtail checks passed, including creation through the name
form, publishing, reopening through the saved list after a reload, and retaining
the project name after reset. The archived Python/HTTP and WSGI/Django browser
checks and all 16 Node plus 13 Python discovery checks also passed.

### Database and media persistence

On `educational-vs-code`, Wagtail opts into IDBFS using the application manifest's
`storage` namespace. A stable `project` URL parameter (default `tutorial`) selects
its mount at `/saved-projects/<namespace>/<project>`. Runtime IDs still
change on every launch, and the launcher link preserves the saved project ID.
Database and media live under this mount; application source and dependencies
remain outside it and are loaded from the package each time.

The worker acquires an exclusive Web Lock for the project, mounts IDBFS and
awaits `syncfs(true)` before migrations. Startup and every completed application
request call an optional application checkpoint and await `syncfs(false)` before
replying. Wagtail's checkpoint closes Django database connections so SQLite's
database/journal writes finish before saving. Python operations and filesystem
synchronizations remain serialized. No page-close asynchronous save is required.
Requests interrupted before completion are not guaranteed to persist.

**Restart preview** flushes completed work and relaunches with the saved project.
**Reset project** confirms deletion, closes SQLite, removes database and media,
awaits committed deletion and starts from the packaged baseline. Login cookies
remain session-only. Source editing, migration-file persistence, VS Code
integration and source import/export are later work.

Opening the same project in another tab fails with an explicit message until the
owning worker closes. Different project IDs can run independently. Storage errors
fail visibly; the runtime does not silently switch to an unsaved project. Browser
storage is origin/profile-specific and can be cleared or evicted by the browser.

The browser suite uses a fresh project ID for every run to avoid changing a
learner's saved data. It verifies published pages, images/renditions and documents
across preview restart, browser reload and page reopening, then verifies reset
and that deleted media stays absent after another reload. A separate real-browser
check confirmed that a second tab is refused and can open after the first closes.
Five Node tests cover restore/save ordering, the exclusive lock, failed saves,
reset deletion and project ID validation.
Validation passed 56 browser checks (19 baseline, 16 Django, 21 Wagtail) and
30 automated checks (16 Node, 11 Python, 3 separate Wagtail integration checks).

References: [Pyodide filesystems](https://pyodide.org/en/0.29.3/usage/file-system.html),
[Emscripten IDBFS and synchronization](https://emscripten.org/docs/api_reference/Filesystem-API.html#filesystem-api-idbfs),
[Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API).

## Phase 4 verification

- Eleven Node tests cover service-worker routing/body forwarding and cookie expiry,
  HttpOnly visibility, repeated headers, host/path scoping, deletion and Secure.
  They also verify that cookie mirrors remain session-only and disposal deletes
  mirrors and clears credentials. The browser check page exercises **Restart demo**
  and checks removal of the previous runtime's CSRF cookie mirror.
  A regression test checks reclaiming clients after a hard reload.
- Ten Python tests pass with the existing Django environment, including real
  migrations, CSRF rejection, database writes, login, session-backed navigation,
  admin, logout and static assets through WSGI. Standard-library bridge tests
  check binary input/output, path encoding, headers and iterable cleanup.
- A browser worker loaded the pinned Django packages, applied migrations and
  created the administrator. Component checks through the real Pyodide WSGI
  bridge and JavaScript cookie jar passed: template response, missing-CSRF 403,
  note save and redirect, persisted note within the runtime, login, authenticated
  account and admin, static CSS, logout and subsequent anonymous redirect. The
  harness supplied local sources as fixtures; it did not exercise service-worker
  navigation.
- Full localhost validation passed in Chrome 158 with the live static server:
  all 13 checks in `/checks.html` and all 16 checks in `/django-checks.html`.
  Real browser forms exercised note creation, login/logout and admin model saves.
  Restart restored the initial database and removed the previous CSRF cookie mirror.
- A fresh browser context opened a direct protected Django URL, bootstrapped the
  runtime and redirected to login. A separate check logged in, saved a note and
  hard-reloaded the launcher: it started successfully, the note was discarded
  and the protected page required login again. Browser testing exposed and fixed
  the active-worker control issue on hard reload; both suites passed again.
- HTTPS hosting and other browsers remain unverified.

## Phase 5: Wagtail

The existing demosite runs on Wagtail 8.1 and Django 6.1.3 through the same WSGI
bridge. Its project files are packaged from their original locations. A small
browser settings/URLs/bootstrap overlay lives in `playground/wagtail/`; no Django
or Wagtail internals are changed. Migrations and superuser creation run at launch.

`scripts/package_demosite.py` builds a deterministic source archive, excluding
local settings, databases, uploaded media and bytecode. The archive is a generated
static asset excluded from Git. Application manifests can now specify a ZIP
archive in addition to individual source files. The generic worker unpacks it
into MEMFS; it does not import Wagtail or know how the project is configured.

Dependency investigation found Pyodide 0.29.3 builds for all required native
extensions. The local environment has newer Pillow/Pydantic versions, so the
manifest preloads the versions supplied by the pinned Pyodide distribution:

| Package | Browser version | Purpose |
| --- | --- | --- |
| Pillow | 11.3.0 | Image decoding and resizing |
| pillow-heif | 1.1.1 | Willow's required HEIF extra |
| pydantic | 2.12.5 | Django Ninja/API dependency |
| pydantic-core | 2.41.5 | Compiled Rust validation core |

These satisfy Wagtail 8.1's dependency constraints. Remaining packages are pinned
in the Wagtail manifest. Micropip resolves their metadata normally; no dependency
checks are disabled and no placeholder packages are installed. Browser diagnostics
report the actual native package versions. HEIF is installed but its file formats
have not been tested.

The browser settings reuse the existing templates, model, migrations and URL
configuration. Additional standard static/media views serve installed assets and
uploaded files within the virtual URL prefix. Wagtail's document serve view
streams downloads through the buffered WSGI bridge. Gravatar and remote update
checks are disabled using documented Wagtail settings; email stays in memory.

Local integration checks passed for page publishing, real multipart image and
document uploads, stored renditions and media/download serving. The browser suite
passed all 12 checks in Chrome 158 using the actual Pyodide dependencies:
frontend, login, admin assets, editing/publishing, image upload and thumbnail,
resizing, iframe refresh, document upload/download and restart restoration of
the baseline, empty media storage and anonymous session state. These original
demo checks used disposable state; educational storage extends that behavior as
described above.
The earlier browser suites also passed again: 13 baseline checks and 16 WSGI/Django
checks, for 41 browser checks in total. A direct Wagtail admin URL opened in a
fresh context bootstrapped the correct example and redirected to login. Native
validation passed 25 checks across Node, Python and the separate Wagtail suite;
Django's system check reported no issues.

The standard HomePage only exposes inherited page fields; the publish check
changes its title and verifies the frontend document title. PNG and text uploads
are validated. Other image formats, bulk uploads, every admin feature, large
files, HTTPS hosting and browsers other than Chromium remain unverified.

## Application address bar

The launcher accepts application paths without exposing the runtime prefix.
Submitting the address navigates the existing iframe and retains Python state
and sessions. Links, redirects, iframe refresh, fragment changes and history
traversal synchronize the path, query string and fragment with the launcher URL
and direct link. Full URLs and paths that normalize outside the runtime are
rejected with an inline validation message. Empty input opens the application root.

All 48 browser checks passed in Chrome: 19 baseline, 16 Django and 13 Wagtail.
They cover input navigation, queries/fragments, validation, synchronization and
authenticated address-bar navigation. A manual keyboard check verified Enter
submission and runtime state retention. The 11 Node transport/cookie tests and
JavaScript syntax checks also passed.

Wagtail's Live link has `target="_blank"`, which previously opened a top-level
application URL and bootstrapped a new launcher. After each application document
loads, the launcher delegates ordinary clicks on runtime-local links and changes
`_blank`, `_top` and `_parent` targets to `_self`. The browser still performs
native navigation, so application click handlers and unsaved-edit guards remain
involved. External URLs, other runtimes, downloads and modified clicks are left
alone. No Wagtail templates or framework internals need changing.

Browser regression checks verify that Live opens the published page in the same
iframe, updates the path bar and retains the runtime, session and published data
when returning to the editor. Additional browser checks cover the target-routing
boundaries for external links, downloads, modified clicks and other runtimes.

References: [Pyodide workers](https://pyodide.org/en/stable/usage/webworker.html),
[service-worker fetch events](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/fetch_event),
[cookie header restrictions](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie).
For Django integration, see [WSGI deployment](https://docs.djangoproject.com/en/6.1/howto/deployment/wsgi/)
and [static files](https://docs.djangoproject.com/en/6.1/ref/contrib/staticfiles/).
