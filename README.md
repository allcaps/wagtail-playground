# Wagtail Playground

A browser-only Wagtail learning environment with VS Code. Create a project, edit
its source, run Django management commands and preview the result. Python and
Django run in Pyodide; no Python application server or remote container is needed.
Source, generated migrations, database, uploads and login cookies are saved in
this browser.

See the [implementation plan](docs/educational-environment-plan.md) for progress.
Editing existing files and running `makemigrations`, `migrate` and `check` work.
Creating, renaming and deleting individual files are still to come.

## Run locally

Build the browser runtime bundle and static editor, then serve them:

```sh
python3 scripts/package_runtime.py
python3 scripts/build_editor.py
python3 serve.py
```

The packaging script and static server require Python 3.9 or later, with no
installed Django or Wagtail dependencies. The editor builder needs the pinned
VS Code download described in [editor setup](web/vscode/README.md). A separate
Node server is not needed when using the static editor.

Open <http://playground.localhost:8000/> in Chromium. Use the same hostname and
port each time to access saved projects. `localhost` and `playground.localhost`
have separate browser storage. The server serves static files and a navigation
fallback; all application Python executes in the browser.

The first launch downloads Pyodide 0.29.3 from jsDelivr and pinned packages from
PyPI/files.pythonhosted.org. Internet access is required. Startup errors appear
above the preview.

## Projects

Choose a unique Python project name, such as `my_tutorial`. Use lowercase letters, digits
and underscores, starting with a letter or underscore. Python keywords and
reserved app names such as `home` and `search` are rejected. Duplicate names
are rejected, including concurrent creation attempts.

The name becomes the workspace ID, Django package and editor URL:
`/vscode/?project=my_tutorial`. Wagtail's own `start` command generates the default
starter inside Pyodide on first launch, equivalent to:

```sh
wagtail start my_tutorial
```

The project list does not start Python. Creating or selecting a project opens
VS Code beside the preview. Existing saved projects retain their previous IDs,
names and source; new projects use named IDs instead of UUIDs. Imported module
name conflicts are also checked by Wagtail when it generates the starter.

New projects use Wagtail 8.1 and Django 6.1.3. Their initial migrations and
administrator are prepared in the browser. Sign in at `/admin/` with
**admin / changeme** and begin the Wagtail tutorial by extending `HomePage`.
The generated model starts with no additional fields.

- **Wagtail Playground** in the editor header returns to the project list.
- The **refresh icon** reloads the page while retaining Python and the login.
- **Restart server** loads saved code in a fresh interpreter and retains data.
- **Delete project** in the list confirms removal of source, uploads, database,
  login cookies and the list entry. Close the project first; active projects
  cannot be deleted. A deleted name can be used again for a fresh project.

The address field navigates within the application, including `/admin/`, query
strings and fragments. Internal links, including Wagtail's Live link, stay in
the preview. External links, downloads and Ctrl/Cmd-clicks keep their normal
behavior. Runtime details remains collapsed below the preview.

Project storage and the exclusive project lock are shared between the same-site
editor and standalone preview. Login survives commands, server restarts and
reopening until logout or expiry. Other projects have separate source, data and
cookies. Clearing browser site data or browser eviction can remove saved work.

## Management command demo

Open the command palette with **⌘⇧P** (Windows/Linux: **Ctrl+Shift+P**):

- **Wagtail: Make migrations** generates migrations from saved models.
- **Wagtail: Migrate** applies pending migrations to the saved database.
- **Wagtail: Check** runs Django's system checks.

Commands save dirty project files first. Results and errors appear in the
Wagtail Playground output panel. Each command uses a fresh interpreter, saves
its results and reloads the preview. The explorer shows generated migrations.
The starter is migrated only when its database is first created; subsequent
schema changes require Migrate. A syntax error leaves source editable for repair.

For a demo, import `RichTextField` from `wagtail.fields` and `FieldPanel` from
`wagtail.admin.panels`. Add `body = RichTextField(blank=True)` to `HomePage` and
include `FieldPanel("body")` in `content_panels`. Run Make migrations, then
Migrate. Body appears at `/admin/pages/3/edit/`. Update the home template to render
`{{ page.body|richtext }}` with `{% load wagtailcore_tags %}`.

## Runtime bundle and project creation

`python3 scripts/package_runtime.py` builds the ignored
`web/education/runtime.zip` from the four modules in `playground/education/`.
The bundle contains browser integration code, with no learner source or custom
starter template. `web/education/manifest.json` pins the runtime dependencies.

On first launch, Wagtail generates the named starter into a temporary directory
in project storage and publishes the complete source tree when generation
succeeds. A clean interpreter then initializes Django. Later launches restore
saved source without regenerating it or merging a new template over learner
work. Browser settings, URLs and bootstrap code stay outside the editable tree.

Pyodide supplies compiled Pillow 11.3.0, pillow-heif 1.1.1, Pydantic 2.12.5 and
pydantic-core 2.41.5. SQLite connections close before persistence. Responses and
file saves wait for browser storage; storage failures are reported.

## Checks

Run the dependency-free checks:

```sh
node --test tests/*.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

With Wagtail 8.1 and Django 6.1.3 installed in `.venv`, run native integration
checks against freshly generated temporary projects:

```sh
.venv/bin/python tests/wagtail_checks.py
.venv/bin/python tests/management_command_checks.py
```

Browser checks exercise the current environment:

- `/project-checks.html`: names, uniqueness, cookies, deletion and locking.
- `/wagtail-checks.html`: generated starter, publishing, uploads, sessions,
  persistence and deletion.
- `/editor-checks.html?management=1`: source editing, migration generation and
  application, command failures, recovery and persistence.

Each browser run creates its own test projects. The old proof-of-concept
launchers, example applications and checked-in starter projects have been removed.

## Static hosting and limits

Serve `web/` at the origin root over HTTPS, including the runtime bundle and built
editor. The editor uses generated subdomains; see its [hosting instructions](web/vscode/README.md).
Preserve JavaScript and WebAssembly MIME types. Rewrite `/app/*` internally to
`/index.html` with status 200; `web/_redirects` supplies that rule.

The service worker intercepts same-origin `/app/<project-name>/...` requests and
forwards them through the launcher to the Pyodide worker and buffered WSGI bridge.
Other assets and package downloads use the network. Each project keeps the same
application prefix across server restarts and management commands.

With its project open in the editor, `/app/my_tutorial/` also serves the website
in a normal browser tab, without the preview frame. Keep the editor tab open: it
owns the Python runtime. If the project is not running, a direct visit opens the
project chooser. Closing the editor stops application requests in other tabs.

Chromium is the tested browser. Public HTTPS deployment, offline use and hosting
under a subpath remain unverified. Streaming responses, large uploads and the
full Wagtail admin feature set are not covered. The same-origin iframe is for
trusted project code. See [findings](docs/findings.md) for verification history.
