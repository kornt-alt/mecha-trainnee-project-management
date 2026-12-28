// Verifies the production Central Telegram router with real auth middleware and isolated dependencies.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const secret = 'isolated-central-router-test-secret';
const envPath = require.resolve('../config/env');
const usersPath = require.resolve('../db/users');
const poolPath = require.resolve('../db/pool');
const records = new Map([
  ['admin-db', { userid: 'admin-db', name: 'Admin', role: 'ADMIN', is_active: 1 }],
  ['employee-db', { userid: 'employee-db', name: 'Employee', role: 'USER', is_active: 1 }],
  ['inactive-db', { userid: 'inactive-db', name: 'Inactive', role: 'ADMIN', is_active: 0 }],
]);
const originals = new Map([envPath, usersPath, poolPath].map((key) => [key, require.cache[key]]));
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: { JWT_SECRET: secret, JWT_HOURS: 1 } };
require.cache[usersPath] = { id: usersPath, filename: usersPath, loaded: true, exports: { findById: async (id) => records.get(id) || null } };
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { query: async () => { throw new Error('unexpected database pool use'); } } };

const { createCentralTelegramRoutingRouter } = require('../routes/telegramCentralRouting');
const { createCentralTelegramRoutingService, EVENT_TYPES, EVENT_METADATA } = require('../services/centralTelegramRoutingService');
const { errorHandler } = require('../middleware/errorHandler');

function bearer(userid, role = 'USER', options = {}, key = secret) {
  return jwt.sign({ userid, role }, key, { expiresIn: options.expiresIn || '1h', ...(options.noTimestamp ? { noTimestamp: true } : {}) });
}
function makeApp() {
  const calls = { listRoutes: 0, deliveries: 0, ambiguous: 0, detail: 0 };
  const routeRows = [
    { eventType: 'PROJECT_CREATED', routeEnabled: 1, destinationId: 2, destinationName: 'Project', messageThreadId: 13, destinationEnabled: 1 },
    { eventType: 'TASK_ASSIGNED', routeEnabled: 1, destinationId: 1, destinationName: 'Task Assignment', messageThreadId: 2, destinationEnabled: 1 },
    { eventType: 'TASK_SUBMITTED_FOR_REVIEW', routeEnabled: 1, destinationId: 3, destinationName: 'Task Review', messageThreadId: 24, destinationEnabled: 1 },
    { eventType: 'TASK_APPROVED', routeEnabled: 1, destinationId: 3, destinationName: 'Task Review', messageThreadId: 24, destinationEnabled: 1 },
    { eventType: 'TASK_REVISION_REQUESTED', routeEnabled: 1, destinationId: 3, destinationName: 'Task Review', messageThreadId: 24, destinationEnabled: 1 },
  ];
  const service = createCentralTelegramRoutingService({ query: async (sql, params) => {
    if (sql.includes('central_telegram_event_route_settings')) return [routeRows, {}];
    if (sql.includes('COUNT(*)')) return [[{ total: 0 }], {}];
    if (sql.includes('central_telegram_deliveries')) return [[], {}];
    throw new Error('unexpected mocked query');
  } });
  const listRoutes = service.listRoutes.bind(service);
  service.listRoutes = async (...args) => { calls.listRoutes += 1; return listRoutes(...args); };
  service.listDeliveries = async (params) => { calls.deliveries += 1; calls.deliveryArgs = params; return { items: [], total: 0 }; };
  const reconciliationService = {
    listAmbiguous: async (params) => { calls.ambiguous += 1; calls.ambiguousArgs = params; return { items: [], total: 0 }; },
    getDetails: async (id) => { calls.detail += 1; calls.detailId = id; return { delivery: { id } }; },
  };
  const app = express();
  app.use(express.json());
  app.use('/telegram', createCentralTelegramRoutingRouter({ service, reconciliationService }));
  app.use(errorHandler);
  return { app, calls, routeRows };
}
async function withServer(app, run) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

 test('production router enforces JWT identity and Admin role for protected read routes', async () => {
  const { app, calls, routeRows } = makeApp();
  await withServer(app, async (base) => {
    const paths = ['/telegram/central-routes', '/telegram/central-deliveries', '/telegram/central-deliveries/ambiguous', '/telegram/central-deliveries/42/reconciliation'];
    for (const path of paths) {
      assert.equal((await fetch(base + path)).status, 401, `missing token ${path}`);
      assert.equal((await fetch(base + path, { headers: { authorization: 'Bearer malformed' } })).status, 401);
      assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${bearer('not-found')}` } })).status, 401);
      assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${bearer('inactive-db')}` } })).status, 401);
      assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${bearer('admin-db', 'ADMIN', {}, 'wrong-key')}` } })).status, 401);
      assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${jwt.sign({ userid: 'admin-db' }, secret, { expiresIn: -1 })}` } })).status, 401);
      assert.equal((await fetch(base + path, { headers: { authorization: `Bearer ${bearer('employee-db', 'ADMIN')}`, 'x-role': 'ADMIN' } })).status, 403);
    }
    assert.equal(calls.listRoutes, 0);
    assert.equal(calls.deliveries, 0);
    assert.equal(calls.ambiguous, 0);
    assert.equal(calls.detail, 0);
    const adminHeaders = { authorization: `Bearer ${bearer('admin-db', 'USER')}`, 'x-role': 'USER', 'x-userid': 'forged' };
    const [routesResponse, deliveriesResponse, ambiguousResponse, detailResponse] = await Promise.all([
      fetch(base + '/telegram/central-routes', { headers: adminHeaders }),
      fetch(base + '/telegram/central-deliveries?userid=forged-user', { headers: adminHeaders }),
      fetch(base + '/telegram/central-deliveries/ambiguous?userid=forged-user', { headers: adminHeaders }),
      fetch(base + '/telegram/central-deliveries/42/reconciliation?userid=forged-user', { headers: adminHeaders }),
    ]);
    for (const response of [routesResponse, deliveriesResponse, ambiguousResponse, detailResponse]) assert.equal(response.status, 200);
    const body = await routesResponse.json();
    assert.equal(body.items.length, EVENT_TYPES.length);
    for (const event of body.items) {
      const expected = routeRows.find((row) => row.eventType === event.eventType);
      assert.equal(event.enabled, Boolean(expected?.routeEnabled));
      assert.deepEqual(event.destinationIds, expected ? [Number(expected.destinationId)] : []);
      const expectedDestinations = expected ? [{ id: Number(expected.destinationId), destination_name: expected.destinationName, message_thread_id: expected.messageThreadId }] : [];
      assert.deepEqual(event.destinations, expectedDestinations);
      for (const destination of event.destinations) {
        assert.deepEqual(Object.keys(destination).sort(), ['destination_name', 'id', 'message_thread_id']);
      }
      assert.equal(JSON.stringify(event).includes('chat_id'), false);
      assert.equal(JSON.stringify(event).includes('token'), false);
      assert.equal(event.label, EVENT_METADATA[event.eventType].label);
    }
    assert.equal(body.items.find((item) => item.eventType === 'TASK_REASSIGNED').enabled, false);
    assert.equal(calls.deliveries, 1);
    assert.equal(calls.ambiguous, 1);
    assert.equal(calls.detail, 1);
    assert.equal(calls.detailId, '42');
    assert.equal(calls.ambiguousArgs.userid, 'forged-user');
    assert.equal(calls.ambiguousArgs.actorId, undefined);
  });
});

test.after(() => {
  for (const [key, cached] of originals) {
    if (cached) require.cache[key] = cached;
    else delete require.cache[key];
  }
});
