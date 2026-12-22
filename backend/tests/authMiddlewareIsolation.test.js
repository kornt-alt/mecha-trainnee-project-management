// Exercises production authentication middleware with isolated identity and JWT fixtures.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const secret = 'isolated-auth-middleware-test-secret';
const envPath = require.resolve('../config/env');
const usersPath = require.resolve('../db/users');
const poolPath = require.resolve('../db/pool');
const originalPool = require.cache[poolPath];
const originalEnv = require.cache[envPath];
const originalUsers = require.cache[usersPath];
const records = new Map([
  ['employee-1', { userid: 'employee-1', name: 'Employee', role: 'USER', is_active: 1 }],
  ['admin-1', { userid: 'admin-1', name: 'Admin', role: 'ADMIN', is_active: 1 }],
  ['inactive-1', { userid: 'inactive-1', name: 'Inactive', role: 'ADMIN', is_active: 0 }],
]);
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: { JWT_SECRET: secret, JWT_HOURS: 1 } };
require.cache[usersPath] = { id: usersPath, filename: usersPath, loaded: true, exports: { findById: async (id) => records.get(id) || null } };
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { query: async () => { throw new Error('unexpected pool access'); } } };
const { requireLogin, requireAdmin } = require('../middleware/auth');
const { createCentralTelegramRoutingService } = require('../services/centralTelegramRoutingService');

function request(authorization, headers = {}) {
  const values = { authorization, ...headers };
  return { get: (name) => values[name.toLowerCase()] || values[name] || '' };
}
function run(middleware, req) {
  return new Promise((resolve) => middleware(req, {}, (error) => resolve(error || null)));
}
function token(payload, signingSecret = secret) { return jwt.sign(payload, signingSecret, { expiresIn: '1h' }); }

test('real requireLogin rejects missing, malformed, unknown, and inactive identities', async () => {
  assert.equal((await run(requireLogin, request())).status, 401);
  assert.equal((await run(requireLogin, request('Bearer malformed'))).status, 401);
  assert.equal((await run(requireLogin, request(`Bearer ${token({ userid: 'missing' })}`))).status, 401);
  assert.equal((await run(requireLogin, request(`Bearer ${token({ userid: 'inactive-1' })}`))).status, 401);
});

test('real requireLogin derives Employee and Admin identity from the user record, not JWT claims or headers', async () => {
  for (const [userid, role] of [['employee-1', 'USER'], ['admin-1', 'ADMIN']]) {
    const req = request(`Bearer ${token({ userid, role: 'ADMIN' })}`, { 'x-role': 'ADMIN', 'x-userid': 'forged' });
    assert.equal(await run(requireLogin, req), null);
    assert.deepEqual({ userid: req.user.userid, role: req.user.role }, { userid, role });
  }
});

test('real requireAdmin denies Employee and permits Admin read-route authorization', async () => {
  const employee = request(`Bearer ${token({ userid: 'employee-1', role: 'ADMIN' })}`, { 'x-role': 'ADMIN' });
  assert.equal((await run(requireAdmin, employee)).status, 403);
  const admin = request(`Bearer ${token({ userid: 'admin-1', role: 'USER' })}`, { 'x-role': 'USER' });
  assert.equal(await run(requireAdmin, admin), null);
  assert.equal(admin.user.userid, 'admin-1');
});

test('Central delivery history ignores caller user IDs and accepts only pagination inputs', async () => {
  const calls = [];
  const service = createCentralTelegramRoutingService({ query: async (sql, params) => {
    calls.push({ sql, params });
    return sql.includes('COUNT(*)') ? [[{ total: 0 }], {}] : [[], {}];
  } });
  const response = await service.listDeliveries({ userid: 'victim-user', userId: 'victim-user', limit: 10, offset: 5 });
  assert.deepEqual(response, { items: [], total: 0, limit: 10, offset: 5 });
  assert.deepEqual(calls.map((call) => call.params), [[10, 5], undefined]);
  assert.equal(calls.some((call) => /userid|user_id/i.test(call.sql)), false);
});

test.after(() => {
  if (originalEnv) require.cache[envPath] = originalEnv; else delete require.cache[envPath];
  if (originalUsers) require.cache[usersPath] = originalUsers; else delete require.cache[usersPath];
  if (originalPool) require.cache[poolPath] = originalPool; else delete require.cache[poolPath];
});
