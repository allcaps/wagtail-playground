import { ProjectCatalog } from '/project-catalog.js';

const frame = document.querySelector('#playground');
const results = document.querySelector('#results');
const channel = 'wagtail-editor-v1';
const session = crypto.randomUUID();
const project = `editor_check_${crypto.randomUUID().replaceAll('-', '')}`;
const pending = new Map();
const lines = [];
let failures = 0;
let nextReady;
const ready = new Promise((resolve) => {
  window.addEventListener('message', ({ data, source, origin }) => {
    if (source !== frame.contentWindow || origin !== location.origin || data?.channel !== channel
        || data.session !== session || data.project !== project) return;
    if (data.type === 'ready') { resolve(data); nextReady?.(data); }
    if (data.type === 'response') {
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      clearTimeout(request.timer);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.result);
    }
  });
});

function check(condition, description) {
  lines.push(`${condition ? 'PASS' : 'FAIL'} ${description}`);
  if (!condition) failures++;
  results.textContent = lines.join('\n');
}

function request(operation, path, content) {
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Editor request timed out.')); }, operation === 'management' ? 600000 : 30000);
    pending.set(id, { resolve, reject, timer });
    frame.contentWindow.postMessage({ channel, session, project, type: 'request', id, operation, path, content }, location.origin);
  });
}

try {
  const catalog = new ProjectCatalog();
  await catalog.open();
  await catalog.create(project);
  catalog.db.close();
  const url = new URL('/', location.origin);
  url.searchParams.set('project', project);
  url.searchParams.set('editorOrigin', location.origin);
  url.searchParams.set('editorSession', session);
  frame.src = url;
  let timeout;
  const handshake = await Promise.race([ready, new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Embedded Wagtail startup timed out.')), 360000);
  })]);
  clearTimeout(timeout);
  const info = await request('info');
  check(info.project === project && info.runtimeId === handshake.runtimeId, 'Editor handshake identifies the correct live project runtime');
  check((await request('list', '/')).some((entry) => entry.name === 'home' && entry.directory), 'Editor lists files owned by the Python worker');
  const original = await request('read', '/home/models.py');
  const bytes = [...original, ...new TextEncoder().encode('\n# Saved through the editor bridge ✨\n')];
  await request('write', '/home/models.py', bytes);
  check(JSON.stringify(await request('read', '/home/models.py')) === JSON.stringify(bytes), 'Worker filesystem round-trips an editor save with Unicode');
  check((await request('stat', '/home/models.py')).size === bytes.length, 'Worker file metadata reflects saved bytes');
  let denied = false;
  try { await request('write', '/../application/source/home/models.py', bytes); } catch { denied = true; }
  check(denied, 'Editor paths cannot escape the source workspace');
  denied = false;
  try { await request('execute', '/', bytes); } catch { denied = true; }
  check(denied, 'Bridge does not expose arbitrary Python execution');
  const application = frame.contentDocument.querySelector('#application');
  const deadline = Date.now() + 30000;
  while (!application.contentDocument?.body?.textContent.includes('Welcome to your new Wagtail site')) {
    if (Date.now() > deadline) throw new Error('Wagtail iframe failed to load.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(true, 'Real Wagtail frontend loads inside the embedded owner');
  const response = await frame.contentWindow.fetch(application.src);
  check(!response.headers.has('x-frame-options') && response.headers.get('content-security-policy')?.includes(location.origin),
    'Editor responses use the actual ancestor allowlist instead of SAMEORIGIN');
  application.contentWindow.location.reload();
  check((await request('info')).runtimeId === info.runtimeId, 'Preview reload retains the interpreter and editor connection');
  const reopened = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Reopening project timed out.')), 360000);
    nextReady = (data) => { clearTimeout(timer); resolve(data); };
  });
  const oldOwnerDocument = frame.contentDocument;
  frame.contentWindow.location.reload();
  const newRuntime = await reopened;
  check(frame.contentDocument !== oldOwnerDocument && newRuntime.runtimeId === project, 'Reopening replaces the owner document and keeps the named route');
  check(JSON.stringify(await request('read', '/home/models.py')) === JSON.stringify(bytes), 'Source edits survive reopening the project');
  await request('write', '/home/models.py', original);
  if (new URL(location.href).searchParams.has('management')) {
    const model = new TextDecoder().decode(new Uint8Array(original)).replace('    pass', '    body = models.TextField(blank=True)');
    const edited = Array.from(new TextEncoder().encode(model));
    await request('write', '/home/models.py', edited);
    const generated = await request('management', 'makemigrations');
    check(generated.success && generated.output.includes('Add field body'), 'Make migrations uses saved model changes in a fresh interpreter');
    const migrations = await request('list', '/home/migrations');
    const migration = migrations.find((entry) => entry.name.startsWith('0003') && entry.name.endsWith('.py'));
    check(Boolean(migration), 'Generated migration files are exposed in the source workspace');
    const migrated = await request('management', 'migrate');
    check(migrated.success && migrated.output.includes('Applying home.0003'), 'Migrate applies the generated migration to the saved database');
    const checked = await request('management', 'check');
    check(checked.success && checked.output.includes('no issues'), 'Check reports the current saved project state');
    const invalid = [...edited, ...new TextEncoder().encode('\ninvalid syntax !!!\n')];
    await request('write', '/home/models.py', invalid);
    const failed = await request('management', 'check');
    check(!failed.success && failed.output.includes('SyntaxError') && failed.startupError, 'Command failures report Python errors without losing the workspace');
    check(JSON.stringify(await request('read', '/home/models.py')) === JSON.stringify(invalid), 'Source remains editable after a failed management command');
    await request('write', '/home/models.py', edited);
    check((await request('management', 'check')).success, 'Fixing source and rerunning a command recovers without resetting');
    const migrationBytes = await request('read', `/home/migrations/${migration.name}`);
    const restored = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Reopening project timed out.')), 360000);
      nextReady = (data) => { clearTimeout(timer); resolve(data); };
    });
    frame.contentWindow.location.reload();
    await restored;
    check(JSON.stringify(await request('read', `/home/migrations/${migration.name}`)) === JSON.stringify(migrationBytes),
      'Generated migrations survive a full project reload');
    const frontend = await frame.contentWindow.fetch(frame.contentDocument.querySelector('#application').src);
    check(frontend.status === 200, 'The migrated project serves its frontend after reopening');
  }
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  lines.push(failures ? `${failures} check(s) failed.` : 'All editor bridge checks passed.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
