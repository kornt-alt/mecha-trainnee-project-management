// backend/worker.js — Explicit process entry point for Telegram background workers
'use strict';

const { createTelegramWorkerRuntime } = require('./services/telegramWorkerRuntime');
const { validateTelegramWorkerDatabaseConfig } = require('./config/telegramWorkerDatabaseIsolation');
const { parseTelegramWorkerSettings } = require('./config/telegramWorkerSettings');

function log(level, event, fields = {}) {
  const record = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    component: 'telegram-worker',
    event,
    ...fields,
  });
  const output = typeof console[level] === 'function' ? console[level] : console.log;
  output(record);
}

async function main(options = {}) {
  const centralOnly = options.mode === 'central-only' || process.argv.includes('--central-only');
  let env = options.env;
  if (!env) {
    if (centralOnly) {
      process.env.TELEGRAM_POLLING_WORKER_ENABLED = 'false';
      process.env.TELEGRAM_DELIVERY_WORKER_ENABLED = 'false';
      process.env.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED = 'true';
    }
    const runtimeSource = require('./config/runtimeEnvironment').loadRuntimeEnvironment();
    const workerSettings = parseTelegramWorkerSettings(runtimeSource);
    if (!workerSettings.TELEGRAM_POLLING_WORKER_ENABLED && !workerSettings.TELEGRAM_DELIVERY_WORKER_ENABLED && !workerSettings.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED) {
      log('info', 'workers_disabled');
      return { enabled: false };
    }
    validateTelegramWorkerDatabaseConfig(runtimeSource);
    env = require('./config/env');
  } else if (env.TELEGRAM_POLLING_WORKER_ENABLED || env.TELEGRAM_DELIVERY_WORKER_ENABLED || env.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED) {
    validateTelegramWorkerDatabaseConfig(env);
  }

  if (centralOnly) {
    env = {
      ...env,
      TELEGRAM_POLLING_WORKER_ENABLED: false,
      TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: true,
    };
  }

  if (!env.TELEGRAM_POLLING_WORKER_ENABLED && !env.TELEGRAM_DELIVERY_WORKER_ENABLED && !env.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED) {
    log('info', 'workers_disabled');
    return { enabled: false };
  }

  const pool = options.pool || require('./config/runtimeDatabase').loadRuntimePool(env, 'worker');
  const createPollingWorker = options.createPollingWorker
    || require('./services/telegramPollingWorker').createTelegramPollingWorker;
  const createDeliveryWorker = options.createDeliveryWorker
    || require('./services/telegramDeliveryWorker').createTelegramDeliveryWorker;
  const createCentralDeliveryWorker = options.createCentralDeliveryWorker
    || require('./services/centralTelegramDeliveryWorker').createCentralTelegramDeliveryWorker;
  const runtime = createTelegramWorkerRuntime({
    config: env,
    ping: pool.ping,
    verifyIdentity: pool.verifyIdentity,
    closePool: pool.close,
    createPollingWorker,
    createDeliveryWorker,
    createCentralDeliveryWorker,
    logger: options.logger || console,
    signalSource: options.signalSource || process,
    sleep: options.sleep,
    forceExit: options.forceExit || ((code) => process.exit(code)),
  });

  try {
    await runtime.start();
    return runtime;
  } catch (error) {
    if (error?.code === 'WORKER_DB_ISOLATION_REJECTED') throw error;
    process.exitCode = 1;
    return { enabled: true, failed: true };
  }
}

if (require.main === module) {
  void main().catch((error) => {
    if (error?.code === 'WORKER_DB_ISOLATION_REJECTED') {
      const field = error.message.split(' ').at(-1);
      log('error', 'worker_database_configuration_rejected', { field });
    } else {
      log('error', 'worker_process_failed', { code: 'INITIALIZATION_FAILED' });
    }
    process.exitCode = 1;
  });
}

module.exports = { main };
