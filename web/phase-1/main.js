import { PythonRuntime } from '/runtime.js';

const runtime = new PythonRuntime();
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const run = document.querySelector('#run');

document.querySelector('#python-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  run.disabled = true;
  result.textContent = 'Running…';
  try {
    const response = await runtime.request('execute', {
      code: document.querySelector('#code').value,
      input: JSON.parse(document.querySelector('#input').value),
    });
    result.textContent = [response.output, response.result].filter(Boolean).join('\n');
  } catch (error) {
    result.textContent = error.message;
  } finally {
    run.disabled = runtime.closed;
  }
});

try {
  const info = await runtime.request('init', {}, 90000);
  status.textContent = `Ready · Pyodide ${info.pyodide} · Python ${info.python}`;
  run.disabled = false;
  document.querySelector('#python-form').requestSubmit();
} catch (error) {
  status.textContent = `Could not start Python: ${error.message}`;
  result.textContent = 'Reload to retry. The Pyodide CDN must be reachable.';
}
