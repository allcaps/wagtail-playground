// One dedicated worker per owner page. No framework-specific behavior lives here.
export class PythonRuntime {
  constructor() {
    this.worker = new Worker('/python-worker.js', { type: 'module' });
    this.pending = new Map();
    this.worker.onmessage = ({ data }) => {
      const request = this.pending.get(data.id);
      if (!request) return;
      clearTimeout(request.timer);
      this.pending.delete(data.id);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data.result);
    };
    this.worker.onerror = (event) => {
      this.close(new Error(event.message || 'Python worker failed to load.'));
    };
  }

  request(type, payload = {}, timeout = 20000) {
    if (this.closed) return Promise.reject(new Error('Runtime stopped. Reload to restart.'));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // Synchronous Python cannot be interrupted without shared memory.
        this.close(new Error('Python timed out. Reload to restart the runtime.'));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage({ id, type, ...payload });
    });
  }

  close(error = new Error('Runtime stopped.')) {
    this.closed = true;
    this.worker.terminate();
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }
}
