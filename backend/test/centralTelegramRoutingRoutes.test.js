// Ensures Central routing management endpoints remain restricted to authenticated Admins.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { AppError, errorHandler } = require('../middleware/errorHandler');
const { createCentralTelegramRoutingRouter } = require('../routes/telegramCentralRouting');
const { createCentralTelegramRoutingService } = require('../services/centralTelegramRoutingService');

function admin(req, _res, next) {
  if (!req.get('x-role')) return next(new AppError('กรุณาเข้าสู่ระบบก่อน', 401));
  if (req.get('x-role') !== 'ADMIN') return next(new AppError('ต้องเป็น ADMIN', 403));
  req.user = { userid: req.get('x-userid') || 'admin', role: 'ADMIN' };
  next();
}
async function withServer(app, run) {
  const server = http.createServer(app); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((resolve) => server.close(resolve)); }
}
test('Central destinations, route, discovery and delivery history reject unauthenticated and non-admin callers', async () => {
  const app = express(); app.use(express.json());
  const service = { listDestinations: async () => [], listRoutes: async () => [], listDeliveries: async () => ({ items: [], total: 0 }), getDelivery: async () => ({}), saveDestination: async () => 1, saveRoute: async () => ({}), disableDestination: async () => ({}) };
  app.use('/api/telegram', createCentralTelegramRoutingRouter({ requireAdmin: admin, service })); app.use(errorHandler);
  await withServer(app, async (base) => {
    for (const path of ['/api/telegram/central-destinations', '/api/telegram/central-routes', '/api/telegram/central-deliveries']) {
      assert.equal((await fetch(base + path)).status, 401);
      assert.equal((await fetch(base + path, { headers: { 'x-role': 'USER' } })).status, 403);
      assert.equal((await fetch(base + path, { headers: { 'x-role': 'ADMIN' } })).status, 200);
    }
    assert.equal((await fetch(base + '/api/telegram/central-destinations/discover', { method: 'POST', headers: { 'content-type': 'application/json' } })).status, 401);
  });
});

test('Admin API cannot enable or save unknown event routes', async () => {
  const app = express(); app.use(express.json());
  const writes = [];
  const service = createCentralTelegramRoutingService({
    withTx: (fn) => fn({ execute: async (sql, params = []) => { writes.push({ sql, params }); return [[], {}]; } }),
  });
  app.use('/api/telegram', createCentralTelegramRoutingRouter({ requireAdmin: admin, service })); app.use(errorHandler);
  await withServer(app, async (base) => {
    for (const body of [
      { destinationIds: [], enabled: true },
      { destinationIds: [], enabled: false },
      { destinationIds: [1], enabled: true },
      { eventType: 'TASK_ASSIGNED', destinationIds: [1], enabled: true },
      null,
    ]) {
      const response = await fetch(base + '/api/telegram/central-routes/NOT_A_REAL_EVENT', {
        method: 'PUT', headers: { 'content-type': 'application/json', 'x-role': 'ADMIN' }, body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
    }
  });
  assert.deepEqual(writes, []);
});

test('destination discovery returns only observed group/topic IDs without acknowledging updates', async () => {
  const app = express(); app.use(express.json());
  let getUpdatesOptions;
  const router = createCentralTelegramRoutingRouter({
    requireAdmin: admin, service: {}, query: async () => [[{ connection_status: 'connected', token_ciphertext: 'cipher', token_iv: 'iv', token_tag: 'tag' }], {}],
    decryptCentralTelegramToken: () => 'not-exposed-token',
    getUpdates: async (_token, options) => { getUpdatesOptions = options; return { ok: true, updates: [{ update_id: 50, message: { chat: { id: -100123456789, type: 'supergroup', title: 'MECHA' }, message_thread_id: 7, forum_topic_created: { name: 'General' } } }] }; },
  });
  app.use('/api/telegram', router); app.use(errorHandler);
  await withServer(app, async (base) => {
    const response = await fetch(base + '/api/telegram/central-destinations/discover', { method: 'POST', headers: { 'x-role': 'ADMIN' } });
    const body = await response.json();
    assert.equal(response.status, 200); assert.equal(body.items[0].chatId, '-100123456789'); assert.equal(body.items[0].messageThreadId, '7');
    assert.equal(getUpdatesOptions.offset, undefined); assert.equal(JSON.stringify(body).includes('not-exposed-token'), false);
  });
});


test('Central test-message endpoint is Admin-only and derives actor identity from authenticated session', async () => {
  const app = express(); app.use(express.json());
  const calls = [];
  const service = { sendTestMessage: async (id, actorId) => { calls.push({ id, actorId }); return { sent: true, messageId: '44', destination: { id: Number(id), name: 'MECHA Notification' } }; } };
  app.use('/api/telegram', createCentralTelegramRoutingRouter({ requireAdmin: admin, service })); app.use(errorHandler);
  await withServer(app, async (base) => {
    const path = base + '/api/telegram/central-destinations/1/test-message';
    assert.equal((await fetch(path, { method: 'POST' })).status, 401);
    assert.equal((await fetch(path, { method: 'POST', headers: { 'x-role': 'USER' } })).status, 403);
    const response = await fetch(path, { method: 'POST', headers: { 'x-role': 'ADMIN', 'x-userid': 'verified-admin' } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { sent: true, messageId: '44', destination: { id: 1, name: 'MECHA Notification' } });
    assert.deepEqual(calls, [{ id: '1', actorId: 'verified-admin' }]);
  });
});

test('ambiguous reconciliation endpoints require Admin and derive actor from the authenticated session', async () => {
  const app = express(); app.use(express.json());
  const calls = [];
  const reconciliationService = {
    listAmbiguous: async (params) => ({ items: [], total: 0, ...params }),
    getDetails: async (id) => ({ id }),
    reconcile: async (id, body, actor, correlationId) => {
      calls.push({ id, body, actor, correlationId });
      return { decisionType: body.decisionType, admin: actor.userid };
    },
  };
  app.use('/api/telegram', createCentralTelegramRoutingRouter({ requireAdmin: admin, service: {}, reconciliationService })); app.use(errorHandler);
  await withServer(app, async (base) => {
    const listPath = base + '/api/telegram/central-deliveries/ambiguous';
    assert.equal((await fetch(listPath)).status, 401);
    assert.equal((await fetch(listPath, { headers: { 'x-role': 'USER' } })).status, 403);
    assert.equal((await fetch(listPath, { headers: { 'x-role': 'ADMIN' } })).status, 200);
    const detailsPath = base + '/api/telegram/central-deliveries/12/reconciliation';
    assert.equal((await fetch(detailsPath, { headers: { 'x-role': 'ADMIN' } })).status, 200);
    const response = await fetch(base + '/api/telegram/central-deliveries/12/reconcile', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-role': 'ADMIN', 'x-userid': 'session-admin', 'x-correlation-id': 'corr-test' },
      body: JSON.stringify({ decisionType: 'manual_retry_authorized', reason: 'reviewed', confirmDuplicateRisk: true, userid: 'spoofed' }),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(calls[0], {
      id: '12', body: { decisionType: 'manual_retry_authorized', reason: 'reviewed', confirmDuplicateRisk: true, userid: 'spoofed' },
      actor: { userid: 'session-admin', role: 'ADMIN' }, correlationId: undefined,
    });
  });
});

test('isEnabled เป็น boolean เสมอ (TINYINT 0 ใน JSX จะพิมพ์เลข 0)', async () => {
  const service = createCentralTelegramRoutingService({ query: async () => [[{ id: 1, isEnabled: 0 }, { id: 2, isEnabled: 1 }]] });
  assert.deepEqual((await service.listDestinations()).map((d) => d.isEnabled), [false, true]);
});

test('ยังไม่ตั้งกุญแจ → /telegram ตอบ 503 พร้อมบอกสาเหตุ', async () => {
  const env = require('../config/env');
  const { telegramReady } = require('../middleware/telegramReady');
  const app = express(); app.use(telegramReady, (_req, res) => res.json({ ok: true })); app.use(errorHandler);
  const key = env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
  await withServer(app, async (base) => {
    assert.equal((await fetch(base)).status, 200);
    env.TELEGRAM_TOKEN_ENCRYPTION_KEY = '';
    const response = await fetch(base);
    env.TELEGRAM_TOKEN_ENCRYPTION_KEY = key;
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /TELEGRAM_TOKEN_ENCRYPTION_KEY/);
  });
});
