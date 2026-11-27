const DATABASE = 'wagtail-educational-projects';
const STORAGE_PREFIX = '/saved-projects/educational-demoproject-v1/';

// Project names and dates are separate from each project's IDBFS files.
export class ProjectCatalog {
  async open() {
    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close other Playground tabs and reload to update the project list.'));
    });
    this.db.onversionchange = () => this.db.close();
  }

  transaction(mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction('projects', mode);
      const request = operation(transaction.objectStore('projects'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('Could not save the project list.'));
    });
  }

  async list() {
    const projects = await this.transaction('readonly', (store) => store.getAll());
    return projects.sort((a, b) => (b.lastOpened || b.createdAt) - (a.lastOpened || a.createdAt)
      || Number(Boolean(b.lastOpened)) - Number(Boolean(a.lastOpened))
      || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  async create(name) {
    name = name.trim();
    if (!name || name.length > 80) throw new Error('Enter a project name of 1 to 80 characters.');
    const project = { id: crypto.randomUUID(), name, createdAt: Date.now(), lastOpened: null };
    await this.transaction('readwrite', (store) => store.add(project));
    return project;
  }

  async remember(id) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('This project link has an invalid project ID.');
    // One transaction prevents a legacy link from overwriting a named project.
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction('projects', 'readwrite');
      const store = transaction.objectStore('projects');
      const request = store.get(id);
      let project;
      request.onsuccess = () => {
        project = request.result || { id, name: id, createdAt: Date.now(), lastOpened: null };
        if (!request.result) store.add(project);
      };
      transaction.oncomplete = () => resolve(project);
      transaction.onabort = () => reject(transaction.error || new Error('Could not save the project list.'));
    });
  }

  async markOpened(id) {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction('projects', 'readwrite');
      const store = transaction.objectStore('projects');
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result) store.put({ ...request.result, lastOpened: Date.now() });
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('Could not update the project list.'));
    });
  }

  async saveCookies(id, cookies) {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction('projects', 'readwrite');
      const store = transaction.objectStore('projects');
      const request = store.get(id);
      request.onsuccess = () => {
        if (!request.result) { transaction.abort(); return; }
        store.put({ ...request.result, cookies });
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('Could not save this project’s login cookies.'));
    });
  }

  async delete(id, onBlocked = () => {}) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('This project has an invalid project ID.');
    if (!navigator.locks) throw new Error('This browser does not support locking saved projects.');
    const path = STORAGE_PREFIX + id;
    await navigator.locks.request(path, { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('This project is open in another tab. Close it there before deleting it.');
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(path);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error || new Error('Could not delete the saved project files.'));
        // Keep the lock until deletion actually finishes; a blocked IDB request
        // cannot be cancelled and must not delete a newly reopened workspace.
        request.onblocked = onBlocked;
      });
      await this.transaction('readwrite', (store) => store.delete(id));
    });
  }

  async discoverSavedProjects() {
    // IDBFS names its database after its mount. Import only educational baselines.
    if (!indexedDB.databases) return;
    const databases = await indexedDB.databases();
    for (const database of databases) {
      if (!database.name?.startsWith(STORAGE_PREFIX)) continue;
      const id = database.name.slice(STORAGE_PREFIX.length);
      if (/^[a-zA-Z0-9_-]{1,80}$/.test(id)) await this.remember(id);
    }
  }
}
