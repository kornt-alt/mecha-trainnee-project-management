// backend/config/telegramWorkerDatabaseIsolation.js — Preserves the worker-specific local target guard
'use strict';

const { resolveRuntimeDatabaseConfig } = require('./runtimeDatabase');

function validateTelegramWorkerDatabaseConfig(source = {}) {
  try {
    resolveRuntimeDatabaseConfig(source);
    return true;
  } catch (error) {
    error.code = 'WORKER_DB_ISOLATION_REJECTED';
    throw error;
  }
}

module.exports = { validateTelegramWorkerDatabaseConfig };
