// Verifies admin-only user updates reject malformed activation values.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const secret = 'user-admin-route-test-secret';
const envPath = require.resolve('../config/env');
const usersPath = require.resolve('../db/users');
const poolPath = require.resolve('../db/pool');
const saved = new Map([[envPath, require.cache[envPath]], [usersPath, require.cache[usersPath]], [poolPath, require.cache[poolPath]]]);
const updates = [];
const userRows = new Map([
  ['user-target', { userid: 'user-target', name: 'Target', role: 'USER', is_active: 1 }],
  ['admin-1', { userid: 'admin-1', name: 'Admin', role: 'ADMIN', is_active: 1 }],
  ['user-1', { userid: 'user-1', name: 'User', role: 'USER', is_active: 1 }],
]);
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: { JWT_SECRET: secret, JWT_HOURS: 1 } };
require.cache[usersPath] = { id: usersPath, filename: usersPath, loaded: true, exports: {
  findById: async (id) => userRows.get(id) || null,
  findByRfidExcept: async () => null,
  departmentExists: async () => true,
  update: async (id, fields, passwordHash) => { updates.push({ id, fields, hasPasswordHash: Boolean(passwordHash) }); return { ...userRows.get(id), ...fields }; },
  logAction: async () => {},
  list: async () => [],
} };
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { query: async () => { throw new Error('unexpected DB query'); }, withTx: async () => { throw new Error('unexpected transaction'); } } };
const router = require('../routes/users');
const { errorHandler } = require('../middleware/errorHandler');

function auth(userid, role) { return `Bearer ${jwt.sign({ userid, role }, secret, { expiresIn: '1h' })}`; }
async function withServer(run) {
  const app = express();
  app.use(express.json());
  app.use('/api/users', router);
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('user administration rejects unauthenticated and USER mutation attempts', async () => {
  await withServer(async (base) => {
    const path = `${base}/api/users/user-target`;
    assert.equal((await fetch(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(path, { method: 'PATCH', headers: { Authorization: auth('user-1', 'ADMIN'), 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  });
});

test('user activation requires a boolean and does not update on malformed values', async () => {
  updates.length = 0;
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/users/user-target`, {
      method: 'PATCH',
      headers: { Authorization: auth('admin-1', 'ADMIN'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: 'false' }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(updates, []);
    for (const [value, expected] of [[false, 0], [true, 1]]) {
      const valid = await fetch(`${base}/api/users/user-target`, {
        method: 'PATCH',
        headers: { Authorization: auth('admin-1', 'ADMIN'), 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: value }),
      });
      assert.equal(valid.status, 200);
      assert.equal(updates.at(-1).fields.is_active, expected);
    }
  });
});

test.after(() => {
  for (const [path, entry] of saved) {
    if (entry) require.cache[path] = entry;
    else delete require.cache[path];
  }
});
