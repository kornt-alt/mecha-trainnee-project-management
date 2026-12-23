// backend/config/runtimeEnvironment.js — Loads only API and worker settings from the regular environment file
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const RUNTIME_KEYS = Object.freeze([
  'PORT', 'APP_BASE', 'DB_RUNTIME_MODE', 'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_POOL_MAX',
  'DB_PRODUCTION_HOST', 'DB_PRODUCTION_PORT', 'DB_PRODUCTION_USER', 'DB_PRODUCTION_PASSWORD',
  'DB_PRODUCTION_NAME', 'DB_PRODUCTION_TLS_CA', 'DB_PRODUCTION_TLS_VERIFY',
  'JWT_SECRET', 'JWT_HOURS', 'TELEGRAM_TOKEN_ENCRYPTION_KEY',
  'TELEGRAM_POLLING_WORKER_ENABLED', 'TELEGRAM_DELIVERY_WORKER_ENABLED',
  'TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS', 'TELEGRAM_POLLING_INTERVAL_MS',
  'TELEGRAM_POLLING_CONCURRENCY', 'TELEGRAM_DELIVERY_INTERVAL_MS', 'TELEGRAM_DELIVERY_CONCURRENCY',
  'TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED', 'TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS', 'TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY',
]);
const DEFAULT_PATH = path.resolve(__dirname, '..', '.env');

function loadRuntimeEnvironment({ processEnv = process.env, envPath = DEFAULT_PATH } = {}) {
  let fileValues = {};
  try {
    fileValues = dotenv.parse(fs.readFileSync(envPath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Runtime environment file could not be read');
  }

  const runtimeValues = {};
  for (const key of RUNTIME_KEYS) {
    const value = processEnv[key] ?? fileValues[key];
    if (value !== undefined) runtimeValues[key] = value;
  }
  return runtimeValues;
}

module.exports = { loadRuntimeEnvironment };
