// Verifies authenticated Admin project creation and frontend response compatibility.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const users = require('../db/users');
const { signToken } = require('../services/auth');
const { createWorkflowService } = require('../services/workflow');
const { registerProjectCreationRoute } = require('../routes/projects');
const { errorHandler } = require('../middleware/errorHandler');

async function withServer(handler) {
  const originalFindById = users.findById;
  users.findById = async (userid) => ({
    userid,
    name: userid,
    role: userid === 'admin-1' ? 'ADMIN' : 'USER',
    is_active: 1,
  });
  const statements = [];
  const connection = {
    async execute(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes('INSERT INTO projects')) return [{ insertId: 91, affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    },
  };
  const workflow = createWorkflowService({ withTx: (callback) => callback(connection) });
  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerProjectCreationRoute(router, workflow);
  app.use('/PROJECT-MANAGEMENT/api/projects', router);
  app.use(errorHandler);
  const server = http.createServer(app);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    await handler(`http://127.0.0.1:${server.address().port}/PROJECT-MANAGEMENT/api/projects`, statements);
  } finally {
    users.findById = originalFindById;
    await new Promise((resolve) => server.close(resolve));
  }
}

test('project creation rejects unauthenticated requests', async () => {
  await withServer(async (url, statements) => {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'No auth' }) });
    assert.equal(response.status, 401);
    assert.equal(statements.length, 0);
  });
});

test('Admin project creation persists authenticated ownership and returns the UI-compatible project', async () => {
  await withServer(async (url, statements) => {
    const token = signToken({ userid: 'admin-1', role: 'ADMIN' });
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Persisted project', description: 'Test description', actorId: 'forged-user', role: 'USER' }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      id: 91, name: 'Persisted project', description: 'Test description', status: 'planning',
    });
    const projectInsert = statements.find((entry) => entry.sql.includes('INSERT INTO projects'));
    assert.ok(projectInsert);
    assert.deepEqual(projectInsert.params, ['Persisted project', 'Test description', 'planning', 'admin-1', 'admin-1']);
    assert.ok(statements.some((entry) => entry.sql.includes('INSERT INTO activities')));
    assert.ok(statements.some((entry) => entry.sql.includes('INSERT INTO notifications')));
  });
});

test('regular Employee cannot create a project', async () => {
  await withServer(async (url, statements) => {
    const token = signToken({ userid: 'employee-1', role: 'ADMIN' });
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Forbidden project', role: 'ADMIN', actorId: 'admin-1' }),
    });
    assert.equal(response.status, 403);
    assert.equal(statements.length, 0);
  });
});
