const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function editorBridge() {
  const handlers = {};
  const replies = [];
  const operations = [];
  const parent = { postMessage: (message, origin) => replies.push({ message, origin }) };
  const window = { parent, addEventListener: (type, handler) => { handlers[type] = handler; }, removeEventListener: () => {} };
  const context = vm.createContext({ window, URL, crossOriginIsolated: false, location: { origin: 'https://playground.test' } });
  const source = readFileSync('web/editor-bridge.js', 'utf8').replace('export function connectEditorBridge', 'globalThis.connectEditorBridge = function');
  vm.runInContext(source, context);
  const runtime = { request: async (type, payload) => { operations.push({ type, payload }); return [65]; } };
  const config = { origin: 'https://editor.test', session: '00000000-0000-4000-8000-000000000000' };
  context.connectEditorBridge(runtime, 'lesson', config, 'education-runtime');
  const event = { source: parent, origin: config.origin, data: {
    channel: 'wagtail-editor-proof-v1', project: 'lesson', session: config.session,
    type: 'request', id: 'one', operation: 'read', path: '/home/models.py',
  } };
  return { context, runtime, window, handlers, replies, operations, event };
}

test('editor handshake and replies target only the configured parent origin', async () => {
  const { handlers, replies, operations, event } = editorBridge();
  assert.equal(replies[0].origin, 'https://editor.test');
  assert.equal(replies[0].message.type, 'ready');
  await handlers.message(event);
  assert.equal(operations[0].type, 'project-files');
  assert.equal(operations[0].payload.path, '/home/models.py');
  assert.equal(replies.at(-1).message.id, 'one');
  assert.equal(replies.at(-1).message.result[0], 65);
});

test('spoofed origins, windows, projects and sessions cannot invoke the runtime', async () => {
  const { handlers, replies, operations, event } = editorBridge();
  for (const change of [
    { origin: 'https://other.test' }, { source: {} },
    { data: { ...event.data, project: 'other' } },
    { data: { ...event.data, session: 'wrong' } },
    { data: { ...event.data, channel: 'other' } },
    { data: { ...event.data, id: null } },
  ]) await handlers.message({ ...event, ...change });
  assert.equal(operations.length, 0);
  assert.equal(replies.length, 1);
});

test('the editor bridge cannot execute arbitrary worker operations', async () => {
  const { handlers, replies, operations, event } = editorBridge();
  await handlers.message({ ...event, data: { ...event.data, operation: 'execute' } });
  assert.equal(operations.length, 0);
  assert.match(replies.at(-1).message.error, /Unsupported/);
});

test('the editor bridge forwards only the supported noninteractive management commands', async () => {
  const { handlers, replies, operations, event } = editorBridge();
  for (const command of ['makemigrations', 'migrate', 'check']) {
    await handlers.message({ ...event, data: { ...event.data, operation: 'management', path: command } });
  }
  assert.equal(operations.length, 3);
  assert.equal(operations[0].type, 'management-command');
  assert.equal(operations[0].payload.command, 'makemigrations');
  await handlers.message({ ...event, data: { ...event.data, operation: 'management', path: 'shell' } });
  assert.equal(operations.length, 3);
  assert.match(replies.at(-1).message.error, /Unsupported management/);
});

test('stopped workers report disconnection rather than a healthy runtime', async () => {
  const { handlers, replies, runtime, event } = editorBridge();
  runtime.closed = true;
  await handlers.message({ ...event, data: { ...event.data, operation: 'info' } });
  assert.match(replies.at(-1).message.error, /stopped/);
  handlers.pagehide();
  assert.equal(replies.at(-1).message.type, 'disconnected');
});

test('top-level launchers never expose an editor bridge', () => {
  const { context, window, handlers } = editorBridge();
  window.parent = window;
  delete handlers.message;
  context.connectEditorBridge({}, 'lesson', {}, 'id');
  assert.equal(handlers.message, undefined);
});
