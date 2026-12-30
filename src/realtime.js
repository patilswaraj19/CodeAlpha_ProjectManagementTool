'use strict';

const { WebSocketServer, WebSocket } = require('ws');
const { SESSION_COOKIE_NAME, getSessionUser, parseCookies } = require('./auth');

function createRealtimeHub(server, db) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  // Map<WebSocket, { user, projectIds: Set<number> }>
  const clients = new Map();

  function isProjectMember(projectId, userId) {
    return Boolean(
      db
        .prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?')
        .get(projectId, userId)
    );
  }

  function broadcastOnlineUsers(projectId) {
    const uniqueUsers = new Map();
    for (const meta of clients.values()) {
      if (meta.projectIds.has(projectId)) {
        uniqueUsers.set(meta.user.id, {
          id: meta.user.id,
          name: meta.user.name,
          username: meta.user.username,
          avatarColor: meta.user.avatarColor,
        });
      }
    }
    broadcastToProject(projectId, {
      type: 'presence',
      projectId,
      users: [...uniqueUsers.values()],
    });
  }

  wss.on('connection', (ws, req) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    const user = token ? getSessionUser(db, token) : null;

    if (!user) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const meta = { user, projectIds: new Set() };
    clients.set(ws, meta);

    ws.send(JSON.stringify({ type: 'connected', userId: user.id }));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'subscribe' && Number.isInteger(Number(msg.projectId))) {
          const projectId = Number(msg.projectId);
          if (isProjectMember(projectId, user.id)) {
            meta.projectIds.add(projectId);
            broadcastOnlineUsers(projectId);
          }
        } else if (msg.type === 'unsubscribe' && Number.isInteger(Number(msg.projectId))) {
          const projectId = Number(msg.projectId);
          meta.projectIds.delete(projectId);
          broadcastOnlineUsers(projectId);
        }
      } catch {
        // Ignore malformed client messages.
      }
    });

    ws.on('close', () => {
      const subscribed = [...meta.projectIds];
      clients.delete(ws);
      for (const projectId of subscribed) {
        broadcastOnlineUsers(projectId);
      }
    });
  });

  function broadcastToProject(projectId, event) {
    const payload = JSON.stringify(event);
    for (const [ws, meta] of clients.entries()) {
      if (ws.readyState === WebSocket.OPEN && meta.projectIds.has(projectId)) {
        ws.send(payload);
      }
    }
  }

  function sendToUser(userId, event) {
    const payload = JSON.stringify(event);
    for (const [ws, meta] of clients.entries()) {
      if (ws.readyState === WebSocket.OPEN && meta.user.id === userId) {
        ws.send(payload);
      }
    }
  }

  function notifyUser({ userId, projectId = null, taskId = null, message }) {
    const res = db
      .prepare(
        'INSERT INTO notifications (user_id, project_id, task_id, message) VALUES (?, ?, ?, ?)'
      )
      .run(userId, projectId, taskId, message);
    const notif = db
      .prepare('SELECT * FROM notifications WHERE id = ?')
      .get(Number(res.lastInsertRowid));
    const formatted = {
      id: notif.id,
      projectId: notif.project_id,
      taskId: notif.task_id,
      message: notif.message,
      isRead: Boolean(notif.is_read),
      createdAt: notif.created_at,
    };
    sendToUser(userId, { type: 'notification', notification: formatted });
    return formatted;
  }

  function close() {
    for (const ws of clients.keys()) {
      ws.terminate();
    }
    wss.close();
  }

  return { broadcastToProject, sendToUser, notifyUser, close };
}

module.exports = { createRealtimeHub };
