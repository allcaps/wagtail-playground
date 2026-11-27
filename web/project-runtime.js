import { PythonRuntime } from '/runtime.js';

// Keep the editor bridge and preview URL while replacing the Python interpreter.
export class ProjectRuntime {
  constructor(onRestart, createRuntime = () => new PythonRuntime()) {
    this.createRuntime = createRuntime;
    this.runtime = createRuntime();
    this.onRestart = onRestart;
    this.queue = Promise.resolve();
    this.disposed = false;
    this.initialized = false;
  }

  get closed() { return this.disposed || this.runtime.closed; }
  get available() { return this.initialized && !this.closed; }

  request(type, payload = {}, timeout) {
    const result = this.queue.then(async () => {
      if (this.closed) throw new Error('Runtime stopped. Reload to restart.');
      if (type === 'application-init') {
        this.config = payload;
        this.initialized = false;
        let application = await this.runtime.request(type, payload, timeout);
        if (application.projectCreated) application = await this.replaceWorker(payload);
        this.initialized = !application.startupError;
        return application;
      }
      if (type !== 'management-command') return this.runtime.request(type, payload, timeout);
      if (!['makemigrations', 'migrate', 'check'].includes(payload.command)) {
        throw new Error('Unsupported management command.');
      }
      if (!this.config) throw new Error('Open a project before running management commands.');

      // Flush the old filesystem before a new worker restores it. Requests made
      // during replacement run afterwards against the new worker.
      const previous = this.runtime;
      try {
        await this.runtime.request('save-project', {}, 30000);
        await this.replaceWorker({ ...this.config, management: true });
        const command = await this.runtime.request('management-command', payload, 90000);
        const application = command.djangoReady === false
          ? { startupError: 'Django could not load the saved source. See the management command output.' }
          : await this.runtime.request('application-start', {}, 90000);
        this.initialized = !application.startupError;
        await this.onRestart(application);
        return { ...command, startupError: application.startupError };
      } catch (error) {
        if (this.runtime !== previous) this.initialized = false;
        throw error;
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }

  close() {
    this.disposed = true;
    this.runtime.close();
  }

  async replaceWorker(config) {
    this.runtime.close();
    this.runtime = this.createRuntime();
    await this.runtime.request('init', {}, 90000);
    return this.runtime.request('application-init', config, 300000);
  }
}
