// IDBFS keeps a synchronous working filesystem and explicitly saves it to IndexedDB.
export class ProjectStorage {
  constructor(FS, namespace, project) {
    if (![namespace, project].every((value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value))) {
      throw new Error('Project identifiers must contain only letters, numbers, underscores or hyphens.');
    }
    this.FS = FS;
    this.path = `/saved-projects/${namespace}/${project}`;
  }

  async open() {
    if (!navigator.locks) throw new Error('This browser does not support locking saved projects.');
    await new Promise((resolve, reject) => {
      navigator.locks.request(this.path, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('This project is already open in another tab. Close it there, then reload this page.');
        resolve();
        // Terminating the worker releases its lock, including on page close.
        await new Promise((release) => { this.release = release; });
      }).catch(reject);
    });
    this.FS.mkdirTree(this.path);
    this.FS.mount(this.FS.filesystems.IDBFS, {}, this.path);
    await this.synchronize(true);
  }

  synchronize(populate = false) {
    return new Promise((resolve, reject) => {
      this.FS.syncfs(populate, (error) => {
        if (error) reject(new Error(`Could not ${populate ? 'restore' : 'save'} project data: ${error.message || error}`));
        else resolve();
      });
    });
  }

  async clear() {
    const removeContents = (directory) => {
      for (const name of this.FS.readdir(directory)) {
        if (name === '.' || name === '..') continue;
        const path = `${directory}/${name}`;
        if (this.FS.isDir(this.FS.lstat(path).mode)) {
          removeContents(path);
          this.FS.rmdir(path);
        } else {
          this.FS.unlink(path);
        }
      }
    };
    removeContents(this.path);
    await this.synchronize();
  }
}
