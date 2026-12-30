import {
  State,
  apiFetch,
  enableDialogFallback,
  escapeHtml,
  initShell,
  onRealtime,
  relativeTime,
  renderAvatar,
  showToast,
  wsSend,
} from './api.js';

const COLUMNS = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'done', label: 'Done' },
];

let projectId = Number(new URLSearchParams(window.location.search).get('id'));
let boardProject = null;
let members = [];
let tasks = [];
let currentFilter = 'all';
let openDetailTaskId = null;

function filteredTasks() {
  return tasks.filter((t) => {
    if (currentFilter === 'mine') return t.assignee && t.assignee.id === State.user.id;
    if (currentFilter === 'high') return t.priority === 'high';
    return true;
  });
}

function renderHeader() {
  document.title = `${boardProject.name} — FlowBoard`;
  document.querySelector('#board-title').textContent = boardProject.name;
  document.querySelector('#board-description').textContent = boardProject.description || '';
  document.querySelector('#board-color-dot').style.background = boardProject.color;
  document.querySelector('#board-members-stack').innerHTML = members
    .slice(0, 6)
    .map((m) => renderAvatar(m, 'xs'))
    .join('');

  const assigneeSelect = document.querySelector('#new-task-assignee');
  if (assigneeSelect) {
    assigneeSelect.innerHTML = [
      `<option value="">Unassigned</option>`,
      ...members.map((m) => `<option value="${m.id}">${escapeHtml(m.name)} (@${escapeHtml(m.username)})</option>`),
    ].join('');
  }
}

function renderBoard() {
  const board = document.querySelector('#kanban-board');
  const visible = filteredTasks();

  board.innerHTML = COLUMNS.map((col) => {
    const colTasks = visible.filter((t) => t.status === col.id);
    return `
      <section class="kanban-col" data-col-status="${col.id}" aria-label="${col.label}">
        <div class="col-header">
          <h2 class="col-title">${col.label} <span class="col-count">${colTasks.length}</span></h2>
        </div>
        <div class="task-stack" data-stack="${col.id}">
          ${colTasks
            .map(
              (t) => `
            <article class="task-card" draggable="true" data-task-id="${t.id}" tabindex="0">
              <div class="task-top">
                <span class="priority-badge priority-${t.priority}">${t.priority}</span>
                ${t.dueDate ? `<span style="font-size:0.74rem; color:var(--ink-muted);" class="tabular">${escapeHtml(t.dueDate)}</span>` : ''}
              </div>
              <h3 class="task-title">${escapeHtml(t.title)}</h3>
              <div class="task-meta">
                <div class="task-meta-left">
                  <span title="Comments">&#128172; <span class="tabular" data-task-comment-count="${t.id}">${t.commentCount}</span></span>
                </div>
                ${t.assignee ? renderAvatar(t.assignee, 'xs') : `<span style="font-size:0.74rem;">Unassigned</span>`}
              </div>
            </article>`
            )
            .join('')}
        </div>
        <button type="button" class="btn btn-ghost btn-sm add-card-btn" data-add-in-col="${col.id}">+ Add task</button>
      </section>
    `;
  }).join('');

  wireDragAndDrop(board);
}

function wireDragAndDrop(board) {
  let draggedId = null;

  board.querySelectorAll('.task-card').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      draggedId = Number(card.dataset.taskId);
      card.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(draggedId));
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      board.querySelectorAll('.kanban-col').forEach((c) => c.classList.remove('is-drag-over'));
    });
    card.addEventListener('click', () => openTaskDetail(Number(card.dataset.taskId)));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openTaskDetail(Number(card.dataset.taskId));
      }
    });
  });

  board.querySelectorAll('.kanban-col').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('is-drag-over');
    });
    col.addEventListener('dragleave', () => {
      col.classList.remove('is-drag-over');
    });
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('is-drag-over');
      const taskId = Number(e.dataTransfer.getData('text/plain')) || draggedId;
      const newStatus = col.dataset.colStatus;
      const task = tasks.find((t) => t.id === taskId);
      if (!task || task.status === newStatus) return;

      const prevStatus = task.status;
      task.status = newStatus;
      renderBoard();
      try {
        const res = await apiFetch(`/api/tasks/${taskId}`, {
          method: 'PATCH',
          body: { status: newStatus },
        });
        upsertTask(res.task);
        renderBoard();
      } catch (err) {
        task.status = prevStatus;
        renderBoard();
        showToast(err.message, 'error');
      }
    });
  });

  board.querySelectorAll('[data-add-in-col]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelector('#new-task-status').value = btn.dataset.addInCol;
      document.querySelector('#create-task-alert').hidden = true;
      document.querySelector('#create-task-dialog').showModal();
    });
  });
}

function upsertTask(task) {
  const idx = tasks.findIndex((t) => t.id === task.id);
  if (idx >= 0) tasks[idx] = task;
  else tasks.push(task);
}

async function openTaskDetail(taskId) {
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;
  openDetailTaskId = taskId;

  const dialog = document.querySelector('#task-detail-dialog');
  const body = document.querySelector('#task-detail-body');
  document.querySelector('#detail-modal-title').textContent = task.title;

  const memberOptions = [
    `<option value="">Unassigned</option>`,
    ...members.map(
      (m) => `<option value="${m.id}"${task.assignee?.id === m.id ? ' selected' : ''}>${escapeHtml(m.name)} (@${escapeHtml(m.username)})</option>`
    ),
  ].join('');

  body.innerHTML = `
    <div id="detail-alert" class="form-alert" role="alert" hidden></div>
    <form id="edit-task-form" class="form-grid">
      <div class="field">
        <label for="edit-task-title">Title</label>
        <input type="text" id="edit-task-title" value="${escapeHtml(task.title)}" minlength="2" maxlength="120" required>
      </div>
      <div class="field">
        <label for="edit-task-desc">Description</label>
        <textarea id="edit-task-desc" maxlength="1000">${escapeHtml(task.description || '')}</textarea>
      </div>
      <div class="form-grid form-grid-2">
        <div class="field">
          <label for="edit-task-status">Status</label>
          <select id="edit-task-status">
            ${COLUMNS.map((c) => `<option value="${c.id}"${task.status === c.id ? ' selected' : ''}>${c.label}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="edit-task-priority">Priority</label>
          <select id="edit-task-priority">
            <option value="low"${task.priority === 'low' ? ' selected' : ''}>Low</option>
            <option value="medium"${task.priority === 'medium' ? ' selected' : ''}>Medium</option>
            <option value="high"${task.priority === 'high' ? ' selected' : ''}>High</option>
          </select>
        </div>
      </div>
      <div class="form-grid form-grid-2">
        <div class="field">
          <label for="edit-task-assignee">Assignee</label>
          <select id="edit-task-assignee">${memberOptions}</select>
        </div>
        <div class="field">
          <label for="edit-task-due">Due date</label>
          <input type="date" id="edit-task-due" value="${escapeHtml(task.dueDate || '')}">
        </div>
      </div>
      <div style="display:flex; justify-content:space-between; gap:0.75rem;">
        <button type="button" class="btn btn-danger btn-sm" id="delete-task-btn">Delete Task</button>
        <button type="submit" class="btn btn-primary btn-sm">Save Changes</button>
      </div>
    </form>

    <section class="comment-section" aria-label="Task comments">
      <h3 style="margin:0; font-size:0.95rem;">Comments</h3>
      <div class="comment-list" id="detail-comments-list"><p style="font-size:0.84rem; color:var(--ink-muted); margin:0;">Loading comments…</p></div>
      <form class="comment-form" id="detail-comment-form">
        <input type="text" id="detail-comment-input" maxlength="600" placeholder="Write a comment or update…" required>
        <button type="submit" class="btn btn-primary btn-sm">Send</button>
      </form>
    </section>
  `;

  dialog.showModal();

  // Load comments.
  try {
    const { comments } = await apiFetch(`/api/tasks/${taskId}/comments`);
    renderDetailComments(comments);
  } catch (err) {
    body.querySelector('#detail-comments-list').innerHTML = `<p style="color:var(--high); font-size:0.84rem;">${escapeHtml(err.message)}</p>`;
  }

  body.querySelector('#edit-task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      title: body.querySelector('#edit-task-title').value.trim(),
      description: body.querySelector('#edit-task-desc').value.trim(),
      status: body.querySelector('#edit-task-status').value,
      priority: body.querySelector('#edit-task-priority').value,
      assigneeId: body.querySelector('#edit-task-assignee').value || null,
      dueDate: body.querySelector('#edit-task-due').value || null,
    };
    try {
      const res = await apiFetch(`/api/tasks/${taskId}`, { method: 'PATCH', body: payload });
      upsertTask(res.task);
      renderBoard();
      document.querySelector('#detail-modal-title').textContent = res.task.title;
      showToast('Task updated!', 'success');
    } catch (err) {
      const alertEl = body.querySelector('#detail-alert');
      alertEl.textContent = err.message;
      alertEl.hidden = false;
    }
  });

  body.querySelector('#delete-task-btn').addEventListener('click', async () => {
    try {
      await apiFetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
      tasks = tasks.filter((t) => t.id !== taskId);
      renderBoard();
      dialog.close();
      showToast('Task deleted.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  body.querySelector('#detail-comment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = body.querySelector('#detail-comment-input');
    const content = input.value.trim();
    if (!content) return;
    try {
      const res = await apiFetch(`/api/tasks/${taskId}/comments`, {
        method: 'POST',
        body: { content },
      });
      input.value = '';
      appendCommentIfOpen(taskId, res.comment, res.commentCount);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function renderDetailComments(comments) {
  const list = document.querySelector('#detail-comments-list');
  if (!list) return;
  if (!comments.length) {
    list.innerHTML = `<p id="no-task-comments" style="font-size:0.84rem; color:var(--ink-muted); margin:0;">No comments yet. Discuss this task with your team!</p>`;
    return;
  }
  list.innerHTML = comments.map(commentHtml).join('');
  list.scrollTop = list.scrollHeight;
}

function commentHtml(c) {
  return `
    <div class="comment-item" data-comment-id="${c.id}">
      ${renderAvatar(c.author, 'xs')}
      <div class="comment-bubble">
        <div class="comment-head">
          <strong>${escapeHtml(c.author.name)}</strong>
          <span>${escapeHtml(relativeTime(c.createdAt))}</span>
        </div>
        <div>${escapeHtml(c.content)}</div>
      </div>
    </div>
  `;
}

function appendCommentIfOpen(taskId, comment, commentCount) {
  const task = tasks.find((t) => t.id === taskId);
  if (task) task.commentCount = commentCount;
  const badge = document.querySelector(`[data-task-comment-count="${taskId}"]`);
  if (badge) badge.textContent = String(commentCount);

  if (openDetailTaskId === taskId) {
    const list = document.querySelector('#detail-comments-list');
    if (list && !list.querySelector(`[data-comment-id="${comment.id}"]`)) {
      list.querySelector('#no-task-comments')?.remove();
      list.insertAdjacentHTML('beforeend', commentHtml(comment));
      list.scrollTop = list.scrollHeight;
    }
  }
}

async function openInviteDialog() {
  const dialog = document.querySelector('#invite-dialog');
  document.querySelector('#invite-alert').hidden = true;
  renderMembersList();
  try {
    const { users } = await apiFetch('/api/users/search');
    document.querySelector('#user-suggestions').innerHTML = users
      .map((u) => `<option value="${escapeHtml(u.username)}">${escapeHtml(u.name)} (${escapeHtml(u.email)})</option>`)
      .join('');
  } catch {
    // Ignore.
  }
  dialog.showModal();
}

function renderMembersList() {
  document.querySelector('#members-list').innerHTML = members
    .map(
      (m) => `
      <div class="member-row">
        ${renderAvatar(m, 'xs')}
        <div style="flex:1 1 auto;">
          <strong>${escapeHtml(m.name)}</strong>
          <div style="font-size:0.76rem; color:var(--ink-muted);">@${escapeHtml(m.username)} &middot; ${escapeHtml(m.email)}</div>
        </div>
        <span style="font-size:0.75rem; font-weight:600; text-transform:uppercase; color:var(--ink-muted);">${escapeHtml(m.role)}</span>
      </div>`
    )
    .join('');
}

async function boot() {
  if (!Number.isInteger(projectId) || projectId <= 0) {
    window.location.href = '/index.html';
    return;
  }

  const user = await initShell({
    onWsOpen: () => wsSend({ type: 'subscribe', projectId }),
  });
  if (!user) return;

  try {
    const data = await apiFetch(`/api/projects/${projectId}`);
    boardProject = data.project;
    members = data.project.members;
    tasks = data.tasks;
    renderHeader();
    renderBoard();
    if (data.currentRole === 'owner') {
      document.querySelector('#delete-board-btn').hidden = false;
    }
    wsSend({ type: 'subscribe', projectId });
  } catch (err) {
    document.querySelector('#kanban-board').innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><h2>Could not open board</h2><p>${escapeHtml(err.message)}</p><a href="/index.html" class="btn btn-primary">Back to Projects</a></div>`;
    return;
  }

  // Real-time WebSocket event handling.
  onRealtime((event) => {
    if (event.projectId !== projectId) return;
    if (event.type === 'task_created' || event.type === 'task_updated') {
      upsertTask(event.task);
      renderBoard();
    } else if (event.type === 'task_deleted') {
      tasks = tasks.filter((t) => t.id !== event.taskId);
      renderBoard();
    } else if (event.type === 'comment_added') {
      appendCommentIfOpen(event.taskId, event.comment, event.commentCount);
    } else if (event.type === 'members_updated') {
      members = event.members;
      renderHeader();
      renderMembersList();
    } else if (event.type === 'project_deleted') {
      showToast(`Project "${event.name || ''}" was deleted.`, 'error');
      window.setTimeout(() => { window.location.href = '/index.html'; }, 800);
    } else if (event.type === 'presence') {
      const names = (event.users || []).map((u) => u.name.split(' ')[0]).join(', ');
      document.querySelector('#online-presence').textContent = names
        ? `Viewing now: ${names}`
        : '';
    }
  });

  // Dialog setup.
  ['create-task-dialog', 'task-detail-dialog', 'invite-dialog', 'delete-board-dialog'].forEach((id) =>
    enableDialogFallback(document.getElementById(id))
  );
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById(btn.dataset.closeModal).close());
  });
  document.querySelector('#task-detail-dialog').addEventListener('close', () => {
    openDetailTaskId = null;
  });

  document.querySelector('#delete-board-btn').addEventListener('click', () => {
    document.querySelector('#delete-board-name').textContent = boardProject.name;
    document.querySelector('#delete-board-dialog').showModal();
  });

  document.querySelector('#confirm-delete-board').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
      showToast('Project board deleted.', 'success');
      window.location.href = '/index.html';
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });

  document.querySelector('#new-task-btn').addEventListener('click', () => {
    document.querySelector('#create-task-alert').hidden = true;
    document.querySelector('#create-task-dialog').showModal();
  });
  document.querySelector('#invite-member-btn').addEventListener('click', openInviteDialog);

  document.querySelector('#task-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    currentFilter = btn.dataset.filter;
    document.querySelectorAll('#task-filters .pill').forEach((p) => p.classList.remove('is-active'));
    btn.classList.add('is-active');
    renderBoard();
  });

  document.querySelector('#create-task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const payload = {
      title: form.title.value.trim(),
      description: form.description.value.trim(),
      status: form.status.value,
      priority: form.priority.value,
      assigneeId: form.assigneeId.value || null,
      dueDate: form.dueDate.value || null,
    };
    try {
      const res = await apiFetch(`/api/projects/${projectId}/tasks`, {
        method: 'POST',
        body: payload,
      });
      upsertTask(res.task);
      renderBoard();
      form.reset();
      document.querySelector('#create-task-dialog').close();
      showToast(`Added "${res.task.title}"`, 'success');
    } catch (err) {
      const alertEl = document.querySelector('#create-task-alert');
      alertEl.textContent = err.message;
      alertEl.hidden = false;
    }
  });

  document.querySelector('#invite-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertEl = document.querySelector('#invite-alert');
    alertEl.hidden = true;
    const input = document.querySelector('#invite-identifier');
    try {
      const res = await apiFetch(`/api/projects/${projectId}/members`, {
        method: 'POST',
        body: { identifier: input.value.trim() },
      });
      members = res.members;
      renderHeader();
      renderMembersList();
      input.value = '';
      showToast(`Added ${res.added.name} to the project!`, 'success');
    } catch (err) {
      alertEl.textContent = err.message;
      alertEl.hidden = false;
    }
  });
}

boot();
