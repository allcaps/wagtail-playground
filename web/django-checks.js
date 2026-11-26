const results = document.querySelector('#results');
const playground = document.querySelector('#playground');
const lines = [];
let failures = 0;

function check(condition, description) {
  lines.push(`${condition ? 'PASS' : 'FAIL'} ${description}`);
  if (!condition) failures++;
  results.textContent = lines.join('\n');
}

async function waitFor(read, description, timeout = 180000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    const status = playground.contentDocument?.querySelector('#status')?.textContent;
    if (status?.startsWith('Could not start')) throw new Error(status);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${description}`);
}

try {
  playground.src = '/poc.html?example=wsgi';
  let app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.contentDocument?.querySelector('#cookie') && frame;
  }, 'WSGI startup');
  let prefix = new URL(app.src).pathname.replace(/\/$/, '');
  const request = (...args) => playground.contentWindow.fetch(...args);
  const binary = new Uint8Array([0, 1, 127, 128, 255]);
  const echo = await request(`${prefix}/echo/`, { method: 'POST', body: binary });
  check(echo.status === 200 && [...new Uint8Array(await echo.arrayBuffer())].join() === [...binary].join(), 'WSGI binary POST and response');
  app.contentDocument.querySelector('a').click();
  await waitFor(() => app.contentDocument?.querySelector('#cookie')?.textContent.includes('remembered'), 'cookie redirect navigation');
  check(true, 'Cookie set before a redirect reaches the next WSGI request');
  check(app.contentDocument.cookie.includes('second=present') && !app.contentDocument.cookie.includes('demo=remembered'), 'Repeated cookies and HttpOnly visibility');

  playground.src = '/poc.html?example=django';
  app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.contentDocument?.querySelector('#django-ready') && frame;
  }, 'Django installation and migrations');
  prefix = new URL(app.src).pathname.replace(/\/$/, '');
  lines.push(playground.contentDocument.querySelector('#diagnostics').textContent);
  check(app.contentDocument.title === 'Django in your browser', 'Django routing and template rendering');
  const css = await request(`${prefix}/static/notes/style.css`);
  check(css.status === 200 && css.headers.get('content-type').includes('text/css'), 'Application static files through WSGI');
  const rejected = await request(`${prefix}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'message=must-not-save',
  });
  check(rejected.status === 403, 'Django rejects a POST without a CSRF token');
  const form = app.contentDocument.querySelector('#note-form');
  form.querySelector('[name=message]').value = 'Browser-created note';
  form.requestSubmit();
  await waitFor(() => app.contentDocument?.querySelector('#notes')?.textContent.includes('Browser-created note'), 'CSRF-protected note submission');
  check(!app.contentDocument.querySelector('#notes').textContent.includes('must-not-save'), 'Valid form writes SQLite and redirects; invalid POST writes nothing');
  app.contentWindow.location.reload();
  await waitFor(() => app.contentDocument?.querySelector('#notes')?.textContent.includes('Browser-created note'), 'note after iframe refresh');
  check(true, 'SQLite data survives application navigation');

  app.contentDocument.querySelector('a[href$="/private/"]').click();
  await waitFor(() => app.contentDocument?.querySelector('#id_username'), 'login redirect');
  check(app.contentWindow.location.pathname.endsWith('/accounts/login/'), 'Protected view redirects anonymous users to login');
  const login = app.contentDocument.querySelector('form');
  login.querySelector('[name=username]').value = 'admin';
  login.querySelector('[name=password]').value = 'changeme';
  login.requestSubmit();
  await waitFor(() => app.contentDocument?.querySelector('#signed-in'), 'login POST');
  check(app.contentDocument.querySelector('#signed-in').textContent.includes('admin'), 'Login creates a session that survives a redirect');
  const address = playground.contentDocument.querySelector('#address');
  address.value = '/admin/';
  address.dispatchEvent(new playground.contentWindow.Event('input', { bubbles: true }));
  playground.contentDocument.querySelector('#address-form').requestSubmit();
  await waitFor(() => app.contentDocument?.querySelector('#site-name'), 'admin index');
  check(app.contentDocument.body.textContent.includes('Site administration') && address.value === '/admin/', 'Address bar navigation preserves the Django login session');
  const adminCSS = await request(`${prefix}/static/admin/css/base.css`);
  check(adminCSS.status === 200 && (await adminCSS.text()).includes('body'), 'Django admin static assets');
  app.contentDocument.querySelector('a[href$="/notes/note/add/"]').click();
  await waitFor(() => app.contentDocument?.querySelector('#id_message'), 'admin add form');
  const adminForm = app.contentDocument.querySelector('#note_form');
  adminForm.querySelector('#id_message').value = 'Admin-created note';
  adminForm.requestSubmit(adminForm.querySelector('[name=_save]'));
  await waitFor(() => app.contentDocument?.querySelector('#result_list')?.textContent.includes('Admin-created note'), 'admin save');
  check(true, 'Django admin saves a model through its normal form');

  app.src = `${prefix}/private/`;
  await waitFor(() => app.contentDocument?.querySelector('#signed-in'), 'authenticated account navigation');
  app.contentDocument.querySelector('form').requestSubmit();
  await waitFor(() => app.contentDocument?.querySelector('#django-ready'), 'logout POST');
  app.contentDocument.querySelector('a[href$="/private/"]').click();
  await waitFor(() => app.contentDocument?.querySelector('#id_username'), 'logged-out account navigation');
  check(true, 'Logout deletes the session and protected pages require login again');

  const csrfMirror = app.contentDocument.cookie.split(';').map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith('csrftoken='));
  playground.contentDocument.querySelector('#restart').click();
  const restarted = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.getAttribute('src') && !frame.getAttribute('src').startsWith(prefix)
      && frame.contentDocument?.querySelector('#django-ready') && frame;
  }, 'restart demo with fresh Django database');
  check(restarted.contentDocument.querySelector('#notes').textContent.includes('No notes yet'), 'Restart demo restores the initial database state');
  const oldPage = document.createElement('iframe');
  oldPage.title = 'Disposed runtime cookie check';
  const loaded = new Promise((resolve) => oldPage.addEventListener('load', resolve, { once: true }));
  oldPage.src = `${prefix}/`;
  document.querySelector('main').append(oldPage);
  await loaded;
  check(csrfMirror && !oldPage.contentDocument.cookie.split(';').some((cookie) => cookie.trim() === csrfMirror), 'Restart removes the previous runtime cookie mirror');
  oldPage.remove();
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  lines.push(failures ? `${failures} check(s) failed.` : 'All WSGI and Django checks passed.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
