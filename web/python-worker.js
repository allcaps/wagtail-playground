// Pin the runtime. Only application manifests opt into third-party packages.
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
let pyodide;
let output = [];
let queue = Promise.resolve();
let applicationReady = false;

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
    const bridge = await fetch('/wsgi_bridge.py');
    if (!bridge.ok) throw new Error('Could not load WSGI bridge.');
    pyodide.runPython(await bridge.text());
    pyodide.globals.set('config_json', JSON.stringify({
      directory, entrypoint: manifest.entrypoint, prefix: message.prefix, origin: message.origin,
    }));
    const info = JSON.parse(pyodide.runPython('initialize_application(config_json)'));
    applicationReady = true;
    return info;
  }
  if (message.type === 'http') {
    pyodide.globals.set('request_json', JSON.stringify(message.request));
    const result = JSON.parse(pyodide.runPython(applicationReady
      ? 'handle_wsgi_request(request_json)' : 'handle_request(request_json)'));
    return result;
  }
  throw new Error(`Unknown worker operation: ${message.type}`);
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
