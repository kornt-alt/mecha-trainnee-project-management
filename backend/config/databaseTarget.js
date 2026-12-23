// backend/config/databaseTarget.js — Validates context-specific local database targets
'use strict';

const net = require('node:net');
const path = require('node:path');

const APPROVED_TARGET = Object.freeze({
  host: '127.0.0.1',
  database: 'project_management_dev',
  users: Object.freeze({
    runtime: Object.freeze(['mecha_dev', 'mecha_dev_app']),
    migration: Object.freeze(['mecha_dev_migrator']),
    migrationTest: Object.freeze(['mecha_migration_test']),
    seed: Object.freeze(['mecha_dev_seed']),
  }),
});

const FIELD_NAMES = Object.freeze({
  runtime: Object.freeze({ host: 'DB_HOST', port: 'DB_PORT', database: 'DB_NAME', user: 'DB_USER', password: 'DB_PRODUCTION_PASSWORD', tls: 'DB_PRODUCTION_TLS_CA' }),
  migration: Object.freeze({ host: 'DB_MIGRATION_HOST', port: 'DB_MIGRATION_PORT', database: 'DB_MIGRATION_NAME', user: 'DB_MIGRATION_USER' }),
  migrationTest: Object.freeze({ host: 'DB_MIGRATION_TEST_HOST', port: 'DB_MIGRATION_TEST_PORT', database: 'DB_MIGRATION_TEST_NAME', user: 'DB_MIGRATION_TEST_USER' }),
  seed: Object.freeze({ host: 'DB_SEED_HOST', port: 'DB_SEED_PORT', database: 'DB_SEED_NAME', user: 'DB_SEED_USER' }),
});

function rejectTarget(context, field) {
  const error = new Error(`${FIELD_NAMES[context][field]} is not an approved local database setting`);
  error.code = 'DATABASE_TARGET_REJECTED';
  return error;
}

function validateDatabaseTarget(target = {}, context = 'runtime') {
  if (context === 'productionRuntime') return validateProductionRuntimeTarget(target);
  const fields = FIELD_NAMES[context];
  if (!fields) throw new Error('Unknown database configuration context');
  if (target.host !== APPROVED_TARGET.host) throw rejectTarget(context, 'host');
  const expectedDatabase = context === 'migrationTest' ? 'project_management_migration_test' : APPROVED_TARGET.database;
  if (target.database !== expectedDatabase) throw rejectTarget(context, 'database');
  if (!APPROVED_TARGET.users[context].includes(target.user)) throw rejectTarget(context, 'user');

  const rawPort = target.port;
  if ((typeof rawPort !== 'string' && typeof rawPort !== 'number') || !/^\d+$/.test(String(rawPort))) {
    throw rejectTarget(context, 'port');
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw rejectTarget(context, 'port');
  return port;
}

function validateProductionRuntimeTarget(target) {
  const reject = (field) => { throw rejectTarget('runtime', field); };
  if (typeof target.host !== 'string' || target.host.length > 253 || !target.host.includes('.')
    || net.isIP(target.host) || target.host === 'localhost'
    || !/^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(target.host)) reject('host');
  if (typeof target.database !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(target.database)
    || ['project_management_dev', 'project_management_migration_test'].includes(target.database)) reject('database');
  if (target.user !== 'mecha_runtime_app') reject('user');
  if ((typeof target.port !== 'string' && typeof target.port !== 'number') || !/^\d+$/.test(String(target.port))) reject('port');
  const port = Number(target.port);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) reject('port');
  if (typeof target.password !== 'string' || target.password.length === 0) reject('password');
  if (typeof target.tlsCa !== 'string' || !path.isAbsolute(target.tlsCa)) reject('tls');
  if (target.tlsVerify !== undefined && String(target.tlsVerify).toLowerCase() !== 'true') reject('tls');
  return port;
}

module.exports = { validateDatabaseTarget };
