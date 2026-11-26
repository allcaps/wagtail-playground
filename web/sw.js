self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('message', (event) => {
  if (event.data?.type === 'claim-clients') event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const match = url.pathname.match(/^\/app\/([^/]+)(\/.*)?$/);
  if (!match) return; // Launcher, examples, CSS and CDN downloads use the network.

  // A top-level application URL needs an owner page, even with an installed SW.
  // The static host must also serve index.html here for an unregistered first visit.
  if (event.request.mode === 'navigate' && event.request.destination === 'document') {
    event.respondWith(fetch('/index.html', { cache: 'no-store' }));
    return;
  }
  event.respondWith(forwardRequest(event.request, match[1], (match[2] || '/') + url.search));
});

async function forwardRequest(request, runtimeId, path) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // Client.url can retain the document's original URL after replaceState().
  // Ask live pages for identity instead; this also survives SW eviction.
  let owner;
  try {
    owner = await Promise.any(windows.map((client) => new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => {
        channel.port1.close();
        reject(new Error('No matching runtime'));
      }, 1000);
      channel.port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        channel.port1.close();
        if (data.runtimeId === runtimeId) resolve(client);
        else reject(new Error('Different runtime'));
      };
      client.postMessage({ type: 'identify-runtime' }, [channel.port2]);
    })));
  } catch {
    owner = undefined;
  }
  const requestBody = ['GET', 'HEAD'].includes(request.method) ? [] : Array.from(new Uint8Array(await request.arrayBuffer()));
  if (!owner) {
    return new Response('The Python runtime has closed. Open the playground launcher again.', {
      status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'cross-origin-embedder-policy': 'require-corp' },
    });
  }
  const channel = new MessageChannel();
  let timer;
  try {
    const reply = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Python request timed out. Reload the launcher.')), 25000);
      channel.port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        resolve(data);
      };
      owner.postMessage({
        type: 'http', runtimeId,
        request: {
          method: request.method, path, prefix: `/app/${runtimeId}`, url: request.url,
          headers: Array.from(request.headers.entries()), body: requestBody,
        },
      }, [channel.port2]);
    });
    if (reply.error) throw new Error(reply.error);
    const { status, headers, body } = reply.response;
    const responseHeaders = new Headers(headers);
    // Embedded documents must preserve an isolated editor's embedder policy,
    // including when the static development server enables it for the launcher.
    if (request.mode === 'navigate') responseHeaders.set('Cross-Origin-Embedder-Policy', 'require-corp');
    const responseBody = request.method === 'HEAD' || [204, 205, 304].includes(status)
      ? null : Array.isArray(body) ? new Uint8Array(body) : body;
    return new Response(responseBody, { status, headers: responseHeaders });
  } catch (error) {
    return new Response(`Python request failed:\n${error.message}`, {
      status: 500, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'cross-origin-embedder-policy': 'require-corp' },
    });
  } finally {
    clearTimeout(timer);
    channel.port1.close();
  }
}
