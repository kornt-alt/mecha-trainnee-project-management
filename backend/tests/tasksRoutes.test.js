// Verifies task review route authentication and frontend response compatibility.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createTasksRouter } = require('../routes/tasks');
const { AppError, errorHandler } = require('../middleware/errorHandler');
const { signToken } = require('../services/auth');
const users = require('../db/users');

const reviewRows = [{
  id: 23,
  projectId: 7,
  projectName: 'Test project',
  title: 'Test task',
  description: 'Task description',
  status: 'pending_review',
  assigneeId: 'employee-1',
  assigneeName: 'Employee One',
  reviewerId: 'admin-1',
  dueDate: null,
  reviewHistory: [{ action: 'submitted', workDescription: 'Finished work' }],
  reviewSubmittedAt: '2026-12-15T02:00:00.000Z',
}];

async function withServer(handler, overrides = {}) {
  const originalFindById = users.findById;
  const originalList = users.list;
  users.findById = async (userid) => ({
    userid,
    name: userid,
    role: userid === 'admin-1' ? 'ADMIN' : 'USER',
    is_active: 1,
  });
  users.list = async () => [
    { userid: 'test-emp', name: 'Test Employee', role: 'USER', is_active: 1, department_id: 'dept-1', department_name: 'Engineering', position: 'Engineer', email: 'private@example.test' },
    { userid: 'inactive-emp', name: 'Inactive Employee', role: 'USER', is_active: 0 },
    { userid: 'admin-1', name: 'Admin', role: 'ADMIN', is_active: 1 },
  ];
  const app = express();
  app.use('/PROJECT-MANAGEMENT/api/tasks', createTasksRouter({
    workflow: { listForReview: async () => reviewRows, ...overrides.workflow },
    logger: overrides.logger,
    now: overrides.now,
    users,
  }));
  app.use(errorHandler);
  const server = http.createServer(app);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    await handler(`http://127.0.0.1:${server.address().port}`);
  } finally {
    users.findById = originalFindById;
    users.list = originalList;
    await new Promise((resolve) => server.close(resolve));
  }
}

test('GET /tasks/review requires login and Admin role, then returns frontend-compatible tasks', async () => {
  await withServer(async (baseUrl) => {
    const path = `${baseUrl}/PROJECT-MANAGEMENT/api/tasks/review`;
    const unauthenticated = await fetch(path);
    assert.equal(unauthenticated.status, 401);

    const employeeToken = signToken({ userid: 'employee-1', role: 'USER' });
    const employeeResponse = await fetch(path, { headers: { Authorization: `Bearer ${employeeToken}` } });
    assert.equal(employeeResponse.status, 403);

    const adminToken = signToken({ userid: 'admin-1', role: 'ADMIN' });
    const adminResponse = await fetch(path, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(adminResponse.status, 200);
    const tasks = await adminResponse.json();
    assert.deepEqual(tasks, reviewRows);
    assert.equal(tasks[0].reviewHistory[0].workDescription, 'Finished work');
  });
});


test('GET /tasks/assignees is Admin-only and returns only active USER fields', async () => {
  await withServer(async (baseUrl) => {
    const path = `${baseUrl}/PROJECT-MANAGEMENT/api/tasks/assignees`;
    const unauthenticated = await fetch(path);
    assert.equal(unauthenticated.status, 401);
    const employeeToken = signToken({ userid: 'employee-1', role: 'ADMIN' });
    const employeeResponse = await fetch(path, { headers: { Authorization: `Bearer ${employeeToken}` } });
    assert.equal(employeeResponse.status, 403);
    const adminToken = signToken({ userid: 'admin-1', role: 'ADMIN' });
    const adminResponse = await fetch(path, { headers: { Authorization: `Bearer ${adminToken}` } });
    assert.equal(adminResponse.status, 200);
    assert.deepEqual(await adminResponse.json(), [{ id: 'test-emp', name: 'Test Employee', departmentId: 'dept-1', department: 'Engineering', position: 'Engineer' }]);
  });
});


test('POST /tasks/:id/review validates correlation IDs and logs safe lifecycle metadata', async () => {
  for (const input of [
    { header: 'revision-42.safe:1', expected: 'revision-42.safe:1' },
    { header: null, expected: /^[0-9a-f-]{36}$/i },
    { header: 'bad value', expected: /^[0-9a-f-]{36}$/i },
  ]) {
    const logs = [];
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/PROJECT-MANAGEMENT/api/tasks/23/review`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${signToken({ userid: 'admin-1', role: 'ADMIN' })}`, 'Content-Type': 'application/json', ...(input.header ? { 'X-Correlation-ID': input.header } : {}) },
        body: JSON.stringify({ action: 'request_revision', reason: 'secret reason must not be logged' }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { id: 23, status: 'in_progress' });
      if (typeof input.expected === 'string') assert.equal(response.headers.get('x-correlation-id'), input.expected);
      else assert.match(response.headers.get('x-correlation-id'), input.expected);
    }, {
      logger: { info: (line) => logs.push(JSON.parse(line)) },
      workflow: { reviewTask: async ({ onTransactionStage }) => { onTransactionStage('transaction_started'); onTransactionStage('transaction_committed'); return { id: 23, status: 'in_progress' }; } },
    });
    const serialized = JSON.stringify(logs);
    assert.match(serialized, /task_review_request_received/);
    assert.match(serialized, /task_review_auth_completed/);
    assert.match(serialized, /task_review_service_started/);
    assert.match(serialized, /task_review_transaction_started/);
    assert.match(serialized, /task_review_transaction_committed/);
    assert.match(serialized, /task_review_response_completed/);
    assert.doesNotMatch(serialized, /secret reason|Authorization|Bearer/);
    const ids = [...new Set(logs.map((entry) => entry.correlationId))];
    assert.equal(ids.length, 1);
    if (typeof input.expected === 'string') assert.equal(ids[0], input.expected);
  }
});

test('POST /tasks/:id/review logs sanitized failure without changing response behavior', async () => {
  const logs = [];
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/PROJECT-MANAGEMENT/api/tasks/23/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signToken({ userid: 'admin-1', role: 'ADMIN' })}`, 'Content-Type': 'application/json', 'X-Correlation-ID': 'revision-failure' },
      body: JSON.stringify({ action: 'request_revision', reason: 'sensitive reason' }),
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'state conflict' });
  }, {
    logger: { info: (line) => logs.push(JSON.parse(line)) },
    workflow: { reviewTask: async () => { throw new AppError('state conflict', 409); } },
  });
  const serialized = JSON.stringify(logs);
  assert.match(serialized, /task_review_request_failed/);
  assert.doesNotMatch(serialized, /sensitive reason|state conflict|Authorization|Bearer/);
});
