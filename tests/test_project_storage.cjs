const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function projectStorage({ available = true, syncError = null } = {}) {
  const calls = [];
  const FS = {
    filesystems: { IDBFS: {} },
    mkdirTree: (path) => calls.push(['mkdir', path]),
    mount: (type, options, path) => calls.push(['mount', path]),
    syncfs: (populate, callback) => { calls.push(['sync', populate]); callback(syncError); },
  };
  const context = vm.createContext({ navigator: { locks: {
    request: async (name, options, callback) => {
      calls.push(['lock', name, options.ifAvailable]);
      return callback(available ? {} : null);
    },
  } } });
  vm.runInContext(readFileSync('web/project-storage.js', 'utf8').replace('export class', 'globalThis.ProjectStorage = class'), context);
  return { storage: new context.ProjectStorage(FS, 'educational', 'lesson'), FS, calls, context };
}

test('saved projects lock a stable path and restore files before use', async () => {
  const { storage, calls } = projectStorage();
  await storage.open();
  assert.deepEqual(calls, [
    ['lock', '/saved-projects/educational/lesson', true],
    ['mkdir', '/saved-projects/educational/lesson'],
    ['mount', '/saved-projects/educational/lesson'],
    ['sync', true],
  ]);
  await storage.synchronize();
  assert.deepEqual(calls.at(-1), ['sync', false]);
  storage.release();
});

test('another tab cannot mount or overwrite a project already in use', async () => {
  const { storage, calls } = projectStorage({ available: false });
  await assert.rejects(storage.open(), /already open in another tab/);
  assert.equal(calls.length, 1);
});

test('storage failures are reported instead of claiming a successful save', async () => {
  const { storage } = projectStorage({ syncError: new Error('Quota exceeded') });
  await assert.rejects(storage.synchronize(), /Could not save project data: Quota exceeded/);
});

test('project IDs cannot escape their storage directory', () => {
  const { context, FS } = projectStorage();
  assert.throws(() => new context.ProjectStorage(FS, 'educational', '../other'), /Project identifiers/);
});
