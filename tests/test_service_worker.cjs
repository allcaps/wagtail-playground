const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function serviceWorker(windows = []) {
  const handlers = {};
  const context = vm.createContext({
    URL, Response, MessageChannel, setTimeout, clearTimeout,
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
      request: { url: `https://playground.example${path}`, method: 'GET', ...options },
      respondWith: (value) => { response = value; },
    });
    return response;
  };
}

test('launcher assets and foreign origins are never intercepted', () => {
  const dispatch = serviceWorker();
  for (const path of ['/', '/index.html', '/python-worker.js', '/examples/http.py', '/style.css', '/phase-1/']) {
    assert.equal(dispatch(path), undefined);
  }
  assert.equal(dispatch('/app/id/', { url: 'https://cdn.example/app/id/' }), undefined);
});

test('direct top-level navigation gets launcher instead of orphan Python response', async () => {
  const response = await serviceWorker()('/app/id/nested/', { mode: 'navigate', destination: 'document' });
  assert.equal(await response.text(), 'Static file: /index.html');
});

test('missing owner gives 503; unsupported methods give 405', async () => {
  const dispatch = serviceWorker();
  assert.equal((await dispatch('/app/missing/')).status, 503);
  const response = await dispatch('/app/missing/', { method: 'POST' });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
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
      ports[0].postMessage({ response: { status: 404, headers: [['x-python', 'yes']], body: 'Missing' } });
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
  assert.match(await response.text(), /Expected Python exception/);
});
