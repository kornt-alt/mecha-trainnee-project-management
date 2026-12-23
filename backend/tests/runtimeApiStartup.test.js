// Tests that API listening is gated by runtime database identity.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApiAfterIdentity } = require('../services/runtimeApiStartup');

test('API does not listen and closes its pool when identity validation fails', async () => {
  let listened = false;
  let closed = false;
  const logs = [];
  const result = await startApiAfterIdentity({
    verifyIdentity: async () => { throw new Error('driver password detail'); },
    listen: () => { listened = true; },
    closePool: async () => { closed = true; },
    log: (category) => logs.push(category),
  });
  assert.equal(result, null);
  assert.equal(listened, false);
  assert.equal(closed, true);
  assert.deepEqual(logs, ['DB_IDENTITY_CHECK_FAILED']);
});

test('API listens only after identity validation succeeds', async () => {
  const calls = [];
  const server = {};
  const result = await startApiAfterIdentity({
    verifyIdentity: async () => { calls.push('identity'); },
    listen: () => { calls.push('listen'); return server; },
    closePool: async () => { calls.push('close'); },
  });
  assert.equal(result, server);
  assert.deepEqual(calls, ['identity', 'listen']);
});
