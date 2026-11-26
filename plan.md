# Wagtail Playground — proof of concept

## Background

I want to explore building Wagtail Playground, inspired by WordPress Playground: a way to run Django/Wagtail applications entirely inside a web browser using WebAssembly, without requiring a Python application server.

The eventual use cases are:

- Interactive demonstrations of Wagtail packages.
- On-demand preview environments for individual pull requests and branches.
- Functional testing and acceptance testing without installing a local development environment.

This is an exploratory proof of concept, not a production-ready implementation.

## Existing repository

The current working directory is `wagtail-playground`.

I have already created a standard Wagtail project using:

```bash
uv run wagtail start demosite
```

I have also cloned the WordPress Playground repository into `wordpress-playground/` as a reference implementation.

Relevant resources:

- https://wagtail.org/blog/a-wagtail-demo-in-your-browser/
- https://github.com/WordPress/wordpress-playground
- https://pyodide.org/en/stable/
- https://playground.wordpress.net/
- https://bakerydemo-webassembly.netlify.app/

The WordPress Playground repository is a reference, not a dependency. Inspect relevant parts of its architecture where useful, but do not attempt to port its entire implementation.

Study the existing browser-based Wagtail demo described in the linked article as a primary reference for the Python runtime, WSGI bridge and dependency compatibility. Use WordPress Playground alongside it to understand browser infrastructure and lifecycle handling.

## Architectural principles

- Use Pyodide to run Python inside the browser.
- Use Django and Wagtail as they are, rather than modifying their internals.
- Reuse existing functionality and abstractions wherever possible.
- Use SQLite as the database.
- Investigate running Pyodide in a dedicated web worker.
- Investigate using a service worker to intercept HTTP requests and forward them to the Python runtime.
- Implement a minimal WSGI bridge using Django's existing WSGI application.
- Serve Django and Wagtail static assets appropriately.
- Use the browser's virtual filesystem for the application, database and uploaded media.
- Build and package dependencies ahead of time where necessary.
- The resulting application should be deployable to static hosting.
- Do not introduce unnecessary frameworks, abstractions or dependencies.
- Prefer a small, understandable implementation over premature generalisation.

I want to build on the strengths of the existing technologies, not bend their concepts to fit our solution.

## Repository organisation

Exclude the cloned WordPress Playground repository and generated build artifacts from Git.

## Discovery

Before implementing, inspect the existing project and perform a brief feasibility review of the reference implementations and Pyodide package support. Identify obvious compatibility blockers without requiring a full dependency audit before Phase 1.

Record the exact Python, Pyodide, Django and Wagtail versions tested as they are introduced. The existing demo requirements request Django 6.1 and Wagtail 8.1; verify compatibility rather than assuming that the reference demo uses the same versions.

Perform detailed discovery within the phase that needs it:

1. Phases 1 and 2: runtime bootstrapping, worker communication, browser navigation, request interception and worker lifetime in the reference implementations.
2. Phase 3: translation between browser requests/responses and WSGI, including cookies, redirects, headers and binary bodies.
3. Phase 4: Pyodide package loading, Django dependency compatibility, SQLite initialisation, migrations, static assets, authentication and session-only state.
4. Phase 5: Wagtail dependency compatibility, particularly compiled extensions, demo administrator creation, multipart uploads and media processing.
5. Within each phase: how to package and serve its example on static hosting, building dependencies ahead of time where necessary.

Document important findings, architectural decisions and blockers in a short Markdown document.

Pay particular attention to what can be reused rather than reimplemented.

## Implementation milestones

Work incrementally. Validate each milestone before adding more complexity.

Progressively discover and validate the underlying technologies in isolation. Each milestone should introduce as few new concepts and dependencies as possible.

Each phase must state its browser-visible acceptance checks and document any limitations before the next phase begins. Initially validate in one current desktop Chromium browser, recording its version, on localhost and HTTPS static hosting. Document other browsers as unverified.

### Phase 1 — Python runtime

Run plain Python using Pyodide inside a web worker. Establish communication between JavaScript and Python. No external Python dependencies.

Acceptance checks:

- Run Python in a dedicated worker and display its result in the page.
- Pass input from JavaScript to Python and return a result.
- Show Python errors in the page without leaving the interface waiting indefinitely.

### Phase 2 — HTTP request handling

Investigate whether Python's standard library `http.server` and `socketserver` can work within Pyodide. I expect conventional TCP listening sockets to be unavailable in the browser sandbox, but verify and document this limitation.

Investigate how WordPress Playground solves HTTP request interception and forwarding.

Establish a minimal mechanism whereby normal browser navigation results in a response generated by Python.

Establish which page owns the Python worker and how the runtime survives application navigation. Start with a persistent launcher containing an application iframe. Keep the launcher and runtime available when the application document changes.

Acceptance checks:

- On a first visit with no registered service worker, bootstrap the runtime and display a Python-generated page.
- Follow an ordinary application link and receive another Python-generated page.
- Refresh and open a nested application URL directly; bootstrap or reconnect to the runtime as needed and display the requested page.
- Confirm that navigation does not unexpectedly discard runtime state while its owning launcher remains open.
- Document service-worker scope, activation and request-routing rules, including how launcher assets and runtime downloads avoid application interception.
- Document the localhost and HTTPS static-hosting setup, including any required host configuration.

A successful JavaScript `fetch()` alone does not satisfy these navigation checks. Record the observed socket limitations and any navigation limitations before proceeding.

### Phase 3 — WSGI

Implement a minimal WSGI bridge and a plain Python WSGI example application.

Support request methods, paths, query strings, headers, request bodies, response status codes and response headers.

Acceptance checks:

- Exercise GET with query strings, POST, status codes and response headers through the browser.
- Round-trip binary request and response bodies without text conversion or corruption.
- Preserve repeated response headers in the bridge representation.
- Follow a redirect to the correct application URL.
- Investigate browser restrictions on `Cookie` and `Set-Cookie`; explicitly establish how the runtime stores and forwards cookies rather than assuming ordinary response-header forwarding is sufficient.
- Set a cookie before a redirect and verify that the next Python request receives it. Document supported cookie attributes and limitations before attempting Django authentication.

Do not introduce Django yet. Use only the Python standard library.

### Phase 4 — Django

Create a minimal vanilla Django project, separate from the existing Wagtail demo project.

Use the WSGI bridge established in the previous phase.

Progressively verify:

- URL routing and views.
- Template rendering.
- SQLite and migrations.
- Static files.
- Forms and CSRF.
- Authentication and sessions.
- Django admin.

Acceptance checks include submitting a CSRF-protected form, rejecting an invalid CSRF token, logging in, navigating to another authenticated page, logging out and using Django admin. Serve the example's static assets through the browser request mechanism.

Keep the database and sessions in the runtime's in-memory filesystem. Application navigation and iframe refresh must retain them while the launcher stays open. Reloading, closing or restarting the launcher discards changes and starts from the packaged baseline. Do not save application state to IndexedDB, localStorage or other durable browser storage.

The Playground runtime should remain framework-agnostic.

### Phase 5 — Wagtail

Only introduce Wagtail after the Django application works.

Use the existing Wagtail demosite and investigate its additional dependencies individually, particularly packages containing native extensions.

Verify the Wagtail frontend and admin, page editing, publishing and media uploads.

Acceptance checks:

- View the frontend, log into the admin, edit a page and publish it; confirm the published result on the frontend.
- Upload an image and a document, serve both back to the browser and generate an image rendition.
- Verify that database changes and uploaded media remain available during application navigation and iframe refresh.
- On the educational branch, save Wagtail's SQLite database and media in browser storage and restore them across launcher reloads, preview restarts and closing/reopening the page. Keep login cookies session-only.
- Provide separate Restart preview (retain saved work) and Reset project (confirm deletion and restore the packaged baseline) actions. Report storage failures and prevent concurrent writers to the same saved project.

### Working approach

Keep each phase independently runnable and testable. Retain the example applications as regression tests and demonstrations of the underlying technology.

Keep the earlier examples disposable. For the educational Wagtail example, persist database and media per project in the browser; source-code editing and source persistence are later work. Refreshing only the application iframe retains the live runtime. Clean up runtime-scoped cookie mirrors when the launcher leaves the page. Browser caching of downloaded code and service-worker registration is separate from saved application data.

Document findings, limitations and architectural decisions as we progress.

Do not introduce workarounds for problems we haven't encountered yet. Prefer existing standards, simple implementations and minimal dependencies.

Start with phases 1 and 2. Do not introduce Django or Wagtail until the underlying HTTP mechanism has been demonstrated in an actual browser.
