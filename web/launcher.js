import { ProjectRuntime } from '/project-runtime.js';
import { RuntimeCookies } from '/cookies.js';
import { connectEditorBridge } from '/editor-bridge.js';

export async function launchProject(selectedProject, catalog, editor = null) {
  let editorAncestors;
  if (editor) {
    document.querySelector('#workspace > a').hidden = true;
    document.querySelector('#signin-help').hidden = true;
    editorAncestors = Array.from(location.ancestorOrigins || []);
    if (editorAncestors[0] !== editor.origin || !editorAncestors.every((origin) => {
      try { return new URL(origin).origin === origin && /^https?:/.test(origin); } catch { return false; }
    })) throw new Error('The editor preview requires a matching parent origin and Chromium ancestor information.');
  }
  const status = document.querySelector('#status');
  const diagnostics = document.querySelector('#diagnostics');
  const frame = document.querySelector('#application');
  const refresh = document.querySelector('#refresh');
  const direct = document.querySelector('#direct');
  const address = document.querySelector('#address');
  const addressError = document.querySelector('#address-error');
  const go = document.querySelector('#go');
  const restart = document.querySelector('#restart');
  const openEditor = document.querySelector('#open-editor');
  const incoming = new URL(location.href);
  const project = selectedProject.id;
  let path = incoming.searchParams.get('path') || '/';
  if (!path.startsWith('/') || path.startsWith('//')) path = '/';
  const runtimeId = project;
  const prefix = `/app/${runtimeId}`;
  address.value = path;
  const cookies = new RuntimeCookies(prefix);
  const ownerURL = new URL('/', location.origin);
  ownerURL.searchParams.set('runtime', runtimeId);
  ownerURL.searchParams.set('path', path);
  ownerURL.searchParams.set('project', project);
  history.replaceState(null, '', ownerURL);
  const runtime = new ProjectRuntime((applicationInfo) => {
    // Commands replace Python, while the owner URL and editor connection stay.
    diagnostics.textContent = JSON.stringify(applicationInfo, null, 2);
    if (applicationInfo.startupError) {
      frame.hidden = true;
      status.textContent = 'Wagtail could not start. Fix the source files and restart the server. See Runtime details for the error.';
    } else {
      status.textContent = '';
      frame.src = prefix + path;
      frame.hidden = false;
      refresh.disabled = false;
      address.disabled = false;
      go.disabled = false;
    }
  });
  const restartURL = new URL('/', location.origin);
  restartURL.searchParams.set('project', project);
  if (editor) {
    for (const url of [ownerURL, restartURL]) {
      url.searchParams.set('editorOrigin', editor.origin);
      url.searchParams.set('editorSession', editor.session);
    }
    history.replaceState(null, '', ownerURL);
  }

  restart.addEventListener('click', async () => {
    restart.disabled = true;
    try {
      await runtime.request('save-project');
      runtime.close();
      cookies.clear();
      location.assign(restartURL);
    } catch (error) {
      status.textContent = error.message;
      restart.disabled = false;
    }
  });
  openEditor.addEventListener('click', async (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      await runtime.request('save-project');
      runtime.close();
      cookies.clear();
      location.assign(openEditor.href);
    } catch (error) {
      status.textContent = error.message;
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
      ports[0].postMessage({ runtimeId: runtime.available ? runtimeId : null });
      ports[0].close();
      return;
    }
    if (data?.type !== 'http' || data.runtimeId !== runtimeId || !ports[0]) return;
    if (!runtime.available) {
      ports[0].postMessage({ error: 'This project is not ready to serve requests.' });
      ports[0].close();
      return;
    }
    try {
      data.request.headers = data.request.headers.filter(([name]) => name.toLowerCase() !== 'cookie');
      const cookie = cookies.header(data.request.url);
      if (cookie) data.request.headers.push(['Cookie', cookie]);
      const response = await runtime.request('http', { request: data.request });
      if (editor) {
        // Django's SAMEORIGIN header checks every ancestor, including VS Code.
        // Replace it with the actual trusted embedding chain for this connection.
        response.headers = response.headers.filter(([name]) => name.toLowerCase() !== 'x-frame-options');
        response.headers.push(['Content-Security-Policy', `frame-ancestors 'self' ${editorAncestors.join(' ')}`]);
      }
      if (response.headers.some(([name]) => name.toLowerCase() === 'set-cookie')) {
        cookies.remember(response.headers, data.request.url);
        await catalog.saveCookies(project, cookies.snapshot());
      }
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
      const message = 'Enter a path within this project, such as /admin/.';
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
    if (editor) {
      // The embedded workspace may use a different storage partition.
      direct.hidden = true;
      return;
    }
    direct.href = ownerURL.href;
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
    status.textContent = 'Preparing your Wagtail project…';
    const applicationInfo = await runtime.request('application-init', {
      manifestURL: '/education/manifest.json', prefix, origin: location.origin, project,
      projectName: selectedProject.projectName || 'demoproject',
    }, 300000);
    // A rejected duplicate owner must not install or remove the active owner's
    // cookie mirrors now that both owners would use the same URL prefix.
    if (!applicationInfo.startupError) cookies.restore(selectedProject.cookies || [], location.origin);
    await catalog.markOpened(project);
    restart.disabled = false;
    document.title = `${selectedProject.name} · Wagtail Playground`;
    diagnostics.textContent = JSON.stringify({ ...info, ...applicationInfo }, null, 2);
    if (applicationInfo.startupError) {
      status.textContent = 'Wagtail could not start. Fix the source files in VS Code, then restart the server. See Runtime details for the error.';
      connectEditorBridge(runtime, project, editor, runtimeId);
      return;
    }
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
    status.textContent = '';
    connectEditorBridge(runtime, project, editor, runtimeId);
    if (!editor) {
      try {
        const response = await fetch('/vscode/build-info.json');
        if (response.ok && (await response.json()).origin === location.origin) {
          const url = new URL('/vscode/', location.origin);
          url.searchParams.set('project', project);
          openEditor.href = url;
          openEditor.hidden = false;
        }
      } catch {
        // The optional editor build does not affect the saved project preview.
      }
    }
  } catch (error) {
    runtime.close();
    status.textContent = `Could not start playground: ${error.message}`;
    diagnostics.textContent += '\nReload to retry.';
    restart.disabled = true;
  }
}
