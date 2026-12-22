// Exercises project, task-assignment, and Central Telegram mutation routes with isolated mocks.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { AppError, errorHandler } = require('../middleware/errorHandler');

const secret = 'project-central-route-test-secret';
const envPath = require.resolve('../config/env');
const usersPath = require.resolve('../db/users');
const poolPath = require.resolve('../db/pool');
const projectsPath = require.resolve('../db/projects');
const tasksPath = require.resolve('../db/tasks');
const workspacePath = require.resolve('../db/workspace');
const workflowPath = require.resolve('../services/workflow');
const previous = new Map([envPath, usersPath, poolPath, projectsPath, tasksPath, workspacePath, workflowPath].map((path) => [path, require.cache[path]]));
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: { JWT_SECRET: secret, JWT_HOURS: 1 } };
require.cache[usersPath] = { id: usersPath, filename: usersPath, loaded: true, exports: { findById: async (userid) => ({ userid, name: userid, role: userid === 'admin-1' ? 'ADMIN' : 'USER', is_active: 1 }) } };
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { query: async () => { throw new Error('unexpected query'); }, execute: async () => { throw new Error('unexpected execute'); }, withTx: async () => { throw new Error('unexpected transaction'); } } };
require.cache[projectsPath] = { id: projectsPath, filename: projectsPath, loaded: true, exports: { findVisibleById: async () => null, listVisible: async () => [] } };
require.cache[tasksPath] = { id: tasksPath, filename: tasksPath, loaded: true, exports: { listByProject: async () => [], listChecklistByTaskIds: async () => [] } };
require.cache[workspacePath] = { id: workspacePath, filename: workspacePath, loaded: true, exports: { listDeliverables: async () => [], listActivities: async () => [] } };

const workflowCalls = [];
let failCreateProject = false;
let failCreateTask = false;
const workflow = {
  createProject: async (input) => {
    workflowCalls.push({ kind: 'project', input });
    if (failCreateProject) throw new Error('SQL credential=SECRET');
    if (!input.body?.name) throw new AppError('ข้อมูลชื่อโปรเจกต์ไม่ถูกต้อง', 400);
    return { id: 10, name: input.body.name };
  },
  createTask: async (input) => {
    workflowCalls.push({ kind: 'task', input });
    if (failCreateTask) throw new Error('SQL credential=SECRET');
    if (!Number.isSafeInteger(Number(input.projectId)) || Number(input.projectId) < 1) throw new AppError('ไม่พบโปรเจกต์', 404);
    if (!input.body?.assigneeId || input.body.assigneeId === 'inactive-user') throw new AppError('ไม่พบพนักงานที่ใช้งานได้', 400);
    return { id: 20, projectId: Number(input.projectId), assigneeId: input.body.assigneeId };
  },
};
require.cache[workflowPath] = { id: workflowPath, filename: workflowPath, loaded: true, exports: { createWorkflowService: () => workflow } };
const projectsRouter = require('../routes/projects');
const { createCentralTelegramRoutingRouter } = require('../routes/telegramCentralRouting');

function token(userid) { return jwt.sign({ userid, role: userid === 'admin-1' ? 'ADMIN' : 'USER' }, secret, { expiresIn: '1h' }); }
const authHeaders = (userid) => ({ Authorization: `Bearer ${token(userid)}`, 'Content-Type': 'application/json' });
async function withServer(app, run) {
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('project and task creation routes require Admin and derive actor identity from the verified user', async () => {
  workflowCalls.length = 0;
  const app = express(); app.use(express.json()); app.use('/api/projects', projectsRouter);
  await withServer(app, async (base) => {
    for (const path of ['/api/projects', '/api/projects/7/tasks']) {
      assert.equal((await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
      assert.equal((await fetch(base + path, { method: 'POST', headers: authHeaders('user-1'), body: '{}' })).status, 403);
    }
    assert.deepEqual(workflowCalls, []);

    const createdProject = await fetch(base + '/api/projects', { method: 'POST', headers: authHeaders('admin-1'), body: JSON.stringify({ name: 'Project', actorId: 'forged', managerId: 'forged' }) });
    assert.equal(createdProject.status, 201);
    const createdTask = await fetch(base + '/api/projects/7/tasks', { method: 'POST', headers: authHeaders('admin-1'), body: JSON.stringify({ title: 'Task', assigneeId: 'user-1', actorId: 'forged', createdBy: 'forged', projectId: 999 }) });
    assert.equal(createdTask.status, 201);
    assert.deepEqual(workflowCalls.map(({ kind, input }) => ({ kind, actorId: input.actorId, projectId: input.projectId })), [
      { kind: 'project', actorId: 'admin-1', projectId: undefined },
      { kind: 'task', actorId: 'admin-1', projectId: '7' },
    ]);
  });
});

test('project/task invalid inputs and workflow failures return errors without leaking internals', async () => {
  workflowCalls.length = 0;
  failCreateProject = false; failCreateTask = false;
  const app = express(); app.use(express.json()); app.use('/api/projects', projectsRouter);
  await withServer(app, async (base) => {
    const missingName = await fetch(base + '/api/projects', { method: 'POST', headers: authHeaders('admin-1'), body: '{}' });
    assert.equal(missingName.status, 400);
    const invalidTask = await fetch(base + '/api/projects/not-an-id/tasks', { method: 'POST', headers: authHeaders('admin-1'), body: JSON.stringify({ title: 'Task', assigneeId: 'user-1' }) });
    assert.equal(invalidTask.status, 404);
    const inactiveAssignee = await fetch(base + '/api/projects/7/tasks', { method: 'POST', headers: authHeaders('admin-1'), body: JSON.stringify({ title: 'Task', assigneeId: 'inactive-user' }) });
    assert.equal(inactiveAssignee.status, 400);
    failCreateProject = true;
    const failed = await fetch(base + '/api/projects', { method: 'POST', headers: authHeaders('admin-1'), body: JSON.stringify({ name: 'Project' }) });
    assert.equal(failed.status, 500);
    assert.doesNotMatch(await failed.text(), /credential=SECRET|SQL/);
  });
  failCreateProject = false;
});

function centralAdmin(req, _res, next) {
  const authorization = req.get('authorization') || '';
  if (!authorization.startsWith('Bearer ')) return next(new AppError('Login required', 401));
  let claims;
  try { claims = jwt.verify(authorization.slice(7), secret); } catch { return next(new AppError('Login required', 401)); }
  req.user = { userid: claims.userid, role: claims.userid === 'admin-1' ? 'ADMIN' : 'USER' };
  if (req.user.role !== 'ADMIN') return next(new AppError('Admin required', 403));
  next();
}

test('Central Telegram mutation routes deny USER before side effects and bind actor to verified session', async () => {
  const calls = [];
  const service = {
    saveDestination: async (...args) => { calls.push(['destination', ...args]); return 31; },
    disableDestination: async (...args) => { calls.push(['disable', ...args]); return { disabled: true }; },
    sendTestMessage: async (...args) => { calls.push(['test', ...args]); return { sent: true }; },
    saveRoute: async (...args) => { calls.push(['route', ...args]); return { enabled: true }; },
  };
  const reconciliationService = { reconcile: async (...args) => { calls.push(['reconcile', ...args.slice(0, 3)]); return { status: 'recorded' }; } };
  const app = express(); app.use(express.json());
  app.use('/api/telegram', createCentralTelegramRoutingRouter({
    requireAdmin: centralAdmin, service, reconciliationService,
    query: async () => [[{ connection_status: 'connected', token_ciphertext: 'synthetic-cipher', token_iv: 'iv', token_tag: 'tag' }]],
    decryptCentralTelegramToken: () => 'synthetic-token-never-used',
    getUpdates: async () => ({ ok: true, updates: [] }),
  }));
  await withServer(app, async (base) => {
    const actions = [
      ['POST', '/api/telegram/central-destinations', { displayName: 'Destination' }],
      ['PUT', '/api/telegram/central-destinations/31', { displayName: 'Destination' }],
      ['DELETE', '/api/telegram/central-destinations/31'],
      ['POST', '/api/telegram/central-destinations/31/test-message'],
      ['PUT', '/api/telegram/central-routes/TASK_ASSIGNED', { destinationIds: [31] }],
      ['POST', '/api/telegram/central-deliveries/41/reconcile', { decisionType: 'confirmed', actorId: 'forged' }],
    ];
    for (const [method, path, body] of actions) {
      const options = { method, headers: body ? { 'Content-Type': 'application/json' } : {} };
      if (body) options.body = JSON.stringify(body);
      assert.equal((await fetch(base + path, options)).status, 401, path);
      options.headers.Authorization = `Bearer ${token('user-1')}`;
      assert.equal((await fetch(base + path, options)).status, 403, path);
    }
    assert.deepEqual(calls, []);

    const headers = { Authorization: `Bearer ${token('admin-1')}`, 'Content-Type': 'application/json' };
    for (const [method, path, body] of actions) {
      const response = await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
      assert.ok(response.status >= 200 && response.status < 300, `${method} ${path}: ${response.status}`);
    }
    assert.equal(calls.length, actions.length);
    assert.ok(calls.some((call) => call[0] === 'test' && call[2] === 'admin-1'));
    assert.ok(calls.some((call) => call[0] === 'reconcile' && call[3].userid === 'admin-1'));
    const discovery = await fetch(base + '/api/telegram/central-destinations/discover', { method: 'POST', headers });
    assert.equal(discovery.status, 200);
    assert.equal(JSON.stringify(await discovery.json()).includes('synthetic-token-never-used'), false);
  });
});

test.after(() => {
  for (const [path, entry] of previous) {
    if (entry) require.cache[path] = entry;
    else delete require.cache[path];
  }
});
