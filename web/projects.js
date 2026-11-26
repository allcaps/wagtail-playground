import { ProjectCatalog } from '/project-catalog.js';

const catalog = new ProjectCatalog();
const incoming = new URL(location.href);
const applicationPath = incoming.pathname.match(/^\/app\/[^/]+(\/.*)?$/);
const legacyTutorial = incoming.searchParams.get('example') === 'education';
const projectID = incoming.searchParams.get('project') || (legacyTutorial ? 'tutorial' : null);
const error = document.querySelector('#projects-error');
const form = document.querySelector('#create-project');
const create = document.querySelector('#create');
const projectList = document.querySelector('#project-list');
let requestedPath = incoming.searchParams.get('path') || '/';
if (applicationPath) requestedPath = (applicationPath[1] || '/') + incoming.search + incoming.hash;
if (!requestedPath.startsWith('/') || requestedPath.startsWith('//')) requestedPath = '/';

function projectURL(id, path = '/') {
  const url = new URL('/', location.origin);
  url.searchParams.set('project', id);
  if (path !== '/') url.searchParams.set('path', path);
  return url;
}

async function showProjects() {
  const projects = await catalog.list();
  projectList.replaceChildren();
  document.querySelector('#no-projects').hidden = projects.length > 0;
  for (const project of projects) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = projectURL(project.id, requestedPath);
    link.pathname = '/vscode/';
    link.textContent = project.name;
    const date = document.createElement('span');
    date.className = 'project-date';
    date.textContent = project.lastOpened
      ? `Last opened ${new Date(project.lastOpened).toLocaleString()}`
      : `Created ${new Date(project.createdAt).toLocaleString()}`;
    const details = document.createElement('div');
    details.className = 'project-info';
    details.append(link, date);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Delete project';
    remove.setAttribute('aria-label', `Delete project ${project.name}`);
    remove.addEventListener('click', async () => {
      if (!confirm(`Delete “${project.name}”? All source files, uploads and database content will be permanently removed from this browser.`)) return;
      remove.disabled = true;
      remove.textContent = 'Deleting…';
      error.textContent = '';
      try {
        await catalog.delete(project.id, () => {
          error.textContent = 'Close other tabs using this project to finish deleting it.';
        });
        error.textContent = '';
        await showProjects();
      } catch (failure) {
        error.textContent = failure.message;
        remove.disabled = false;
        remove.textContent = 'Delete project';
      }
    });
    item.append(details, remove);
    projectList.append(item);
  }
}

try {
  await catalog.open();
  if (projectID) {
    const project = await catalog.remember(projectID);
    document.querySelector('#projects').hidden = true;
    document.querySelector('#workspace').hidden = false;
    document.body.classList.add('preview-page');
    history.replaceState(null, '', projectURL(project.id, requestedPath));
    const { launchProject } = await import('/launcher.js');
    const editor = incoming.searchParams.has('editorSession') ? {
      origin: incoming.searchParams.get('editorOrigin'),
      session: incoming.searchParams.get('editorSession'),
    } : null;
    await launchProject(project, catalog, editor);
  } else {
    if (applicationPath) {
      document.querySelector('#projects-intro').textContent = 'Choose a project to open this application path.';
    }
    await catalog.discoverSavedProjects();
    await showProjects();
    create.disabled = false;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      create.disabled = true;
      error.textContent = '';
      try {
        const project = await catalog.create(document.querySelector('#project-name').value);
        const destination = projectURL(project.id);
        destination.pathname = '/vscode/';
        location.assign(destination);
      } catch (failure) {
        error.textContent = failure.message;
        create.disabled = false;
      }
    });
    window.addEventListener('pageshow', async (event) => {
      if (!event.persisted) return;
      try {
        await catalog.discoverSavedProjects();
        await showProjects();
        create.disabled = false;
      } catch (failure) {
        error.textContent = failure.message;
      }
    });
  }
} catch (failure) {
  error.textContent = `Could not open saved projects: ${failure.message}`;
  error.hidden = false;
}
