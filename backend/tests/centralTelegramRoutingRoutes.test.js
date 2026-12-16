// Ensures Central routing management endpoints remain restricted to authenticated Admins.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { AppError, errorHandler } = require('../middleware/errorHandler');
const { createCentralTelegramRoutingRouter } = require('../routes/telegramCentralRouting');

function admin(req, _res, next) {
  if (!req.get('x-role')) return next(new AppError('กรุณาเข้าสู่ระบบก่อน', 401));
  if (req.get('x-role') !== 'ADMIN') return next(new AppError('ต้องเป็น ADMIN', 403));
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
