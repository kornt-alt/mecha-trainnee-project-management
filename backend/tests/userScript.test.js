// backend/tests/userScript.test.js — Verifies password-reset database identity safety.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePasswordResetConnection } = require('../scripts/user');

const config = { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_user_admin' };
const row = (overrides = {}) => ({
  currentUser: 'mecha_user_admin@127.0.0.1', connectedUser: 'mecha_user_admin@127.0.0.1',
  databaseName: 'project_management_dev', hostname: 'kie', bindAddress: '127.0.0.1', port: 3306, ...overrides,
});
const connection = (identity) => ({ query: async () => [[identity]] });

test('accepts the approved connected local identity', async () => {
  await validatePasswordResetConnection(connection(row()), config);
});

test('rejects a different configured database user', async () => {
  await assert.rejects(validatePasswordResetConnection(connection(row()), { ...config, user: 'mecha_dev' }), { code: 'DATABASE_TARGET_REJECTED' });
});

for (const [name, overrides] of [
  ['wrong database', { databaseName: 'other' }],
  ['wrong user', { currentUser: 'other@127.0.0.1', connectedUser: 'other@127.0.0.1' }],
  ['non-loopback host', { connectedUser: 'mecha_user_admin@remote' }],
  ['unexpected port', { port: 3307 }],
  ['missing identity field', { bindAddress: undefined }],
]) test(`rejects ${name}`, async () => {
  await assert.rejects(validatePasswordResetConnection(connection(row(overrides)), config), { code: /DATABASE_(TARGET_REJECTED|IDENTITY_MISMATCH)/ });
});

test('rejects malformed identity values', async () => {
  await assert.rejects(validatePasswordResetConnection(connection(row({ connectedUser: null })), config), { code: 'DATABASE_IDENTITY_MISMATCH' });
});
