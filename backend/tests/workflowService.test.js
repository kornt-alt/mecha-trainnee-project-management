// Tests the persistent workflow service without connecting to a database.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkflowService } = require('../services/workflow');

function harness(initialStatus = 'in_progress', userRows = {}) {
  const calls = [];
  const centralEvents = [];
  let nextId = 41;
  const authoritativeUsers = {
    admin: { userid: 'admin', name: 'Admin Name', role: 'ADMIN' },
    'emp-1': { userid: 'emp-1', name: 'Employee Name', role: 'USER' },
    ...userRows,
  };
  const connection = {
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('SELECT id, name FROM projects')) return [[{ id: 8, name: 'Project' }]];
      if (sql.includes('FROM users WHERE userid =')) return [[authoritativeUsers[params[0]]].filter(Boolean)];
      if (sql.includes('FROM tasks t JOIN projects p')) return [[{ id: 9, project_id: 8, title: 'Test task', status: initialStatus, assignee_id: 'emp-1', reviewer_id: 'admin', review_history: '[]' }]];
      if (sql.startsWith('INSERT')) return [{ insertId: nextId++, affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    },
  };
  const service = createWorkflowService({
    withTx: async (callback) => callback(connection),
    enqueueTelegramDelivery: async (input) => { calls.push({ telegram: input }); return { enqueued: true }; },
    centralRouting: { enqueueEvent: async (conn, event) => { centralEvents.push({ connection: conn, event }); return { enqueued: 1 }; } },
    now: () => '2026-12-10T00:00:00.000Z',
  });
  return { calls, centralEvents, connection, service, authoritativeUsers };
}

test('creates a project with activity and notification', async () => {
  const { calls, centralEvents, service } = harness();
  const result = await service.createProject({ actorId: 'admin', body: { name: 'Core workflow', actorId: 'emp-1', userId: 'emp-1', displayName: 'Forged Employee' } });
  assert.equal(result.id, 41);
  assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO activities')));
  assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO notifications')));
  assert.deepEqual(centralEvents.map(({ event }) => event), [{ eventId: 'workflow-project-41-created', eventType: 'PROJECT_CREATED', payload: { projectName: 'Core workflow', actor: { displayName: 'Admin Name', userId: 'admin', role: 'ADMIN' }, actorName: 'Admin Name', status: 'planning' } }]);
});

test('assignment records membership, notification, and Telegram event', async () => {
  const { calls, centralEvents, connection, service } = harness();
  await service.createTask({ actorId: 'admin', projectId: 8, body: { title: 'Test task', assigneeId: 'emp-1', dueDate: '2026-12-30' } });
  assert.ok(calls.some((call) => call.sql?.includes('INSERT IGNORE INTO project_members')));
  assert.ok(calls.some((call) => call.telegram?.eventType === 'TASK_ASSIGNED'));
  assert.deepEqual(centralEvents, [{ connection, event: { eventId: 'workflow-task-41-assigned', eventType: 'TASK_ASSIGNED', payload: { projectName: 'Project', taskTitle: 'Test task', actor: { displayName: 'Admin Name', userId: 'admin', role: 'ADMIN' }, actorName: 'Admin Name', assigneeName: 'Employee Name', dueDate: '2026-12-30', status: 'not_started' } } }]);
});

test('only assignee may submit work and submission notifies reviewer', async () => {
  const { calls, centralEvents, service } = harness();
  await assert.rejects(service.submitTask({ actorId: 'other', taskId: 9, body: { workDescription: 'Done' } }), { status: 403 });
  await service.submitTask({ actorId: 'emp-1', taskId: 9, body: { workDescription: 'Completed work' } });
  assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO notifications')));
  assert.ok(calls.some((call) => call.telegram?.eventType === 'TASK_SUBMITTED_FOR_REVIEW'));
  assert.deepEqual(centralEvents[0].event.payload.actor, { displayName: 'Employee Name', userId: 'emp-1', role: 'USER' });
});

test('admin review sends matching Telegram event for approval and revision', async () => {
  for (const [action, eventType] of [['approve', 'TASK_APPROVED'], ['request_revision', 'TASK_REVISION_REQUESTED']]) {
    const { calls, centralEvents, service } = harness('pending_review');
    await service.reviewTask({ actorId: 'admin', taskId: 9, body: { action, reason: 'Please refine' } });
    assert.ok(calls.some((call) => call.telegram?.eventType === eventType));
    assert.ok(calls.some((call) => call.sql?.includes('INSERT INTO notifications')));
    assert.deepEqual(centralEvents[0].event.payload.actor, { displayName: 'Admin Name', userId: 'admin', role: 'ADMIN' });
  }
});


test('Central outbox failure aborts the enclosing business transaction', async () => {
  let rolledBack = false;
  const connection = { execute: async (sql) => sql.startsWith('INSERT') ? [{ insertId: 88 }] : [{ affectedRows: 1 }] };
  const service = createWorkflowService({
    withTx: async (callback) => {
      try { return await callback(connection); }
      catch (error) { rolledBack = true; throw error; }
    },
    centralRouting: { enqueueEvent: async () => { throw new Error('outbox write failed'); } },
  });
  await assert.rejects(service.createProject({ actorId: 'admin', body: { name: 'Rollback project' } }), /outbox write failed/);
  assert.equal(rolledBack, true);
});

test('actor snapshot uses safe display and role fallbacks from authoritative user data', async () => {
  const { centralEvents, service } = harness('in_progress', { admin: { userid: 'admin', name: '   ', role: 'SUPERUSER' } });
  await service.createProject({ actorId: 'admin', body: { name: 'Fallback project' } });
  assert.deepEqual(centralEvents[0].event.payload.actor, { displayName: 'ไม่ระบุชื่อ', userId: 'admin', role: null });
});

test('actor snapshot remains independent of later user profile changes', async () => {
  const { centralEvents, service, authoritativeUsers } = harness();
  await service.createProject({ actorId: 'admin', body: { name: 'Snapshot project' } });
  authoritativeUsers.admin.name = 'Changed Name';
  assert.deepEqual(centralEvents[0].event.payload.actor, { displayName: 'Admin Name', userId: 'admin', role: 'ADMIN' });
});

test('system-generated event actor is explicit when no authenticated actor exists', async () => {
  const { centralEvents, service } = harness();
  await service.createProject({ actorId: null, body: { name: 'System project' } });
  assert.deepEqual(centralEvents[0].event.payload.actor, { displayName: 'System', userId: null, role: null });
});
