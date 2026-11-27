# Wagtail Playground VS Code extension

The browser extension runs VS Code and Wagtail side by side. Its
`FileSystemProvider` exposes the generated starter source, including nested
folders, templates and settings. Existing files are editable. Saves reach the
live Python worker and wait for browser storage to finish. Source is seeded
once and restored on reopening; a newer baseline never overwrites learner edits.
Creating, renaming and deleting files are not supported yet.

For the verified shared-storage layout, use the
[same-site static editor](../vscode/README.md). It serves VS Code from the same
static server as the Playground and preserves project data and locking between
launcher and editor. The separate development workbench below remains available
for extension debugging.

## Run the local workbench

From the repository root, build the starter and start the static Playground server:

```sh
python3 scripts/package_education.py
python3 serve.py --editor
```

In another terminal, start the official VS Code web test workbench:

```sh
npm --prefix web/vscode-extension start -- --coi
```

This invokes pinned `@vscode/test-web` 0.0.81 and downloads the stable VS Code web
build into the ignored `.vscode-test-web/` directory. Node 20 or newer and internet
access are needed for this development setup. The Node server only serves the
workbench and development extension; all application Python executes in the browser.
The extension itself has no runtime dependencies or build step.

1. Open `http://localhost:3000/` in Chromium.
2. Run **Wagtail: Connect to Playground Project** from the Command Palette.
3. Enter a test URL such as `http://localhost:8000/?project=editor-proof`.
4. VS Code opens a `wagtail-playground://editor-proof/` workspace. The first
   folder opening reloads its extension host. Wait for Wagtail startup.
5. Edit `home/models.py` or `home/templates/home/home_page.html` and save. Use **Wagtail: Verify Editor Connection** to edit,
   save and reread the file through VS Code's document and filesystem APIs.

The Wagtail preview opens in the second editor group. Sign in with
**admin / changeme**. **Wagtail: Show Connection Details** reports the runtime ID
and isolation status in the Wagtail Playground output channel.

## Management commands

The command palette offers **Wagtail: Make migrations**, **Wagtail: Migrate** and
**Wagtail: Check**. Each command saves dirty files in the connected project,
prints stdout/stderr and success/failure to **Wagtail Playground** output, and
refreshes the explorer so generated migrations appear. Execution is
noninteractive; a field change requiring a one-off default reports an error
instead of prompting. Supply a default or adjust the model and run it again.

The owner saves the current workspace before replacing its worker. The new
interpreter restores source/data, runs the command through `call_command`, saves
its results and starts the preview. It loads current models without reusing the
old Django registry. A syntax/import failure leaves the source editable and
appears in output. Fix it and run the command again. Commands restart the server
and retain project login cookies. They accept no shell commands or arbitrary arguments.

There is no separate preview-pause UI in this demo. Requests arriving while a
command runs wait in the owner's queue. Full ownership coordination across
worker replacement is still a later step.

## Lifecycle and saved data

The webview uses `retainContextWhenHidden`. Switching to another file or hiding
the panel retains its iframe, Python worker and source edits. Closing the
preview disposes the worker and makes filesystem operations fail explicitly.
**Wagtail: Show or Reconnect Preview** opens it again for the same project.
Source, database, media and project login cookies persist. Restart server loads
saved Python changes in a fresh interpreter. If Django cannot start, the source
remains available for correction in VS Code.
Clean editor buffers receive change notifications when a new runtime connects.
Save pending edits before closing or reconnecting the workspace.

The embedded storage partition can differ from the standalone launcher's, even
with the same origin and project ID. In the tested localhost topology, publishing
inside VS Code survived reconnect and workbench reload, but opening the same ID
at the standalone launcher showed a separate baseline. Web Locks are partitioned
too; do not rely on the standalone project's lock to protect embedded data.
Use a dedicated test project for this prototype. No saved standalone project is
migrated or erased.

The same-site static editor resolves this boundary locally using
`playground.localhost:8000` and its generated webview/worker subdomains. Its
launcher and editor share the project name, database, media and exclusive lock.
Use that layout for learner source work. Public HTTPS deployment still needs
wildcard DNS/TLS and hosting-header verification.

## Headers and message boundaries

`serve.py --editor` adds COEP `require-corp` and CORP `cross-origin` to static
responses, and CORS access for `/vscode-extension/` files. The service worker adds
COEP to synthetic iframe navigation responses. For an opted-in editor connection,
the launcher replaces Django's `X-Frame-Options` header with a CSP
`frame-ancestors` allowlist containing its actual browser-reported ancestor chain.
Ordinary standalone launches retain Django's original frame header.

The owner validates the configured origin against its immediate ancestor. Every
bridge message checks the channel, project, session, event source and origin.
The webview pins the VS Code wrapper's message source after authenticating its
origin/session; VS Code intentionally replaces `window.parent` in webview content.
Only source-file list/stat/read/write operations and runtime information are
exposed. Paths are confined to the selected source tree; traversal, symbolic
links and special files are rejected. Packages, browser bootstrap modules,
database and media are outside the editable workspace. This bridge does not
accept arbitrary Python code.

The official `vscode.dev` sideload route is available through **Developer: Install
Extension from Location…** with the extension directory URL and the required
CORS/CORP headers. In this session, requests to localhost waited for Chrome's
local-network permission, so vscode.dev embedding was not verified. Do not
disable browser security to bypass that prompt.

## Checks

Open `/editor-checks.html` on the Playground origin to test worker-backed file
operations, message handling and the embedded Wagtail frontend. Add
`?management=1` to test migration generation, application, persistence and error
recovery through the same bridge. Run
`node --test tests/*.cjs` from the repository root for message-boundary checks.
The normal `/wagtail-checks.html` remains the publishing/upload/persistence
regression suite.

The extension also includes a browser integration runner:

```sh
npm --prefix web/vscode-extension run test:web -- --coi
```

Stop the interactive workbench first so the test runner can use port 3000.
The runner requires a running Playground server on port 8000. It checks loading
the extension, saving through the real editor and retaining the runtime when
showing the preview. The interactive commands were verified in VS Code 1.148.0
(commit `661626d0e72f97806550790a98fb87116c9db825`) with Chromium 158 and isolation
enabled. The automated VS Code test runner has not been executed in this sandbox.

References: [web extensions](https://code.visualstudio.com/api/extension-guides/web-extensions),
[filesystem API](https://code.visualstudio.com/api/extension-guides/virtual-documents#file-system-api),
[webviews](https://code.visualstudio.com/api/extension-guides/webview), and
[official web test workbench](https://github.com/microsoft/vscode-test-web).
