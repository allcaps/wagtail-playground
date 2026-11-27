const CHANNEL = 'wagtail-editor-proof-v1';

// This bridge is opt-in and accepts messages only from the embedding webview.
export function connectEditorBridge(runtime, project, config, runtimeId) {
  if (!config || window.parent === window) return;
  const parentOrigin = new URL(config.origin).origin;
  if (parentOrigin !== config.origin || !/^[a-f0-9-]{36}$/.test(config.session)) {
    throw new Error('Invalid editor connection.');
  }
  const reply = (message) => window.parent.postMessage({
    channel: CHANNEL, project, session: config.session, ...message,
  }, parentOrigin);

  const receive = async (event) => {
    const message = event.data;
    if (event.source !== window.parent || event.origin !== parentOrigin
        || message?.channel !== CHANNEL || message.project !== project
        || message.session !== config.session || message.type !== 'request'
        || typeof message.id !== 'string') return;
    try {
      if (runtime.closed) throw new Error('The Python runtime has stopped. Reconnect the preview.');
      if (!['info', 'list', 'stat', 'read', 'write', 'management'].includes(message.operation)) {
        throw new Error('Unsupported project file operation.');
      }
      if (message.operation === 'management' && !['makemigrations', 'migrate', 'check'].includes(message.path)) {
        throw new Error('Unsupported management command.');
      }
      let result;
      if (message.operation === 'info') {
        result = { runtimeId, project, crossOriginIsolated, origin: location.origin };
      } else if (message.operation === 'management') {
        result = await runtime.request('management-command', { command: message.path }, 600000);
      } else {
        result = await runtime.request('project-files', {
          operation: message.operation, path: message.path, content: message.content,
        });
      }
      reply({ type: 'response', id: message.id, result });
    } catch (error) {
      reply({ type: 'response', id: message.id, error: error.message });
    }
  };
  window.addEventListener('message', receive);
  reply({ type: 'ready', runtimeId });
  window.addEventListener('pagehide', () => {
    window.removeEventListener('message', receive);
    reply({ type: 'disconnected' });
  }, { once: true });
}
