// Verifies task review route authentication and frontend response compatibility.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createTasksRouter } = require('../routes/tasks');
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

async function withServer(handler) {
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
    workflow: { listForReview: async () => reviewRows },
    users,
  }));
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
