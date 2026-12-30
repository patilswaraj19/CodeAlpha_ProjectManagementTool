'use strict';

const express = require('express');
const { formatUser } = require('../auth');

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function requireMembership(db, projectId, userId) {
  return db
    .prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?')
    .get(projectId, userId);
}

function getProjectMembers(db, projectId) {
  return db
    .prepare(
      `SELECT u.id, u.name, u.username, u.email, u.avatar_color, u.created_at, pm.role
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ?
       ORDER BY CASE pm.role WHEN 'owner' THEN 0 ELSE 1 END, u.name ASC`
    )
    .all(projectId)
    .map((r) => ({ ...formatUser(r), role: r.role }));
}

function getProjectSummary(db, projectRow) {
  const stats = db
    .prepare(
      `SELECT
         COUNT(*) AS total_tasks,
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_tasks,
         SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_tasks
       FROM tasks WHERE project_id = ?`
    )
    .get(projectRow.id);

  return {
    id: projectRow.id,
    name: projectRow.name,
    description: projectRow.description,
    color: projectRow.color,
    ownerId: projectRow.owner_id,
    createdAt: projectRow.created_at,
    totalTasks: stats.total_tasks || 0,
    doneTasks: stats.done_tasks || 0,
    inProgressTasks: stats.in_progress_tasks || 0,
    members: getProjectMembers(db, projectRow.id),
  };
}

function formatTask(db, row) {
  const assignee = row.assignee_id
    ? {
        id: row.assignee_id,
        name: row.assignee_name,
        username: row.assignee_username,
        avatarColor: row.assignee_color,
      }
    : null;

  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.due_date || '',
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    creatorId: row.creator_id,
    creatorName: row.creator_name,
    commentCount: row.comment_count || 0,
    assignee,
  };
}

const TASK_SELECT = `
  SELECT
    t.*,
    a.name AS assignee_name,
    a.username AS assignee_username,
    a.avatar_color AS assignee_color,
    c.name AS creator_name,
    (SELECT COUNT(*) FROM comments cm WHERE cm.task_id = t.id) AS comment_count
  FROM tasks t
  LEFT JOIN users a ON a.id = t.assignee_id
  JOIN users c ON c.id = t.creator_id
`;

function createProjectsRouter(db, requireAuth, getRealtime) {
  const router = express.Router();

  router.use(requireAuth);

  // Search users to invite to a project.
  router.get('/users/search', (req, res) => {
    const q = String(req.query.q || '').trim();
    const like = `%${q}%`;
    const rows = q
      ? db
          .prepare(
            `SELECT * FROM users
             WHERE username LIKE ? OR name LIKE ? OR email LIKE ?
             ORDER BY name ASC LIMIT 12`
          )
          .all(like, like, like)
      : db.prepare('SELECT * FROM users ORDER BY name ASC LIMIT 12').all();

    res.json({ users: rows.map(formatUser) });
  });

  // List projects current user belongs to.
  router.get('/projects', (req, res) => {
    const rows = db
      .prepare(
        `SELECT p.* FROM projects p
         JOIN project_members pm ON pm.project_id = p.id
         WHERE pm.user_id = ?
         ORDER BY p.id DESC`
      )
      .all(req.user.id);

    res.json({ projects: rows.map((r) => getProjectSummary(db, r)) });
  });

  // Create group project.
  router.post('/projects', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const color = HEX_RE.test(String(req.body?.color || '')) ? String(req.body.color) : '#2563EB';

    if (name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Project name must be 2–80 characters.' });
    }
    if (description.length > 300) {
      return res.status(400).json({ error: 'Description must be 300 characters or fewer.' });
    }

    const result = db
      .prepare('INSERT INTO projects (name, description, color, owner_id) VALUES (?, ?, ?, ?)')
      .run(name, description, color, req.user.id);
    const projectId = Number(result.lastInsertRowid);

    db.prepare('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)').run(
      projectId,
      req.user.id,
      'owner'
    );

    const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    return res.status(201).json({ project: getProjectSummary(db, row) });
  });

  // Get full project board (details + members + tasks).
  router.get('/projects/:id', (req, res) => {
    const projectId = Number(req.params.id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ error: 'Invalid project ID.' });
    }
    const membership = requireMembership(db, projectId, req.user.id);
    if (!membership) {
      return res.status(403).json({ error: 'You do not have access to this project.' });
    }
    const projectRow = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!projectRow) return res.status(404).json({ error: 'Project not found.' });

    const taskRows = db
      .prepare(`${TASK_SELECT} WHERE t.project_id = ? ORDER BY t.position ASC, t.id ASC`)
      .all(projectId);

    return res.json({
      project: getProjectSummary(db, projectRow),
      currentRole: membership.role,
      tasks: taskRows.map((r) => formatTask(db, r)),
    });
  });

  // Delete project (owner only).
  router.delete('/projects/:id', (req, res) => {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    if (project.owner_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the project owner can delete this board.' });
    }

    const rt = getRealtime();
    if (rt) {
      rt.broadcastToProject(projectId, {
        type: 'project_deleted',
        projectId,
        name: project.name,
      });
    }

    db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
    return res.json({ ok: true, id: projectId });
  });

  // Add member to group project by email or username.
  router.post('/projects/:id/members', (req, res) => {
    const projectId = Number(req.params.id);
    if (!requireMembership(db, projectId, req.user.id)) {
      return res.status(403).json({ error: 'You do not have access to this project.' });
    }
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });

    const identifier = String(req.body?.identifier || '').trim().toLowerCase().replace(/^@/, '');
    if (!identifier) {
      return res.status(400).json({ error: 'Enter a teammate username or email.' });
    }
    const target = db
      .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
      .get(identifier, identifier);
    if (!target) {
      return res.status(404).json({ error: 'No user found with that username or email.' });
    }

    const exists = requireMembership(db, projectId, target.id);
    if (exists) {
      return res.status(409).json({ error: `${target.name} is already a member of this project.` });
    }

    db.prepare('INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)').run(
      projectId,
      target.id,
      'member'
    );

    const members = getProjectMembers(db, projectId);
    const rt = getRealtime();
    if (rt) {
      rt.broadcastToProject(projectId, { type: 'members_updated', projectId, members });
      rt.notifyUser({
        userId: target.id,
        projectId,
        message: `${req.user.name} added you to "${project.name}"`,
      });
    }

    return res.status(201).json({ members, added: formatUser(target) });
  });

  return router;
}

module.exports = {
  createProjectsRouter,
  requireMembership,
  formatTask,
  TASK_SELECT,
};
