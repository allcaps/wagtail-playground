const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function serviceWorker(windows = []) {
  const handlers = {};
  const context = vm.createContext({
    URL, Response, Headers, MessageChannel, Uint8Array, setTimeout, clearTimeout,
    fetch: async (url) => new Response(`Static file: ${url}`),
    self: {
      location: { origin: 'https://playground.example' },
      addEventListener: (name, handler) => { handlers[name] = handler; },
      clients: { matchAll: async () => windows, claim: async () => {} },
      skipWaiting: async () => {},
    },
  });
  vm.runInContext(readFileSync('web/sw.js', 'utf8'), context);
  return (path, options = {}) => {
    let response;
    handlers.fetch({
      request: {
        url: `https://playground.example${path}`, method: 'GET', headers: new Headers(),
        arrayBuffer: async () => new ArrayBuffer(0), ...options,
      },
      respondWith: (value) => { response = value; },
    });
    return response;
  };
}

test('launcher assets and foreign origins are never intercepted', () => {
  const dispatch = serviceWorker();
  for (const path of ['/', '/index.html', '/python-worker.js', '/education/manifest.json', '/style.css', '/vscode/']) {
    assert.equal(dispatch(path), undefined);
  }
  assert.equal(dispatch('/app/id/', { url: 'https://cdn.example/app/id/' }), undefined);
});

test('active workers can reclaim clients after a hard reload', async () => {
  const handlers = {};
  let claims = 0;
  vm.runInNewContext(readFileSync('web/sw.js', 'utf8'), {
    self: {
      addEventListener: (name, handler) => { handlers[name] = handler; },
      clients: { claim: async () => { claims++; } },
    },
  });
  let completion;
  handlers.message({
    data: { type: 'claim-clients' },
    waitUntil: (promise) => { completion = promise; },
  });
  await completion;
  assert.equal(claims, 1);
  handlers.message({ data: { type: 'unrelated' } });
  assert.equal(claims, 1);
});

test('direct top-level navigation gets the chooser when the project has no active owner', async () => {
  const response = await serviceWorker()('/app/id/nested/', { mode: 'navigate', destination: 'document' });
  assert.equal(await response.text(), 'Static file: /index.html');
});

test('missing owner gives 503', async () => {
  const dispatch = serviceWorker();
  const missing = await dispatch('/app/missing/');
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.equal((await dispatch('/app/missing/', { method: 'POST' })).status, 503);
  assert.equal((await dispatch('/app/missing/', { method: 'POST', mode: 'navigate', destination: 'document' })).status, 503);
});

test('requests route to the matching owner; query, status and headers survive', async () => {
  const requests = [];
  const owner = {
    // Client.url may retain the original entry URL after history.replaceState().
    url: 'https://playground.example/app/old-entry/nested/',
    postMessage(message, ports) {
      if (message.type === 'identify-runtime') {
        ports[0].postMessage({ runtimeId: 'correct' });
        ports[0].close();
        return;
      }
      requests.push(message);
      const echo = message.request.path === '/echo/';
      ports[0].postMessage({ response: {
        status: echo ? 200 : 404, headers: [['x-python', 'yes']],
        body: echo ? message.request.body : 'Missing',
      } });
      ports[0].close();
    },
  };
  const other = {
    url: 'https://playground.example/?runtime=other',
    postMessage(message, ports) {
      assert.equal(message.type, 'identify-runtime');
      ports[0].postMessage({ runtimeId: 'other' });
      ports[0].close();
    },
  };
  const dispatch = serviceWorker([other, owner]);
  const response = await dispatch('/app/correct/nested/?a=1');
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('x-python'), 'yes');
  assert.equal(await response.text(), 'Missing');
  assert.equal(requests[0].request.path, '/nested/?a=1');
  assert.equal(requests[0].request.prefix, '/app/correct');
  const head = await dispatch('/app/correct/', { method: 'HEAD' });
  assert.equal(await head.text(), '');
  const echo = await dispatch('/app/correct/echo/', {
    method: 'POST', headers: new Headers({ 'content-type': 'application/octet-stream' }),
    arrayBuffer: async () => new Uint8Array([0, 128, 255]).buffer,
  });
  assert.equal(requests[2].request.method, 'POST');
  assert.deepEqual(Array.from(requests[2].request.body), [0, 128, 255]);
  assert.equal(requests[2].request.headers[0][0], 'content-type');
  assert.equal(echo.status, 200);
  assert.deepEqual([...new Uint8Array(await echo.arrayBuffer())], [0, 128, 255]);
  const navigation = await dispatch('/app/correct/', { mode: 'navigate', destination: 'iframe' });
  assert.equal(navigation.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  const standalone = await dispatch('/app/correct/admin/?next=/app/correct/', { mode: 'navigate', destination: 'document' });
  assert.equal(standalone.status, 404);
  assert.equal(standalone.headers.get('x-python'), 'yes');
  assert.equal(await standalone.text(), 'Missing');
  assert.equal(requests.at(-1).request.path, '/admin/?next=/app/correct/');
  const submitted = await dispatch('/app/correct/echo/', {
    method: 'POST', mode: 'navigate', destination: 'document',
    arrayBuffer: async () => new Uint8Array([65, 66]).buffer,
  });
  assert.equal(submitted.status, 200);
  assert.deepEqual([...new Uint8Array(await submitted.arrayBuffer())], [65, 66]);
});

test('Python failures produce visible 500 responses', async () => {
  const dispatch = serviceWorker([{
    url: 'https://playground.example/?runtime=broken',
    postMessage(message, ports) {
      if (message.type === 'identify-runtime') {
        ports[0].postMessage({ runtimeId: 'broken' });
        ports[0].close();
        return;
      }
      ports[0].postMessage({ error: 'Expected Python exception' });
      ports[0].close();
    },
  }]);
  const response = await dispatch('/app/broken/');
  assert.equal(response.status, 500);
  assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.match(await response.text(), /Expected Python exception/);
});
