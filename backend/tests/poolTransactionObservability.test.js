// Verifies transaction lifecycle observers with isolated fake connections.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTransactionRunner } = require('../services/transactionRunner');

function makeRunner(connection) {
  return createTransactionRunner(async () => connection);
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
  const withTx = makeRunner(connection);
  const result = await withTx(async () => 'ok', (stage) => stages.push(stage));
  assert.equal(result, 'ok');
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
  const withTx = makeRunner(connection);
  await assert.rejects(withTx(async () => { throw original; }, (stage) => stages.push(stage)), (error) => error === original);
  assert.deepEqual(stages, ['transaction_started', 'transaction_rolled_back']);
});
