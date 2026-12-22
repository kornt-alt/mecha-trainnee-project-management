// Verifies private project children are denied before child data is read.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const secret = 'project-child-route-test-secret';
const envPath = require.resolve('../config/env');
const usersPath = require.resolve('../db/users');
const projectsPath = require.resolve('../db/projects');
const tasksPath = require.resolve('../db/tasks');
const workspacePath = require.resolve('../db/workspace');
const poolPath = require.resolve('../db/pool');
const saved = new Map([envPath, usersPath, projectsPath, tasksPath, workspacePath, poolPath].map((path) => [path, require.cache[path]]));
const childReads = [];
const visibleChecks = [];
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: { JWT_SECRET: secret, JWT_HOURS: 1 } };
require.cache[usersPath] = { id: usersPath, filename: usersPath, loaded: true, exports: { findById: async (userid) => ({ userid, name: 'Employee', role: 'USER', is_active: 1 }) } };
require.cache[projectsPath] = { id: projectsPath, filename: projectsPath, loaded: true, exports: {
  findVisibleById: async (user, id) => { visibleChecks.push({ userid: user?.userid || null, id }); return user?.userid === 'user-a' && id === 1 ? { id: 1, visibility: 'private' } : null; },
  listVisible: async () => [],
} };
require.cache[tasksPath] = { id: tasksPath, filename: tasksPath, loaded: true, exports: {
  listByProject: async () => { childReads.push('tasks'); return []; },
  listChecklistByTaskIds: async () => { childReads.push('checklist'); return []; },
} };
require.cache[workspacePath] = { id: workspacePath, filename: workspacePath, loaded: true, exports: {
  listDeliverables: async () => { childReads.push('deliverables'); return []; },
  listActivities: async () => { childReads.push('activities'); return []; },
} };
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: {
  query: async () => { throw new Error('unexpected query'); },
  execute: async () => { throw new Error('unexpected execute'); },
  withTx: async () => { throw new Error('unexpected transaction'); },
} };
const router = require('../routes/projects');
const { errorHandler } = require('../middleware/errorHandler');

async function withServer(run) {
  const app = express();
  app.use('/api/projects', router);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('private project and child reads return 404 before any child service executes', async () => {
  visibleChecks.length = 0;
  childReads.length = 0;
  const authorization = `Bearer ${jwt.sign({ userid: 'user-a', role: 'ADMIN' }, secret, { expiresIn: '1h' })}`;
  await withServer(async (base) => {
    for (const suffix of ['/2', '/2/tasks', '/2/deliverables', '/2/activities']) {
      const response = await fetch(`${base}/api/projects${suffix}`, { headers: { Authorization: authorization } });
      assert.equal(response.status, 404, suffix);
    }
  });
  assert.deepEqual(visibleChecks, [
    { userid: 'user-a', id: 2 },
    { userid: 'user-a', id: 2 },
    { userid: 'user-a', id: 2 },
    { userid: 'user-a', id: 2 },
  ]);
  assert.deepEqual(childReads, []);
});

test.after(() => {
  for (const [path, entry] of saved) {
    if (entry) require.cache[path] = entry;
    else delete require.cache[path];
  }
});
