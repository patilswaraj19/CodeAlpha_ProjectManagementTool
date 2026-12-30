import {
  apiFetch,
  enableDialogFallback,
  escapeHtml,
  initShell,
  renderAvatar,
  showToast,
} from './api.js';

const PROJECT_COLORS = ['#2563EB', '#0F766E', '#B45309', '#7C3AED', '#BE123C', '#0369A1'];
let selectedColor = PROJECT_COLORS[0];

let currentUser = null;
let loadedProjects = [];
let pendingDeleteId = null;

function renderDashboard(projects) {
  loadedProjects = projects;
  const statsEl = document.querySelector('#dashboard-stats');
  const gridEl = document.querySelector('#projects-grid');

  const totalTasks = projects.reduce((s, p) => s + p.totalTasks, 0);
  const doneTasks = projects.reduce((s, p) => s + p.doneTasks, 0);
  const inProgress = projects.reduce((s, p) => s + p.inProgressTasks, 0);

  statsEl.innerHTML = `
    <div class="stat-card"><span>Projects</span><strong>${projects.length}</strong></div>
    <div class="stat-card"><span>Total Tasks</span><strong>${totalTasks}</strong></div>
    <div class="stat-card"><span>In Progress</span><strong>${inProgress}</strong></div>
    <div class="stat-card"><span>Completed</span><strong>${doneTasks}</strong></div>
  `;

  if (!projects.length) {
    gridEl.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <h2>No projects yet</h2>
        <p style="color: var(--ink-muted);">Create your first collaborative board to start organizing tasks.</p>
      </div>
    `;
    return;
  }

  gridEl.innerHTML = projects
    .map((p) => {
      const pct = p.totalTasks ? Math.round((p.doneTasks / p.totalTasks) * 100) : 0;
      const avatars = p.members.slice(0, 5).map((m) => renderAvatar(m, 'xs')).join('');
      const isOwner = currentUser && p.ownerId === currentUser.id;
      const deleteBtn = isOwner
        ? `<button type="button" class="project-delete-btn" data-delete-project="${p.id}" aria-label="Delete ${escapeHtml(p.name)}" title="Delete project">
             <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
               <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" stroke-linecap="round" stroke-linejoin="round"/>
             </svg>
           </button>`
        : '';

      return `
        <article class="project-card" style="border-block-start-color: ${escapeHtml(p.color)}" data-project-card="${p.id}">
          <div class="project-card-head">
            <h2><a href="/board.html?id=${p.id}">${escapeHtml(p.name)}</a></h2>
            ${deleteBtn}
          </div>
          <p>${escapeHtml(p.description || 'Shared project board.')}</p>
          <div class="progress-wrap">
            <div class="progress-label">
              <span>${p.doneTasks} / ${p.totalTasks} tasks done</span>
              <span>${pct}%</span>
            </div>
            <progress class="board-progress" value="${p.doneTasks}" max="${Math.max(1, p.totalTasks)}"></progress>
          </div>
          <div class="project-footer">
            <div class="avatar-stack">${avatars}</div>
            <a href="/board.html?id=${p.id}" style="font-size: 0.82rem; font-weight: 600; color: var(--accent);">Open Board &rarr;</a>
          </div>
        </article>
      `;
    })
    .join('');
}

async function boot() {
  currentUser = await initShell();
  if (!currentUser) return;

  const { projects } = await apiFetch('/api/projects');
  renderDashboard(projects);

  const dialog = document.querySelector('#new-project-dialog');
  const deleteDialog = document.querySelector('#delete-project-dialog');
  enableDialogFallback(dialog);
  enableDialogFallback(deleteDialog);

  document.querySelector('#projects-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-delete-project]');
    if (!btn) return;
    const id = Number(btn.dataset.deleteProject);
    const project = loadedProjects.find((p) => p.id === id);
    if (!project) return;
    pendingDeleteId = id;
    document.querySelector('#delete-project-name').textContent = project.name;
    deleteDialog.showModal();
  });

  document.querySelector('#close-delete-dialog').addEventListener('click', () => deleteDialog.close());
  document.querySelector('#cancel-delete-project').addEventListener('click', () => deleteDialog.close());
  document.querySelector('#confirm-delete-project').addEventListener('click', async (e) => {
    if (!pendingDeleteId) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await apiFetch(`/api/projects/${pendingDeleteId}`, { method: 'DELETE' });
      const deletedId = pendingDeleteId;
      pendingDeleteId = null;
      deleteDialog.close();
      renderDashboard(loadedProjects.filter((p) => p.id !== deletedId));
      showToast('Project deleted.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  const swatchWrap = document.querySelector('#project-swatches');
  swatchWrap.innerHTML = PROJECT_COLORS.map(
    (c) =>
      `<button type="button" class="swatch${c === selectedColor ? ' is-selected' : ''}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
  ).join('');
  swatchWrap.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-color]');
    if (!btn) return;
    selectedColor = btn.dataset.color;
    swatchWrap.querySelectorAll('.swatch').forEach((s) => s.classList.remove('is-selected'));
    btn.classList.add('is-selected');
  });

  document.querySelector('#new-project-btn').addEventListener('click', () => {
    document.querySelector('#project-alert').hidden = true;
    dialog.showModal();
  });
  document.querySelector('#close-project-dialog').addEventListener('click', () => dialog.close());

  document.querySelector('#new-project-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertEl = document.querySelector('#project-alert');
    alertEl.hidden = true;
    const body = {
      name: document.querySelector('#project-name').value.trim(),
      description: document.querySelector('#project-desc').value.trim(),
      color: selectedColor,
    };
    try {
      const { project } = await apiFetch('/api/projects', { method: 'POST', body });
      dialog.close();
      showToast(`Created "${project.name}"!`, 'success');
      window.location.href = `/board.html?id=${project.id}`;
    } catch (err) {
      alertEl.textContent = err.message;
      alertEl.hidden = false;
    }
  });
}

boot();
