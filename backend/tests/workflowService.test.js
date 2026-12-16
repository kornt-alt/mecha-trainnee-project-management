// Tests the persistent workflow service without connecting to a database.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkflowService } = require('../services/workflow');

function harness(initialStatus = 'in_progress') {
  const calls = [];
  let nextId = 41;
  const connection = {
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('SELECT id, name FROM projects')) return [[{ id: 8, name: 'Project' }]];
      if (sql.includes('SELECT userid FROM users')) return [[{ userid: 'emp-1' }]];
      if (sql.includes('FROM tasks t JOIN projects p')) return [[{ id: 9, project_id: 8, title: 'Test task', status: initialStatus, assignee_id: 'emp-1', reviewer_id: 'admin', review_history: '[]' }]];
      if (sql.startsWith('INSERT')) return [{ insertId: nextId++, affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    },
  };
  const service = createWorkflowService({
    withTx: async (callback) => callback(connection),
    enqueueTelegramDelivery: async (input) => { calls.push({ telegram: input }); return { enqueued: true }; },
    now: () => '2026-12-10T00:00:00.000Z',
  });
  return { calls, service };
}

test('creates a project with activity and notification', async () => {
  const { calls, service } = harness();
  const result = await service.createProject({ actorId: 'admin', body: { name: 'Core workflow' } });
  assert.equal(result.id, 41);
  assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO activities')));
  assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO notifications')));
});

test('assignment records membership, notification, and Telegram event', async () => {
  const { calls, service } = harness();
  await service.createTask({ actorId: 'admin', projectId: 8, body: { title: 'Test task', assigneeId: 'emp-1' } });
  assert.ok(calls.some((call) => call.sql?.includes('INSERT IGNORE INTO project_members')));
  assert.ok(calls.some((call) => call.telegram?.eventType === 'TASK_ASSIGNED'));
});

test('only assignee may submit work and submission notifies reviewer', async () => {
  const { calls, service } = harness();
  await assert.rejects(service.submitTask({ actorId: 'other', taskId: 9, body: { workDescription: 'Done' } }), { status: 403 });
  await service.submitTask({ actorId: 'emp-1', taskId: 9, body: { workDescription: 'Completed work' } });
  assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO notifications')));
  assert.ok(calls.some((call) => call.telegram?.eventType === 'TASK_SUBMITTED_FOR_REVIEW'));
});

test('admin review sends matching Telegram event for approval and revision', async () => {
  for (const [action, eventType] of [['approve', 'TASK_APPROVED'], ['request_revision', 'TASK_REVISION_REQUESTED']]) {
    const { calls, service } = harness('pending_review');
    await service.reviewTask({ actorId: 'admin', taskId: 9, body: { action, reason: 'Please refine' } });
    assert.ok(calls.some((call) => call.telegram?.eventType === eventType));
    assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO notifications')));
  }
});
