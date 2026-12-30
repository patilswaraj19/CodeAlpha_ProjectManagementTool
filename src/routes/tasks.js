'use strict';

const express = require('express');
const { requireMembership, formatTask, TASK_SELECT } = require('./projects');

const VALID_STATUSES = new Set(['backlog', 'todo', 'in_progress', 'done']);
const VALID_PRIORITIES = new Set(['low', 'medium', 'high']);

function formatComment(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    content: row.content,
    createdAt: row.created_at,
    author: {
      id: row.user_id,
      name: row.author_name,
      username: row.author_username,
      avatarColor: row.author_color,
    },
  };
}

function createTasksRouter(db, requireAuth, getRealtime) {
  const router = express.Router();

  router.use(requireAuth);

  // Create task inside a project.
  router.post('/projects/:id/tasks', (req, res) => {
    const projectId = Number(req.params.id);
    if (!requireMembership(db, projectId, req.user.id)) {
      return res.status(403).json({ error: 'You do not have access to this project.' });
    }
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });

    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const status = VALID_STATUSES.has(req.body?.status) ? req.body.status : 'todo';
    const priority = VALID_PRIORITIES.has(req.body?.priority) ? req.body.priority : 'medium';
    const dueDate = String(req.body?.dueDate || '').trim() || null;
    const assigneeId = req.body?.assigneeId ? Number(req.body.assigneeId) : null;

    if (title.length < 2 || title.length > 120) {
      return res.status(400).json({ error: 'Task title must be 2–120 characters.' });
    }
    if (description.length > 1000) {
      return res.status(400).json({ error: 'Description must be 1000 characters or fewer.' });
    }
    if (assigneeId && !requireMembership(db, projectId, assigneeId)) {
      return res.status(400).json({ error: 'Assignee must be a member of this project.' });
    }

    const maxPos = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS p FROM tasks WHERE project_id = ? AND status = ?')
      .get(projectId, status).p;

    const result = db
      .prepare(
        `INSERT INTO tasks (project_id, title, description, status, priority, assignee_id, creator_id, due_date, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(projectId, title, description, status, priority, assigneeId, req.user.id, dueDate, maxPos + 1);

    const taskId = Number(result.lastInsertRowid);
    const task = formatTask(db, db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(taskId));

    const rt = getRealtime();
    if (rt) {
      rt.broadcastToProject(projectId, { type: 'task_created', projectId, task });
      if (assigneeId && assigneeId !== req.user.id) {
        rt.notifyUser({
          userId: assigneeId,
          projectId,
          taskId,
          message: `${req.user.name} assigned you to "${title}" in ${project.name}`,
        });
      }
    }

    return res.status(201).json({ task });
  });

  // Update task (move column, assign member, edit fields).
  router.patch('/tasks/:id', (req, res) => {
    const taskId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!existing) return res.status(404).json({ error: 'Task not found.' });
    if (!requireMembership(db, existing.project_id, req.user.id)) {
      return res.status(403).json({ error: 'You do not have access to this task.' });
    }

    const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
    const description =
      req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
    const status =
      req.body?.status !== undefined && VALID_STATUSES.has(req.body.status)
        ? req.body.status
        : existing.status;
    const priority =
      req.body?.priority !== undefined && VALID_PRIORITIES.has(req.body.priority)
        ? req.body.priority
        : existing.priority;
    const dueDate =
      req.body?.dueDate !== undefined ? String(req.body.dueDate || '').trim() || null : existing.due_date;
    const assigneeId =
      req.body?.assigneeId !== undefined
        ? req.body.assigneeId
          ? Number(req.body.assigneeId)
          : null
        : existing.assignee_id;
    const position =
      req.body?.position !== undefined && Number.isInteger(Number(req.body.position))
        ? Number(req.body.position)
        : existing.position;

    if (title.length < 2 || title.length > 120) {
      return res.status(400).json({ error: 'Task title must be 2–120 characters.' });
    }
    if (assigneeId && !requireMembership(db, existing.project_id, assigneeId)) {
      return res.status(400).json({ error: 'Assignee must be a member of this project.' });
    }

    db.prepare(
      `UPDATE tasks
       SET title = ?, description = ?, status = ?, priority = ?,
           assignee_id = ?, due_date = ?, position = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(title, description, status, priority, assigneeId, dueDate, position, taskId);

    const task = formatTask(db, db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(taskId));
    const project = db.prepare('SELECT name FROM projects WHERE id = ?').get(existing.project_id);

    const rt = getRealtime();
    if (rt) {
      rt.broadcastToProject(existing.project_id, {
        type: 'task_updated',
        projectId: existing.project_id,
        task,
      });
      if (assigneeId && assigneeId !== existing.assignee_id && assigneeId !== req.user.id) {
        rt.notifyUser({
          userId: assigneeId,
          projectId: existing.project_id,
          taskId,
          message: `${req.user.name} assigned you to "${task.title}" in ${project.name}`,
        });
      }
    }

    return res.json({ task });
  });

  // Delete task.
  router.delete('/tasks/:id', (req, res) => {
    const taskId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!existing) return res.status(404).json({ error: 'Task not found.' });
    if (!requireMembership(db, existing.project_id, req.user.id)) {
      return res.status(403).json({ error: 'You do not have access to this task.' });
    }

    db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);

    const rt = getRealtime();
    if (rt) {
      rt.broadcastToProject(existing.project_id, {
        type: 'task_deleted',
        projectId: existing.project_id,
        taskId,
      });
    }

    return res.json({ ok: true, id: taskId });
  });

  // List comments on a task.
  router.get('/tasks/:id/comments', (req, res) => {
    const taskId = Number(req.params.id);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (!requireMembership(db, task.project_id, req.user.id)) {
      return res.status(403).json({ error: 'You do not have access to this task.' });
    }

    const rows = db
      .prepare(
        `SELECT c.*, u.name AS author_name, u.username AS author_username, u.avatar_color AS author_color
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.task_id = ?
         ORDER BY c.created_at ASC, c.id ASC`
      )
      .all(taskId);

    return res.json({ comments: rows.map(formatComment) });
  });

  // Add comment on a task.
  router.post('/tasks/:id/comments', (req, res) => {
    const taskId = Number(req.params.id);
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (!requireMembership(db, task.project_id, req.user.id)) {
      return res.status(403).json({ error: 'You do not have access to this task.' });
    }

    const content = String(req.body?.content || '').trim();
    if (content.length < 1 || content.length > 600) {
      return res.status(400).json({ error: 'Comment must be 1–600 characters.' });
    }

    const result = db
      .prepare('INSERT INTO comments (task_id, user_id, content) VALUES (?, ?, ?)')
      .run(taskId, req.user.id, content);

    const row = db
      .prepare(
        `SELECT c.*, u.name AS author_name, u.username AS author_username, u.avatar_color AS author_color
         FROM comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.id = ?`
      )
      .get(Number(result.lastInsertRowid));
    const comment = formatComment(row);
    const commentCount = db
      .prepare('SELECT COUNT(*) AS c FROM comments WHERE task_id = ?')
      .get(taskId).c;

    const rt = getRealtime();
    if (rt) {
      rt.broadcastToProject(task.project_id, {
        type: 'comment_added',
        projectId: task.project_id,
        taskId,
        comment,
        commentCount,
      });

      const targets = new Set();
      if (task.assignee_id && task.assignee_id !== req.user.id) targets.add(task.assignee_id);
      if (task.creator_id && task.creator_id !== req.user.id) targets.add(task.creator_id);
      for (const uid of targets) {
        rt.notifyUser({
          userId: uid,
          projectId: task.project_id,
          taskId,
          message: `${req.user.name} commented on "${task.title}"`,
        });
      }
    }

    return res.status(201).json({ comment, commentCount });
  });

  return router;
}

module.exports = { createTasksRouter };
