// backend/tests/databaseCredentialSeparation.test.js — Verifies isolated runtime, migration, and seed database configuration
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { validateDatabaseTarget } = require('../config/databaseTarget');
const { loadRuntimePool } = require('../config/runtimeDatabase');
const { parseMigrationConfig, loadMigrationConfig } = require('../config/migrationDatabase');
const { parseSeedConfig, loadSeedConfig } = require('../config/seedDatabase');

const runtimeTarget = Object.freeze({
  host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_dev',
});
const runtimeConfig = Object.freeze({
  DB_HOST: runtimeTarget.host, DB_PORT: runtimeTarget.port, DB_NAME: runtimeTarget.database, DB_USER: runtimeTarget.user,
});

const migrationValues = Object.freeze({
  DB_MIGRATION_HOST: '127.0.0.1',
  DB_MIGRATION_PORT: '3306',
  DB_MIGRATION_NAME: 'project_management_dev',
  DB_MIGRATION_USER: 'mecha_dev_migrator',
  DB_MIGRATION_PASSWORD: 'migration-test-secret',
});

const seedValues = Object.freeze({
  DB_SEED_HOST: '127.0.0.1',
  DB_SEED_PORT: '3306',
  DB_SEED_NAME: 'project_management_dev',
  DB_SEED_USER: 'mecha_dev_seed',
  DB_SEED_PASSWORD: 'seed-test-secret',
});

test('shared database target validator accepts context-approved local users', () => {
  assert.equal(validateDatabaseTarget(runtimeTarget, 'runtime'), 3306);
  assert.equal(validateDatabaseTarget({ ...runtimeTarget, user: 'mecha_dev_app' }, 'runtime'), 3306);
  assert.equal(validateDatabaseTarget({ ...runtimeTarget, user: 'mecha_dev_migrator' }, 'migration'), 3306);
  assert.equal(validateDatabaseTarget({ ...runtimeTarget, user: 'mecha_dev_seed' }, 'seed'), 3306);
});

test('shared database target validator rejects unsafe target fields without echoing values', () => {
  const cases = [
    [{ ...runtimeTarget, host: 'localhost' }, 'runtime', 'DB_HOST'],
    [{ ...runtimeTarget, host: '192.0.2.1' }, 'runtime', 'DB_HOST'],
    [{ ...runtimeTarget, database: 'shared_database' }, 'runtime', 'DB_NAME'],
    [{ ...runtimeTarget, user: 'root' }, 'runtime', 'DB_USER'],
    [{ ...runtimeTarget, port: undefined }, 'runtime', 'DB_PORT'],
    [{ ...runtimeTarget, port: '3306oops' }, 'runtime', 'DB_PORT'],
    [{ ...runtimeTarget, port: 65536 }, 'runtime', 'DB_PORT'],
    [{ ...runtimeTarget, user: 'mecha_dev_migrator' }, 'runtime', 'DB_USER'],
  ];
  for (const [target, context, field] of cases) {
    assert.throws(() => validateDatabaseTarget(target, context), (error) => (
      error.code === 'DATABASE_TARGET_REJECTED' && error.message.includes(field)
        && !error.message.includes('shared_database') && !error.message.includes('192.0.2.1')
    ));
  }
});

test('runtime pool loader validates before invoking the pool importer', () => {
  let poolImportCount = 0;
  assert.throws(() => loadRuntimePool({ ...runtimeConfig, DB_HOST: 'remote.example' }, 'api', () => {
    poolImportCount += 1;
    return {};
  }), { code: 'DATABASE_TARGET_REJECTED' });
  assert.equal(poolImportCount, 0);
  const pool = {};
  assert.equal(loadRuntimePool(runtimeConfig, 'api', () => {
    poolImportCount += 1;
    return pool;
  }), pool);
  assert.equal(poolImportCount, 1);
});

test('production runtime requires explicit production-only remote target and verified TLS configuration', () => {
  const production = {
    DB_RUNTIME_MODE: 'production', DB_PRODUCTION_HOST: 'db.production.example',
    DB_PRODUCTION_PORT: '3306', DB_PRODUCTION_NAME: 'mecha_production',
    DB_PRODUCTION_USER: 'mecha_runtime_app', DB_PRODUCTION_PASSWORD: 'production-test-secret',
    DB_PRODUCTION_TLS_CA: '/tmp/mecha-test-ca.pem',
  };
  let loaded;
  loadRuntimePool(production, 'api', (config) => { loaded = config; return {}; }, {
    openFile: () => 12, fstat: () => ({ isFile: () => true, size: 100, mode: 0o100400, uid: process.geteuid() }),
    readFile: () => '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----',
    closeFile: () => {}, createSecureContext: () => ({}),
  });
  assert.deepEqual(loaded, {
    host: 'db.production.example', port: 3306, database: 'mecha_production',
    user: 'mecha_runtime_app', password: 'production-test-secret', charset: 'utf8mb4_unicode_ci',
    ssl: { ca: '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.production.example' },
  });
});

test('production runtime fails closed on missing, malformed, non-TLS, or development-fallback config', () => {
  const production = {
    DB_RUNTIME_MODE: 'production', DB_PRODUCTION_HOST: 'db.production.example',
    DB_PRODUCTION_PORT: '3306', DB_PRODUCTION_NAME: 'mecha_production',
    DB_PRODUCTION_USER: 'mecha_runtime_app', DB_PRODUCTION_PASSWORD: 'production-test-secret',
    DB_PRODUCTION_TLS_CA: '/tmp/mecha-test-ca.pem', ...runtimeConfig,
  };
  for (const overrides of [
    { DB_PRODUCTION_HOST: undefined }, { DB_PRODUCTION_PORT: '65536' },
    { DB_PRODUCTION_NAME: 'bad-name;' }, { DB_PRODUCTION_USER: 'root' },
    { DB_PRODUCTION_PASSWORD: '' }, { DB_PRODUCTION_TLS_CA: '' },
    { DB_PRODUCTION_TLS_CA: 'relative-ca.pem' },
    { DB_PRODUCTION_TLS_VERIFY: 'false' }, { DB_PRODUCTION_HOST: '127.0.0.1' },
    { DB_PRODUCTION_NAME: 'project_management_dev' },
  ]) {
    let imports = 0;
    assert.throws(() => loadRuntimePool({ ...production, ...overrides }, 'worker', () => { imports += 1; return {}; }, {
      openFile: () => 12, fstat: () => ({ isFile: () => true, size: 100, mode: 0o100400, uid: process.geteuid() }),
      readFile: () => '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----',
      closeFile: () => {}, createSecureContext: () => ({}),
    }), (error) => error.code === 'DATABASE_TARGET_REJECTED'
      && !error.message.includes('production-test-secret') && !error.message.includes('db.production.example'));
    assert.equal(imports, 0);
  }
  assert.throws(() => loadRuntimePool({ ...runtimeConfig, DB_RUNTIME_MODE: 'production' }, 'api', () => ({})), { code: 'DATABASE_TARGET_REJECTED' });
  assert.throws(() => loadRuntimePool(production, 'api', () => ({}), { openFile: () => 12, fstat: () => ({ isFile: () => true, size: 20, mode: 0o100400, uid: process.geteuid() }), readFile: () => 'not a CA certificate', closeFile: () => {}, createSecureContext: () => { throw new Error('invalid certificate'); } }), { code: 'DATABASE_TARGET_REJECTED' });
});

test('migration-test target remains fixed and independent of production runtime config', () => {
  assert.throws(() => validateDatabaseTarget({
    host: 'db.production.example', port: 3306, database: 'project_management_migration_test', user: 'mecha_migration_test',
  }, 'migrationTest'), { code: 'DATABASE_TARGET_REJECTED' });
});

test('migration loader accepts its own credentials and never falls back to runtime values', () => {
  const parsed = parseMigrationConfig(migrationValues);
  assert.deepEqual({ host: parsed.host, port: parsed.port, database: parsed.database, user: parsed.user }, {
    host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_dev_migrator',
  });
  const absentConfigPath = path.join(os.tmpdir(), 'missing-mecha-migration-config');
  assert.throws(() => loadMigrationConfig({
    processEnv: { DB_USER: 'mecha_dev', DB_PASSWORD: 'runtime-test-secret' },
    configPath: absentConfigPath,
  }), { code: 'MIGRATION_CONFIG_INVALID' });
});

test('migration configuration rejects missing and unsafe migration-only values safely', () => {
  for (const overrides of [
    { DB_MIGRATION_HOST: 'db.example' },
    { DB_MIGRATION_NAME: 'project_management' },
    { DB_MIGRATION_USER: 'mecha_dev' },
    { DB_MIGRATION_PORT: 'not-a-port' },
    { DB_MIGRATION_PASSWORD: '' },
  ]) {
    assert.throws(() => parseMigrationConfig({ ...migrationValues, ...overrides }), (error) => (
      error.code === 'MIGRATION_CONFIG_INVALID'
        && !error.message.includes('db.example')
        && !error.message.includes('migration-test-secret')
    ));
  }
  assert.throws(() => parseMigrationConfig({}), { code: 'MIGRATION_CONFIG_INVALID' });
});

test('seed loader accepts its own credentials and never falls back to runtime values', () => {
  const parsed = parseSeedConfig(seedValues);
  assert.deepEqual({ host: parsed.host, port: parsed.port, database: parsed.database, user: parsed.user }, {
    host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_dev_seed',
  });
  assert.equal(parsed.employeePassword, '');
  assert.equal(parseSeedConfig({ ...seedValues, SEED_PASSWORD: 'employee-test-secret' }).employeePassword, 'employee-test-secret');
  const absentConfigPath = path.join(os.tmpdir(), 'missing-mecha-seed-config');
  assert.throws(() => loadSeedConfig({
    processEnv: { DB_USER: 'mecha_dev', DB_PASSWORD: 'runtime-test-secret' },
    configPath: absentConfigPath,
  }), { code: 'SEED_CONFIG_INVALID' });
});

test('seed configuration rejects missing and unsafe seed-only values safely', () => {
  for (const overrides of [
    { DB_SEED_HOST: 'db.example' },
    { DB_SEED_NAME: 'project_management' },
    { DB_SEED_USER: 'mecha_dev_migrator' },
    { DB_SEED_PORT: '3306bad' },
    { DB_SEED_PASSWORD: '' },
  ]) {
    assert.throws(() => parseSeedConfig({ ...seedValues, ...overrides }), (error) => (
      error.code === 'SEED_CONFIG_INVALID'
        && !error.message.includes('db.example')
        && !error.message.includes('seed-test-secret')
    ));
  }
  assert.throws(() => parseSeedConfig({}), { code: 'SEED_CONFIG_INVALID' });
});

test('runtime environment exposes runtime keys only', () => {
  const { loadRuntimeEnvironment } = require('../config/runtimeEnvironment');
  const runtimeEnv = loadRuntimeEnvironment({
    envPath: path.join(os.tmpdir(), 'missing-runtime-config'),
    processEnv: {
      DB_HOST: '127.0.0.1', DB_NAME: 'project_management_dev', DB_USER: 'mecha_dev', DB_PORT: '3306',
      DB_MIGRATION_PASSWORD: 'migration-test-secret', DB_SEED_PASSWORD: 'seed-test-secret',
    },
  });
  assert.equal(runtimeEnv.DB_USER, 'mecha_dev');
  assert.equal(Object.hasOwn(runtimeEnv, 'DB_MIGRATION_PASSWORD'), false);
  assert.equal(Object.hasOwn(runtimeEnv, 'DB_SEED_PASSWORD'), false);
  assert.equal(Object.hasOwn(runtimeEnv, 'DB_SEED_USER'), false);
});

test('migration command fails before connection and never logs credential values', async () => {
  const { main: runMigration } = require('../db/migrate');
  let connectionCount = 0;
  const output = [];
  await assert.rejects(runMigration({
    fileName: 'schema.sql',
    loadConfig: () => parseMigrationConfig({
      DB_USER: 'mecha_dev', DB_PASSWORD: 'runtime-test-secret',
    }),
    createConnection: async () => { connectionCount += 1; },
    logger: { info: (line) => output.push(line), error: (line) => output.push(line) },
  }), { code: 'MIGRATION_CONFIG_INVALID' });
  assert.equal(connectionCount, 0);

  const result = await runMigration({
    fileName: 'schema.sql',
    config: {
      host: '127.0.0.1', port: 3306, database: 'project_management_dev',
      user: 'mecha_dev_migrator', password: 'migration-test-secret',
    },
    createConnection: async (connectionOptions) => {
      connectionCount += 1;
      assert.equal(connectionOptions.user, 'mecha_dev_migrator');
      assert.equal(connectionOptions.password, 'migration-test-secret');
      assert.equal(connectionOptions.multipleStatements, false);
      return { query: async () => {}, execute: async () => [[], []], end: async () => {} };
    },
    inspectMigration: async () => 'applied',
    logger: { info: (line) => output.push(line), error: (line) => output.push(line) },
  });
  assert.deepEqual(result, { ok: true, state: 'applied' });
  assert.equal(connectionCount, 1);
  assert.equal(output.join('\n').includes('migration-test-secret'), false);
});

test('migration errors are sanitized and module import creates no pool or connection', async () => {
  const { main: runMigration } = require('../db/migrate');
  const output = [];
  const result = await runMigration({
    fileName: 'schema.sql',
    config: {
      host: '127.0.0.1', port: 3306, database: 'project_management_dev',
      user: 'mecha_dev_migrator', password: 'migration-test-secret',
    },
    createConnection: async () => { throw new Error('failed password migration-test-secret'); },
    logger: { info: (line) => output.push(line), error: (line) => output.push(line) },
  });
  assert.deepEqual(result, { ok: false, state: 'manual_inspection_required' });
  assert.equal(output.join('\n').includes('migration-test-secret'), false);
  assert.equal(require.cache[require.resolve('../db/pool')], undefined);
});

test('seed import is inert and missing seed credentials fail before connection', async () => {
  const { main: runSeed } = require('../scripts/seedMock');
  let connectionCount = 0;
  const missingConfigPath = path.join(os.tmpdir(), 'missing-mecha-seed-config');
  await assert.rejects(runSeed({
    loadConfig: () => loadSeedConfig({ processEnv: {}, configPath: missingConfigPath }),
    createConnection: async () => { connectionCount += 1; },
  }), { code: 'SEED_CONFIG_INVALID' });
  assert.equal(connectionCount, 0);
  assert.equal(require.cache[require.resolve('../db/pool')], undefined);
  assert.equal(require.cache[require.resolve('../config/env')], undefined);
});

test('seed command passes only seed credentials to its mocked connection', async () => {
  const { main: runSeed } = require('../scripts/seedMock');
  let connectionCount = 0;
  let captured;
  await runSeed({
    config: { host: seedValues.DB_SEED_HOST, port: 3306, database: seedValues.DB_SEED_NAME,
      user: seedValues.DB_SEED_USER, password: seedValues.DB_SEED_PASSWORD, employeePassword: 'employee-test-secret' },
    yes: true, nodeEnv: 'test', mock: { MOCK_DEPARTMENTS: [], MOCK_TEAMS: [],
      MOCK_EMPLOYEES: [{ id: 'emp-009' }], MOCK_PROJECTS: [], MOCK_TASKS: [],
      MOCK_DELIVERABLES: [], MOCK_ACTIVITIES: [] },
    hashPassword: async (password) => `hashed:${password}`,
    createConnection: async (config) => {
      connectionCount += 1;
      captured = config;
      return { query: async () => [[{ n: 0 }]], execute: async () => {}, beginTransaction: async () => {},
        commit: async () => {}, rollback: async () => {}, end: async () => {} };
    },
    logger: { info() {}, error() {} },
  });
  assert.equal(connectionCount, 1);
  assert.equal(captured.user, 'mecha_dev_seed');
  assert.equal(captured.password, 'seed-test-secret');
  assert.equal(captured.database, 'project_management_dev');
});

test('worker accepts runtime credentials without loading migration or seed config', async () => {
  const { EventEmitter } = require('node:events');
  const { main: runWorker } = require('../worker');
  const migrationModuleId = require.resolve('../config/migrationDatabase');
  const seedModuleId = require.resolve('../config/seedDatabase');
  delete require.cache[migrationModuleId];
  delete require.cache[seedModuleId];
  let poolPings = 0;
  let poolCloses = 0;
  const workerEnv = {
    DB_HOST: '127.0.0.1', DB_PORT: 3306, DB_NAME: 'project_management_dev', DB_USER: 'mecha_dev',
    TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
    TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000, TELEGRAM_POLLING_INTERVAL_MS: 2000,
    TELEGRAM_POLLING_CONCURRENCY: 5, TELEGRAM_DELIVERY_INTERVAL_MS: 15000,
    TELEGRAM_DELIVERY_CONCURRENCY: 3,
  };
  const runtime = await runWorker({
    env: workerEnv,
    pool: { verifyIdentity: async () => {}, ping: async () => { poolPings += 1; return null; }, close: async () => { poolCloses += 1; } },
    createPollingWorker: () => ({ start: async () => {}, stop: async () => {} }),
    createDeliveryWorker: () => ({ start: async () => {}, stop: async () => {} }),
    signalSource: new EventEmitter(), logger: { info() {}, warn() {}, error() {} },
  });
  assert.equal(poolPings, 1);
  assert.equal(require.cache[migrationModuleId], undefined);
  assert.equal(require.cache[seedModuleId], undefined);
  await runtime.shutdown();
  assert.equal(poolCloses, 1);
});

test('API entrypoint rejects invalid runtime target before importing the pool', () => {
  const Module = require('node:module');
  const entryPath = require.resolve('../index');
  const envPath = require.resolve('../config/env');
  const poolPath = require.resolve('../db/pool');
  const originalLoad = Module._load;
  const imported = [];
  delete require.cache[entryPath];
  delete require.cache[envPath];
  delete require.cache[poolPath];
  Module._load = function (request, parent, isMain) {
    if (request === './config/env' && parent?.filename === entryPath) {
      imported.push('env');
      return { DB_HOST: 'remote.example', DB_PORT: 3306, DB_NAME: 'project_management_dev',
        DB_USER: 'mecha_dev', PORT: 3000, APP_BASE: '/api', TELEGRAM_POLLING_WORKER_ENABLED: false,
        TELEGRAM_DELIVERY_WORKER_ENABLED: false };
    }
    if (request === '../db/pool') imported.push('pool');
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    assert.throws(() => require('../index'), { code: 'DATABASE_TARGET_REJECTED' });
  } finally {
    Module._load = originalLoad;
    delete require.cache[entryPath];
    delete require.cache[envPath];
    delete require.cache[poolPath];
  }
  assert.deepEqual(imported, ['env']);
});

test('API runtime pool guard rejects an unsafe target before the pool importer', () => {
  let imports = 0;
  assert.throws(() => loadRuntimePool({ ...runtimeConfig, DB_USER: 'mecha_dev_migrator' }, 'api', () => {
    imports += 1;
    return {};
  }), { code: 'DATABASE_TARGET_REJECTED' });
  assert.equal(imports, 0);
});
