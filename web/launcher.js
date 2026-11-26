import { PythonRuntime } from '/runtime.js';
import { RuntimeCookies } from '/cookies.js';

const status = document.querySelector('#status');
const diagnostics = document.querySelector('#diagnostics');
const frame = document.querySelector('#application');
const refresh = document.querySelector('#refresh');
const direct = document.querySelector('#direct');
const incoming = new URL(location.href);
const applicationPath = incoming.pathname.match(/^\/app\/[^/]+(\/.*)?$/);
const applicationId = incoming.pathname.split('/')[2] || '';
let requestedExample = incoming.searchParams.get('example');
if (applicationPath) {
  requestedExample = 'http';
  if (applicationId.startsWith('django-')) requestedExample = 'django';
  else if (applicationId.startsWith('wagtail-')) requestedExample = 'wagtail';
  else if (applicationId.startsWith('wsgi-')) requestedExample = 'wsgi';
}
const example = ['wagtail', 'django', 'wsgi'].includes(requestedExample) ? requestedExample : 'http';
let path = applicationPath ? (applicationPath[1] || '/') + incoming.search : incoming.searchParams.get('path') || '/';
if (!path.startsWith('/') || path.startsWith('//')) path = '/';
const runtimeId = `${example === 'http' ? '' : `${example}-`}${crypto.randomUUID()}`;
const prefix = `/app/${runtimeId}`;
const cookies = new RuntimeCookies(prefix);
const ownerURL = new URL('/', location.origin);
ownerURL.searchParams.set('runtime', runtimeId);
ownerURL.searchParams.set('path', path);
if (example !== 'http') ownerURL.searchParams.set('example', example);
history.replaceState(null, '', ownerURL);
const runtime = new PythonRuntime();
const restartURL = new URL('/', location.origin);
if (example !== 'http') restartURL.searchParams.set('example', example);

document.querySelector('#restart').addEventListener('click', () => {
  runtime.close();
  cookies.clear();
  location.assign(restartURL);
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
frame.addEventListener('load', () => {
  const current = new URL(frame.contentWindow.location.href);
  if (!current.pathname.startsWith(`${prefix}/`)) return;
  path = current.pathname.slice(prefix.length) + current.search;
  ownerURL.searchParams.set('path', path);
  history.replaceState(null, '', ownerURL);
  direct.href = current.href;
  direct.target = '_blank';
  direct.rel = 'noopener';
  direct.hidden = false;
});

try {
  if (!isSecureContext || !('serviceWorker' in navigator)) {
    throw new Error('Service workers require localhost or HTTPS and a supported browser.');
  }
  const info = await runtime.request('init', {}, 90000);
  const probes = await runtime.request('http-init');
  let applicationInfo = {};
  if (example !== 'http') {
    status.textContent = example === 'wagtail' ? 'Installing Wagtail and preparing the demosite…'
      : example === 'django' ? 'Installing Django and preparing SQLite…' : 'Loading the WSGI example…';
    applicationInfo = await runtime.request('application-init', {
      manifestURL: `/examples/${example}/manifest.json`, prefix, origin: location.origin,
    }, 300000);
  }
  const titles = { wagtail: 'Wagtail in your browser', django: 'Django in your browser', wsgi: 'Python through WSGI', http: 'Browser requests, Python responses' };
  document.querySelector('h1').textContent = titles[example];
  const phases = { wagtail: 5, django: 4, wsgi: 3, http: 2 };
  document.title = `Wagtail Playground · Phase ${phases[example]}`;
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
  status.textContent = `Ready · Pyodide ${info.pyodide} · Python ${info.python.split(' ')[0]}${applicationInfo.django ? ` · Django ${applicationInfo.django}` : ''}${applicationInfo.wagtail ? ` · Wagtail ${applicationInfo.wagtail}` : ''}`;
} catch (error) {
  runtime.close();
  status.textContent = `Could not start playground: ${error.message}`;
  diagnostics.textContent += '\nReload to retry. The Pyodide CDN must be reachable.';
}
