// Pin the runtime; no micropip or third-party Python packages are used.
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
let pyodide;
let output = [];
let queue = Promise.resolve();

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
  if (message.type === 'http') {
    pyodide.globals.set('request_json', JSON.stringify(message.request));
    return JSON.parse(pyodide.runPython('handle_request(request_json)'));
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
