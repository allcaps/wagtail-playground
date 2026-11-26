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
    const appText = launcher?.querySelector('#application')?.contentDocument?.body.innerText;
    if (appText?.startsWith('Python request failed:')) throw new Error(appText);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${description}`);
}

try {
  playground.src = '/?example=wagtail';
  const app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.contentDocument?.body.textContent.includes('Welcome to your new Wagtail site') && frame;
  }, 'Wagtail frontend');
  const prefix = new URL(app.src).pathname.replace(/\/$/, '');
  const request = (...args) => playground.contentWindow.fetch(...args);
  const baselineTitle = app.contentDocument.title;
  check(baselineTitle.includes('Home'), 'Existing demosite frontend and templates');
  lines.push(playground.contentDocument.querySelector('#diagnostics').textContent);

  app.contentDocument.querySelector('a.option-three').click();
  await waitFor(() => app.contentDocument?.querySelector('#id_username'), 'Wagtail login');
  const login = app.contentDocument.querySelector('form');
  login.querySelector('[name=username]').value = 'admin';
  login.querySelector('[name=password]').value = 'changeme';
  login.requestSubmit();
  await waitFor(() => app.contentDocument?.title === 'Dashboard - Wagtail', 'Wagtail dashboard');
  check(true, 'Wagtail login and session redirect');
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

  playground.contentDocument.querySelector('#restart').click();
  const restarted = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.getAttribute('src') && !frame.getAttribute('src').startsWith(prefix)
      && frame.contentDocument?.body.textContent.includes('Welcome to your new Wagtail site') && frame;
  }, 'fresh Wagtail baseline');
  check(restarted.contentDocument.title === baselineTitle, 'Restart discards published edits and restores the baseline');
  const newPrefix = new URL(restarted.src).pathname.replace(/\/$/, '');
  const oldMedia = new URL(thumbnailURL).pathname.slice(prefix.length);
  const oldDocument = new URL(documentURL).pathname.slice(prefix.length);
  check((await request(newPrefix + oldMedia)).status === 404, 'Restart removes uploaded images and renditions');
  check((await request(newPrefix + oldDocument)).status === 404, 'Restart removes uploaded documents');
  restarted.src = `${newPrefix}/admin/`;
  await waitFor(() => restarted.contentDocument?.querySelector('#id_username'), 'login required after restart');
  check(true, 'Restart clears the Wagtail login session');
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  lines.push(failures ? `${failures} check(s) failed.` : 'All Wagtail checks passed.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
