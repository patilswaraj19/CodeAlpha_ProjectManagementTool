'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'flowboard.db');

function hoursAgo(h) {
  return new Date(Date.now() - h * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function daysFromNow(d) {
  return new Date(Date.now() + d * 86400 * 1000).toISOString().slice(0, 10);
}

function createDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  initSchema(db);
  seedDatabase(db);
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#2563EB',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#2563EB',
      owner_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_members (
      project_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (project_id, user_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('backlog', 'todo', 'in_progress', 'done')),
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
      assignee_id INTEGER,
      creator_id INTEGER NOT NULL,
      due_date TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      project_id INTEGER,
      task_id INTEGER,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_comments_task ON comments(task_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
  `);
}

function seedDatabase(db) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return;

  const demoHash = hashPassword('Demo@1234');
  const insertUser = db.prepare(
    'INSERT INTO users (name, username, email, password_hash, avatar_color) VALUES (?, ?, ?, ?, ?)'
  );

  const users = [
    ['Swaraj Patil', 'swaraj', 'demo@flowboard.app', '#2563EB'],
    ['Meera Nair', 'meera', 'meera@flowboard.app', '#0F766E'],
    ['Rohan Kulkarni', 'rohan', 'rohan@flowboard.app', '#B45309'],
    ['Priya Sharma', 'priya', 'priya@flowboard.app', '#7C3AED'],
  ];
  const uid = {};
  for (const [name, username, email, color] of users) {
    const res = insertUser.run(name, username, email, demoHash, color);
    uid[username] = Number(res.lastInsertRowid);
  }

  const insertProject = db.prepare(
    'INSERT INTO projects (name, description, color, owner_id) VALUES (?, ?, ?, ?)'
  );
  const p1 = Number(
    insertProject.run(
      'Web App Launch v2',
      'Design refresh, backend API hardening, and release checklist for our Q1 product rollout.',
      '#2563EB',
      uid.swaraj
    ).lastInsertRowid
  );
  const p2 = Number(
    insertProject.run(
      'Mobile Onboarding',
      'Streamline sign-up flow, empty states, and interactive welcome tour across iOS & Android.',
      '#0F766E',
      uid.meera
    ).lastInsertRowid
  );

  const insertMember = db.prepare(
    'INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
  );
  insertMember.run(p1, uid.swaraj, 'owner');
  insertMember.run(p1, uid.meera, 'member');
  insertMember.run(p1, uid.rohan, 'member');
  insertMember.run(p1, uid.priya, 'member');

  insertMember.run(p2, uid.meera, 'owner');
  insertMember.run(p2, uid.swaraj, 'member');
  insertMember.run(p2, uid.priya, 'member');

  const insertTask = db.prepare(`
    INSERT INTO tasks (project_id, title, description, status, priority, assignee_id, creator_id, due_date, position, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const t1 = Number(
    insertTask.run(
      p1,
      'Finalize design tokens & typography scale',
      'Confirm spacing, surface hierarchy, and WCAG AA contrast ratios before handoff.',
      'done',
      'medium',
      uid.meera,
      uid.swaraj,
      daysFromNow(-2),
      0,
      hoursAgo(72)
    ).lastInsertRowid
  );
  const t2 = Number(
    insertTask.run(
      p1,
      'Implement WebSocket live notifications',
      'Broadcast task moves, assignments, and comments to all connected board members instantly.',
      'in_progress',
      'high',
      uid.swaraj,
      uid.swaraj,
      daysFromNow(2),
      0,
      hoursAgo(40)
    ).lastInsertRowid
  );
  const t3 = Number(
    insertTask.run(
      p1,
      'Write automated API regression suite',
      'Cover auth sessions, membership checks, task CRUD, and comment notifications.',
      'in_progress',
      'high',
      uid.rohan,
      uid.swaraj,
      daysFromNow(3),
      1,
      hoursAgo(28)
    ).lastInsertRowid
  );
  insertTask.run(
    p1,
    'Audit mobile drag-and-drop fallback',
    'Verify status dropdowns remain accessible and easy to tap on touch screens.',
    'todo',
    'medium',
    uid.priya,
    uid.meera,
    daysFromNow(5),
    0,
    hoursAgo(20)
  );
  insertTask.run(
    p1,
    'Prepare launch announcement blog post',
    'Summarize new collaborative boards, dark-free clean UI, and real-time sync.',
    'todo',
    'low',
    uid.meera,
    uid.swaraj,
    daysFromNow(7),
    1,
    hoursAgo(14)
  );
  insertTask.run(
    p1,
    'Add CSV export for sprint summary',
    'Allow project owners to download completed task history for retros.',
    'backlog',
    'low',
    null,
    uid.rohan,
    daysFromNow(14),
    0,
    hoursAgo(10)
  );

  // Second project tasks
  insertTask.run(
    p2,
    'Draft 3-step welcome carousel copy',
    'Keep each step under 14 words with a clear primary action.',
    'in_progress',
    'medium',
    uid.meera,
    uid.meera,
    daysFromNow(4),
    0,
    hoursAgo(30)
  );
  insertTask.run(
    p2,
    'Hook up social sign-up progress API',
    'Track whether a newly registered user finished onboarding.',
    'todo',
    'high',
    uid.swaraj,
    uid.meera,
    daysFromNow(6),
    0,
    hoursAgo(18)
  );

  const insertComment = db.prepare(
    'INSERT INTO comments (task_id, user_id, content, created_at) VALUES (?, ?, ?, ?)'
  );
  insertComment.run(t2, uid.rohan, 'Added reconnect backoff logic so dropped connections recover gracefully.', hoursAgo(8));
  insertComment.run(t2, uid.swaraj, 'Awesome — also testing multi-tab broadcast sync right now.', hoursAgo(4));
  insertComment.run(t3, uid.meera, 'Please include a test verifying non-members get 403 on private boards!', hoursAgo(6));
  insertComment.run(t1, uid.swaraj, 'Looks super crisp. Shipped and merged!', hoursAgo(50));

  const insertNotif = db.prepare(
    'INSERT INTO notifications (user_id, project_id, task_id, message, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertNotif.run(
    uid.swaraj,
    p1,
    t2,
    'Rohan Kulkarni commented on "Implement WebSocket live notifications"',
    0,
    hoursAgo(8)
  );
  insertNotif.run(
    uid.swaraj,
    p2,
    null,
    'Meera Nair invited you to "Mobile Onboarding"',
    0,
    hoursAgo(18)
  );
}

module.exports = { createDatabase, DEFAULT_DB_PATH };
