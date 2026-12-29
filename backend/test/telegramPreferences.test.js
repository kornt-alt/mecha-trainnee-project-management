// backend/test/telegramPreferences.test.js — Tests for Telegram Notification Preferences API
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const {
  createTelegramPreferencesService,
  TELEGRAM_EVENT_TYPES,
  DEFAULT_TELEGRAM_PREFERENCES,
} = require('../services/telegramPreferencesService');
const { createTelegramRouter } = require('../routes/telegram');
const { errorHandler } = require('../middleware/errorHandler');

function createMockDb() {
  const rows = []; // { userid, event_type, enabled }

  async function execute(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (s.startsWith('SELECT event_type, enabled FROM telegram_preferences WHERE userid = ?')) {
      return [rows.filter((r) => r.userid === params[0])];
    }
    if (s.startsWith('INSERT INTO telegram_preferences (userid, event_type, enabled)')) {
      const [userid, event_type, enabled] = params;
      const existing = rows.find((r) => r.userid === userid && r.event_type === event_type);
      if (existing) {
        existing.enabled = enabled;
      } else {
        rows.push({ userid, event_type, enabled });
      }
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unhandled SQL in mock: ${s}`);
  }

  async function withTx(fn) {
    return fn({ execute });
  }

  return { rows, query: execute, withTx };
}

test('Unauthenticated GET and PUT /preferences are rejected with 401', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/telegram', createTelegramRouter({ preferencesService: createTelegramPreferencesService(createMockDb()) }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const getRes = await fetch(`http://127.0.0.1:${port}/api/telegram/preferences`);
    assert.equal(getRes.status, 401);
    const putRes = await fetch(`http://127.0.0.1:${port}/api/telegram/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ TASK_ASSIGNED: false }),
    });
    assert.equal(putRes.status, 401);
  } finally {
    server.close();
  }
});

test('GET returns all event types with defaults when absent and does not create DB rows', async () => {
  const db = createMockDb();
  const svc = createTelegramPreferencesService(db);

  const prefs = await svc.getPreferences('emp-001');
  assert.deepEqual(prefs, DEFAULT_TELEGRAM_PREFERENCES);
  assert.deepEqual(Object.keys(prefs), TELEGRAM_EVENT_TYPES);
  assert.equal(db.rows.length, 0);
});

test('PUT updates single/multiple events, preserves others, and persists overrides', async () => {
  const db = createMockDb();
  const svc = createTelegramPreferencesService(db);

  const res1 = await svc.updatePreferences('emp-001', { TASK_ASSIGNED: false });
  assert.equal(res1.TASK_ASSIGNED, false);
  assert.equal(res1.TASK_APPROVED, true);

  const res2 = await svc.updatePreferences('emp-001', {
    preferences: { TASK_APPROVED: false, TASK_REASSIGNED: false },
  });
  assert.equal(res2.TASK_ASSIGNED, false);
  assert.equal(res2.TASK_APPROVED, false);
  assert.equal(res2.TASK_REASSIGNED, false);
  assert.equal(res2.TASK_REVISION_REQUESTED, true);
});

test('PUT rejects unknown event types, non-boolean values, and malformed/empty payloads', async () => {
  const svc = createTelegramPreferencesService(createMockDb());

  await assert.rejects(() => svc.updatePreferences('emp-001', { UNKNOWN_EVENT: true }), (e) => e.status === 400);
  await assert.rejects(() => svc.updatePreferences('emp-001', { TASK_ASSIGNED: 'false' }), (e) => e.status === 400);
  await assert.rejects(() => svc.updatePreferences('emp-001', null), (e) => e.status === 400);
  await assert.rejects(() => svc.updatePreferences('emp-001', []), (e) => e.status === 400);
  await assert.rejects(() => svc.updatePreferences('emp-001', {}), (e) => e.status === 400);
});

test('Client-supplied userid is ignored and Employee A cannot read or update Employee B preferences', async () => {
  const db = createMockDb();
  const svc = createTelegramPreferencesService(db);

  await svc.updatePreferences('emp-001', { userid: 'emp-002', TASK_ASSIGNED: false });
  const emp1 = await svc.getPreferences('emp-001');
  const emp2 = await svc.getPreferences('emp-002');
  assert.equal(emp1.TASK_ASSIGNED, false);
  assert.equal(emp2.TASK_ASSIGNED, true);
});

test('Concurrent updates to different event types preserve both updates', async () => {
  const db = createMockDb();
  const svc = createTelegramPreferencesService(db);

  await Promise.all([
    svc.updatePreferences('emp-001', { TASK_ASSIGNED: false }),
    svc.updatePreferences('emp-001', { TASK_APPROVED: false }),
  ]);

  const final = await svc.getPreferences('emp-001');
  assert.equal(final.TASK_ASSIGNED, false);
  assert.equal(final.TASK_APPROVED, false);
});
