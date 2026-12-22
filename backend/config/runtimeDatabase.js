// backend/config/runtimeDatabase.js — Validates runtime target before loading the shared pool
'use strict';

const { validateDatabaseTarget } = require('./databaseTarget');

function loadRuntimePool(env, component, poolLoader = () => require('../db/pool')) {
  validateDatabaseTarget({
    host: env.DB_HOST,
    port: env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
  }, 'runtime');
  if (component !== 'api' && component !== 'worker') throw new Error('Unknown runtime database component');
  return poolLoader();
}

module.exports = { loadRuntimePool };
