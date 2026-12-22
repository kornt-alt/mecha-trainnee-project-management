// backend/config/databaseTarget.js — Validates context-specific local database targets
'use strict';

const APPROVED_TARGET = Object.freeze({
  host: '127.0.0.1',
  database: 'project_management_dev',
  users: Object.freeze({
    runtime: Object.freeze(['mecha_dev', 'mecha_dev_app']),
    migration: Object.freeze(['mecha_dev_migrator']),
    seed: Object.freeze(['mecha_dev_seed']),
  }),
});

const FIELD_NAMES = Object.freeze({
  runtime: Object.freeze({ host: 'DB_HOST', port: 'DB_PORT', database: 'DB_NAME', user: 'DB_USER' }),
  migration: Object.freeze({ host: 'DB_MIGRATION_HOST', port: 'DB_MIGRATION_PORT', database: 'DB_MIGRATION_NAME', user: 'DB_MIGRATION_USER' }),
  seed: Object.freeze({ host: 'DB_SEED_HOST', port: 'DB_SEED_PORT', database: 'DB_SEED_NAME', user: 'DB_SEED_USER' }),
});

function rejectTarget(context, field) {
  const error = new Error(`${FIELD_NAMES[context][field]} is not an approved local database setting`);
  error.code = 'DATABASE_TARGET_REJECTED';
  return error;
}

function validateDatabaseTarget(target = {}, context = 'runtime') {
  const fields = FIELD_NAMES[context];
  if (!fields) throw new Error('Unknown database configuration context');
  if (target.host !== APPROVED_TARGET.host) throw rejectTarget(context, 'host');
  if (target.database !== APPROVED_TARGET.database) throw rejectTarget(context, 'database');
  if (!APPROVED_TARGET.users[context].includes(target.user)) throw rejectTarget(context, 'user');

  const rawPort = target.port;
  if ((typeof rawPort !== 'string' && typeof rawPort !== 'number') || !/^\d+$/.test(String(rawPort))) {
    throw rejectTarget(context, 'port');
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw rejectTarget(context, 'port');
  return port;
}

module.exports = { validateDatabaseTarget };
