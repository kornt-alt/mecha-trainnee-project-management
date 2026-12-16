// backend/tests/telegramWorkerDatabaseIsolation.test.js — Verifies worker-only database target isolation
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { validateTelegramWorkerDatabaseConfig } = require('../config/telegramWorkerDatabaseIsolation');
const { main } = require('../worker');

const approvedConfig = Object.freeze({
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_NAME: 'project_management_dev',
  DB_USER: 'mecha_dev',
});

function enabledConfig(overrides = {}) {
  return {
    ...approvedConfig,
    TELEGRAM_POLLING_WORKER_ENABLED: true,
    TELEGRAM_DELIVERY_WORKER_ENABLED: false,
    TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000,
    TELEGRAM_POLLING_INTERVAL_MS: 2000,
    TELEGRAM_POLLING_CONCURRENCY: 5,
    TELEGRAM_DELIVERY_INTERVAL_MS: 15000,
    TELEGRAM_DELIVERY_CONCURRENCY: 3,
    ...overrides,
  };
}

test('worker database isolation accepts only the approved local configuration', () => {
  assert.equal(validateTelegramWorkerDatabaseConfig(approvedConfig), true);
});

test('worker database isolation rejects unsafe and missing configuration fields', () => {
  const invalidCases = [
    ['remote hostname', { DB_HOST: 'database.example' }, 'DB_HOST'],
    ['remote IP', { DB_HOST: '192.0.2.10' }, 'DB_HOST'],
    ['localhost alias', { DB_HOST: 'localhost' }, 'DB_HOST'],
    ['unexpected database name', { DB_NAME: 'project_management' }, 'DB_NAME'],
    ['unexpected database user', { DB_USER: 'root' }, 'DB_USER'],
    ['missing host', { DB_HOST: '' }, 'DB_HOST'],
    ['missing database name', { DB_NAME: undefined }, 'DB_NAME'],
    ['missing database user', { DB_USER: undefined }, 'DB_USER'],
    ['missing port', { DB_PORT: undefined }, 'DB_PORT'],
    ['nonnumeric port', { DB_PORT: '330x' }, 'DB_PORT'],
    ['zero port', { DB_PORT: '0' }, 'DB_PORT'],
    ['out-of-range port', { DB_PORT: '65536' }, 'DB_PORT'],
  ];

  for (const [label, overrides, field] of invalidCases) {
    assert.throws(
      () => validateTelegramWorkerDatabaseConfig({ ...approvedConfig, ...overrides }),
      (error) => error.code === 'WORKER_DB_ISOLATION_REJECTED'
        && error.message.includes(field)
        && (!overrides[field] || !error.message.includes(String(overrides[field]))),
      label
    );
  }
});

test('failed isolation validation happens before the pool module can be loaded', async () => {
  let poolLoadAttempts = 0;
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function guardedLoad(request, parent, isMain) {
    if (request === './db/pool' && parent?.filename.endsWith('/backend/worker.js')) {
      poolLoadAttempts += 1;
      throw new Error('pool module must not load');
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    await assert.rejects(
      main({ env: enabledConfig({ DB_HOST: 'remote.example' }), signalSource: new EventEmitter() }),
      { code: 'WORKER_DB_ISOLATION_REJECTED' }
    );
  } finally {
    Module._load = originalLoad;
  }
  assert.equal(poolLoadAttempts, 0);
});

test('failed isolation validation does not invoke a database connection dependency', async () => {
  let connectionAttempts = 0;
  await assert.rejects(
    main({
      env: enabledConfig({ DB_NAME: 'shared_database' }),
      pool: { ping: async () => { connectionAttempts += 1; }, close: async () => {} },
      signalSource: new EventEmitter(),
    }),
    { code: 'WORKER_DB_ISOLATION_REJECTED' }
  );
  assert.equal(connectionAttempts, 0);
});

test('disabled workers avoid environment validation and pool initialization', async () => {
  let poolLoadAttempts = 0;
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function guardedLoad(request, parent, isMain) {
    if (request === './db/pool' && parent?.filename.endsWith('/backend/worker.js')) {
      poolLoadAttempts += 1;
      throw new Error('pool module must not load');
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    assert.deepEqual(await main({
      env: {
        TELEGRAM_POLLING_WORKER_ENABLED: false,
        TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      },
    }), { enabled: false });
  } finally {
    Module._load = originalLoad;
  }
  assert.equal(poolLoadAttempts, 0);
});

test('API server bootstrap remains separate from the worker-only database guard', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const apiSource = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
  assert.doesNotMatch(apiSource, /telegramWorkerDatabaseIsolation/);
  assert.doesNotMatch(apiSource, /createTelegram(?:Polling|Delivery)Worker/);
});
