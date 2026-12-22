// Verifies transaction lifecycle observers run only after the corresponding DB operation.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pool, withTx } = require('../db/pool');

async function withConnection(connection, run) {
  const originalGetConnection = pool.getConnection;
  pool.getConnection = async () => connection;
  try { await run(); } finally { pool.getConnection = originalGetConnection; }
}

test('withTx reports start and commit after the corresponding operations succeed', async () => {
  const events = [];
  const stages = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); },
  };
  await withConnection(connection, async () => {
    const result = await withTx(async () => 'ok', (stage) => stages.push(stage));
    assert.equal(result, 'ok');
  });
  assert.deepEqual(events, ['begin', 'commit', 'release']);
  assert.deepEqual(stages, ['transaction_started', 'transaction_committed']);
});

test('withTx reports rollback and preserves the original failure if rollback also fails', async () => {
  const stages = [];
  const original = new Error('operation failed');
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() { throw new Error('rollback failed'); },
    release() {},
  };
  await withConnection(connection, async () => {
    await assert.rejects(withTx(async () => { throw original; }, (stage) => stages.push(stage)), (error) => error === original);
  });
  assert.deepEqual(stages, ['transaction_started', 'transaction_rolled_back']);
});
