import { ProjectStorage } from '/project-storage.js';
import { ProjectFiles } from '/project-files.js';

// Pin the runtime. Only application manifests opt into third-party packages.
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
let pyodide;
let queue = Promise.resolve();
let applicationReady = false;
let storage;
let projectFiles;
let applicationConfig;

async function handle(message) {
  if (message.type === 'init') {
    const { loadPyodide } = await import(`${PYODIDE_URL}pyodide.mjs`);
    pyodide = await loadPyodide({ indexURL: PYODIDE_URL });
    return JSON.parse(pyodide.runPython("import json, sys, pyodide\njson.dumps({'python': sys.version, 'pyodide': pyodide.__version__})"));
  }
  if (!pyodide) throw new Error('Python is not ready.');
  if (message.type === 'application-init') {
    const manifestURL = new URL(message.manifestURL, self.location.origin);
    const response = await fetch(manifestURL);
    if (!response.ok) throw new Error('Could not load application manifest.');
    const manifest = await response.json();
    if (manifest.storage) {
      storage = new ProjectStorage(pyodide.FS, manifest.storage, message.project);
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
      if (!archive.ok) throw new Error(`Could not load application archive: ${manifest.archive}. Build the runtime bundle first.`);
      pyodide.unpackArchive(await archive.arrayBuffer(), 'zip', { extractDir: directory });
    }
    projectFiles = new ProjectFiles(pyodide.FS, `${storage.path}/source`, () => storage.synchronize());
    const bridge = await fetch('/wsgi_bridge.py');
    if (!bridge.ok) throw new Error('Could not load WSGI bridge.');
    pyodide.runPython(await bridge.text());
    applicationConfig = {
      directory, project: message.project, projectName: message.projectName,
      entrypoint: manifest.entrypoint, prefix: message.prefix, origin: message.origin,
      dataDirectory: storage?.path,
      sourceDirectory: projectFiles?.root,
    };
    pyodide.globals.set('config_json', JSON.stringify(applicationConfig));
    pyodide.runPython("import sys, json\nsys.path.insert(0, json.loads(config_json)['directory'])");
    const created = pyodide.runPython("import education_bootstrap\neducation_bootstrap.create_project(json.loads(config_json))");
    await storage.synchronize();
    // Wagtail's start command configures an empty Django app registry. Start
    // the actual project in a new interpreter rather than resetting Django.
    if (created) return { projectCreated: true };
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
    if (!applicationReady) throw new Error('Wagtail could not start. Fix the source files and restart the server.');
    pyodide.globals.set('request_json', JSON.stringify(message.request));
    try {
      return JSON.parse(pyodide.runPython('handle_wsgi_request(request_json)'));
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
    if (!projectFiles) throw new Error('The project is not ready for the editor.');
    return projectFiles.request(message.operation, message.path, message.content);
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
    info.storage = { project: applicationConfig.project, directory: storage.path };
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
