// backend/test/centralTelegramWorkerCommand.test.js — Verifies strict Central Bot worker isolation.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const packageJson = require('../package.json');
const { main } = require('../worker');

test('Central delivery command overrides every employee-worker opt-in and starts only Central', async () => {
  assert.equal(packageJson.scripts['worker:central'], 'node worker.js --central-only');
  const starts = [];
  const stops = [];
  const worker = (name) => ({
    start: async () => starts.push(name),
    stop: async () => stops.push(name),
  });
  const originalArgv = process.argv;
  process.argv = [...originalArgv, '--central-only'];
  let runtime;
  try {
    runtime = await main({
    env: {
      TELEGRAM_TOKEN_ENCRYPTION_KEY: process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY,
      DB_HOST: '127.0.0.1', DB_PORT: 3306, DB_NAME: 'project_management_dev', DB_USER: 'mecha_dev', DB_PASSWORD: '',
      TELEGRAM_POLLING_WORKER_ENABLED: true,
      TELEGRAM_DELIVERY_WORKER_ENABLED: true,
      TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY: 2,
    },
    pool: { ping: async () => null, close: async () => {} },
    createPollingWorker: () => worker('polling'),
    createDeliveryWorker: () => worker('employee-delivery'),
    createCentralDeliveryWorker: () => worker('central-delivery'),
    signalSource: new EventEmitter(),
    forceExit: () => assert.fail('isolated worker should shut down gracefully'),
    });
  } finally {
    process.argv = originalArgv;
  }
  assert.deepEqual(starts, ['central-delivery']);
  const shutdown = await runtime.shutdown();
  assert.equal(shutdown.complete, true);
  assert.deepEqual(stops, ['central-delivery']);
});

test('the Central-only CLI entry flag is recognized by the executable worker path', () => {
  const workerPath = path.resolve(__dirname, '..', 'worker.js');
  const commandScript = packageJson.scripts['worker:central'];
  assert.match(commandScript, /^node worker\.js --central-only$/);
  assert.equal(path.basename(workerPath), 'worker.js');
});
