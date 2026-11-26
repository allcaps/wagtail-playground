import { ProjectCatalog } from '/project-catalog.js';

let api;
export let commands;

export const ready = (async () => {
  const response = await fetch('./build-info.json');
  if (!response.ok) throw new Error('Build the static editor with python3 scripts/build_editor.py first.');
  const build = await response.json();
  if (build.origin !== location.origin) throw new Error(`This editor build is configured for ${build.origin}/vscode/. Open that address to keep project storage consistent.`);
  const project = new URL(location.href).searchParams.get('project');
  if (!project || !/^[a-zA-Z0-9_-]{1,80}$/.test(project)) {
    throw new Error('Select a project from the Playground first, then choose Open editor.');
  }
  const catalog = new ProjectCatalog();
  await catalog.open();
  try {
    const currentProject = await catalog.remember(project);
    document.querySelector('#current-project').textContent = currentProject.name;
  } finally {
    catalog.db.close();
  }
  api = await import('./vendor/out/vs/workbench/workbench.web.main.internal.js');
  const folderUri = api.URI.from({
    scheme: 'wagtail-playground', authority: project, path: '/',
  });
  const resource = (path) => api.URI.from({ scheme: location.protocol.slice(0, -1), authority: location.host, path });
  document.querySelector('#startup').remove();
  api.create(document.querySelector('#workbench'), {
    workspaceProvider: {
      workspace: { folderUri }, trusted: true,
      async open(workspace, options) {
        const folder = workspace?.folderUri;
        if (!folder || folder.scheme !== 'wagtail-playground' || !/^[a-zA-Z0-9_-]{1,80}$/.test(folder.authority)) return false;
        const target = new URL('/vscode/', location.origin);
        target.searchParams.set('project', folder.authority);
        if (options?.reuse) location.assign(target);
        else window.open(target, '_blank', 'noopener');
        return true;
      },
    },
    webviewEndpoint: `${location.protocol}//{{uuid}}.${location.host}/vscode/vendor/out/vs/workbench/contrib/webview/browser/pre/`,
    additionalBuiltinExtensions: [resource('/vscode-extension')],
    productConfiguration: {
      enableTelemetry: false,
      webEndpointUrl: `${location.origin}/vscode/vendor`,
      webEndpointUrlTemplate: `${location.protocol}//{{uuid}}.${location.host}/vscode/vendor`,
    },
    configurationDefaults: {
      'telemetry.telemetryLevel': 'off', 'workbench.startupEditor': 'none',
      'workbench.enableExperiments': false,
    },
  });
  commands = api.commands;
  const url = new URL('/', location.origin);
  url.searchParams.set('project', project);
  return await commands.executeCommand('wagtail.connect', { url: url.href, openWorkspace: false, showSource: true });
})();

ready.catch((error) => {
  let status = document.querySelector('#startup');
  if (!status) {
    status = document.createElement('p');
    status.id = 'startup';
    status.style.cssText = 'position:fixed;bottom:1rem;left:1rem;z-index:100000;background:#fff;color:#900';
    document.body.append(status);
  }
  status.textContent = error.message;
});
