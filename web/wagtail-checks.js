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

async function waitFor(read, description, timeout = 300000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    const launcher = playground.contentDocument;
    const status = launcher?.querySelector('#status')?.textContent;
    if (status?.startsWith('Could not start')) throw new Error(status);
    const appText = launcher?.querySelector('#application')?.contentDocument?.body?.innerText;
    if (appText?.startsWith('Python request failed:')) throw new Error(appText);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${description}`);
}

try {
  const projectName = `lesson_${crypto.randomUUID().replaceAll('-', '')}`;
  let project;
  {
    // These checks exercise the preview transport directly. The project picker
    // opens VS Code by default; editor routing is checked separately.
    const catalog = new ProjectCatalog();
    await catalog.open();
    project = (await catalog.create(projectName)).id;
    catalog.db.close();
    playground.src = `/?project=${project}`;
  }
  let app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.contentDocument?.body?.textContent.includes('Welcome to your new Wagtail site') && frame;
  }, 'Wagtail frontend');
  {
    project = new URL(playground.contentWindow.location.href).searchParams.get('project');
    check(project === projectName && playground.contentDocument.title.includes(projectName),
      'Saved project uses a stable ID and names its browser tab');
  }
  const prefix = new URL(app.src).pathname.replace(/\/$/, '');
  check(prefix === `/app/${project}`, 'Application URLs use the project name');
  const request = (...args) => playground.contentWindow.fetch(...args);
  const baselineTitle = app.contentDocument.title;
  check(baselineTitle.includes('Home'), 'Default Wagtail frontend and templates');
  const info = JSON.parse(playground.contentDocument.querySelector('#diagnostics').textContent);
  check(info.storage.directory.includes('/educational-demoproject-v1/'), 'Saved project uses the correct baseline namespace');
  lines.push(playground.contentDocument.querySelector('#diagnostics').textContent);

  app.contentDocument.querySelector('a.option-three').click();
  await waitFor(() => app.contentDocument?.querySelector('#id_username'), 'Wagtail login');
  check(new URL(app.contentWindow.location.href).searchParams.get('next') === `${prefix}/admin/`, 'Login redirects expose the named application prefix');
  const login = app.contentDocument.querySelector('form');
  login.querySelector('[name=username]').value = 'admin';
  login.querySelector('[name=password]').value = 'changeme';
  login.requestSubmit();
  await waitFor(() => app.contentDocument?.title === 'Dashboard - Wagtail', 'Wagtail dashboard');
  check(true, 'Wagtail login and session redirect');
  const csrfMirror = app.contentDocument.cookie.split('; ').find((cookie) => cookie.startsWith('csrftoken='));
  const competing = document.createElement('iframe');
  competing.title = 'Duplicate project owner under test';
  competing.src = `/?project=${project}`;
  document.body.append(competing);
  try {
    await waitFor(() => competing.contentDocument?.querySelector('#status')?.textContent.includes('already open in another tab'), 'duplicate owner rejection');
    const active = await request(`${prefix}/admin/`);
    check((await active.text()).includes('Dashboard'), 'Rejected duplicate owners do not intercept the active project');
  } finally {
    competing.remove();
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  check(Boolean(csrfMirror) && app.contentDocument.cookie.split('; ').includes(csrfMirror),
    'Closing a rejected duplicate leaves the active project’s CSRF cookie intact');
  const css = await request(`${prefix}/static/wagtailadmin/css/core.css`);
  check(css.status === 200 && css.headers.get('content-type').includes('text/css'), 'Installed Wagtail admin assets');

  const address = playground.contentDocument.querySelector('#address');
  address.value = '/admin/pages/';
  address.dispatchEvent(new playground.contentWindow.Event('input', { bubbles: true }));
  playground.contentDocument.querySelector('#address-form').requestSubmit();
  const edit = await waitFor(() => app.contentDocument?.querySelector('a[href*="/pages/"][href$="/edit/"]'), 'page explorer');
  const editURL = edit.href;
  check(app.contentDocument.title.includes('Wagtail') && !app.contentDocument.querySelector('#id_password'), 'Address bar navigation preserves the Wagtail login session');
  edit.click();
  await waitFor(() => app.contentDocument?.querySelector('#page-edit-form'), 'page editor');
  const editor = app.contentDocument.querySelector('#page-edit-form');
  editor.querySelector('[name=title]').value = 'Published from the browser';
  editor.requestSubmit(editor.querySelector('[name=action-publish]'));
  await waitFor(() => !app.contentDocument?.querySelector('#page-edit-form') && app.contentDocument?.title.includes('Wagtail'), 'page publication');
  const published = await request(`${prefix}/`);
  const publishedHTML = await published.text();
  check(published.status === 200 && new DOMParser().parseFromString(publishedHTML, 'text/html').title.includes('Published from the browser'), 'Page editing and publishing update the live frontend');

  app.src = editURL;
  await waitFor(() => app.contentDocument?.querySelector('#page-edit-form'), 'published page editor');
  await waitFor(() => app.contentDocument.readyState === 'complete', 'editor load and iframe navigation handlers');
  const live = [...app.contentDocument.querySelectorAll('a.page-status-tag')]
    .find((link) => link.textContent.trim() === 'Live' && !link.classList.contains('w-hidden'));
  live.click();
  await waitFor(() => app.contentDocument?.title.includes('Published from the browser') && address.value === '/', 'Live link inside the application iframe');
  check(new URL(playground.contentWindow.location.href).searchParams.get('runtime') === prefix.split('/')[2], 'Live link opens the frontend in the existing iframe and runtime');
  address.value = new URL(editURL).pathname.slice(prefix.length);
  address.dispatchEvent(new playground.contentWindow.Event('input', { bubbles: true }));
  playground.contentDocument.querySelector('#address-form').requestSubmit();
  await waitFor(() => app.contentDocument?.querySelector('#page-edit-form'), 'return to editor after viewing live page');
  check(app.contentDocument.querySelector('[name=title]').value === 'Published from the browser', 'Live navigation preserves the login session and published page');

  app.src = `${prefix}/admin/images/add/`;
  await waitFor(() => app.contentDocument?.querySelector('#w-editor-form input[type=file]'), 'image upload form');
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  const context = canvas.getContext('2d');
  context.fillStyle = '#00676b';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const imageTransfer = new app.contentWindow.DataTransfer();
  imageTransfer.items.add(new app.contentWindow.File([png], 'wagtail-browser-check.png', { type: 'image/png' }));
  const imageForm = app.contentDocument.querySelector('#w-editor-form');
  imageForm.querySelector('[name=file]').files = imageTransfer.files;
  imageForm.querySelector('[name=title]').value = 'Browser check image';
  imageForm.requestSubmit();
  const thumbnail = await waitFor(() => app.contentDocument?.querySelector('img[src*="/media/images/"]'), 'uploaded image rendition');
  const thumbnailURL = thumbnail.src;
  await waitFor(() => thumbnail.complete && thumbnail.naturalWidth > 0, 'thumbnail image bytes');
  check(thumbnail.naturalWidth === 165, 'Multipart image upload and stored thumbnail rendition');
  const imageLink = [...app.contentDocument.querySelectorAll('a[href]')].find((link) => /\/admin\/images\/\d+\//.test(link.href) && link.textContent.includes('Browser check image'));
  const imageId = imageLink.href.match(/\/images\/(\d+)\//)[1];
  const resized = await request(`${prefix}/admin/images/${imageId}/preview/width-40/`);
  const bitmap = await createImageBitmap(await resized.blob());
  check(resized.status === 200 && bitmap.width === 40, 'Pillow and Willow resize an uploaded image');
  bitmap.close();
  app.contentWindow.location.reload();
  await waitFor(() => app.contentDocument?.querySelector('img[src*="/media/images/"]'), 'image list refresh');
  check((await request(thumbnailURL)).status === 200, 'Uploaded media survives iframe refresh');

  app.src = `${prefix}/admin/documents/add/`;
  await waitFor(() => app.contentDocument?.querySelector('#w-editor-form input[type=file]'), 'document upload form');
  const documentTransfer = new app.contentWindow.DataTransfer();
  documentTransfer.items.add(new app.contentWindow.File(['Wagtail browser document'], 'wagtail-browser-check.txt', { type: 'text/plain' }));
  const documentForm = app.contentDocument.querySelector('#w-editor-form');
  documentForm.querySelector('[name=file]').files = documentTransfer.files;
  documentForm.querySelector('[name=title]').value = 'Browser check document';
  documentForm.requestSubmit();
  const download = await waitFor(() => app.contentDocument?.querySelector(`a[href^="${prefix}/documents/"]`), 'uploaded document');
  const documentURL = download.href;
  const documentResponse = await request(documentURL);
  check(documentResponse.status === 200 && (await documentResponse.text()) === 'Wagtail browser document', 'Multipart document upload and binary-safe download');

  let ownerDocument = playground.contentDocument;
  playground.contentDocument.querySelector('#restart').click();
  app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    const src = frame?.getAttribute('src');
    return playground.contentDocument !== ownerDocument && src
      && frame.contentDocument?.title.includes('Published from the browser') && frame;
  }, 'restart preview with saved data');
  const resumedPrefix = new URL(app.src).pathname.replace(/\/$/, '');
  check(resumedPrefix === prefix, 'Restart server retains the application URL');
  const savedMediaPath = new URL(thumbnailURL).pathname.slice(prefix.length);
  const savedDocumentPath = new URL(documentURL).pathname.slice(prefix.length);
  check(app.contentDocument.title.includes('Published from the browser'), 'Restart server preserves published pages');
  {
    const admin = await request(`${resumedPrefix}/admin/pages/3/edit/`);
    check((await admin.text()).includes('id="page-edit-form"'), 'Restart server preserves the project login');
  }
  check((await request(resumedPrefix + savedMediaPath)).status === 200, 'Restart server restores uploaded images and renditions');
  const savedDocument = await request(resumedPrefix + savedDocumentPath);
  check(savedDocument.status === 200 && (await savedDocument.text()) === 'Wagtail browser document', 'Restart server restores uploaded documents');
  ownerDocument = playground.contentDocument;
  playground.contentWindow.location.reload();
  app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    const src = frame?.getAttribute('src');
    return playground.contentDocument !== ownerDocument && src
      && frame.contentDocument?.title.includes('Published from the browser') && frame;
  }, 'browser reload with saved project');
  check(app.contentDocument.title.includes('Published from the browser'), 'Browser reload preserves published pages');
  {
    const reloadedPrefix = new URL(app.src).pathname.replace(/\/$/, '');
    const admin = await request(`${reloadedPrefix}/admin/pages/3/edit/`);
    check((await admin.text()).includes('id="page-edit-form"'), 'Browser reload restores the project login at the same application path');
  }
  {
    playground.contentDocument.querySelector('#workspace > a').click();
    const saved = await waitFor(() => [...(playground.contentDocument?.querySelectorAll('#project-list a') || [])]
      .find((link) => new URL(link.href).searchParams.get('project') === project), 'saved project list');
    check(saved.textContent === projectName, 'Project list displays the saved project name');
    playground.contentWindow.location.reload();
    const restored = await waitFor(() => [...(playground.contentDocument?.querySelectorAll('#project-list a') || [])]
      .find((link) => new URL(link.href).searchParams.get('project') === project), 'saved project list after reload');
    check(new URL(restored.href).pathname === '/vscode/', 'Saved project selection opens the VS Code route');
    playground.src = `/?project=${project}`;
  }
  app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.contentDocument?.title.includes('Published from the browser') && frame;
  }, 'reopening saved project');
  check(app.contentDocument.title.includes('Published from the browser'), 'Closing and reopening the page preserves saved project data');
  const reopenedPrefix = new URL(app.src).pathname.replace(/\/$/, '');
  {
    const admin = await request(`${reopenedPrefix}/admin/pages/3/edit/`);
    const html = await admin.text();
    check(html.includes('id="page-edit-form"'), 'Closing and reopening a project preserves its login');
    const document = new DOMParser().parseFromString(html, 'text/html');
    const token = document.querySelector('[name=csrfmiddlewaretoken]').value;
    await request(`${reopenedPrefix}/admin/logout/`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrfmiddlewaretoken: token }).toString(),
    });
    const afterLogout = await request(`${reopenedPrefix}/admin/`);
    check((await afterLogout.text()).includes('id_username'), 'Logout removes the project login');
    ownerDocument = playground.contentDocument;
    playground.contentWindow.location.reload();
    app = await waitFor(() => {
      const current = playground.contentDocument?.querySelector('#application');
      return playground.contentDocument !== ownerDocument && current?.getAttribute('src') && current;
    }, 'reopening after logout');
    const loggedOutPrefix = new URL(app.src).pathname.replace(/\/$/, '');
    const afterReload = await request(`${loggedOutPrefix}/admin/`);
    check((await afterReload.text()).includes('id_username'), 'Logout remains effective after a browser reload');
  }
  {
    // This suite owns a disposable project; use the actual list-view deletion.
    playground.contentDocument.querySelector('#workspace > a').click();
    const link = await waitFor(() => [...(playground.contentDocument?.querySelectorAll('#project-list a') || [])]
      .find((item) => new URL(item.href).searchParams.get('project') === project), 'project list before deletion');
    playground.contentWindow.confirm = () => true;
    const remove = link.closest('li').querySelector('button');
    remove.click();
    await waitFor(() => !remove.isConnected, 'project deletion');
    const catalog = new ProjectCatalog();
    await catalog.open();
    check(!(await catalog.list()).some((item) => item.id === project)
      && !(await indexedDB.databases()).some((item) => item.name === `/saved-projects/educational-demoproject-v1/${project}`),
      'Delete project removes its source, media, database and list entry');
    project = (await catalog.create(projectName)).id;
    catalog.db.close();
    ownerDocument = playground.contentDocument;
    playground.src = `/?project=${project}`;
  }
  let restarted = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return playground.contentDocument !== ownerDocument && frame?.getAttribute('src')
      && frame.contentDocument?.body?.textContent.includes('Welcome to your new Wagtail site') && frame;
  }, 'reset to fresh Wagtail baseline');
  check(restarted.contentDocument.title === baselineTitle, 'A fresh project has the original baseline');
  ownerDocument = playground.contentDocument;
  playground.contentWindow.location.reload();
  restarted = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    const src = frame?.getAttribute('src');
    return playground.contentDocument !== ownerDocument && src
      && frame.contentDocument?.body?.textContent.includes('Welcome to your new Wagtail site') && frame;
  }, 'persisted reset after browser reload');
  check(restarted.contentDocument.title === baselineTitle, 'The fresh baseline survives a browser reload');
  {
    check(playground.contentDocument.title.includes(projectName),
      'The new project keeps its chosen display name');
  }
  const newPrefix = new URL(restarted.src).pathname.replace(/\/$/, '');
  const oldMedia = new URL(thumbnailURL).pathname.slice(prefix.length);
  const oldDocument = new URL(documentURL).pathname.slice(prefix.length);
  check((await request(newPrefix + oldMedia)).status === 404, 'Previous project images and renditions are unavailable');
  check((await request(newPrefix + oldDocument)).status === 404, 'Previous project documents are unavailable');
  restarted.src = `${newPrefix}/admin/`;
  await waitFor(() => restarted.contentDocument?.querySelector('#id_username'), 'login required after restart');
  check(true, 'A new project does not inherit another project’s login');
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  lines.push(failures ? `${failures} check(s) failed.` : 'All Wagtail checks passed.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
