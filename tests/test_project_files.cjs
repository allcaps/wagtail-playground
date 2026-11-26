const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function workspace(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wagtail-files-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const baseline = path.join(directory, 'baseline');
  const root = path.join(directory, 'source');
  fs.mkdirSync(path.join(baseline, 'home'), { recursive: true });
  fs.writeFileSync(path.join(baseline, 'home/models.py'), 'class HomePage: pass\n');
  const FS = {
    analyzePath: (name) => ({ exists: fs.existsSync(name) }),
    mkdir: fs.mkdirSync, readdir: fs.readdirSync, lstat: fs.lstatSync,
    stat: fs.statSync, readFile: fs.readFileSync, writeFile: fs.writeFileSync,
    isDir: (mode) => (mode & 0o170000) === 0o040000,
    isFile: (mode) => (mode & 0o170000) === 0o100000,
  };
  const context = vm.createContext({ Uint8Array });
  vm.runInContext(fs.readFileSync('web/project-files.js', 'utf8').replace('export class ProjectFiles', 'globalThis.ProjectFiles = class ProjectFiles'), context);
  let saves = 0;
  const files = new context.ProjectFiles(FS, root, async () => { saves++; });
  return { files, baseline, root, directory, saves: () => saves };
}

test('source is seeded once and existing edits are never replaced by the baseline', async (t) => {
  const { files, baseline, saves } = workspace(t);
  await files.seed(baseline);
  assert.equal(saves(), 1);
  assert.equal((await files.request('list', '/'))[0].directory, true);
  assert.equal((await files.request('list', '/home'))[0].name, 'models.py');
  const content = Array.from(new TextEncoder().encode('# Learner edit ✨\n'));
  await files.request('write', '/home/models.py', content);
  assert.equal(saves(), 2);
  await files.seed(baseline);
  assert.deepEqual(Array.from(await files.request('read', '/home/models.py')), content);
  assert.equal((await files.request('stat', '/home/models.py')).size, content.length);
});

test('paths cannot escape source through traversal, symbolic links or special files', async (t) => {
  const { files, baseline, root, directory } = workspace(t);
  await files.seed(baseline);
  fs.writeFileSync(path.join(directory, 'database.sqlite3'), 'private');
  fs.symlinkSync(directory, path.join(root, 'outside'));
  for (const name of ['/../database.sqlite3', '//home/models.py', '/home/./models.py', '/outside/database.sqlite3', '/home\\models.py', '/home/models.py\0']) {
    await assert.rejects(files.request('read', name), /NoPermissions/);
  }
  assert.equal((await files.request('list', '/')).some((entry) => entry.name === 'outside'), false);
  await assert.rejects(files.request('write', '/missing.py', [65]), /FileNotFound/);
  await assert.rejects(files.request('read', '/home'), /FileIsADirectory/);
  await assert.rejects(files.request('list', '/home/models.py'), /FileNotADirectory/);
});

test('saving validates bytes and reports persistence failures without acknowledging success', async (t) => {
  const { files, baseline } = workspace(t);
  await files.seed(baseline);
  for (const content of [[256], [-1], [1.5], 'text', new Array(5 * 1024 * 1024 + 1)]) {
    await assert.rejects(files.request('write', '/home/models.py', content), /5 MB/);
  }
  files.save = async () => { throw new Error('storage unavailable'); };
  await assert.rejects(files.request('write', '/home/models.py', [65]), /storage unavailable/);
});
