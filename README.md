# FlowBoard — Collaborative Project Management Tool

**CodeAlpha Full Stack Development Internship — Task 3**

A full-stack Trello/Asana-inspired collaborative project management application built with **HTML, CSS, JavaScript**, **Express.js (Node.js)**, **SQLite** (`node:sqlite`), and **real-time WebSockets** (`ws`).

## Features Implemented

- **Authentication System (`auth.html`)** — Salted `scrypt` password hashing with `crypto.timingSafeEqual`, opaque SHA-256-hashed DB-backed `HttpOnly` session cookies, registration, and login.
- **Group Project Boards (`index.html` & `board.html`)** — Create shared projects with custom colors, invite teammates by username or email, track task completion progress bars, and enforce strict project membership access control (`403` for non-members).
- **Kanban Task Cards (`board.html`)** — 4-column board (**Backlog / To Do / In Progress / Done**) with HTML5 drag-and-drop, priority badges (`low`, `medium`, `high`), due dates, assignee avatars, and quick filters (**All Tasks / Assigned to Me / High Priority**).
- **Task Assignment & Communication** — Assign tasks to any board member, edit task details in a native `<dialog>` modal, and discuss tasks in a real-time comment thread.
- **Bonus: Real-Time Updates & Notifications (WebSockets)** — Authenticated `ws://.../ws` WebSocket hub pushing live task creates, moves, updates, deletions, new comments, member invites, online board presence, and persistent unread notifications with a bell popover and mark-as-read actions.

## Tech Stack

- **Frontend:** Semantic HTML5, Modern CSS3, Vanilla ES Modules JavaScript, native WebSocket API
- **Backend:** Node.js + Express.js (`express` v5) + `ws` WebSocketServer
- **Database:** SQLite via built-in `node:sqlite` (`DatabaseSync`, WAL mode, foreign keys, `ON DELETE CASCADE`)
- **Testing:** Node.js built-in test runner (`node:test` + `node:assert/strict`)

## Quick Start

Requires **Node.js 22.5+** (built-in `node:sqlite`).

```bash
cd CodeAlpha_ProjectManager
npm install
npm start
```

Open **http://localhost:3002** in your browser (runs on port `3002` so it can run alongside Task 1 on `3000` and Task 2 on `3001`).

### Demo Accounts (password: `Demo@1234`)

- `demo@flowboard.app` (`@swaraj`)
- `meera@flowboard.app` (`@meera`)
- `rohan@flowboard.app` (`@rohan`)
- `priya@flowboard.app` (`@priya`)

Tip: Open two browser windows (one normal, one incognito) signed in as `@swaraj` and `@meera` on the same project board to watch drag-and-drop moves, comments, presence, and notifications sync live over WebSockets!

## Running Automated Tests

```bash
npm test
```
