'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');
const { createApp } = require('../server');

async function startTestServer() {
  const { server, db, realtime } = createApp({ dbPath: ':memory:' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    close: async () => {
      realtime.close();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

function getCookie(res) {
  const raw = res.headers.get('set-cookie');
  return raw ? raw.split(';')[0] : '';
}

function waitForEvent(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS event')), timeoutMs);
    const onMsg = (raw) => {
      const data = JSON.parse(String(raw));
      if (predicate(data)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(data);
      }
    };
    ws.on('message', onMsg);
  });
}

test('collaborative project lifecycle with WebSocket live updates and notifications', async () => {
  const srv = await startTestServer();
  let wsSwaraj;
  let wsMeera;
  try {
    // 1. Health & HTML pages.
    assert.equal((await fetch(`${srv.baseUrl}/api/health`)).status, 200);
    for (const page of ['/index.html', '/board.html', '/auth.html']) {
      assert.equal((await fetch(`${srv.baseUrl}${page}`)).status, 200);
    }

    // 2. Auth protection.
    assert.equal((await fetch(`${srv.baseUrl}/api/projects`)).status, 401);

    // 3. Sign in two teammates (swaraj & meera).
    const loginSwaraj = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'demo@flowboard.app', password: 'Demo@1234' }),
    });
    assert.equal(loginSwaraj.status, 200);
    const cookieSwaraj = getCookie(loginSwaraj);

    const loginMeera = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'meera', password: 'Demo@1234' }),
    });
    assert.equal(loginMeera.status, 200);
    const cookieMeera = getCookie(loginMeera);
    const meeraUser = (await loginMeera.json()).user;

    // 4. Register an outsider (non-member) to verify authorization isolation.
    const regOutsider = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Outsider Dev',
        username: 'outsider',
        email: 'outsider@example.com',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(regOutsider.status, 201);
    const cookieOutsider = getCookie(regOutsider);

    // 5. Swaraj creates a new group project.
    const createProjRes = await fetch(`${srv.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieSwaraj },
      body: JSON.stringify({ name: 'Q2 Growth Sprint', description: 'Team sprint board', color: '#0F766E' }),
    });
    assert.equal(createProjRes.status, 201);
    const project = (await createProjRes.json()).project;

    // Outsider cannot access private board.
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/projects/${project.id}`, { headers: { Cookie: cookieOutsider } })).status,
      403
    );

    // 6. Connect WebSockets for both Swaraj & Meera.
    wsSwaraj = new WebSocket(srv.wsUrl, { headers: { Cookie: cookieSwaraj } });
    wsMeera = new WebSocket(srv.wsUrl, { headers: { Cookie: cookieMeera } });
    await Promise.all([
      waitForEvent(wsSwaraj, (e) => e.type === 'connected'),
      waitForEvent(wsMeera, (e) => e.type === 'connected'),
    ]);

    // Invite Meera -> triggers real-time notification.
    const inviteNotifPromise = waitForEvent(wsMeera, (e) => e.type === 'notification');
    const inviteRes = await fetch(`${srv.baseUrl}/api/projects/${project.id}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieSwaraj },
      body: JSON.stringify({ identifier: 'meera' }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteNotif = await inviteNotifPromise;
    assert.ok(inviteNotif.notification.message.includes('Q2 Growth Sprint'));

    // Subscribe both clients to the new project board.
    wsSwaraj.send(JSON.stringify({ type: 'subscribe', projectId: project.id }));
    wsMeera.send(JSON.stringify({ type: 'subscribe', projectId: project.id }));
    await waitForEvent(wsSwaraj, (e) => e.type === 'presence' && e.users.length === 2);

    // 7. Create task assigned to Meera -> Meera receives live task_created + notification.
    const taskCreatedPromise = waitForEvent(wsMeera, (e) => e.type === 'task_created');
    const assignNotifPromise = waitForEvent(wsMeera, (e) => e.type === 'notification' && e.notification.message.includes('assigned you'));
    const taskRes = await fetch(`${srv.baseUrl}/api/projects/${project.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieSwaraj },
      body: JSON.stringify({
        title: 'Design landing hero',
        description: 'Mobile-first layout',
        status: 'todo',
        priority: 'high',
        assigneeId: meeraUser.id,
      }),
    });
    assert.equal(taskRes.status, 201);
    const task = (await taskRes.json()).task;
    await Promise.all([taskCreatedPromise, assignNotifPromise]);

    // 8. Move task status to in_progress -> Swaraj gets live task_updated.
    const updatedPromise = waitForEvent(wsSwaraj, (e) => e.type === 'task_updated' && e.task.status === 'in_progress');
    const patchRes = await fetch(`${srv.baseUrl}/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieMeera },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(patchRes.status, 200);
    await updatedPromise;

    // 9. Meera comments on task -> Swaraj gets live comment_added + notification.
    const commentBroadcast = waitForEvent(wsSwaraj, (e) => e.type === 'comment_added');
    const commentNotif = waitForEvent(wsSwaraj, (e) => e.type === 'notification' && e.notification.message.includes('commented on'));
    const commentRes = await fetch(`${srv.baseUrl}/api/tasks/${task.id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieMeera },
      body: JSON.stringify({ content: 'Starting wireframes right now!' }),
    });
    assert.equal(commentRes.status, 201);
    await Promise.all([commentBroadcast, commentNotif]);

    // 10. Notifications API & mark-all-read.
    const notifs = await (await fetch(`${srv.baseUrl}/api/notifications`, { headers: { Cookie: cookieMeera } })).json();
    assert.ok(notifs.unreadCount >= 2);
    const readAll = await (await fetch(`${srv.baseUrl}/api/notifications/read-all`, { method: 'POST', headers: { Cookie: cookieMeera } })).json();
    assert.equal(readAll.unreadCount, 0);

    // 11. Delete task -> live task_deleted.
    const delPromise = waitForEvent(wsMeera, (e) => e.type === 'task_deleted' && e.taskId === task.id);
    assert.equal((await fetch(`${srv.baseUrl}/api/tasks/${task.id}`, { method: 'DELETE', headers: { Cookie: cookieSwaraj } })).status, 200);
    await delPromise;

    // 12. Delete project: non-owner gets 403, owner gets 200 and broadcasts project_deleted.
    assert.equal((await fetch(`${srv.baseUrl}/api/projects/${project.id}`, { method: 'DELETE', headers: { Cookie: cookieMeera } })).status, 403);
    const projDelPromise = waitForEvent(wsMeera, (e) => e.type === 'project_deleted' && e.projectId === project.id);
    assert.equal((await fetch(`${srv.baseUrl}/api/projects/${project.id}`, { method: 'DELETE', headers: { Cookie: cookieSwaraj } })).status, 200);
    await projDelPromise;
    assert.equal((await fetch(`${srv.baseUrl}/api/projects/${project.id}`, { headers: { Cookie: cookieSwaraj } })).status, 403);
    const afterList = await (await fetch(`${srv.baseUrl}/api/projects`, { headers: { Cookie: cookieSwaraj } })).json();
    assert.ok(!afterList.projects.some((p) => p.id === project.id));
  } finally {
    wsSwaraj?.close();
    wsMeera?.close();
    await srv.close();
  }
});
