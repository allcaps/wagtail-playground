const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function projectRuntime({ saveError, success = true, startupError, djangoReady = true, projectCreated = false, initialError, replacementError } = {}) {
  const calls = [];
  const workers = [];
  const context = vm.createContext({});
  const source = readFileSync('web/project-runtime.js', 'utf8')
    .replace("import { PythonRuntime } from '/runtime.js';", '')
    .replace('export class ProjectRuntime', 'globalThis.ProjectRuntime = class ProjectRuntime');
  vm.runInContext(source, context);
  const create = () => {
    const id = workers.length;
    const worker = {
      closed: false,
      async request(type, payload) {
        calls.push({ id, type, payload });
        if (type === 'save-project' && saveError) throw new Error(saveError);
        if (type === 'application-init' && id === 0 && initialError) throw new Error(initialError);
        if (type === 'application-init' && id > 0 && replacementError) throw new Error(replacementError);
        if (type === 'application-init' && id === 0 && projectCreated) return { projectCreated: true };
        if (type === 'management-command') return { command: payload.command, success, djangoReady, output: 'Django output' };
        if (type === 'application-start') return { startupError };
        return {};
      },
      close() { calls.push({ id, type: 'close' }); worker.closed = true; },
    };
    workers.push(worker);
    return worker;
  };
  const runtime = new context.ProjectRuntime((info) => { calls.push({ type: 'restarted', info }); }, create);
  return { runtime, calls, workers };
}

test('management commands flush saved work, use fresh models and refresh the preview before queued file operations', async () => {
  const { runtime, calls } = projectRuntime();
  assert.equal(runtime.available, false);
  await runtime.request('application-init', { project: 'lesson' });
  assert.equal(runtime.available, true);
  const saving = runtime.request('project-files', { operation: 'write', path: '/home/models.py' });
  const command = runtime.request('management-command', { command: 'makemigrations' });
  const reading = runtime.request('project-files', { operation: 'read', path: '/home/migrations' });
  await saving;
  assert.equal((await command).success, true);
  assert.equal(runtime.available, true);
  await reading;
  assert.deepEqual(calls.map(({ id, type }) => [id, type]), [
    [0, 'application-init'], [0, 'project-files'], [0, 'save-project'], [0, 'close'],
    [1, 'init'], [1, 'application-init'], [1, 'management-command'], [1, 'application-start'],
    [undefined, 'restarted'], [1, 'project-files'],
  ]);
  assert.equal(calls[5].payload.management, true);
  assert.equal(calls[5].payload.project, 'lesson');
});

test('Wagtail project generation is followed by a clean interpreter before Django startup', async () => {
  const { runtime, calls, workers } = projectRuntime({ projectCreated: true });
  await runtime.request('application-init', { project: 'my_lesson', projectName: 'my_lesson' });
  assert.deepEqual(calls.map(({ id, type }) => [id, type]), [
    [0, 'application-init'], [0, 'close'], [1, 'init'], [1, 'application-init'],
  ]);
  assert.equal(workers[0].closed, true);
  assert.equal(calls.at(-1).payload.projectName, 'my_lesson');
});

test('persistence failures retain the old interpreter instead of discarding unsaved work', async () => {
  const { runtime, calls, workers } = projectRuntime({ saveError: 'Storage full' });
  await runtime.request('application-init', { project: 'lesson' });
  await assert.rejects(runtime.request('management-command', { command: 'migrate' }), /Storage full/);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].closed, false);
  assert.equal(runtime.available, true);
  assert.equal(calls.some(({ type }) => type === 'management-command'), false);
  await runtime.request('project-files', { operation: 'read', path: '/home/models.py' });
});

test('command and Django startup failures leave the replacement workspace accessible', async () => {
  const { runtime, calls } = projectRuntime({ success: false, startupError: 'SyntaxError' });
  await runtime.request('application-init', { project: 'lesson' });
  const result = await runtime.request('management-command', { command: 'check' });
  assert.equal(result.success, false);
  assert.equal(result.startupError, 'SyntaxError');
  assert.equal(runtime.available, false);
  await runtime.request('project-files', { operation: 'write', path: '/home/models.py' });
  assert.equal(calls.at(-1).id, 1);
  runtime.close();
  assert.equal(runtime.available, false);
  await assert.rejects(runtime.request('management-command', { command: 'check' }), /Runtime stopped/);
});

test('unsupported commands cannot replace the interpreter or run arbitrary Python', async () => {
  const { runtime, workers, calls } = projectRuntime();
  await runtime.request('application-init', { project: 'lesson' });
  await assert.rejects(runtime.request('management-command', { command: 'shell' }), /Unsupported/);
  assert.equal(workers.length, 1);
  assert.equal(calls.length, 1);
});

test('a failed Django import keeps source available without retrying a broken app registry', async () => {
  const { runtime, calls } = projectRuntime({ success: false, djangoReady: false });
  await runtime.request('application-init', { project: 'lesson' });
  const result = await runtime.request('management-command', { command: 'check' });
  assert.equal(result.success, false);
  assert.match(result.startupError, /could not load/);
  assert.equal(runtime.available, false);
  assert.equal(calls.some(({ type }) => type === 'application-start'), false);
  await runtime.request('project-files', { operation: 'read', path: '/home/models.py' });
  assert.equal(calls.at(-1).id, 1);
});

test('a duplicate owner cannot advertise availability while starting or after failing its lock', async () => {
  const { runtime } = projectRuntime({ initialError: 'Project already open' });
  assert.equal(runtime.available, false);
  const starting = runtime.request('application-init', { project: 'lesson' });
  assert.equal(runtime.available, false);
  await assert.rejects(starting, /already open/);
  assert.equal(runtime.available, false);
});

test('a failed worker replacement stops claiming the application route', async () => {
  const { runtime } = projectRuntime({ replacementError: 'Could not restore storage' });
  await runtime.request('application-init', { project: 'lesson' });
  assert.equal(runtime.available, true);
  await assert.rejects(runtime.request('management-command', { command: 'check' }), /restore storage/);
  assert.equal(runtime.available, false);
});
