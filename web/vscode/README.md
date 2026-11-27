# Same-site static editor

The workbench, webviews and Playground can share saved projects when their entire
iframe chain stays on one site. This layout was verified in Chromium 158:

- Workbench: `http://playground.localhost:8000/vscode/`.
- VS Code webviews and extension worker frames: generated subdomains of
  `playground.localhost`, on the same port.
- Project owner and preview: `http://playground.localhost:8000/`.

The workbench uses VS Code's web API and the existing browser extension. All
application Python runs in Pyodide. Serving the built `web/` files is sufficient;
the separate Node development workbench is not needed at runtime.

## Build and use locally

The pinned VS Code 1.148.0 distribution is downloaded by the extension's existing
development command. If it is not cached yet, run this command and stop it once
the download finishes:

```sh
npm --prefix web/vscode-extension start -- --coi
```

Then, from the repository root:

```sh
python3 scripts/package_runtime.py
python3 scripts/build_editor.py
python3 serve.py
```

Open <http://playground.localhost:8000/> in Chromium. Creating or selecting a
project opens `/vscode/?project=<project-id>` directly, without starting an extra
Python worker in the project list. VS Code connects to that project automatically.
**Wagtail Playground** above the editor returns to the project list.

The preview owner remains available at `/?project=<project-id>` for direct preview
and runtime checks. Its iframe requests `/app/<project-name>/…`. Stable project IDs
identify saved work and route requests to their active preview owner. Server
restarts and management commands keep the same application URL. Opening that
application URL in a new tab shows the website directly while its editor/owner
remains open. Without a running owner, direct visits show the project chooser.
From a standalone preview, **Open editor** saves completed work,
closes its worker and navigates to `/vscode/` in the same tab.

The explorer exposes the generated starter source, including `home/models.py`,
templates, settings and static assets. Existing files can be edited and saved;
creation, rename and deletion are not supported yet. Source saves persist to the
same browser project storage as the database and uploads before VS Code receives
success. Restart server loads the saved source in a fresh interpreter. An import
error leaves the source editable so you can fix it and restart again.

The command palette provides **Wagtail: Make migrations**, **Wagtail: Migrate**
and **Wagtail: Check**, with results in the **Wagtail Playground** output panel.
Commands save dirty project files and restart Python using the saved source.
Generated migrations appear in the explorer. Database setup runs automatically
only for a new project; subsequent migrations require the Migrate command.

Project names and the project lock are shared between the editor and launcher;
the lock prevents opening the same project concurrently in another tab.

Use the same hostname consistently. `localhost:8000` and
`playground.localhost:8000` are different origins: existing projects on the former
remain there and are not copied or erased. The editor link only appears when the
current origin matches the prepared build, preventing an accidental host switch.
The older localhost:3000 development workbench remains useful for extension
debugging but its preview uses a different storage partition.

## Generated files and policies

`scripts/build_editor.py` checks the pinned version and commit, copies the
downloaded distribution into ignored `web/vscode/vendor/`, preserves its license,
and writes ignored `build-info.json`. The origin in that file must match the
workbench's origin. Application and framework sources are not rewritten.

For local HTTP testing, the builder adds only the exact
`http://playground.localhost:8000` origin to the upstream extension worker's CSP
script/connect lists. Its scripts, inline hashes and hostname validators are
unchanged. HTTPS builds require no CSP modification. This avoids the default
test build's restriction to bare localhost over HTTP without disabling browser
security or putting the webview on the workbench's origin.

`serve.py` provides COEP/CORP, CORS for public editor/extension files, and
COOP for the editor. The project service worker and trusted ancestor CSP handling
are shared with the initial connection proof. See the
[extension notes](../vscode-extension/README.md) for message boundaries.

## HTTPS hosting shape

Prepare a build for the intended origin, for example:

```sh
python3 scripts/build_editor.py --origin https://learn.example.com
```

Serve the same static `web/` tree on `learn.example.com` and
`*.learn.example.com`, with HTTPS certificates covering both. The generated
subdomains provide VS Code's separate webview/extension-worker origins while
keeping all ancestors on the same site. Serve the Playground on that same main
origin. Preserve `/app/*` navigation rewrites and the policies in `web/_headers`;
configure equivalent rules on hosts that do not support that format.

This is a tested local static-hosting layout, not a public deployment. TLS, DNS
and headers must still be checked on the eventual host. The upstream distribution
and its license remain in the generated vendor directory; nothing is published
by the build command.

## Verification

The local browser checks verified launcher-to-editor and editor-to-launcher
continuity of project names, published page titles and uploaded documents; saving
project source files in real VS Code; cross-origin isolation; same-site ancestor URLs;
and refusing a second standalone tab while the editor held the project lock.
The static editor was loaded entirely from port 8000.

Run the builder's dependency-free tests with:

```sh
python3 -m unittest discover -s tests -p test_build_editor.py
```

The tests check license/source preservation, the pinned build, origin validation
and scoped development CSP changes. Existing runtime and browser check pages are
unchanged and can also run on the canonical Playground origin.
