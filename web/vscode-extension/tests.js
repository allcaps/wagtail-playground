const vscode = require('vscode');

exports.run = async function run() {
  const extension = vscode.extensions.getExtension('wagtail-playground.wagtail-playground-proof');
  if (!extension) throw new Error('The browser extension was not loaded.');
  await extension.activate();
  const project = `editor-test-${crypto.randomUUID()}`;
  const first = await vscode.commands.executeCommand('wagtail.connect', {
    url: `http://playground.localhost:8000/?project=${project}`, openWorkspace: false,
  });
  const saved = await vscode.commands.executeCommand('wagtail.verifyConnection');
  if (saved.runtimeId !== first.runtimeId) throw new Error('Saving replaced the Python runtime.');
  const second = await vscode.commands.executeCommand('wagtail.preview');
  if (second.runtimeId !== first.runtimeId) throw new Error('Showing the preview replaced the Python runtime.');
  console.log('PASS real web extension, worker-backed editor save and stable preview runtime');
};
