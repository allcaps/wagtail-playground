import { PythonRuntime } from '/runtime.js';

const results = document.querySelector('#results');
const playground = document.querySelector('#playground');
const lines = [];
const runtime = new PythonRuntime();
let failures = 0;

function check(condition, name) {
  lines.push(`${condition ? 'PASS' : 'FAIL'} ${name}`);
  if (!condition) failures++;
  results.textContent = lines.join('\n');
}

async function waitFor(read, description, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${description}`);
}

try {
  const info = await runtime.request('init', {}, 90000);
  lines.push(`Pyodide ${info.pyodide}; Python ${info.python}; ${navigator.userAgent}`);
  const execution = await runtime.request('execute', {
    code: 'print("worker stdout")\ninput["value"] * 2', input: { value: 21 },
  });
  check(execution.result === '42' && execution.output === 'worker stdout', 'Worker input, result and stdout');
  let error = '';
  try {
    await runtime.request('execute', { code: 'raise ValueError("expected failure")', input: null });
  } catch (exception) {
    error = exception.message;
  }
  check(error.includes('ValueError: expected failure'), 'Python exception reaches JavaScript');
  const recovery = await runtime.request('execute', { code: '6 * 7', input: null });
  check(recovery.result === '42', 'Worker remains usable after an exception');
  lines.push(`Socket probes: ${JSON.stringify(await runtime.request('http-init'))}`);
  runtime.close();

  playground.src = '/poc.html?path=/nested/page/?from=checks';
  const app = await waitFor(() => {
    const frame = playground.contentDocument?.querySelector('#application');
    return frame?.contentDocument?.querySelector('#request-count') && frame;
  }, 'launcher boot and nested application');
  check(app.contentDocument.querySelector('#request-path').textContent === '/nested/page/?from=checks', 'Launcher bootstraps nested path and query');
  const launcher = playground.contentDocument;
  const address = launcher.querySelector('#address');
  check(address.value === '/nested/page/?from=checks' && !address.disabled, 'Address bar shows the application path without a runtime prefix');
  const firstURL = app.contentWindow.location.href;
  let counter = Number(app.contentDocument.querySelector('#request-count').textContent);
  app.contentDocument.querySelector('nav a').click();
  await waitFor(() => app.contentDocument?.querySelector('#request-path')?.textContent === '/', 'ordinary link navigation');
  check(Number(app.contentDocument.querySelector('#request-count').textContent) === counter + 1, 'Ordinary link preserves Python state');
  check(address.value === '/', 'Address bar follows ordinary links');
  counter++;
  playground.contentDocument.querySelector('#refresh').click();
  await waitFor(() => Number(app.contentDocument?.querySelector('#request-count')?.textContent) > counter, 'iframe refresh');
  check(Number(app.contentDocument.querySelector('#request-count').textContent) === counter + 1, 'Iframe refresh preserves Python state');
  const prefix = new URL(firstURL).pathname.match(/^\/app\/[^/]+/)[0];
  // The embedded launcher owns registration; use its controlled window for fetches.
  const request = (...args) => playground.contentWindow.fetch(...args);
  const missing = await request(`${prefix}/missing/`);
  check(missing.status === 404 && (await missing.text()).includes('Page not found'), 'Python 404 reaches browser');
  const head = await request(`${prefix}/`, { method: 'HEAD' });
  check(head.status === 200 && (await head.text()) === '', 'HEAD has no response body');
  const post = await request(`${prefix}/`, { method: 'POST', body: 'not yet supported' });
  check(post.status === 405, 'Unsupported methods fail explicitly');
  const broken = await request(`${prefix}/error/`);
  check(broken.status === 500 && (await broken.text()).includes('Intentional HTTP example error'), 'Python HTTP errors return a visible 500');
  const recovered = await request(`${prefix}/`);
  check(recovered.status === 200, 'HTTP handling recovers after Python error');

  const beforeNavigation = Number(app.contentDocument.querySelector('#request-count').textContent);
  address.value = 'nested/page/?address=1#request-count';
  address.dispatchEvent(new playground.contentWindow.Event('input', { bubbles: true }));
  launcher.querySelector('#address-form').requestSubmit();
  await waitFor(() => address.value === '/nested/page/?address=1#request-count', 'address bar navigation');
  check(app.contentWindow.location.href === new URL(`${prefix}/nested/page/?address=1#request-count`, location.origin).href
    && Number(app.contentDocument.querySelector('#request-count').textContent) > beforeNavigation, 'Entering a path navigates the live runtime with query and fragment');
  const beforeHash = app.contentDocument.querySelector('#request-count').textContent;
  app.contentWindow.location.hash = '#request-path';
  await waitFor(() => address.value.endsWith('#request-path'), 'fragment synchronization');
  check(app.contentDocument.querySelector('#request-count').textContent === beforeHash
    && new URL(playground.contentWindow.location.href).searchParams.get('path') === address.value
    && launcher.querySelector('#direct').href.endsWith('#request-path'), 'Fragment changes synchronize the address and launcher links without a Python request');
  const validURL = app.contentWindow.location.href;
  let rejected = true;
  for (const invalid of ['https://example.com/', '//example.com/', '/../../outside/', '/%2e%2e/%2e%2e/outside/']) {
    address.value = invalid;
    address.dispatchEvent(new playground.contentWindow.Event('input', { bubbles: true }));
    launcher.querySelector('#address-form').requestSubmit();
    rejected = rejected && address.validity.customError && !!launcher.querySelector('#address-error').textContent
      && app.contentWindow.location.href === validURL;
  }
  check(rejected, 'External URLs and escaping paths are rejected without navigating');
  address.value = '';
  address.dispatchEvent(new playground.contentWindow.Event('input', { bubbles: true }));
  launcher.querySelector('#address-form').requestSubmit();
  await waitFor(() => address.value === '/' && app.contentDocument?.querySelector('#request-path')?.textContent === '/', 'empty address opens home');
  check(!address.validity.customError && !launcher.querySelector('#address-error').textContent, 'An empty address opens home and clears validation');

  // Reload the owner document, not merely the application iframe.
  playground.contentWindow.location.reload();
  const restarted = await waitFor(() => {
    const candidate = playground.contentDocument?.querySelector('#application');
    const url = candidate?.getAttribute('src');
    return url && !new URL(url, location.origin).pathname.startsWith(`${prefix}/`)
      && candidate.contentDocument?.querySelector('#request-count') && candidate;
  }, 'owner restart');
  check(restarted.contentDocument.querySelector('#request-count').textContent === '1', 'Owner reload creates fresh disposable Python state');
  const stale = await request(`${prefix}/`);
  check(stale.status === 503, 'Old runtime URL fails after owner closes');
} catch (error) {
  check(false, error.stack || error.message);
} finally {
  runtime.close();
  lines.push(failures ? `${failures} check(s) failed.` : 'All automated checks passed.');
  lines.push('Also verify direct top-level URLs in a fresh browser context; see README.md.');
  results.textContent = lines.join('\n');
  document.documentElement.dataset.result = failures ? 'failed' : 'passed';
}
