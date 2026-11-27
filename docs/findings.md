> Historical findings include prototypes that have since been removed. See the README and the latest entries below for the current environment.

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

### VS Code web integration proof (educational Phase 2)

The browser extension in `web/vscode-extension/` uses the real VS Code
`FileSystemProvider` and a retained webview panel. It has no Node runtime APIs,
external runtime dependencies or bundling step. The prototype exposes only
`README.md` and an editable `proof.txt`, backed by `/editor-proof/` in the live
Pyodide worker. They are deliberately separate from the learner source; proof
files reset with a new interpreter. Database/media persistence is unchanged.

The verified local chain is VS Code at `http://localhost:3000`, its webview on a
generated `*.localhost:3000` origin, the owner at `http://localhost:8000`, then the
Wagtail iframe served by the existing service worker. `@vscode/test-web` 0.0.81
loaded VS Code 1.148.0, commit `661626d0e72f97806550790a98fb87116c9db825`.
Chromium 158 reported `crossOriginIsolated: true` inside the owner when the
workbench used `--coi` and the Playground server used `--editor`.

The webview connects with a random session and project ID. The owner checks its
immediate browser-reported ancestor against the configured editor origin. Both
bridges check origin, source, session and project. VS Code hides `window.parent`
inside webview content, so the webview authenticates and pins the wrapper's real
message source. The allowed operations are runtime info and bounded proof-file
list/stat/read/write. The bridge cannot invoke the general Python execute RPC.

Three browser constraints required implementation changes:

- Static responses need the editor's embedder/resource policies and extension
  files need CORS headers. `serve.py --editor` provides these for local testing.
  The service worker adds COEP to synthetic iframe navigation responses too;
  otherwise the isolated launcher blocks its application iframe.
- Django's `X-Frame-Options: SAMEORIGIN` evaluates all ancestors, including VS
  Code. Editor-connected responses replace it with a CSP `frame-ancestors`
  allowlist of the actual embedding chain. Standalone responses retain it.
- IndexedDB and Web Locks are partitioned across the tested standalone/embedded
  contexts. A project published in the webview restored its changed title and
  uploaded document after reconnect, while the standalone launcher at the same
  origin/ID opened a separate Home baseline. Do not treat those as shared data.
  Editor mode therefore omits the standalone new-tab link and project switcher.

The editor opened proof.txt, applied edits through VS Code, saved and reread the
worker's bytes. A manual save also succeeded while the Wagtail preview was hidden
behind README.md, and revealing it retained the same runtime ID. Closing the
panel made filesystem operations fail explicitly. Reconnecting created a fresh
runtime and restored a published page plus uploaded document. Workbench reload
also restored the saved data. Reconnection notifies clean editor buffers to
reread the temporary proof files.

All nine embedded bridge browser checks and all 26 normal educational Wagtail
checks passed with the editor server headers enabled. The 21 Node checks and 13
Python discovery checks passed. The separate automated VS Code test runner is
provided but was not executed: this sandbox cannot bind its local server. The
user started the interactive workbench, which was tested through browser tools.

The initial local proof left the production hosting/storage gate open.
An owned HTTPS workbench with same-site webview and Playground origins is a
candidate for preserving shared storage, but needs testing on the chosen host.
The arbitrary `playground.localhost` alias was not a working substitute for the
test runner's default host: its extension worker was blocked by the build's CSP.
The official `vscode.dev` install-from-location command was also exercised;
localhost requests waited for Chrome's local-network permission, so that host
was not verified. No browser security was disabled, and nothing was published.
See [the prototype instructions](../web/vscode-extension/README.md) and the
[official web-extension guide](https://code.visualstudio.com/api/extension-guides/web-extensions).

### Same-site static workbench: storage gate resolved

The workbench can now run from static files at
`http://playground.localhost:8000/vscode/`, with both webviews and extension-worker
iframes on generated `*.playground.localhost:8000` origins. The project owner and
Wagtail iframe use `http://playground.localhost:8000`. Every ancestor is on the
same site, while webview origins remain isolated from the workbench origin.
This matches Chrome's documented
[chained-iframe storage partitioning rules](https://privacysandbox.google.com/cookies/storage-partitioning#storage_partitioning_on_chained_iframes).

`scripts/build_editor.py` prepares the pinned VS Code 1.148.0 distribution already
downloaded by the official test workbench. It checks the version and commit,
preserves the upstream license, and copies the static assets to ignored
`web/vscode/vendor/`. It records the canonical origin in ignored `build-info.json`.
The static bootstrap configures both VS Code's webview endpoint and extension
worker endpoint to same-site generated hosts; leaving the worker endpoint at its
default CDN prevented the browser extension from starting under these policies.

The upstream extension worker iframe's HTTP CSP permits bare localhost but not
our local development alias. The builder adds the exact configured loopback
origin to its script/connect lists. Scripts, inline hashes and hostname
validators remain intact. No CSP modification is needed for an HTTPS build.
`serve.py --editor` now supplies CORS for the static editor files and COOP for
the workbench, alongside the existing COEP/CORP policies. The owner reported
`crossOriginIsolated: true`. `web/_headers` describes equivalent static policies.

Verified in Chromium 158 using a fresh named project:

- Created the project in the standalone canonical launcher, published a changed
  Home title and uploaded a document.
- Opened the real static VS Code workbench for that same ID. Its preview restored
  the original display name, published title and exact document bytes.
- Edited/saved/reread proof.txt using VS Code's document APIs; the interpreter ID
  remained unchanged.
- Opened the same project in a second standalone tab while the editor was active.
  It failed with the existing exclusive-project-lock message, confirming the
  lock was shared across these contexts.
- Published another title and uploaded another document from the editor's
  Wagtail runtime. Returned to the project list and reopened the standalone
  preview; the updated title and both documents were present.
- Used the launcher's new **Open editor (prototype)** link to return to the static
  workbench. It saves completed work, closes its worker and navigates in the same
  tab. This avoids keeping a competing owner alive during the handoff.

The optional editor link appears only if the prepared build's canonical origin
matches the launcher's origin. No old localhost project is redirected or moved:
`localhost:8000` and `playground.localhost:8000` remain separate origins. The
static workbench has an outer **All projects** link; the fixed-project owner
inside the preview retains its restricted navigation.

All 26 educational Wagtail browser checks passed on the canonical origin with
the new server headers and optional editor link. All 17 Python discovery checks
and 21 Node checks passed. The new builder tests cover pinned version/commit,
license preservation, unchanged upstream source files and scoped CSP changes.

Phase 2 is complete for the local static hosting layout. Use this arrangement for
Phase 3. The separate localhost:3000 development workbench retains the previously
observed partitioning behavior. Public deployment is not included: the eventual
host must serve the same tree on a main host and its wildcard subdomains with
HTTPS and the tested policies. See [the static editor instructions](../web/vscode/README.md).

### Database and media persistence

The canonical local user flow now starts at `http://playground.localhost:8000/`.
Creating or selecting a project opens `/vscode/?project=<stable-id>` directly;
the chooser does not start a Python worker. The preview owner remains at
`/?project=<stable-id>` internally and serves iframe requests under
`/app/<runtime-id>/…`. Runtime IDs remain temporary and do not select saved data.
The former `/editor/` entry point was removed without a compatibility redirect.
Build paths, hosting headers, startup output and current instructions use the new
route and canonical hostname. Existing data is not moved between origins.

Routing verification passed for creation through the name form, reopening an
existing project directly in real VS Code and retaining published content.
All 14 catalog/chooser checks, 26
preview checks, 21 Node checks and 17 Python discovery checks passed.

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

### Saved source editing in VS Code

The filesystem provider now exposes the generated starter's source tree instead
of the temporary proof files. It supports nested listing, metadata, reads and
editing existing files. Creation, rename and deletion remain future work.
The worker seeds `/saved-projects/<namespace>/<project>/source` once from the
packaged starter and uses that directory for Python imports. Existing source is
never merged with a newer baseline. Every acknowledged save has completed IDBFS
synchronization under the project's existing Web Lock.

The provider confines paths to this source tree. It rejects traversal and
symbolic links, hides bytecode/cache files, and keeps database, uploads, runtime
packages and browser bootstrap modules outside the editable workspace. Reset
project now explicitly includes source files in its confirmation.

Verified in the same local VS Code 1.148.0 / Chromium 158 setup: browse the starter
folders, edit/save `home/models.py` and `home/templates/home/home_page.html`, and
restore both edits after a full editor reload. The editor bridge browser checks
also verify Unicode saves and source persistence across interpreter replacement.
A saved Python syntax error was tested through a reload: Django reported its
startup failure while the source remained editable. Correcting it in VS Code
and using Restart preview restored a working Wagtail frontend without reset.

Saving Python changes does not reload existing Django models. Restart preview
uses a fresh interpreter and the saved source/data; management commands and a
coordinated Apply changes action remain later work. Source access during startup
failure is supported after the runtime dependencies and workspace have loaded;
package/network failures before that point still require retrying startup.

Validation: all 24 Node checks and 17 Python checks passed. All 11 editor bridge
browser checks passed, along with the educational Wagtail publishing, upload,
persistence and reset browser suite. The real VS Code save/reload and syntax-error
recovery checks above were performed interactively; the separate VS Code test
runner remains unexecuted in this sandbox.

### Preview toolbar and project deletion

The educational preview now fills its pane with a light background, a refresh
icon before the address field, Go and Restart server controls. It omits the
project heading, visible path label, success message and persistence paragraph.
Loading/error messages remain visible. Runtime details stays collapsed below the
preview. The static sign-in hint appears in the editor header. The address input
and refresh icon retain accessible names.

Restart server is the existing interpreter replacement action: it retains saved
source, database and uploads, and loads saved Python code. Refresh only reloads
the iframe and keeps the runtime/session. The educational preview's Reset project
button was removed; the older proof-of-concept examples retain their reset flow.

Delete project is available in the list view with confirmation. It takes the same
exclusive Web Lock used by the Python worker, deletes the project's entire IDBFS
database, then removes its catalog record. Active projects must be closed first.
If an old database connection blocks deletion, the UI asks for it to be closed
and keeps the lock until the pending deletion actually completes. It cannot
report failure, release the lock, and later delete a newly reopened project.

Real-browser catalog checks cover cancelled deletion, rejection of active
projects, removal of source/media/database storage and metadata, prevention of
rediscovery, preservation of another project with the same name, and blocked
IndexedDB deletion. The embedded preview was checked in real VS Code: zero page
margin/padding, a white background, no success status/heading/path label, and an
iframe width equal to its viewport width.

Validation: 24 Node checks, 17 Python checks, 22 real-browser catalog checks and
27 educational Wagtail browser checks passed. The real VS Code preview also
shows the Restart server label and the static header sign-in hint.

### Management command demo in VS Code

The command palette now offers Wagtail: Make migrations, Wagtail: Migrate and
Wagtail: Check. Commands save dirty project documents first. Django stdout,
stderr and failures appear in the Wagtail Playground output panel. The explorer
refreshes after execution so generated migrations are available for editing.
Only these three noninteractive commands are accepted; shell commands and
arbitrary command arguments are not exposed.

The project owner checkpoints/saves the old worker, terminates it, then starts
a fresh interpreter with the saved source and database. It runs Django's
call_command before initializing the WSGI application, persists command results,
and reconnects the preview at the same URL. Login cookies are cleared. The owner
queues filesystem and HTTP requests while the command runs; there is no separate
preview-pause UI. As requested for the demo, exclusive ownership throughout
worker replacement is deferred: the worker-level project lock is released and
reacquired between interpreters, so this flow assumes no competing owner.

Initial migration setup now runs only when an educational project's database is
first created. Generating a migration, restarting the server or running Check
does not silently apply pending migrations. A model change needing a one-off
default reports a noninteractive error. A failed Django import reports its
original traceback, leaves source editable, and can be corrected before rerunning
a command. It does not retry the partially populated Django app registry.

Verified using real VS Code 1.148.0 and the existing Pyodide 0.29.3 runtime: edit
HomePage to add a RichTextField and FieldPanel, generate 0003_homepage_body.py,
open the generated migration in VS Code, apply it, and run Check. Wagtail's
/admin/pages/3/edit/ form then shows the Body field. The generated migration and
saved model survive a full editor reload.

Validation: 30 Node checks and 17 Python checks passed. The native management
integration check passed using fresh subprocesses: migration generation, explicit
application, retained page content, syntax errors and noninteractive default
failures. All 27 educational Wagtail browser checks and all 11 standard editor
bridge browser checks passed. The extended editor bridge management suite also
passed: generation/application, source access after failure, recovery and reload
persistence. The real VS Code command palette/output path was tested interactively;
the separate official VS Code test runner remains unexecuted in this sandbox.

### Single environment and named project generation

Removed the checked-in demoproject/demosite trees, old Python/HTTP/WSGI/Django
example applications, phase launchers, prototype-only checks and original POC
plan. Shared WSGI, service-worker, cookie, persistence, editor and lifecycle tests
remain. The current Wagtail integration checks now generate temporary projects
instead of depending on repository starter source.

The build is now `python3 scripts/package_runtime.py`. It bundles only the four
browser integration modules into web/education/runtime.zip. The manifest is at
web/education/manifest.json. No generated learner source or custom Wagtail
template ships in this bundle. Wagtail's own CreateProject command handler
(the handler for wagtail start PROJECTNAME) creates the chosen project inside
Pyodide on first launch. Native and real-browser checks confirmed the wheel's
default project template is available there.

Django's startproject machinery configures an empty settings/app registry. The
generation worker therefore saves the completed source and exits; a fresh worker
loads the generated project settings and initializes the database. A temporary
source directory is renamed into place only after generation succeeds. Existing
saved source is never regenerated. Bootstrap and management commands dynamically
load the selected Python package's settings and URLs. A native integration check
also verifies that running creation again preserves learner edits.

New project names are unique lowercase Python identifiers and also serve as the
saved workspace IDs and Python package names. For example, creating
screencast_demo opens /vscode/?project=screencast_demo and exposes the
screencast_demo package in VS Code. Names use lowercase because VS Code normalizes
URI authorities to lowercase. Keywords and reserved application/module names are
rejected; Wagtail also reports import-name conflicts during generation. A single
IndexedDB write transaction checks names and inserts the record, so concurrent
creation cannot create duplicates. Unknown project URLs no longer create records
implicitly. Deleted names can be reused without inheriting source, data or login.

Previously saved catalog records remain usable under their existing IDs. Their
source package defaults to the former demoproject name when no package name is
recorded. The storage namespace stays unchanged to retain saved data and cookie
records. No existing project is silently renamed or deleted. New projects use
names, while temporary interpreter/preview routing still uses internal runtime IDs.

Verified in real VS Code: creation through the chooser navigates to the named
workspace, its generated settings package opens, and Wagtail: Check succeeds.
Browser checks cover generation, publishing/uploads, cookie persistence/logout,
source editing, migration generation/application, error recovery and deletion.
The old routes are removed rather than redirected. Historical entries above
refer to earlier implementations, not retained POC features.

Final validation: 33 Node checks, 9 dependency-free Python checks, 4 native
Wagtail checks and the native management integration check passed. Real-browser
checks passed for 32 catalog/name cases, 32 Wagtail cases and 20 editor/management
cases. Removed POC routes return 404. Actual VS Code creation, named package
browsing and the Check command were also verified against screencast_demo.

### Named application routes and default Playground server

Application routing now uses the saved project ID directly: project foo runs at
/app/foo/, including /app/foo/admin/. Django receives that same SCRIPT_NAME and
settings prefix, so login next parameters, admin links, assets, media and cookie
paths contain the project name. The existing service-worker message flow and
top-level project-chooser behavior are unchanged. No compatibility redirects or
saved-project migration were added.

A project runtime advertises availability only after successful Django startup.
Startup/worker-replacement failures cannot claim the route. Cookie mirrors are
restored only after successful initialization and lock acquisition, so a rejected
duplicate owner neither installs nor removes the active owner's CSRF cookie.
HTTP/file requests remain queued during a management command. A pre-replacement
save failure retains the old worker and its route availability.

Browser checks now detect owner document replacement instead of expecting a new
application prefix after every restart. Checks cover stable login next URLs,
restart/reload persistence, rejected duplicate owners and CSRF mirrors, uploads,
publishing, management commands and recovery. Actual VS Code verification for
foo showed /admin/login/?next=/app/foo/admin/ in the preview address bar.

The server now enables the Playground's isolation/CORS headers by default. Start
it with python3 serve.py; --port remains supported and --editor was removed.
Header tests verify COEP/CORP on static assets and the existing editor-specific
COOP/CORS policies without binding a network port.

Validation: 35 Node checks, 10 Python checks, 37 Wagtail browser checks and 20
editor/management browser checks passed. Direct /app/foo/admin/ navigation still
opens the project chooser. The real VS Code Check command retained the foo login.
