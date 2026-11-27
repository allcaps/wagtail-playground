# Wagtail Playground VS Code extension

The browser extension runs VS Code and Wagtail side by side. Its
`FileSystemProvider` exposes the generated starter source, including nested
folders, templates and settings. Existing files are editable. Saves reach the
live Python worker and wait for browser storage to finish. Source is generated
once with `wagtail start PROJECTNAME` and restored on reopening; a newer baseline never overwrites learner edits.
Creating, renaming and deleting files are not supported yet.

For the verified shared-storage layout, use the
[same-site static editor](../vscode/README.md). It serves VS Code from the same
static server as the Playground and preserves project data and locking between
launcher and editor. The separate development workbench below remains available
for extension debugging.

## Run the local workbench

From the repository root, build the runtime bundle and start the static Playground server:

```sh
python3 scripts/package_runtime.py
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
3. Create a named project at the Playground first, then enter its project URL.
4. VS Code opens a `wagtail-playground://my_tutorial/` workspace. The first
   folder opening reloads its extension host. Wait for Wagtail startup.
5. Edit `home/models.py` or `home/templates/home/home_page.html` and save.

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

Use `playground.localhost:8000` consistently. The static editor, generated VS
Code subdomains and preview owner must stay on the same site to share browser
storage and project locks. See the [static editor hosting instructions](../vscode/README.md).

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

## Checks

Open `/editor-checks.html` on the Playground origin to test worker-backed file
operations, message handling and the embedded Wagtail frontend. Add
`?management=1` to test migration generation, application, persistence and error
recovery through the same bridge. Run
`node --test tests/*.cjs` from the repository root for message-boundary checks.
The normal `/wagtail-checks.html` remains the publishing/upload/persistence
regression suite.

The browser checks cover the real owner/worker bridge. The VS Code editor and
command palette were also tested interactively with the static workbench.

References: [web extensions](https://code.visualstudio.com/api/extension-guides/web-extensions),
[filesystem API](https://code.visualstudio.com/api/extension-guides/virtual-documents#file-system-api),
[webviews](https://code.visualstudio.com/api/extension-guides/webview), and
[official web test workbench](https://github.com/microsoft/vscode-test-web).
