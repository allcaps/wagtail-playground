import { PythonRuntime } from '/runtime.js';

const status = document.querySelector('#status');
const diagnostics = document.querySelector('#diagnostics');
const frame = document.querySelector('#application');
const refresh = document.querySelector('#refresh');
const direct = document.querySelector('#direct');
const incoming = new URL(location.href);
const applicationPath = incoming.pathname.match(/^\/app\/[^/]+(\/.*)?$/);
let path = applicationPath ? (applicationPath[1] || '/') + incoming.search : incoming.searchParams.get('path') || '/';
if (!path.startsWith('/') || path.startsWith('//')) path = '/';
const runtimeId = crypto.randomUUID();
const prefix = `/app/${runtimeId}`;
const ownerURL = new URL('/', location.origin);
ownerURL.searchParams.set('runtime', runtimeId);
ownerURL.searchParams.set('path', path);
history.replaceState(null, '', ownerURL);
const runtime = new PythonRuntime();

// Listen before registering the SW; each request carries a one-use reply port.
navigator.serviceWorker?.addEventListener('message', async ({ data, ports }) => {
  if (data?.type === 'identify-runtime' && ports[0]) {
    ports[0].postMessage({ runtimeId });
    ports[0].close();
    return;
  }
  if (data?.type !== 'http' || data.runtimeId !== runtimeId || !ports[0]) return;
  try {
    const response = await runtime.request('http', { request: data.request });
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
  diagnostics.textContent = JSON.stringify({ ...info, sockets: probes }, null, 2);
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
    });
  }
  frame.src = prefix + path;
  frame.hidden = false;
  refresh.disabled = false;
  status.textContent = `Ready · Pyodide ${info.pyodide} · Python ${info.python.split(' ')[0]}`;
} catch (error) {
  runtime.close();
  status.textContent = `Could not start playground: ${error.message}`;
  diagnostics.textContent += '\nReload to retry. The Pyodide CDN must be reachable.';
}
