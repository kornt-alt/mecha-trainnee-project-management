// backend/tests/userScriptPreflight.test.js — Verifies sanitized password-reset preflight outcomes.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { passwordResetPreflight, configurationFailureLabel } = require('../scripts/user');
const config = { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_user_admin', password: 'not-printed' };
const identity = (overrides = {}) => ({ currentUser: 'mecha_user_admin@127.0.0.1', connectedUser: 'mecha_user_admin@127.0.0.1', databaseName: 'project_management_dev', hostname: 'kie', bindAddress: '127.0.0.1', port: 3306, ...overrides });
const capture = async (options) => { const output = []; const original = console.log; console.log = (line) => output.push(line); try { return { result: await passwordResetPreflight(options), output }; } finally { console.log = original; } };

test('classifies configuration failures with fixed labels', () => {
  assert.equal(configurationFailureLabel({ ...config, host: 'remote' }), 'HOST_REJECTED');
  assert.equal(configurationFailureLabel({ ...config, database: 'other' }), 'DATABASE_REJECTED');
  assert.equal(configurationFailureLabel({ ...config, user: 'other' }), 'USER_REJECTED');
  assert.equal(configurationFailureLabel({ ...config, port: 'bad' }), 'PORT_REJECTED');
  assert.equal(configurationFailureLabel({ ...config, port: undefined }), 'CONFIGURATION_VALIDATION_ERROR');
});

test('reports the fixed configuration category without connecting', async () => {
  const result = await capture({ config: { ...config, user: 'other' }, createConnection: async () => { throw new Error('must not connect'); } });
  assert.deepEqual(result.output, ['USER_REJECTED', 'OVERALL_REJECTED']);
});

test('reports configuration rejection without connecting', async () => {
  let connections = 0;
  const result = await capture({ config: { ...config, database: 'wrong' }, createConnection: async () => { connections += 1; } });
  assert.deepEqual(result.output, ['DATABASE_REJECTED', 'OVERALL_REJECTED']);
  assert.equal(connections, 0);
});

test('reports identity mismatch and closes the connection', async () => {
  let closed = 0;
  const result = await capture({ config, createConnection: async () => ({ query: async () => [[identity({ port: 3307 })]], end: async () => { closed += 1; } }) });
  assert.deepEqual(result.output, ['CONFIGURATION_PASS', 'IDENTITY_QUERY_MISMATCH', 'OVERALL_REJECTED']);
  assert.equal(closed, 1);
});

test('reports missing identity fields safely', async () => {
  const result = await capture({ config, createConnection: async () => ({ query: async () => [[identity({ bindAddress: undefined })]], end: async () => {} }) });
  assert.deepEqual(result.output, ['CONFIGURATION_PASS', 'IDENTITY_QUERY_MISMATCH', 'OVERALL_REJECTED']);
});

test('reports successful identity with fixed labels only', async () => {
  const result = await capture({ config, createConnection: async () => ({ query: async () => [[identity()]], end: async () => {} }) });
  assert.deepEqual(result.output, ['CONFIGURATION_PASS', 'IDENTITY_QUERY_PASS', 'OVERALL_PASS']);
  assert.equal(result.output.some((line) => line.includes('project_management_dev') || line.includes('mecha_dev')), false);
});
