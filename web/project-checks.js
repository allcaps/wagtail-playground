import { ProjectCatalog } from '/project-catalog.js';

const results = document.querySelector('#results');
const playground = document.querySelector('#playground');
const lines = [];
let failures = 0;

function check(condition, description) {
  lines.push(`${condition ? 'PASS' : 'FAIL'} ${description}`);
  if (!condition) failures++;
  results.textContent = lines.join('\n');
}

try {
  const catalog = new ProjectCatalog();
  await catalog.open();
  for (const name of ['', '   ', '1lesson', 'MixedCase', 'my-lesson', 'my lesson', 'class', 'home', 'search', 'a'.repeat(81)]) {
    let rejected = false;
    try { await catalog.create(name); } catch { rejected = true; }
    check(rejected, `Invalid or reserved name is rejected: ${JSON.stringify(name)}`);
  }
  const suffix = crypto.randomUUID().replaceAll('-', '');
  const name = `lesson_${suffix}`;
  const first = await catalog.create(` ${name} `);
  const second = await catalog.create(`other_${suffix}`);
  check(first.id === name && first.projectName === name, 'The unique project name is its workspace ID and Python package name');
  let rejected = false;
  try { await catalog.create(name); } catch (error) { rejected = error.message.includes('already exists'); }
  check(rejected, 'Duplicate project names are rejected');
  const concurrent = await Promise.allSettled([catalog.create(`race_${suffix}`), catalog.create(`race_${suffix}`)]);
  check(concurrent.filter((result) => result.status === 'fulfilled').length === 1, 'Concurrent creation cannot produce duplicate project names');
  rejected = false;
  try { await catalog.remember(`missing_${suffix}`); } catch { rejected = true; }
  check(rejected, 'Opening a missing project never creates it implicitly');
  rejected = false;
  try { await catalog.delete('../other'); } catch { rejected = true; }
  check(rejected, 'Deletion rejects invalid project paths');

  await catalog.markOpened(first.id);
  const reopened = new ProjectCatalog();
  await reopened.open();
  const saved = await reopened.remember(first.id);
  check(saved.name === name && saved.lastOpened, 'Names and last-opened times survive a new catalog connection');
  check((await reopened.list())[0].id === first.id, 'Recently opened projects appear first');
  await catalog.saveCookies(first.id, [{ name: 'sessionid', value: 'test-session', path: '/', host: location.hostname,
    httpOnly: true, secure: false, expires: Infinity }]);
  const withCookies = await reopened.remember(first.id);
  check(withCookies.cookies[0].value === 'test-session' && withCookies.cookies[0].expires === Infinity
    && withCookies.name === name && withCookies.lastOpened === saved.lastOpened, 'Project cookies persist without changing names or dates');
  check(!(await reopened.remember(second.id)).cookies, 'Different projects have separate cookie storage');

  // Existing workspaces remain addressable; only new projects use named IDs.
  const existing = { id: crypto.randomUUID(), name: `Existing <img src=x onerror=alert(1)> ${suffix}`, createdAt: Date.now(), lastOpened: null };
  await catalog.transaction('readwrite', (store) => store.add(existing));
  check((await catalog.remember(existing.id)).name === existing.name, 'Previously saved projects retain their IDs and display names');
  playground.src = '/';
  const deadline = Date.now() + 15000;
  while (!playground.contentDocument?.querySelector('#create') || playground.contentDocument.querySelector('#create').disabled) {
    if (Date.now() > deadline) throw new Error('Project chooser did not become ready.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const chooser = playground.contentDocument;
  const link = [...chooser.querySelectorAll('#project-list a')].find((item) => new URL(item.href).searchParams.get('project') === first.id);
  check(link?.textContent === name && new URL(link.href).pathname === '/vscode/', 'Project list links directly to its named VS Code workspace');
  check(!chooser.querySelector('#project-list img'), 'Existing display names render as text without executing HTML');
  check(!playground.contentWindow.performance.getEntriesByType('resource').some((item) => /pyodide|python-worker/.test(item.name)), 'Opening the chooser does not start Python');
  chooser.querySelector('#project-name').value = name;
  chooser.querySelector('#create-project').requestSubmit();
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(chooser.querySelector('#projects-error').textContent.includes('already exists') && !chooser.querySelector('#create').disabled,
    'Duplicate-name errors are visible and allow retry');

  const storagePath = `/saved-projects/educational-demoproject-v1/${first.id}`;
  await new Promise((resolve, reject) => {
    const request = indexedDB.open(storagePath, 21);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('FILE_DATA');
      for (const path of ['source/home/models.py', 'media/image.png', 'db.sqlite3']) store.put({ contents: new Uint8Array([65]) }, path);
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
  let release;
  let locked;
  const acquired = new Promise((resolve) => { locked = resolve; });
  const holding = navigator.locks.request(storagePath, async () => {
    locked();
    await new Promise((resolve) => { release = resolve; });
  });
  await acquired;
  try {
    rejected = false;
    try { await catalog.delete(first.id); } catch (error) { rejected = error.message.includes('open in another tab'); }
    check(rejected && (await catalog.remember(first.id)).name === name, 'Open projects cannot be deleted');
  } finally { release(); await holding; }

  const remove = link.closest('li').querySelector('button');
  playground.contentWindow.confirm = () => false;
  remove.click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(remove.isConnected && (await indexedDB.databases()).some((database) => database.name === storagePath), 'Cancelling deletion retains all saved files');
  playground.contentWindow.confirm = () => true;
  remove.click();
  const deletionDeadline = Date.now() + 15000;
  while (remove.isConnected) {
    if (Date.now() > deletionDeadline) throw new Error('Project deletion did not finish.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(!(await catalog.list()).some((project) => project.id === first.id)
    && !(await indexedDB.databases()).some((database) => database.name === storagePath), 'Delete removes the project, cookies and source/media/database storage');
  rejected = false;
  try { await catalog.saveCookies(first.id, []); } catch { rejected = true; }
  check(rejected, 'Cookie saves cannot recreate a deleted project');
  check((await catalog.remember(second.id)).name === second.name, 'Deleting one project preserves other projects');
  const replacement = await catalog.create(name);
  check(replacement.id === name && !replacement.cookies, 'A deleted name can be reused without inheriting its login');

  const blockedProject = await catalog.create(`blocked_${suffix}`);
  const blockedPath = `/saved-projects/educational-demoproject-v1/${blockedProject.id}`;
  const openDatabase = await new Promise((resolve, reject) => {
    const request = indexedDB.open(blockedPath);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  let notifyBlocked;
  const blocked = new Promise((resolve) => { notifyBlocked = resolve; });
  const deleting = catalog.delete(blockedProject.id, notifyBlocked);
  await blocked;
  try {
    const lockAvailable = await navigator.locks.request(blockedPath, { ifAvailable: true }, (lock) => Boolean(lock));
    check(!lockAvailable && (await catalog.remember(blockedProject.id)).name === blockedProject.name, 'Blocked deletion keeps the project lock until completion');
  } finally { openDatabase.close(); await deleting; }
  check(!(await catalog.list()).some((project) => project.id === blockedProject.id), 'Blocked deletion finishes after the database connection closes');
  catalog.db.close();
  reopened.db.close();
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  lines.push(failures ? `${failures} check(s) failed.` : 'All project launcher checks passed.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
