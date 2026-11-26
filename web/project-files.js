// Only the learner's source tree is exposed, never packages, database or uploads.
export class ProjectFiles {
  constructor(FS, root, save) {
    this.FS = FS;
    this.root = root;
    this.save = save;
  }

  async seed(baseline) {
    if (this.FS.analyzePath(this.root).exists) return;
    const copy = (from, to) => {
      this.FS.mkdir(to);
      for (const name of this.FS.readdir(from)) {
        if (name === '.' || name === '..' || name === '__pycache__') continue;
        const source = `${from}/${name}`;
        const target = `${to}/${name}`;
        const stat = this.FS.lstat(source);
        if (this.FS.isDir(stat.mode)) copy(source, target);
        else if (this.FS.isFile(stat.mode)) this.FS.writeFile(target, this.FS.readFile(source));
      }
    };
    copy(baseline, this.root);
    await this.save();
  }

  resolve(path) {
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
      throw new Error('NoPermissions: Invalid project path.');
    }
    const parts = path === '/' ? [] : path.slice(1).split('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || part === '__pycache__' || /\.py[co]$/.test(part))) {
      throw new Error('NoPermissions: This path is outside the editable source workspace.');
    }
    let filename = this.root;
    for (const part of parts) {
      filename += '/' + part;
      let stat;
      try { stat = this.FS.lstat(filename); } catch { throw new Error('FileNotFound: ' + path); }
      if (!this.FS.isDir(stat.mode) && !this.FS.isFile(stat.mode)) {
        throw new Error('NoPermissions: Symbolic links and special files are not editable.');
      }
    }
    return filename;
  }

  async request(operation, path, content) {
    const filename = this.resolve(path);
    const stat = this.FS.stat(filename);
    const directory = this.FS.isDir(stat.mode);
    if (operation === 'stat') return { directory, size: stat.size, ctime: +stat.ctime, mtime: +stat.mtime };
    if (operation === 'list') {
      if (!directory) throw new Error('FileNotADirectory: ' + path);
      const entries = [];
      for (const name of this.FS.readdir(filename)) {
        if (name === '.' || name === '..' || name === '__pycache__' || /\.py[co]$/.test(name)) continue;
        const entry = this.FS.lstat(`${filename}/${name}`);
        if (this.FS.isDir(entry.mode) || this.FS.isFile(entry.mode)) entries.push({ name, directory: this.FS.isDir(entry.mode) });
      }
      return entries;
    }
    if (directory) throw new Error('FileIsADirectory: ' + path);
    if (operation === 'read') return Array.from(this.FS.readFile(filename));
    if (operation === 'write') {
      if (!Array.isArray(content) || content.length > 5 * 1024 * 1024
          || !content.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
        throw new Error('Project files must contain at most 5 MB.');
      }
      this.FS.writeFile(filename, new Uint8Array(content));
      await this.save();
      return null;
    }
    throw new Error('Unsupported project file operation.');
  }
}
