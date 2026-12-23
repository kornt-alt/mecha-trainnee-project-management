// backend/tests/userAdministrationDatabase.test.js — Verifies isolated user-admin configuration.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseUserAdministrationConfig } = require('../config/userAdministrationDatabase');
const base = { DB_USER_ADMIN_HOST: '127.0.0.1', DB_USER_ADMIN_PORT: '3306', DB_USER_ADMIN_NAME: 'project_management_dev', DB_USER_ADMIN_USER: 'mecha_user_admin', DB_USER_ADMIN_PASSWORD: 'fixture-only' };
test('loads only the dedicated approved target', () => assert.deepEqual(parseUserAdministrationConfig(base), { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_user_admin', password: 'fixture-only' }));
for (const [name, key, value] of [['host', 'DB_USER_ADMIN_HOST', 'remote'], ['database', 'DB_USER_ADMIN_NAME', 'other'], ['port', 'DB_USER_ADMIN_PORT', 'bad'], ['principal', 'DB_USER_ADMIN_USER', 'other']]) test(`rejects invalid ${name}`, () => assert.throws(() => parseUserAdministrationConfig({ ...base, [key]: value }), { code: 'USER_ADMIN_CONFIG_INVALID' }));
test('rejects missing fields and runtime-only values', () => { assert.throws(() => parseUserAdministrationConfig({ DB_USER: 'mecha_dev', DB_PASSWORD: 'fixture-only' }), { code: 'USER_ADMIN_CONFIG_INVALID' }); assert.throws(() => parseUserAdministrationConfig({ ...base, DB_USER: 'other' }), { code: 'USER_ADMIN_CONFIG_INVALID' }); });
test('never includes configuration values in errors', () => { assert.throws(() => parseUserAdministrationConfig({ ...base, DB_USER_ADMIN_HOST: 'sensitive-fixture' }), (error) => error.code === 'USER_ADMIN_CONFIG_INVALID' && !error.message.includes('sensitive-fixture')); });
