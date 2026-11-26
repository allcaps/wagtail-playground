const frame = document.querySelector('#playground');
const results = document.querySelector('#results');
const channel = 'wagtail-editor-proof-v1';
const session = crypto.randomUUID();
const project = `editor-check-${crypto.randomUUID()}`;
const pending = new Map();
const lines = [];
let failures = 0;
const ready = new Promise((resolve) => {
  window.addEventListener('message', ({ data, source, origin }) => {
    if (source !== frame.contentWindow || origin !== location.origin || data?.channel !== channel
        || data.session !== session || data.project !== project) return;
    if (data.type === 'ready') resolve(data);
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
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Editor request timed out.')); }, 30000);
    pending.set(id, { resolve, reject, timer });
    frame.contentWindow.postMessage({ channel, session, project, type: 'request', id, operation, path, content }, location.origin);
  });
}

try {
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
  check((await request('list', '/')).includes('proof.txt'), 'Editor lists files owned by the Python worker');
  const bytes = Array.from(new TextEncoder().encode('Saved through the editor bridge ✨\n'));
  await request('write', '/proof.txt', bytes);
  check(JSON.stringify(await request('read', '/proof.txt')) === JSON.stringify(bytes), 'Worker filesystem round-trips an editor save with Unicode');
  check((await request('stat', '/proof.txt')).size === bytes.length, 'Worker file metadata reflects saved bytes');
  let denied = false;
  try { await request('write', '/../application/source/home/models.py', bytes); } catch { denied = true; }
  check(denied, 'Prototype edits cannot escape the proof workspace');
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
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  lines.push(failures ? `${failures} check(s) failed.` : 'All editor bridge checks passed.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
