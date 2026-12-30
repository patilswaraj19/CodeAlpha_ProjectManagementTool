'use strict';

const express = require('express');
const {
  hashPassword,
  verifyPassword,
  formatUser,
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie,
} = require('../auth');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;
const COLORS = ['#2563EB', '#0F766E', '#B45309', '#7C3AED', '#BE123C', '#0369A1'];

function createAuthRouter(db) {
  const router = express.Router();

  router.get('/me', (req, res) => {
    res.json({ user: req.user || null });
  });

  router.post('/register', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const username = String(req.body?.username || '').trim().toLowerCase().replace(/^@/, '');
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (name.length < 2 || name.length > 60) {
      return res.status(400).json({ error: 'Name must be 2–60 characters.' });
    }
    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({ error: 'Username must be 3–24 letters, numbers, or underscores.' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      return res.status(409).json({ error: 'Email is already registered.' });
    }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
      return res.status(409).json({ error: `Username @${username} is already taken.` });
    }

    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const result = db
      .prepare('INSERT INTO users (name, username, email, password_hash, avatar_color) VALUES (?, ?, ?, ?, ?)')
      .run(name, username, email, hashPassword(password), color);
    const userId = Number(result.lastInsertRowid);
    const token = createSession(db, userId);
    setSessionCookie(res, token);

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    return res.status(201).json({ user: formatUser(row) });
  });

  router.post('/login', (req, res) => {
    const identifier = String(req.body?.identifier || req.body?.email || '').trim().toLowerCase().replace(/^@/, '');
    const password = String(req.body?.password || '');
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Enter your email/username and password.' });
    }

    const row = db
      .prepare('SELECT * FROM users WHERE email = ? OR username = ?')
      .get(identifier, identifier);
    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials. Please try again.' });
    }

    const token = createSession(db, row.id);
    setSessionCookie(res, token);
    return res.json({ user: formatUser(row) });
  });

  router.post('/logout', (req, res) => {
    if (req.sessionToken) deleteSession(db, req.sessionToken);
    clearSessionCookie(res);
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createAuthRouter };
