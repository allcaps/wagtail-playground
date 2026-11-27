# Wagtail Playground

A browser-only Wagtail learning environment. Create a named project, work in
Wagtail, and reopen it later from the project list. Python and Django run in a
Pyodide worker; no local Python application server or remote container is needed.

See the [educational environment implementation plan](docs/educational-environment-plan.md)
for progress toward source editing in VS Code for the Web and Django management
commands. Existing project files can be edited and saved across reloads;
`makemigrations`, `migrate` and `check` are available in VS Code. The remaining
development tools are still in progress.

The [same-site static editor](web/vscode/README.md) runs real VS Code beside the
Wagtail preview and shares the launcher's saved database, uploads and project
lock. Its filesystem provider exposes the generated starter source and persists
edits before acknowledging saves. Creating, renaming and deleting files follow
in later steps.

## Run locally

Build the starter archive and serve the static files with Python 3.9 or later:

```sh
python3 scripts/package_education.py
python3 scripts/build_editor.py
python3 serve.py --editor
```

Open <http://playground.localhost:8000/>. Enter a project name and choose **Create project**,
or select an existing project under **Your projects** to open its VS Code workspace
at `/vscode/?project=<project-id>`. Use `--port 8001` to serve
on another port. The server only serves static files and a navigation fallback;
application Python runs in the browser.

The editor builder uses the pinned download from the
[initial editor setup](web/vscode/README.md). New and existing project selections open the editor
directly. The editor runs from the same static server; no separate Node
server is needed. See the [build instructions](web/vscode/README.md) for the
initial download and hosting layout. Projects on `localhost` remain on that
origin; they are not moved to `playground.localhost`.

The first launch downloads pinned Pyodide 0.29.3 from jsDelivr and Python packages
from PyPI/files.pythonhosted.org. Internet access is required. Startup can take a
while; errors appear above the preview. No local package installation is needed.

## Projects and preview

Project names are display names: spaces and Unicode are allowed. Each new project
gets a separate stable ID, so projects with the same name have independent data.
The project list is saved in IndexedDB and shows recently used projects first.
Existing educational projects from before the named launcher are discovered and
listed using their original IDs as names. Earlier educational links such as
`/?example=education&project=my-lesson` still open the same saved workspace.

Each project starts with the unchanged default `wagtail start demoproject`
scaffold, generated using Wagtail 8.1 and Django 6.1.3. Migrations and the
administrator account are initialized in the browser. Sign in with
**admin / changeme** and begin at
[Extend the HomePage model](https://docs.wagtail.org/en/stable/getting_started/tutorial.html#extend-the-homepage-model).
`HomePage(Page)` has no additional fields yet.

- **Wagtail Playground** in the editor header returns to the saved project list. Selecting a project opens
  it in a fresh Python interpreter with its saved database and uploads.
- The **refresh icon** reloads the iframe while retaining the current interpreter
  and login session.
- **Restart server** starts a fresh interpreter and retains the saved data.
- **Delete project** in the project list asks before removing all saved source,
  uploads, database content and the list entry. Close the project first; deletion
  refuses to remove a project that is open in another tab.

Use the address field above the iframe to navigate to `/admin/`, `/search/`,
or another project path. Query strings and fragments are supported. Internal
links, including Wagtail's **Live** link, stay in the preview. External links,
downloads and explicit Ctrl/Cmd-clicks retain their normal behavior.
The application-path link includes the project ID so it can reopen saved work.
Login cookies are saved per project, so authentication survives commands, server
restarts and reopening. Logout, session expiry and deleting the project end it.

Projects belong to the current browser profile and origin, including the port.
They can be lost if browser site data is cleared or evicted. Each project can be
open in only one tab at a time; a second tab reports that it is already open.
Different projects can run independently. Storage failures are reported rather
than silently switching to a temporary project.

The worker restores database/media storage before startup and saves after every
completed application request. SQLite connections close before each save, and
responses wait for persistence. An interrupted operation may not be saved.
Source is seeded once from the packaged baseline, then restored from saved
project storage on later launches.

## Management command demo

In VS Code, open the command palette with **⌘⇧P** (Windows/Linux: **Ctrl+Shift+P**):

- **Wagtail: Make migrations** generates migrations for the saved model changes.
- **Wagtail: Migrate** applies pending migrations to the saved database.
- **Wagtail: Check** runs Django's system checks.

Commands save open project files first and show results in the **Wagtail
Playground** output panel. Each command loads saved code in a fresh interpreter,
persists generated migrations and database writes, then reloads the preview.
Your login is retained after running a command. The starter is migrated automatically only
when its database is first created; later migrations require **Wagtail: Migrate**.

For a demo, add `body = RichTextField(blank=True)` to `HomePage` in
`home/models.py`, import `RichTextField` from `wagtail.fields`, and add
`FieldPanel("body")` to the page's `content_panels`. Run **Make migrations**, then
**Migrate**. The new migration appears under `home/migrations/`, and Body becomes
available in `/admin/pages/3/edit/`. Update the home template to render
`{{ page.body|richtext }}` with `{% load wagtailcore_tags %}`.

To test commands without VS Code, open `/editor-checks.html?management=1`.
The native integration check is `.venv/bin/python tests/management_command_checks.py`.

## Starter packaging

The generated learner source lives in `demoproject/`, including `manage.py`,
requirements, settings, templates, static assets and migrations. Browser-only
settings, URLs and initialization live in `playground/education/`, with shared
Wagtail initialization in `playground/wagtail/wagtail_bootstrap.py`.

`python3 scripts/package_education.py` builds the deterministic, ignored
`web/examples/education/application.zip`. It includes the full learner tree under
`source/`, with browser modules outside it. It excludes local settings, databases
and journals, uploads, collected static files and bytecode. Rebuild after changing
the starter or overlay.

The manifest pins Wagtail 8.1 and Django 6.1.3. Pyodide supplies compiled Pillow
11.3.0, pillow-heif 1.1.1, Pydantic 2.12.5 and pydantic-core 2.41.5. Framework
internals are unchanged; browser configuration uses Django/Wagtail APIs.

## Checks

Run the dependency-free checks:

```sh
node --test tests/*.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

With the existing Python environment, also run Django/Wagtail integration checks:

```sh
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
WAGTAIL_EXAMPLE=education .venv/bin/python tests/wagtail_example_checks.py
```

Browser checks use the real service worker and Pyodide:

- <http://playground.localhost:8000/project-checks.html> checks project metadata, validation,
  legacy discovery, concurrent access and the chooser without starting Python.
- <http://playground.localhost:8000/wagtail-checks.html> checks named creation, publishing,
  images/renditions, documents, navigation, persistence, reopening from the list
  and deletion. Each run creates its own project.

The original proof-of-concept launcher is retained at `/poc.html` for regression
checks and is not linked from the educational interface. Its existing demosite
projects keep their separate storage namespace. To test the old Wagtail demo:

```sh
python3 scripts/package_demosite.py
.venv/bin/python tests/wagtail_example_checks.py
```

Use `/wagtail-checks.html?example=wagtail`, `/checks.html` and
`/django-checks.html` for the archived Wagtail, Python/HTTP and WSGI/Django checks.
See [the original plan](plan.md) for the proof-of-concept phases.

## Static hosting and limits

Serve the contents of `web/` at the origin root over HTTPS, including the built
starter archive. No Python application server is required. Preserve JavaScript
and WebAssembly MIME types. Internally rewrite `/app/*` to `/index.html` with
status 200, preserving the URL. `web/_redirects` supplies the Netlify-style rule.

The `/sw.js` service worker intercepts only same-origin `/app/<runtime-id>/...`
requests. The launcher owns the runtime and forwards iframe requests to Python
through a buffered WSGI bridge. A top-level runtime URL without a saved project
ID shows the project chooser; select a project to open that application path.
Other assets and package downloads use the network normally.

Chromium is the tested browser. HTTPS deployment, offline use and hosting under
a subpath remain unverified. Large uploads, streaming responses and the full
Wagtail admin feature set are not covered. The same-origin iframe is intended
for trusted project code. See [findings and verification](docs/findings.md) for
runtime, cookie and storage details.
