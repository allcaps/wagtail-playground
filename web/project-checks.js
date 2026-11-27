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
  for (const name of ['', '   ', 'a'.repeat(81)]) {
    let rejected = false;
    try { await catalog.create(name); } catch { rejected = true; }
    check(rejected, 'Empty, whitespace-only or overlong names are rejected');
  }
  let rejected = false;
  try { await catalog.remember('../other'); } catch { rejected = true; }
  check(rejected, 'Invalid project IDs are rejected');
  rejected = false;
  try { await catalog.delete('../other'); } catch { rejected = true; }
  check(rejected, 'Deletion rejects invalid project IDs');

  const name = `Lesson ✨ <img src=x onerror=alert(1)> ${crypto.randomUUID()}`;
  const first = await catalog.create(` ${name} `);
  const second = await catalog.create(name);
  check(first.name === name && first.id !== second.id, 'Display names are trimmed and duplicate names have separate IDs');
  await Promise.all([catalog.remember(first.id), catalog.remember(first.id)]);
  await catalog.markOpened(first.id);
  const reopened = new ProjectCatalog();
  await reopened.open();
  const saved = (await reopened.list()).find((project) => project.id === first.id);
  check(saved.name === name && saved.lastOpened, 'Names and last-opened times survive a new catalog connection');
  check((await reopened.list())[0].id === first.id, 'Recently opened projects appear first');
  await catalog.saveCookies(first.id, [{ name: 'sessionid', value: 'test-session', path: '/', host: location.hostname,
    httpOnly: true, secure: false, expires: Infinity }]);
  const withCookies = (await reopened.list()).find((project) => project.id === first.id);
  check(withCookies.cookies[0].value === 'test-session' && withCookies.cookies[0].expires === Infinity
    && withCookies.name === name && withCookies.lastOpened === saved.lastOpened,
    'Project login cookies persist without changing its name or last-opened date');
  check(!(await reopened.list()).find((project) => project.id === second.id).cookies,
    'A different project has its own cookie storage');
  rejected = false;
  try {
    await catalog.transaction('readwrite', (store) => store.add(first));
  } catch { rejected = true; }
  check(rejected && (await catalog.list()).some((project) => project.id === first.id), 'Failed catalog writes report errors and retain existing metadata');

  const legacy = `legacy-${crypto.randomUUID()}`;
  const oldDemo = `old-demo-${crypto.randomUUID()}`;
  const databases = [
    `/saved-projects/educational-demoproject-v1/${legacy}`,
    `/saved-projects/educational-wagtail-v1/${oldDemo}`,
  ];
  for (const database of databases) {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(database, 21);
      request.onupgradeneeded = () => request.result.createObjectStore('FILE_DATA');
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
  }
  await catalog.discoverSavedProjects();
  const imported = await catalog.list();
  check(imported.some((project) => project.id === legacy && project.name === legacy), 'Existing educational IDBFS projects are discovered');
  check(!imported.some((project) => project.id === oldDemo), 'Proof-of-concept databases are not listed as educational projects');
  for (const database of databases) indexedDB.deleteDatabase(database);

  playground.src = '/';
  const deadline = Date.now() + 15000;
  while (!playground.contentDocument?.querySelector('#create') || playground.contentDocument.querySelector('#create').disabled) {
    if (Date.now() > deadline) throw new Error('Project chooser did not become ready.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const chooser = playground.contentDocument;
  const link = [...chooser.querySelectorAll('#project-list a')].find((item) => new URL(item.href).searchParams.get('project') === first.id);
  check(link?.textContent === name && !chooser.querySelector('#project-list img'), 'Project names render as text without executing HTML');
  check(new URL(link.href).pathname === '/vscode/', 'Project list opens the VS Code workspace route');
  check(!playground.contentWindow.performance.getEntriesByType('resource').some((item) => /pyodide|python-worker/.test(item.name)), 'Opening the project chooser does not start Python');
  chooser.querySelector('#project-name').value = '   ';
  chooser.querySelector('#create-project').requestSubmit();
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(chooser.querySelector('#projects-error').textContent.includes('Enter a project name') && !chooser.querySelector('#create').disabled,
    'Invalid creation shows an error and allows retry');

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
    check(rejected && (await catalog.list()).some((project) => project.id === first.id), 'Open projects cannot be deleted and keep their metadata');
  } finally { release(); await holding; }

  const remove = link.closest('li').querySelector('button');
  playground.contentWindow.confirm = () => false;
  remove.click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(remove.isConnected && (await indexedDB.databases()).some((database) => database.name === storagePath), 'Cancelling deletion retains the project and all saved files');
  playground.contentWindow.confirm = () => true;
  remove.click();
  const deletionDeadline = Date.now() + 15000;
  while (remove.isConnected) {
    if (Date.now() > deletionDeadline) throw new Error('Project deletion did not finish.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  check(!(await catalog.list()).some((project) => project.id === first.id)
    && !(await indexedDB.databases()).some((database) => database.name === storagePath), 'Delete project removes its metadata and source/media/database storage');
  rejected = false;
  try { await catalog.saveCookies(first.id, []); } catch { rejected = true; }
  check(rejected, 'A deleted project cannot be recreated by a cookie save');
  await catalog.discoverSavedProjects();
  check(!(await catalog.list()).some((project) => project.id === first.id), 'Deleted projects are not rediscovered from storage');
  check((await catalog.list()).some((project) => project.id === second.id), 'Deleting one project preserves another project with the same name');

  const blockedProject = await catalog.create('Blocked database deletion');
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
    check(!lockAvailable && (await catalog.list()).some((project) => project.id === blockedProject.id),
      'Blocked database deletion retains the lock and project entry until completion');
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
