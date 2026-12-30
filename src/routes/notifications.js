'use strict';

const express = require('express');

function createNotificationsRouter(db, requireAuth) {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    const rows = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 30`
      )
      .all(req.user.id);

    const notifications = rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      taskId: r.task_id,
      message: r.message,
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
    }));
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    res.json({ notifications, unreadCount });
  });

  router.post('/read-all', (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    res.json({ ok: true, unreadCount: 0 });
  });

  router.post('/:id/read', (req, res) => {
    const id = Number(req.params.id);
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
      id,
      req.user.id
    );
    const unreadCount = db
      .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0')
      .get(req.user.id).c;
    res.json({ ok: true, unreadCount });
  });

  return router;
}

module.exports = { createNotificationsRouter };
