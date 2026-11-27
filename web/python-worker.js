import { ProjectStorage } from '/project-storage.js';
import { ProjectFiles } from '/project-files.js';

// Pin the runtime. Only application manifests opt into third-party packages.
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
let pyodide;
let output = [];
let queue = Promise.resolve();
let applicationReady = false;
let storage;
let projectFiles;
let resetting = false;
let applicationConfig;

async function handle(message) {
  if (message.type === 'init') {
    const { loadPyodide } = await import(`${PYODIDE_URL}pyodide.mjs`);
    pyodide = await loadPyodide({ indexURL: PYODIDE_URL });
    pyodide.setStdout({ batched: (line) => output.push(line) });
    pyodide.setStderr({ batched: (line) => output.push(line) });
    const response = await fetch('/examples/runtime.py');
    if (!response.ok) throw new Error('Could not load Python runtime helpers.');
    pyodide.runPython(await response.text());
    return JSON.parse(pyodide.runPython('runtime_info()'));
  }
  if (!pyodide) throw new Error('Python is not ready.');
  output = [];
  if (message.type === 'execute') {
    // JSON is the boundary: no JavaScript objects leak into user namespaces.
    pyodide.globals.set('execution_json', JSON.stringify({ code: message.code, input: message.input }));
    const result = JSON.parse(await pyodide.runPythonAsync('await execute_example(execution_json)'));
    return { ...result, output: output.join('\n') };
  }
  if (message.type === 'http-init') {
    const response = await fetch('/examples/http.py');
    if (!response.ok) throw new Error('Could not load HTTP example.');
    pyodide.runPython(await response.text());
    return JSON.parse(pyodide.runPython('probe_http_servers()'));
  }
  if (message.type === 'application-init') {
    const manifestURL = new URL(message.manifestURL, self.location.origin);
    const response = await fetch(manifestURL);
    if (!response.ok) throw new Error('Could not load application manifest.');
    const manifest = await response.json();
    if (manifest.storage) {
      storage = new ProjectStorage(pyodide.FS, manifest.storage, message.project || 'tutorial');
      await storage.open();
    }
    if (manifest.pyodidePackages?.length) await pyodide.loadPackage(manifest.pyodidePackages);
    if (manifest.packages.length) {
      await pyodide.loadPackage('micropip');
      pyodide.globals.set('requirements_json', JSON.stringify(manifest.packages));
      await pyodide.runPythonAsync('import micropip, json\nawait micropip.install(json.loads(requirements_json))');
    }
    const directory = '/application';
    pyodide.FS.mkdirTree(directory);
    if (manifest.archive) {
      const archive = await fetch(new URL(manifest.archive, manifestURL));
      if (!archive.ok) throw new Error(`Could not load application archive: ${manifest.archive}. Build the example package first.`);
      pyodide.unpackArchive(await archive.arrayBuffer(), 'zip', { extractDir: directory });
    }
    for (const file of manifest.files) {
      const response = await fetch(new URL(file, manifestURL));
      if (!response.ok) throw new Error(`Could not load application file: ${file}`);
      const path = `${directory}/${file}`;
      pyodide.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
      pyodide.FS.writeFile(path, await response.text());
    }
    if (manifest.entrypoint === 'education_bootstrap' && storage) {
      projectFiles = new ProjectFiles(pyodide.FS, `${storage.path}/source`, () => storage.synchronize());
      await projectFiles.seed(`${directory}/source`);
    }
    const bridge = await fetch('/wsgi_bridge.py');
    if (!bridge.ok) throw new Error('Could not load WSGI bridge.');
    pyodide.runPython(await bridge.text());
    applicationConfig = {
      directory, project: message.project, entrypoint: manifest.entrypoint, prefix: message.prefix, origin: message.origin,
      dataDirectory: storage?.path,
      sourceDirectory: projectFiles?.root,
    };
    pyodide.globals.set('config_json', JSON.stringify(applicationConfig));
    pyodide.runPython("import sys, json\nsys.path.insert(0, json.loads(config_json)['directory'])");
    if (message.management) return { workspaceReady: true };
    return startApplication();
  }
  if (message.type === 'application-start') return startApplication();
  if (message.type === 'management-command') {
    if (!projectFiles || !['makemigrations', 'migrate', 'check'].includes(message.command)) {
      throw new Error('Unsupported management command.');
    }
    pyodide.globals.set('command_name', message.command);
    const result = JSON.parse(pyodide.runPython(
      "import education_management, json\njson.dumps(education_management.run(json.loads(config_json), command_name))",
    ));
    // Generated migrations and database writes must persist before success.
    await storage.synchronize();
    return result;
  }
  if (message.type === 'http') {
    if (resetting) throw new Error('Project is resetting.');
    if (projectFiles && !applicationReady) throw new Error('Wagtail could not start. Fix the source files and restart the server.');
    pyodide.globals.set('request_json', JSON.stringify(message.request));
    try {
      return JSON.parse(pyodide.runPython(applicationReady
        ? 'handle_wsgi_request(request_json)' : 'handle_request(request_json)'));
    } finally {
      if (storage) {
        pyodide.runPython('checkpoint_application()');
        await storage.synchronize();
      }
    }
  }
  if (message.type === 'save-project') {
    if (storage) {
      if (applicationReady) pyodide.runPython('checkpoint_application()');
      await storage.synchronize();
    }
    return null;
  }
  if (message.type === 'project-files') {
    if (!projectFiles || resetting) throw new Error('The project is not ready for the editor.');
    return projectFiles.request(message.operation, message.path, message.content);
  }
  if (message.type === 'reset-project') {
    if (!storage) throw new Error('This example has no saved project.');
    resetting = true;
    if (applicationReady) pyodide.runPython('checkpoint_application()');
    await storage.clear();
    return null;
  }
  throw new Error(`Unknown worker operation: ${message.type}`);
}

async function startApplication() {
  let info;
  try {
    info = JSON.parse(pyodide.runPython('initialize_application(config_json)'));
  } catch (error) {
    // Keep source available so a learner can fix an import or syntax error.
    if (!projectFiles) throw error;
    return { startupError: error.message, storage: { project: applicationConfig.project, directory: storage.path } };
  }
  if (storage) {
    pyodide.runPython('checkpoint_application()');
    await storage.synchronize();
    info.storage = { project: applicationConfig.project || 'tutorial', directory: storage.path };
  }
  applicationReady = true;
  return info;
}

self.onmessage = ({ data }) => {
  // Pyodide has one interpreter; serialize operations, including async execution.
  queue = queue.then(async () => {
    try {
      self.postMessage({ id: data.id, result: await handle(data) });
    } catch (error) {
      self.postMessage({ id: data.id, error: error.message || String(error) });
    }
  });
};
