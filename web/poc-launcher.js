import { PythonRuntime } from '/runtime.js';
import { RuntimeCookies } from '/cookies.js';

const status = document.querySelector('#status');
const diagnostics = document.querySelector('#diagnostics');
const frame = document.querySelector('#application');
const refresh = document.querySelector('#refresh');
const direct = document.querySelector('#direct');
const address = document.querySelector('#address');
const addressError = document.querySelector('#address-error');
const go = document.querySelector('#go');
const restart = document.querySelector('#restart');
const reset = document.querySelector('#reset');
let savedProject = false;
const incoming = new URL(location.href);
const applicationPath = incoming.pathname.match(/^\/app\/[^/]+(\/.*)?$/);
const applicationId = incoming.pathname.split('/')[2] || '';
let requestedExample = incoming.searchParams.get('example');
if (applicationPath) {
  requestedExample = 'http';
  if (applicationId.startsWith('django-')) requestedExample = 'django';
  else if (applicationId.startsWith('education-')) requestedExample = 'education';
  else if (applicationId.startsWith('wagtail-')) requestedExample = 'wagtail';
  else if (applicationId.startsWith('wsgi-')) requestedExample = 'wsgi';
}
const example = ['education', 'wagtail', 'django', 'wsgi'].includes(requestedExample) ? requestedExample : 'http';
const project = incoming.searchParams.get('project') || 'tutorial';
let path = applicationPath ? (applicationPath[1] || '/') + incoming.search + incoming.hash : incoming.searchParams.get('path') || '/';
if (!path.startsWith('/') || path.startsWith('//')) path = '/';
const runtimeId = `${example === 'http' ? '' : `${example}-`}${crypto.randomUUID()}`;
const prefix = `/app/${runtimeId}`;
address.value = path;
const cookies = new RuntimeCookies(prefix);
const ownerURL = new URL('/poc.html', location.origin);
ownerURL.searchParams.set('runtime', runtimeId);
ownerURL.searchParams.set('path', path);
if (example !== 'http') ownerURL.searchParams.set('example', example);
if (['education', 'wagtail'].includes(example)) ownerURL.searchParams.set('project', project);
history.replaceState(null, '', ownerURL);
const runtime = new PythonRuntime();
const restartURL = new URL('/poc.html', location.origin);
if (example !== 'http') restartURL.searchParams.set('example', example);
if (['education', 'wagtail'].includes(example)) restartURL.searchParams.set('project', project);

restart.addEventListener('click', async () => {
  restart.disabled = true;
  try {
    if (savedProject) await runtime.request('save-project');
    runtime.close();
    cookies.clear();
    location.assign(restartURL);
  } catch (error) {
    status.textContent = error.message;
    restart.disabled = false;
  }
});
reset.addEventListener('click', async () => {
  if (!confirm('Delete this project’s saved pages and uploads and start over?')) return;
  reset.disabled = true;
  restart.disabled = true;
  try {
    await runtime.request('reset-project', {}, 30000);
    runtime.close();
    cookies.clear();
    location.assign(restartURL);
  } catch (error) {
    status.textContent = error.message;
    reset.disabled = false;
    restart.disabled = false;
  }
});
window.addEventListener('pagehide', () => {
  runtime.close();
  cookies.clear();
});
window.addEventListener('pageshow', (event) => {
  // A history-restored launcher must not reuse a disposed worker or old iframe.
  if (event.persisted) location.replace(restartURL);
});

// Listen before registering the SW; each request carries a one-use reply port.
navigator.serviceWorker?.addEventListener('message', async ({ data, ports }) => {
  if (data?.type === 'identify-runtime' && ports[0]) {
    ports[0].postMessage({ runtimeId: runtime.closed ? null : runtimeId });
    ports[0].close();
    return;
  }
  if (data?.type !== 'http' || data.runtimeId !== runtimeId || !ports[0]) return;
  try {
    if (example === 'http' && !['GET', 'HEAD'].includes(data.request.method)) {
      ports[0].postMessage({ response: {
        status: 405, headers: [['allow', 'GET, HEAD']], body: 'Phase 2 supports GET and HEAD only.',
      } });
      return;
    }
    data.request.headers = data.request.headers.filter(([name]) => name.toLowerCase() !== 'cookie');
    const cookie = cookies.header(data.request.url);
    if (cookie) data.request.headers.push(['Cookie', cookie]);
    const response = await runtime.request('http', { request: data.request });
    cookies.remember(response.headers, data.request.url);
    response.headers = response.headers.filter(([name]) => name.toLowerCase() !== 'set-cookie');
    ports[0].postMessage({ response });
  } catch (error) {
    status.textContent = `Application error: ${error.message}`;
    ports[0].postMessage({ error: error.message });
  } finally {
    ports[0].close();
  }
});

refresh.addEventListener('click', () => frame.contentWindow.location.reload());
address.addEventListener('input', () => {
  address.setCustomValidity('');
  address.removeAttribute('aria-invalid');
  addressError.textContent = '';
});
document.querySelector('#address-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (address.disabled) return;
  const entered = address.value.trim();
  const destination = new URL(`${prefix}/${entered.replace(/^\//, '')}`, location.origin);
  if (/^[a-z][a-z\d+.-]*:/i.test(entered) || entered.startsWith('//')
      || destination.origin !== location.origin || !destination.pathname.startsWith(`${prefix}/`)) {
    const message = 'Enter a path within this demo, such as /admin/.';
    address.setCustomValidity(message);
    address.setAttribute('aria-invalid', 'true');
    addressError.textContent = message;
    address.reportValidity();
    return;
  }
  frame.src = destination.href;
});

function syncAddress() {
  let current;
  try {
    current = new URL(frame.contentWindow.location.href);
  } catch {
    return; // An external link may have left the same-origin application.
  }
  if (!current.pathname.startsWith(`${prefix}/`)) return;
  path = current.pathname.slice(prefix.length) + current.search + current.hash;
  address.value = path;
  address.setCustomValidity('');
  address.removeAttribute('aria-invalid');
  addressError.textContent = '';
  ownerURL.searchParams.set('path', path);
  history.replaceState(null, '', ownerURL);
  direct.href = savedProject ? ownerURL.href : current.href;
  direct.target = '_blank';
  direct.rel = 'noopener';
  direct.hidden = false;
}

frame.addEventListener('load', () => {
  syncAddress();
  try {
    frame.contentWindow.addEventListener('hashchange', syncAddress);
    frame.contentWindow.addEventListener('popstate', syncAddress);
    frame.contentDocument.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a[href]');
      if (!link || link.hasAttribute('download')) return;
      const target = (link.target || frame.contentDocument.querySelector('base[target]')?.target || '').toLowerCase();
      if (!['_blank', '_top', '_parent'].includes(target)) return;
      const destination = new URL(link.href);
      if (destination.origin === location.origin && destination.pathname.startsWith(`${prefix}/`)) {
        // Keep native navigation and application handlers, including unsaved-edit guards.
        link.target = '_self';
      }
    }, true);
  } catch {
    // External pages cannot be observed, but the path bar can return to the demo.
  }
});

try {
  if (!isSecureContext || !('serviceWorker' in navigator)) {
    throw new Error('Service workers require localhost or HTTPS and a supported browser.');
  }
  const info = await runtime.request('init', {}, 90000);
  const probes = await runtime.request('http-init');
  let applicationInfo = {};
  if (example !== 'http') {
    status.textContent = example === 'education' ? 'Installing Wagtail and preparing demoproject…'
      : example === 'wagtail' ? 'Installing Wagtail and preparing the demosite…'
      : example === 'django' ? 'Installing Django and preparing SQLite…' : 'Loading the WSGI example…';
    applicationInfo = await runtime.request('application-init', {
      manifestURL: `/examples/${example}/manifest.json`, prefix, origin: location.origin, project,
    }, 300000);
  }
  savedProject = !!applicationInfo.storage;
  if (savedProject) {
    restart.textContent = 'Restart preview';
    reset.hidden = false;
    document.querySelector('#state-description').textContent = 'Pages and uploads are saved in this browser. Restart preview keeps them; Reset project deletes them. Sign in again after restarting.';
  }
  const titles = { education: 'Learn Wagtail in your browser', wagtail: 'Wagtail in your browser', django: 'Django in your browser', wsgi: 'Python through WSGI', http: 'Browser requests, Python responses' };
  document.querySelector('h1').textContent = titles[example];
  const phases = { wagtail: 5, django: 4, wsgi: 3, http: 2 };
  document.title = example === 'education' ? 'Wagtail Playground · Tutorial starter' : `Wagtail Playground · Phase ${phases[example]}`;
  diagnostics.textContent = JSON.stringify({ ...info, sockets: probes, ...applicationInfo }, null, 2);
  status.textContent = 'Python ready. Activating request interception…';
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const serviceWorker = registration.installing || registration.waiting || registration.active;
  if (serviceWorker && serviceWorker.state !== 'activated') {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        serviceWorker.removeEventListener('statechange', changed);
        reject(new Error('Service worker activation timed out. Reload to retry.'));
      }, 15000);
      function changed() {
        if (!['activated', 'redundant'].includes(serviceWorker.state)) return;
        clearTimeout(timer);
        serviceWorker.removeEventListener('statechange', changed);
        if (serviceWorker.state === 'activated') resolve();
        else reject(new Error('Service worker installation failed. Reload to retry.'));
      }
      serviceWorker.addEventListener('statechange', changed);
      changed();
    });
  }
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Service worker did not take control. Reload to retry.')), 10000);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      // Hard reload can bypass an already active SW without activating it again.
      registration.active.postMessage({ type: 'claim-clients' });
    });
  }
  frame.src = prefix + path;
  frame.hidden = false;
  refresh.disabled = false;
  address.disabled = false;
  go.disabled = false;
  status.textContent = `Ready · Pyodide ${info.pyodide} · Python ${info.python.split(' ')[0]}${applicationInfo.django ? ` · Django ${applicationInfo.django}` : ''}${applicationInfo.wagtail ? ` · Wagtail ${applicationInfo.wagtail}` : ''}`;
} catch (error) {
  runtime.close();
  status.textContent = `Could not start playground: ${error.message}`;
  diagnostics.textContent += '\nReload to retry. The Pyodide CDN must be reachable.';
}
