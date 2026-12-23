// Tests that identity and application queries use the same checked pool connection.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createIdentityCheckedPool } = require('../services/identityCheckedDatabasePool');

test('validates each checked connection before using it and releases it after a query', async () => {
  const calls = [];
  const connection = {
    query: async (sql) => { calls.push(sql); return [[{ ok: 1 }]]; },
    execute: async (sql) => { calls.push(sql); return [[{ ok: 1 }]]; },
    release: () => calls.push('release'),
  };
  const driverPool = { getConnection: async () => connection, end: async () => {} };
  const pool = createIdentityCheckedPool(driverPool, { user: 'mecha_runtime_app', database: 'mecha_production' }, async (conn) => {
    assert.equal(conn, connection);
    calls.push('identity');
  });
  await pool.query('SELECT app query');
  assert.deepEqual(calls, ['identity', 'SELECT app query', 'release']);
});

test('failed identity releases the rejected connection without executing application SQL', async () => {
  const calls = [];
  const connection = {
    query: async () => { calls.push('application-query'); },
    release: () => calls.push('release'),
  };
  const pool = createIdentityCheckedPool({ getConnection: async () => connection }, {}, async () => { throw Object.assign(new Error('driver detail'), { code: 'DB_IDENTITY_CHECK_FAILED' }); });
  await assert.rejects(pool.query('SELECT app query'), { code: 'DB_IDENTITY_CHECK_FAILED' });
  assert.deepEqual(calls, ['release']);
});

test('startup identity verification acquires and releases the verified runtime connection', async () => {
  const calls = [];
  const connection = { query: async () => {}, release: () => calls.push('release') };
  const pool = createIdentityCheckedPool({ getConnection: async () => connection }, {}, async () => calls.push('identity'));
  await pool.verifyIdentity();
  assert.deepEqual(calls, ['identity', 'release']);
});
