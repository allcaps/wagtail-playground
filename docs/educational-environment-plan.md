# Educational Wagtail environment implementation plan

Build a browser-only environment where a learner edits a standard Wagtail project
in VS Code for the Web, runs Django management commands, and previews the result
without a local Python installation or a remote application container.

Start from a fresh default starter generated with `wagtail start demoproject`.
Prepare its initial database and administrator so the learner can begin at
[Extend the HomePage model](https://docs.wagtail.org/en/stable/getting_started/tutorial.html#extend-the-homepage-model).
The first complete learning milestone is adding the body field, generating and
applying its migration, updating the template, and publishing content.

The current branch is `educational-vs-code`. Source files, generated migrations,
database and uploaded media will all persist across browser reloads and reopening.
This supersedes the earlier proposal for session-only source changes. Login
cookies are also saved per project, retaining authentication across commands,
server restarts and reopening until logout or expiry. Download project provides a portable source copy.

## Progress

Mark a phase complete only after its acceptance checks pass. Record implementation
findings and blockers in `docs/findings.md`, including browser and package versions.

| Phase | Deliverable | Status |
| --- | --- | --- |
| 0 | Browser runtime and saved database/media | Complete |
| 1 | Fresh default tutorial starter | Complete |
| 2 | VS Code web integration proof | Complete (local static host) |
| 3 | Saved source workspace and runtime lifecycle | In progress (source persistence) |
| 4 | VS Code editing connected to the workspace | In progress (browse/edit existing files) |
| 5 | Django management commands | In progress (makemigrations, migrate, check demo) |
| 6 | Apply changes and recover from errors | Not started |
| 7 | Download project and complete the tutorial walkthrough | Not started |

Work incrementally. Keep each phase demonstrable before starting the next, and
retain the existing Python, WSGI, Django and Wagtail examples as regression cases.

## Architecture and behavior

- Use a browser-compatible VS Code extension and an editable
  [FileSystemProvider](https://code.visualstudio.com/api/extension-guides/virtual-documents#file-system-api).
  A virtual workspace exposes project source, not the runtime's installed packages,
  database or private transport files.
- Keep the current project owner responsible for worker lifecycle, persistence
  and the project lock. Connect the extension through a webview/message bridge
  whose exact hosting arrangement is proven in Phase 2.
- Keep the WSGI transport framework-agnostic. Put browser settings and initialization
  outside the learner's standard project source. Reuse Django/Wagtail APIs.
- Initialize source and data from the packaged baseline once. Subsequent launches
  restore saved work without overwriting edits or generated migrations.
- Distinguish saving a file from applying code. Save acknowledges persisted source;
  Apply changes starts a fresh interpreter using that source and retained data.
- Delete project in the project list confirms removal of saved source, migrations,
  database, media and project metadata. Creating a new project restores the tutorial
  starting point. There is no educational preview reset action.
- Keep one active owner/writer per project. Coordinate editor operations, commands,
  worker replacement and filesystem synchronization through that owner.

## Phase 0 Existing foundation

Already implemented and validated:

- Pyodide in a dedicated worker, browser request interception and a WSGI bridge.
- Wagtail frontend/admin, page publishing, image renditions and document uploads.
- IndexedDB-backed database/media persistence per project, an exclusive project
  lock, server restart and confirmed project deletion.
- Iframe path navigation and runtime-local links that retain the current worker.

Source editing, generated-file persistence, management-command controls and VS
Code integration are not implemented yet.

## Phase 1 Fresh default tutorial starter

Implemented and verified in Chromium 158. Open `/` to create or select a project.
The generated starter is in `demoproject/`; build its archive using
`python3 scripts/package_education.py`. Browser configuration lives in
`playground/education/`, with the shared Wagtail bootstrap kept outside the
learner tree. See `docs/findings.md` for verification results.

The educational launcher now lists named projects stored in a separate IndexedDB
catalog. New projects use immutable IDs; existing educational IDBFS projects are
discovered without changing their data. Reset retains the name and project ID.
Proof-of-concept examples remain at `/poc.html` for regression checks and are
absent from the educational launcher.

Generate a new project using the pinned Wagtail version and its default template:

```sh
wagtail start demoproject
```

Do not copy or rename `demosite`, use Bakerydemo, pre-add tutorial models, or use
a custom starter template. Preserve the generated `demoproject/` tree, including
`manage.py`, requirements, settings, home/search apps, templates and migrations.
Keep browser configuration in a separate overlay and update packaging to include
the full learner source tree.

Create a separate educational baseline and storage namespace. Preserve existing
demos and their saved projects; do not silently load or erase their databases.
Record the Wagtail/Django versions used to generate and run the starter. Initially
retain the working pinned runtime dependencies instead of upgrading them.

**Acceptance checks**

- The learner sees the default project structure and `HomePage(Page): pass`.
- First launch applies the starter migrations and creates the demo administrator.
- The welcome page and admin work through the existing browser transport.
- Reset restores this exact starter and initialized database.

## Phase 2 VS Code web integration proof

The local prototype is implemented in `web/vscode-extension/`. It was verified
in VS Code 1.148.0 using the official web test workbench with isolation enabled:
the editor opened, edited, saved and reread a file in the live Python worker;
the real Wagtail preview retained its runtime when hidden, and database/media
survived closing and reconnecting the panel and reloading the workbench.
See its README and `docs/findings.md` for commands, headers and measured limits.

The hosting/storage gate is now resolved by the local static layout in
`web/vscode/`: the workbench and Playground use `playground.localhost:8000`, with
webviews and extension worker frames on generated subdomains of that same site.
Project names, published content and uploads were verified in both directions
between launcher and editor. A second standalone tab was refused while the
editor owned the same project lock. No application backend or separate Node
workbench server is required to serve the built files.

Use this layout for Phase 3. The older localhost:3000 development workbench still
has a separate embedded storage partition; matching the project ID alone does
not share data. The static builder validates its configured canonical origin.
Public deployment still needs same-site wildcard DNS/TLS and equivalent headers
verified on the selected host. No public deployment or extension publication is
claimed. See `web/vscode/README.md` for build and hosting instructions.

Canonical local routing is `/` for the project list,
`/vscode/?project=<stable-id>` for a selected workspace, and
`/app/<runtime-id>/…` for preview requests, all on `playground.localhost:8000`.
Creating or selecting a project opens VS Code directly. The worker-owning
preview launcher uses `/?project=<stable-id>` internally. Experimental routes may
change without compatibility redirects unless explicitly requested.

Prototype a web extension with a small editable virtual workspace before wiring
in the complete project. Use the official
[web extension development workflow](https://code.visualstudio.com/api/extension-guides/web-extensions)
for local testing, then verify the intended VS Code for the Web host.

Prove a message connection between the extension, a webview bridge and the
Playground owner. Validate message origin/source and the project association.
Test actual browser constraints: webview lifecycle, CSP, cross-origin isolation,
service workers, IndexedDB availability/partitioning and Web Locks. Verify the
preview remains alive while switching between editor files and panels.

Record a working host, preview placement, headers, extension-loading procedure
and connection lifecycle. Do not assume `vscode.dev` can simply be embedded in
our page. Any local tooling used to build/test the extension must not become a
Python application-server dependency for learners.

**Acceptance checks and gate**

- A file is opened, edited and saved in real VS Code for the Web.
- The extension exchanges a request/response with a browser-owned runtime.
- A real Wagtail preview and persistence work in the chosen embedding arrangement.
- Disconnect/reconnect and panel visibility changes have defined behavior.
- If the topology cannot meet browser-only execution and static-hosting goals,
  document the blocker and revisit the design before proceeding. Do not silently
  replace VS Code with Monaco or introduce a remote development container.

## Phase 3 Saved source workspace and runtime lifecycle

Implemented: seed the source tree once into saved project storage, use it for
Django startup, expose nested list/stat/read/write operations, and persist edits
before acknowledging saves. Source remains editable if Django fails to import.
The existing Restart server loads saved code. Delete project removes the saved
source, database, media and list entry while holding the project lock.
Create/rename/delete and moving ownership across worker transitions remain open.

Extend the saved project to include editable source, generated migration files,
database and media. Keep runtime dependencies and browser configuration outside
the learner's writable tree. Seed missing new projects from the baseline; do not
merge a new baseline over an existing learner project automatically.

Expose project-scoped file operations for listing, stat, reading, writing,
directory creation, rename and deletion, plus change notifications. Bound all
paths to the selected source workspace. Writes must persist before success is
reported, and runtime-generated files must use the same workspace.

Move project ownership/locking to the lifecycle controller so the lock stays
held while Python workers are replaced. Serialize file writes, management commands
and worker transitions. Drain requests, close/checkpoint SQLite and save before
stopping a worker; restore saved source/data before initializing its replacement.

Keep filesystem access available when Django fails to import. A learner must be
able to fix invalid Python without resetting the project.

**Acceptance checks**

- Edited models/templates and created, renamed or deleted files survive reload.
- Generated migrations survive worker replacement and browser reopening.
- Reopening a project never combines an old baseline source tree with its newer
  saved database.
- Another owner cannot write during a worker replacement; different projects
  remain independent.
- Storage failures are visible and never trigger a silent reset or unsaved fallback.

## Phase 4 VS Code editing connected to the workspace

Replace the prototype filesystem with the project file API. Use a project-specific
URI such as `wagtail-playground://<project>/` and implement the provider's file
operations, watch/change events and standard errors. Keep one authoritative
saved workspace rather than a second independently editable copy in the extension.

Support browsing the starter, normal save, create/rename/delete, and files created
by Django commands. Let VS Code manage unsaved editor buffers; ask the learner
to save relevant files before running commands or applying changes. Show connection
errors and reconnect to the same project after runtime replacement.

**Acceptance checks**

- Edit and save `home/models.py` and `home/templates/home/home_page.html`.
- Source survives closing and reopening the educational environment.
- Newly generated migrations appear without reopening the workspace.
- Reconnecting preserves edits and unsaved buffers are not silently discarded.
- Python/template editing works without Node-only extension APIs. A full Python
  debugger or language server is not required for the initial milestone.

## Phase 5 Django management commands

Implemented out of sequence for a demo: VS Code commands for `makemigrations`,
`migrate` and `check`, with saved source, fresh interpreters, persistent generated
migrations/database writes and an output panel. Dirty project files are saved
first. The preview reconnects after each command and retains the project login.
A failed Django import leaves source editable for correction. Initial migrations
run only for a new database; later schema changes require the Migrate command.
There is no separate pause UI. The demo assumes no competing project owner;
file/HTTP requests are queued while its worker is replaced. Holding the project
lock across replacement remains part of Phase 3. Arguments/options,
`showmigrations` and `startapp` remain open.

Provide VS Code commands or a focused command input with stdout, stderr and clear
success/failure output. Execute through Django's command machinery inside Pyodide.
Initial commands are `check`, `makemigrations`, `migrate`, `showmigrations` and
`startapp`, with standard arguments/options and noninteractive execution. A Linux
shell, subprocess-based terminal and `runserver` are outside this phase.

Start commands that load Django in a fresh interpreter from the saved source so
model imports reflect the latest changes. Coordinate this through the project
owner and reuse its saved database/media. Persist source changes made by commands
and notify the editor. Report unsupported interactive prompts instead of hanging.

Initial database setup is automatic for a new project. Later schema changes
are explicit learner actions: do not generate or apply migrations merely because
a file was saved or Apply changes was clicked.

**Acceptance checks**

- Add the tutorial body field and run `makemigrations home`; its migration appears
  in VS Code and persists.
- Run `migrate` and verify the saved SQLite schema changes without losing content.
- `showmigrations` and `check` report the current workspace state.
- `startapp` creates editable files in the workspace.
- Invalid options, syntax errors and migration failures produce useful output
  and leave source/data available for correction.

## Phase 6 Apply changes and recover from errors

Make Apply changes the primary action for loading saved code into the preview,
using the same worker replacement flow as management commands. It replaces
Restart server as the primary editing action. Delete project remains a separate
destructive action in the project list.

Pause preview requests during replacement and clearly report when the new preview
is ready or has failed. Every apply uses a fresh Python interpreter, including for
model changes. Initially use this explicit action for template changes too; hot
reload and Python module reloading are not required.

Retain saved source, database and media throughout. Show pending-migration or
application errors with the relevant command guidance. Keep the editor available
to repair a failed application. Preserve project login cookies when replacing
the runtime; logout and server-side session expiry remain effective.

**Acceptance checks**

- Applying a template edit changes the preview without losing content or uploads.
- After an explicit migration, applying model changes exposes the new body field.
- Applying repeatedly uses current source and does not reuse stale Django models.
- Fixing a syntax error and applying again recovers without a reset.
- Deleting a project removes its source, migrations, database, media and list
  entry permanently. Creating a new project starts from the original baseline.

## Phase 7 Download project and complete the tutorial walkthrough

Add Download project as a source ZIP containing the saved starter tree, learner
edits and generated migrations. Include `manage.py`, requirements, templates and
assets. Exclude runtime packages, browser-only configuration, database, media and
cookies. Database/media backup and project import are separate future features.

Complete the tutorial checkpoint in the real VS Code environment: open the fresh
starter, add the HomePage body field, generate/apply its migration, update the
template, apply changes, enter rich text in Wagtail, publish and inspect the live
page. Upload media, reload/reopen, and confirm source, migrations, content and
uploads remain coherent. Export the source and check it works as a normal Wagtail
project with the documented compatible dependencies.

**Acceptance checks**

- The full walkthrough succeeds without a local Python environment or remote
  application container.
- Export contains the learner's current source and can be migrated and checked
  outside the browser using ordinary Django/Wagtail tooling.
- Automated browser/extension tests cover saves, generated files, commands,
  apply/recovery, persistence, project isolation and deletion.
- Validate the chosen deployment on HTTPS static hosting and record required
  headers and browser versions. Retain earlier example regressions.
- Document extension installation, supported commands, persistence/deletion behavior
  and remaining browser limitations. Public extension publication or hosting
  changes are follow-up actions, not automatic side effects of implementation.

## Initial boundaries

Target desktop Chromium first and keep the runtime dependency versions pinned.
The initial tutorial acceptance milestone is extending HomePage; broader tutorial
chapters can build on the same workspace and command APIs afterward.

Git integration, collaboration, arbitrary dependency installation, a full shell,
debugging, offline installation and support for every VS Code extension are
outside the first educational environment. Persisting learner work is local to
the browser profile/origin and does not provide cloud synchronization or backups.
