'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { createDatabase } = require('./src/db');
const { createAuthMiddleware } = require('./src/auth');
const { createRealtimeHub } = require('./src/realtime');
const { createAuthRouter } = require('./src/routes/auth');
const { createProjectsRouter } = require('./src/routes/projects');
const { createTasksRouter } = require('./src/routes/tasks');
const { createNotificationsRouter } = require('./src/routes/notifications');

function createApp({ dbPath } = {}) {
  const db = createDatabase(dbPath);
  const app = express();
  const server = http.createServer(app);
  const realtime = createRealtimeHub(server, db);
  const publicDir = path.join(__dirname, 'public');
  const { attachUser, requireAuth } = createAuthMiddleware(db);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use('/api', attachUser);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'flowboard-project-manager' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api', createProjectsRouter(db, requireAuth, () => realtime));
  app.use('/api', createTasksRouter(db, requireAuth, () => realtime));
  app.use('/api/notifications', createNotificationsRouter(db, requireAuth));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(express.static(publicDir, { extensions: ['html'] }));

  app.use((_req, res) => {
    res.status(404).sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    console.error('Unhandled error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  });

  return { app, server, db, realtime };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3002;
  const { server, db, realtime } = createApp();
  server.listen(port, () => {
    console.log(`FlowBoard running at http://localhost:${port}`);
    console.log('Demo account: demo@flowboard.app / Demo@1234 (@swaraj)');
  });

  const shutdown = () => {
    realtime.close();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createApp };
