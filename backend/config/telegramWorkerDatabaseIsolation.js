// backend/config/telegramWorkerDatabaseIsolation.js — Preserves the worker-specific local target guard
'use strict';

const { validateDatabaseTarget } = require('./databaseTarget');

function validateTelegramWorkerDatabaseConfig(source = {}) {
  try {
    validateDatabaseTarget({
      host: source.DB_HOST,
      port: source.DB_PORT,
      database: source.DB_NAME,
      user: source.DB_USER,
    }, 'runtime');
    return true;
  } catch (error) {
    error.code = 'WORKER_DB_ISOLATION_REJECTED';
    throw error;
  }
}

module.exports = { validateTelegramWorkerDatabaseConfig };
