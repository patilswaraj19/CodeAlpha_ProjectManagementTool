'use strict';

export const State = {
  user: null,
  ws: null,
  wsListeners: new Set(),
  notifications: [],
  unreadCount: 0,
};

export function escapeHtml(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getInitials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();
}

export function renderAvatar(user, size = '') {
  const cls = size === 'xs' ? 'avatar avatar-xs' : 'avatar';
  const title = escapeHtml(user?.name || user?.username || '');
  const color = escapeHtml(user?.avatarColor || '#2563EB');
  return `<span class="${cls}" style="background:${color}" title="${title}" aria-label="${title}">${escapeHtml(getInitials(user?.name || user?.username))}</span>`;
}

export function relativeTime(sqlDate) {
  if (!sqlDate) return '';
  const d = new Date(sqlDate.includes('T') ? sqlDate : `${sqlDate.replace(' ', 'T')}Z`);
  const sec = Math.max(1, Math.floor((Date.now() - d.getTime()) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && typeof options.body === 'object') {
    headers['Content-Type'] = 'application/json';
    options = { ...options, body: JSON.stringify(options.body) };
  }
  const res = await fetch(url, { credentials: 'same-origin', ...options, headers });
  const data = await res.json().catch(() => ({ error: 'Unexpected server response.' }));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

let toastRegion = null;
export function showToast(msg, type = 'default') {
  if (!toastRegion) {
    toastRegion = document.createElement('div');
    toastRegion.className = 'toast-region';
    toastRegion.setAttribute('aria-live', 'polite');
    document.body.append(toastRegion);
  }
  const el = document.createElement('div');
  el.className = `toast${type === 'success' ? ' is-success' : type === 'error' ? ' is-error' : ''}`;
  el.setAttribute('role', 'status');
  el.textContent = msg;
  toastRegion.append(el);
  window.setTimeout(() => el.remove(), 3500);
}

export function enableDialogFallback(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  let pressedOut = false;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener('pointerdown', (e) => { pressedOut = outside(e); });
  dialog.addEventListener('pointerup', (e) => { if (pressedOut && outside(e)) dialog.close(); });
}

export function onRealtime(fn) {
  State.wsListeners.add(fn);
  return () => State.wsListeners.delete(fn);
}

export function wsSend(obj) {
  if (State.ws && State.ws.readyState === WebSocket.OPEN) {
    State.ws.send(JSON.stringify(obj));
  }
}

function connectWebSocket(onOpen) {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
  State.ws = ws;

  const setLiveUI = (online) => {
    const pill = document.querySelector('#ws-live-pill');
    if (!pill) return;
    pill.classList.toggle('is-offline', !online);
    pill.innerHTML = `<span class="live-dot" aria-hidden="true"></span><span>${online ? 'Live' : 'Reconnecting'}</span>`;
  };

  ws.addEventListener('open', () => {
    setLiveUI(true);
    if (onOpen) onOpen();
  });

  ws.addEventListener('message', (e) => {
    try {
      const event = JSON.parse(e.data);
      if (event.type === 'notification' && event.notification) {
        State.notifications.unshift(event.notification);
        State.unreadCount += 1;
        renderNotifications();
        showToast(event.notification.message, 'success');
      }
      for (const fn of State.wsListeners) fn(event);
    } catch {
      // Ignore invalid JSON.
    }
  });

  ws.addEventListener('close', () => {
    setLiveUI(false);
    window.setTimeout(() => {
      if (State.user) connectWebSocket(onOpen);
    }, 2500);
  });
}

function renderNotifications() {
  const badge = document.querySelector('#notif-badge');
  const list = document.querySelector('#notif-list');
  if (badge) {
    badge.textContent = String(State.unreadCount);
    badge.hidden = State.unreadCount === 0;
  }
  if (!list) return;
  if (!State.notifications.length) {
    list.innerHTML = `<p style="padding: 1.25rem; margin: 0; text-align: center; font-size: 0.86rem; color: var(--ink-muted);">You're all caught up!</p>`;
    return;
  }
  list.innerHTML = State.notifications
    .map(
      (n) => `
      <div class="notif-item${n.isRead ? '' : ' is-unread'}" data-notif-id="${n.id}" data-project-id="${n.projectId || ''}">
        <div>${escapeHtml(n.message)}</div>
        <span>${escapeHtml(relativeTime(n.createdAt))}</span>
      </div>`
    )
    .join('');
}

export async function initShell({ onWsOpen } = {}) {
  try {
    const me = await apiFetch('/api/auth/me');
    State.user = me.user || null;
  } catch {
    State.user = null;
  }

  if (!State.user) {
    window.location.href = `/auth.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    return null;
  }

  const mount = document.querySelector('#topbar-mount');
  if (mount) {
    mount.innerHTML = `
      <header class="topbar">
        <div class="topbar-inner">
          <a href="/index.html" class="brand">
            <span class="brand-mark" aria-hidden="true">F</span>
            <span>FlowBoard</span>
          </a>

          <div class="topbar-actions">
            <span id="ws-live-pill" class="live-pill is-offline" title="WebSocket real-time status">
              <span class="live-dot" aria-hidden="true"></span><span>Connecting</span>
            </span>

            <button type="button" class="notif-btn" popovertarget="notif-popover" aria-label="Notifications">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
              </svg>
              <span id="notif-badge" class="notif-badge" hidden>0</span>
            </button>

            <div id="notif-popover" class="notif-panel" popover="auto">
              <div class="notif-head">
                <strong>Notifications</strong>
                <button type="button" class="btn btn-ghost btn-sm" id="mark-all-read-btn">Mark all read</button>
              </div>
              <div id="notif-list" class="notif-list"></div>
            </div>

            ${renderAvatar(State.user)}
            <button type="button" class="btn btn-outline btn-sm" id="logout-btn">Sign Out</button>
          </div>
        </div>
      </header>
    `;

    mount.querySelector('#logout-btn').addEventListener('click', async () => {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/auth.html';
    });

    mount.querySelector('#mark-all-read-btn').addEventListener('click', async () => {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      State.notifications = State.notifications.map((n) => ({ ...n, isRead: true }));
      State.unreadCount = 0;
      renderNotifications();
    });

    mount.querySelector('#notif-list').addEventListener('click', async (e) => {
      const item = e.target.closest('[data-notif-id]');
      if (!item) return;
      const id = Number(item.dataset.notifId);
      const projectId = item.dataset.projectId;
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      const target = State.notifications.find((n) => n.id === id);
      if (target && !target.isRead) {
        target.isRead = true;
        State.unreadCount = Math.max(0, State.unreadCount - 1);
      }
      renderNotifications();
      if (projectId) window.location.href = `/board.html?id=${encodeURIComponent(projectId)}`;
    });
  }

  try {
    const data = await apiFetch('/api/notifications');
    State.notifications = data.notifications;
    State.unreadCount = data.unreadCount;
    renderNotifications();
  } catch {
    // Ignore.
  }

  connectWebSocket(onWsOpen);
  return State.user;
}
