/* Browser extension: only the VS Code require shim and browser APIs are used. */
const vscode = require('vscode');
const CHANNEL = 'wagtail-editor-proof-v1';
const SCHEME = 'wagtail-playground';

class PlaygroundConnection {
  constructor(config, output, onReady) {
    this.config = config;
    this.output = output;
    this.session = crypto.randomUUID();
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
    // Filesystem requests report the rejection; avoid an unhandled startup promise.
    this.ready.catch(() => {});
    this.panel = vscode.window.createWebviewPanel('wagtailPreview', 'Wagtail preview', vscode.ViewColumn.Two, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [],
    });
    this.panel.webview.onDidReceiveMessage((message) => {
      if (message?.channel !== CHANNEL || message.project !== config.project || message.session !== this.session) return;
      if (message.type === 'ready') {
        this.failed = false;
        this.runtimeId = message.runtimeId;
        this.resolveReady();
        onReady();
        output.appendLine(`Connected ${config.project} to ${message.runtimeId}`);
      } else if (message.type === 'disconnected') {
        this.fail(new Error('Preview disconnected. Run Wagtail: Show or Reconnect Preview.'));
      } else if (message.type === 'response') {
        const request = this.pending.get(message.id);
        if (!request) return;
        clearTimeout(request.timer);
        this.pending.delete(message.id);
        if (message.error) {
          const code = message.error.split(':', 1)[0];
          const factory = {
            FileNotFound: vscode.FileSystemError.FileNotFound,
            FileIsADirectory: vscode.FileSystemError.FileIsADirectory,
            FileNotADirectory: vscode.FileSystemError.FileNotADirectory,
            NoPermissions: vscode.FileSystemError.NoPermissions,
          }[code];
          request.reject(factory ? factory(message.error) : new Error(message.error));
        }
        else request.resolve(message.result);
      }
    });
    this.panel.onDidDispose(() => {
      this.disposed = true;
      this.fail(new Error('Preview closed. Run Wagtail: Show or Reconnect Preview.'));
    });
    this.panel.onDidChangeViewState(({ webviewPanel }) => {
      output.appendLine(`Preview ${webviewPanel.visible ? 'visible' : 'hidden'}; runtime ${this.runtimeId || 'starting'}`);
    });
    const nonce = crypto.randomUUID().replaceAll('-', '');
    // User input is restricted to an origin and a storage-safe project identifier.
    const frameURL = new URL('/', config.origin);
    frameURL.searchParams.set('project', config.project);
    this.panel.webview.html = `<!doctype html><html><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${config.origin}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'">
<style nonce="${nonce}">html,body,iframe{box-sizing:border-box;width:100%;height:100%;margin:0;padding:0;border:0}body{overflow:hidden}iframe{display:block}</style>
</head><body><iframe id="playground" title="Wagtail Playground" allow="cross-origin-isolated"></iframe>
<script nonce="${nonce}">
const api = acquireVsCodeApi();
const frame = document.getElementById('playground');
const origin = ${JSON.stringify(config.origin)};
const project = ${JSON.stringify(config.project)};
const session = ${JSON.stringify(this.session)};
const channel = ${JSON.stringify(CHANNEL)};
let hostWindow;
window.addEventListener('message', (event) => {
  const message = event.data;
  if (message?.channel !== channel || message.project !== project || message.session !== session) return;
  if (event.source === frame.contentWindow && event.origin === origin) api.postMessage(message);
  // VS Code intentionally replaces window.parent inside webview content.
  // Authenticate its wrapper by origin/session, then pin the actual event source.
  else if (event.origin === location.origin && event.source && message.type === 'request'
      && (!hostWindow || event.source === hostWindow)) {
    hostWindow = event.source;
    frame.contentWindow.postMessage(message, origin);
  }
});
const url = new URL(${JSON.stringify(frameURL.href)});
url.searchParams.set('editorOrigin', location.origin);
url.searchParams.set('editorSession', session);
frame.src = url.href;
</script></body></html>`;
    this.startupTimer = setTimeout(() => this.fail(new Error('Preview connection timed out. Check its startup message and hosting headers.')), 360000);
    this.ready.then(() => clearTimeout(this.startupTimer), () => clearTimeout(this.startupTimer));
  }

  fail(error) {
    this.failed = true;
    clearTimeout(this.startupTimer);
    this.rejectReady(error);
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    this.output.appendLine(error.message);
  }

  async request(operation, path, content) {
    if (this.failed || this.disposed) throw vscode.FileSystemError.Unavailable('Reconnect the Wagtail preview.');
    await this.ready;
    if (this.failed || this.disposed) throw vscode.FileSystemError.Unavailable('Reconnect the Wagtail preview.');
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(vscode.FileSystemError.Unavailable('The editor request timed out.'));
      }, operation === 'management' || this.commandRunning ? 600000 : 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.panel.webview.postMessage({
        channel: CHANNEL, project: this.config.project, session: this.session,
        type: 'request', id, operation, path, content,
      }).then((sent) => {
        if (!sent) this.fail(new Error('The preview could not receive the editor request.'));
      }, (error) => this.fail(error));
    });
  }
}

class ProjectFileSystem {
  constructor(getConnection) {
    this.getConnection = getConnection;
    this.changes = new vscode.EventEmitter();
    this.onDidChangeFile = this.changes.event;
  }

  connection(uri) {
    const connection = this.getConnection();
    if (!connection || uri.authority !== connection.config.project) {
      throw vscode.FileSystemError.Unavailable('Connect this project to the Playground first.');
    }
    return connection;
  }

  watch() { return new vscode.Disposable(() => {}); }
  async stat(uri) {
    if ((uri.path === '/' || !uri.path) && /^[a-zA-Z0-9_-]{1,80}$/.test(uri.authority)) {
      return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 };
    }
    const stat = await this.connection(uri).request('stat', uri.path);
    return { ...stat, type: stat.directory ? vscode.FileType.Directory : vscode.FileType.File };
  }
  async readDirectory(uri) {
    const entries = await this.connection(uri).request('list', uri.path);
    return entries.map(({ name, directory }) => [name, directory ? vscode.FileType.Directory : vscode.FileType.File]);
  }
  async readFile(uri) {
    return new Uint8Array(await this.connection(uri).request('read', uri.path));
  }
  async writeFile(uri, content, options) {
    if (!options.overwrite) throw vscode.FileSystemError.FileExists(uri);
    await this.connection(uri).request('write', uri.path, Array.from(content));
    this.changes.fire([{ type: vscode.FileChangeType.Changed, uri }]);
  }
  createDirectory() { throw vscode.FileSystemError.NoPermissions('Creating files and folders is not supported yet.'); }
  delete() { throw vscode.FileSystemError.NoPermissions('Deleting project files is not supported yet.'); }
  rename() { throw vscode.FileSystemError.NoPermissions('Renaming project files is not supported yet.'); }
  dispose() { this.changes.dispose(); }
}

function parseProjectURL(value) {
  const url = new URL(value);
  const project = url.searchParams.get('project');
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)
      || (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname) && !url.hostname.endsWith('.localhost'))
      || !project || !/^[a-zA-Z0-9_-]{1,80}$/.test(project)) {
    throw new Error('Paste a Playground project URL with a valid project parameter. Use HTTPS or localhost.');
  }
  return { origin: url.origin, project };
}

exports.activate = function activate(context) {
  const output = vscode.window.createOutputChannel('Wagtail Playground');
  let connection;
  const provider = new ProjectFileSystem(() => connection);
  let commandRunning = false;
  context.subscriptions.push(output, provider, vscode.workspace.registerFileSystemProvider(SCHEME, provider, { isCaseSensitive: true }));

  function attach(config) {
    if (connection && !connection.disposed) connection.panel.dispose();
    connection = new PlaygroundConnection(config, output, () => {
      // Refresh the explorer and clean open buffers after reconnect.
      const paths = ['/', ...vscode.workspace.textDocuments
        .filter((document) => document.uri.scheme === SCHEME && document.uri.authority === config.project)
        .map((document) => document.uri.path)];
      provider.changes.fire(paths.map((path) => ({
        type: vscode.FileChangeType.Changed,
        uri: vscode.Uri.from({ scheme: SCHEME, authority: config.project, path }),
      })));
    });
    return connection;
  }

  context.subscriptions.push(vscode.commands.registerCommand('wagtail.connect', async (options) => {
    const value = options?.url || await vscode.window.showInputBox({
      prompt: 'Paste a Playground project URL.',
      placeHolder: 'http://playground.localhost:8000/?project=your-project-id',
      ignoreFocusOut: true,
    });
    if (!value) return;
    const config = parseProjectURL(value);
    await context.globalState.update('connection', config);
    if (options?.openWorkspace === false) {
      if (!connection || connection.failed || connection.disposed
          || connection.config.origin !== config.origin || connection.config.project !== config.project) attach(config);
      const info = await connection.request('info');
      if (options.showSource) {
        const uri = vscode.Uri.from({ scheme: SCHEME, authority: config.project, path: '/home/models.py' });
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), vscode.ViewColumn.One);
        connection.panel.reveal(vscode.ViewColumn.Two, true);
      }
      return info;
    }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.from({ scheme: SCHEME, authority: config.project, path: '/' }), { forceReuseWindow: true });
  }));
  context.subscriptions.push(vscode.commands.registerCommand('wagtail.preview', async () => {
    const config = connection?.config || context.globalState.get('connection');
    if (!config) return vscode.commands.executeCommand('wagtail.connect');
    if (!connection || connection.failed || connection.disposed) attach(config);
    else connection.panel.reveal(vscode.ViewColumn.Two);
    return connection.request('info');
  }));
  context.subscriptions.push(vscode.commands.registerCommand('wagtail.connectionInfo', async () => {
    if (!connection) throw new Error('Connect to a Playground project first.');
    const info = await connection.request('info');
    output.appendLine(JSON.stringify(info, null, 2));
    output.show(true);
    return info;
  }));
  for (const command of ['makemigrations', 'migrate', 'check']) {
    context.subscriptions.push(vscode.commands.registerCommand(`wagtail.${command}`, async () => {
      if (!connection) throw new Error('Connect to a Playground project first.');
      if (commandRunning) throw new Error('Wait for the current management command to finish.');
      const current = connection;
      commandRunning = true;
      current.commandRunning = true;
      await vscode.commands.executeCommand('setContext', 'wagtail.commandRunning', true);
      output.show(true);
      output.appendLine(`\n$ python manage.py ${command}`);
      try {
        for (const document of vscode.workspace.textDocuments) {
          if (document.isDirty && document.uri.scheme === SCHEME && document.uri.authority === current.config.project) {
            if (!await document.save()) throw new Error(`Could not save ${document.uri.path}. Command was not run.`);
          }
        }
        const result = await vscode.window.withProgress({
          location: vscode.ProgressLocation.Notification,
          title: `Running Django ${command}…`,
        }, () => current.request('management', command));
        output.appendLine(result.output || '(No output)');
        output.appendLine(result.success ? 'Command completed.' : 'Command failed.');
        if (result.startupError) output.appendLine(`Server could not start:\n${result.startupError}`);
        else output.appendLine('Server restarted.');
        provider.changes.fire([{ type: vscode.FileChangeType.Changed,
          uri: vscode.Uri.from({ scheme: SCHEME, authority: current.config.project, path: '/' }) }]);
        await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        if (!result.success) vscode.window.showErrorMessage(`${command} failed. See the Wagtail Playground output.`);
        else if (result.startupError) vscode.window.showWarningMessage('Command completed, but Wagtail could not start. See the Wagtail Playground output.');
        return result;
      } catch (error) {
        output.appendLine(`Command failed: ${error.message}`);
        vscode.window.showErrorMessage(error.message);
        return { command, success: false, output: error.message };
      } finally {
        commandRunning = false;
        current.commandRunning = false;
        await vscode.commands.executeCommand('setContext', 'wagtail.commandRunning', false);
      }
    }));
  }
  context.subscriptions.push(vscode.commands.registerCommand('wagtail.verifyConnection', async () => {
    if (!connection) throw new Error('Connect to a Playground project first.');
    const uri = vscode.Uri.from({ scheme: SCHEME, authority: connection.config.project, path: '/home/models.py' });
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    connection.panel.reveal(vscode.ViewColumn.Two, true);
    const marker = `# Saved from VS Code at ${new Date().toISOString()}\n`;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(document.lineCount, 0), marker);
    if (!await vscode.workspace.applyEdit(edit) || !await document.save()) throw new Error('VS Code could not save the project file.');
    const saved = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    if (!saved.includes(marker.trim())) throw new Error('The worker did not return the saved source contents.');
    const info = await connection.request('info');
    output.appendLine(`PASS VS Code opened, edited, saved and reread home/models.py in runtime ${info.runtimeId}`);
    vscode.window.showInformationMessage('Editor connection verified: the Python worker returned your saved source edit.');
    return { ...info, saved };
  }));

  const config = context.globalState.get('connection');
  if (config && vscode.workspace.workspaceFolders?.some((folder) => folder.uri.scheme === SCHEME && folder.uri.authority === config.project)) {
    attach(config);
    connection.ready.then(async () => {
      const uri = vscode.Uri.from({ scheme: SCHEME, authority: config.project, path: '/home/models.py' });
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), vscode.ViewColumn.One);
      connection.panel.reveal(vscode.ViewColumn.Two, true);
    }).catch((error) => output.appendLine(error.message));
  }
  context.subscriptions.push(new vscode.Disposable(() => {
    if (connection && !connection.disposed) connection.panel.dispose();
  }));
};
