// Verifies the migration-test target is isolated and identity-checked before DDL.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseMigrationConfig, loadMigrationTestConfig, parseMigrationTestConfig } = require('../config/migrationDatabase');
const { main } = require('../db/migrate');

const testValues = {
  DB_MIGRATION_TEST_HOST: '127.0.0.1',
  DB_MIGRATION_TEST_PORT: '3306',
  DB_MIGRATION_TEST_NAME: 'project_management_migration_test',
  DB_MIGRATION_TEST_USER: 'mecha_migration_test',
  DB_MIGRATION_TEST_PASSWORD: 'offline-placeholder',
};
const config = {
  host: testValues.DB_MIGRATION_TEST_HOST,
  port: 3306,
  database: testValues.DB_MIGRATION_TEST_NAME,
  user: testValues.DB_MIGRATION_TEST_USER,
  password: testValues.DB_MIGRATION_TEST_PASSWORD,
};
const schema = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');

function fakeConnection({ identity, identityError } = {}) {
  const statements = [];
  return {
    statements,
    connection: {
      async query(sql) {
        if (sql.includes('CURRENT_USER()')) {
          if (identityError) throw identityError;
          return [[identity]];
        }
        statements.push(sql);
        return [[]];
      },
      async end() {},
    },
  };
}

const goodIdentity = {
  authenticated_account: 'mecha_migration_test@127.0.0.1',
  selected_database: 'project_management_migration_test',
};

test('migration-test configuration requires only complete DB_MIGRATION_TEST variables', () => {
  assert.throws(() => parseMigrationTestConfig({}), { code: 'MIGRATION_CONFIG_INVALID' });
  assert.deepEqual(parseMigrationTestConfig(testValues), config);
  assert.throws(() => loadMigrationTestConfig({ processEnv: {}, configPath: '/missing/test-config' }), { code: 'MIGRATION_CONFIG_INVALID' });
});

test('migration-test config rejects non-loopback or non-dedicated targets', () => {
  for (const change of [
    { DB_MIGRATION_TEST_HOST: 'localhost' },
    { DB_MIGRATION_TEST_HOST: '192.0.2.1' },
    { DB_MIGRATION_TEST_NAME: 'project_management_dev' },
    { DB_MIGRATION_TEST_USER: 'mecha_dev_migrator' },
  ]) assert.throws(() => parseMigrationTestConfig({ ...testValues, ...change }), { code: 'MIGRATION_CONFIG_INVALID' });
});

test('migration-test loader does not fall back to ordinary migration variables', () => {
  assert.throws(() => loadMigrationTestConfig({
    processEnv: {
      DB_MIGRATION_HOST: '127.0.0.1', DB_MIGRATION_PORT: '3306', DB_MIGRATION_NAME: 'project_management_dev',
      DB_MIGRATION_USER: 'mecha_dev_migrator', DB_MIGRATION_PASSWORD: 'ignored',
    },
    configPath: '/missing/test-config',
  }), { code: 'MIGRATION_CONFIG_INVALID' });
});

test('identity mismatch aborts on the migration connection before DDL', async () => {
  const invalidIdentities = [
    { authenticated_account: 'mecha_migration_test@localhost', selected_database: 'project_management_migration_test' },
    { authenticated_account: 'mecha_migration_test@%', selected_database: 'project_management_migration_test' },
    { authenticated_account: 'mecha_migration_test@192.168.1.10', selected_database: 'project_management_migration_test' },
    { authenticated_account: 'mecha_migration_test@another-host', selected_database: 'project_management_migration_test' },
    { authenticated_account: 'other_account@127.0.0.1', selected_database: 'project_management_migration_test' },
    { authenticated_account: 'mecha_migration_test@127.0.0.1', selected_database: 'project_management_dev' },
  ];
  for (const identity of invalidIdentities) {
    const fake = fakeConnection({ identity });
    const result = await main({ fileName: 'schema.sql', config, targetKind: 'migrationTest',
      readMigrationFile: () => schema, createConnection: async () => fake.connection, logger: { info() {}, error() {} } });
    assert.deepEqual(result, { ok: false, state: 'identity_mismatch' });
    assert.equal(fake.statements.length, 0);
  }
});

test('identity query failure aborts before DDL', async () => {
  const fake = fakeConnection({ identityError: new Error('unavailable') });
  const result = await main({ fileName: 'schema.sql', config, targetKind: 'migrationTest',
    readMigrationFile: () => schema, createConnection: async () => fake.connection, logger: { info() {}, error() {} } });
  assert.equal(result.ok, false);
  assert.equal(fake.statements.length, 0);
});

test('matching identity permits migration statements on that same connection', async () => {
  const fake = fakeConnection({ identity: goodIdentity });
  const result = await main({ fileName: 'schema.sql', config, targetKind: 'migrationTest',
    readMigrationFile: () => 'CREATE TABLE safe_test (id INT);', createConnection: async () => fake.connection,
    logger: { info() {}, error() {} } });
  assert.deepEqual(result, { ok: true, state: 'applied' });
  assert.deepEqual(fake.statements, ['CREATE TABLE safe_test (id INT)']);
});

test('ordinary migration guard still accepts only its unchanged development target', () => {
  assert.throws(() => parseMigrationConfig({
    DB_MIGRATION_HOST: '127.0.0.1', DB_MIGRATION_PORT: '3306',
    DB_MIGRATION_NAME: 'project_management_migration_test', DB_MIGRATION_USER: 'mecha_dev_migrator',
    DB_MIGRATION_PASSWORD: 'placeholder',
  }), { code: 'MIGRATION_CONFIG_INVALID' });
});
