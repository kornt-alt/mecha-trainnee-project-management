'use strict';

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { parseProductionMigrationConfig } = require('../config/productionMigration');
const { runProductionMigration, main, parseCliArguments, MIGRATIONS } = require('../db/productionMigrate');
const { splitSqlStatements } = require('../db/migrate');
const { inspectMigration } = require('../db/migrate');
const packageJson = require('../package.json');

const validEnv = () => ({
  DB_PRODUCTION_MIGRATION_HOST: 'db.example.com',
  DB_PRODUCTION_MIGRATION_PORT: '3306',
  DB_PRODUCTION_MIGRATION_NAME: 'mecha_prod',
  DB_PRODUCTION_MIGRATION_USER: 'mecha_schema_migrator',
  DB_PRODUCTION_MIGRATION_PASSWORD: 'not-a-real-secret',
  DB_PRODUCTION_MIGRATION_EXPECTED_ACCOUNT: 'mecha_schema_migrator@db.example.com',
  DB_PRODUCTION_MIGRATION_TLS_CA: '/etc/mecha/db-ca.pem',
  DB_PRODUCTION_MIGRATION_TLS_VERIFY: 'true',
});

test('production migration config requires explicit isolated settings and validated TLS', () => {
  const config = parseProductionMigrationConfig(validEnv(), {
    loadCa: () => 'ca fixture',
    validateCa: () => true,
  });
  assert.equal(config.database, 'mecha_prod');
  assert.equal(config.user, 'mecha_schema_migrator');
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.ssl.verifyIdentity, true);
  assert.throws(() => parseProductionMigrationConfig({}, { loadCa: () => 'ca', validateCa: () => true }), { code: 'PRODUCTION_MIGRATION_CONFIG_INVALID' });
  const mixed = { ...validEnv(), DB_PRODUCTION_MIGRATION_USER: undefined, DB_MIGRATION_USER: 'mecha_dev_migrator' };
  assert.throws(() => parseProductionMigrationConfig(mixed, { loadCa: () => 'ca', validateCa: () => true }), { code: 'PRODUCTION_MIGRATION_CONFIG_INVALID' });
});

test('production migration config rejects invalid target, account review, and TLS verification', () => {
  for (const patch of [
    { DB_PRODUCTION_MIGRATION_HOST: '127.0.0.1' },
    { DB_PRODUCTION_MIGRATION_PORT: '0' },
    { DB_PRODUCTION_MIGRATION_TLS_VERIFY: 'false' },
    { DB_PRODUCTION_MIGRATION_TLS_CA: 'relative.pem' },
    { DB_PRODUCTION_MIGRATION_EXPECTED_ACCOUNT: 'other@db.example.com' },
    { DB_PRODUCTION_MIGRATION_NAME: 'project_management_dev' },
  ]) {
    assert.throws(() => parseProductionMigrationConfig({ ...validEnv(), ...patch }, { loadCa: () => 'ca', validateCa: () => true }), { code: 'PRODUCTION_MIGRATION_CONFIG_INVALID' });
  }
});

test('preflights identity and every migration contract before any DDL', async () => {
  const events = [];
  const conn = {
    query: async (sql) => {
      events.push(sql);
      return [[{ authenticated_account: 'mecha_schema_migrator@db.example.com', selected_database: 'mecha_prod' }]];
    },
    execute: async () => [[]],
    end: async () => events.push('closed'),
  };
  const contracts = ['telegram_central_bot.sql', 'telegram_central_routing.sql', 'telegram_central_delivery_attempts.sql', 'telegram_central_delivery_outcomes.sql', 'telegram_central_reconciliation.sql'];
  const result = await runProductionMigration({
    config: { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } },
    productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: false,
    createConnection: async () => conn,
    migrationFiles: contracts.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') })),
    inspectMigration: async (_connection, name) => { events.push(`inspect:${name}`); return 'unapplied'; },
  });
  assert.equal(result.state, 'preflight_complete');
  assert.equal(events.some((item) => typeof item === 'string' && item.startsWith('CREATE TABLE')), false);
  assert.equal(events.at(-1), 'closed');
});

test('identity mismatch prevents all schema inspection and DDL', async () => {
  const events = [];
  const conn = {
    query: async () => [[{ authenticated_account: 'wrong@host', selected_database: 'mecha_prod' }]],
    execute: async () => { events.push('inspect'); return [[]]; },
    end: async () => events.push('closed'),
  };
  const result = await runProductionMigration({
    config: { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } },
    productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: true,
    createConnection: async () => conn,
    migrationFiles: ['telegram_central_bot.sql', 'telegram_central_routing.sql', 'telegram_central_delivery_attempts.sql', 'telegram_central_delivery_outcomes.sql', 'telegram_central_reconciliation.sql'].map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') })),
    inspectMigration: async () => { events.push('inspect'); return 'unapplied'; },
  });
  assert.equal(result.state, 'identity_mismatch');
  assert.deepEqual(events, ['closed']);
});

test('missing explicit execution acknowledgements permits preflight only', async () => {
  let ddl = false;
  let closed = false;
  const result = await runProductionMigration({
    config: { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } },
    productionConfirmed: true,
    createConnection: async () => ({
      query: async () => [[{ authenticated_account: 'mecha_schema_migrator@db.example.com', selected_database: 'mecha_prod' }]],
      execute: async () => [[]],
      end: async () => { closed = true; },
    }),
    migrationFiles: ['telegram_central_bot.sql', 'telegram_central_routing.sql', 'telegram_central_delivery_attempts.sql', 'telegram_central_delivery_outcomes.sql', 'telegram_central_reconciliation.sql'].map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') })),
    inspectMigration: async () => 'applied',
  });
  assert.equal(result.state, 'preflight_complete');
  assert.equal(ddl, false);
  assert.equal(closed, true);
});


test('CLI requires all per-run attestations and rejects duplicates, unknowns, and malformed values', async () => {
  const valid = ['--production', '--backup-acknowledged', '--account-design-reviewed', '--confirm-migrate', '--backup-reference=backup-123', '--operator=operator-abc'];
  assert.deepEqual(parseCliArguments(valid), { backupReference: 'backup-123', operatorId: 'operator-abc' });
  for (const removed of valid) assert.throws(() => parseCliArguments(valid.filter((value) => value !== removed)));
  for (const args of [
    [...valid, '--production'], [...valid, '--unknown'], [...valid, '--backup-reference='],
    [...valid, '--backup-reference=backup-456'], [...valid, '--operator=bad value'],
  ]) assert.throws(() => parseCliArguments(args));
  let called = false;
  await assert.rejects(() => main(['--production', '--production'], { createConnection: async () => { called = true; } }));
  assert.equal(called, false);
});

test('every non-prefix applied state is rejected before DDL', async () => {
  const goodConfig = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  for (let appliedAt = 1; appliedAt < MIGRATIONS.length; appliedAt += 1) {
    const events = [];
    const result = await runProductionMigration({
      config: goodConfig, productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: true,
      backupReference: 'backup-123', operatorId: 'operator-abc',
      createConnection: async () => ({
        query: async (sql) => sql.startsWith('SELECT CURRENT_USER') ? [[{ authenticated_account: goodConfig.expectedAccount, selected_database: goodConfig.database }]] : (events.push('DDL'), [[]]),
        end: async () => {},
      }), migrationFiles: files,
      inspectMigration: async (_conn, name) => MIGRATIONS.indexOf(name) === appliedAt ? 'applied' : 'unapplied',
    });
    assert.equal(result.state, 'dependency_state_invalid');
    assert.deepEqual(events, []);
  }
});

test('partial, unknown, and conflicting contract states block the complete preflight', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  for (const badState of ['partial', 'unknown', 'ambiguous', 'conflict']) {
    const queries = [];
    const result = await runProductionMigration({
      config, createConnection: async () => ({ query: async (sql) => sql.startsWith('SELECT CURRENT_USER') ? [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]] : (queries.push(sql), [[]]), end: async () => {} }),
      migrationFiles: files, inspectMigration: async (_conn, name) => name === MIGRATIONS[2] ? badState : 'unapplied',
    });
    assert.equal(result.state, 'schema_state_invalid');
    assert.deepEqual(queries, []);
  }
});

test('runner catches inspector exceptions and performs no DDL', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  const ddl = [];
  const result = await runProductionMigration({
    config, productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: true,
    backupReference: 'backup-123', operatorId: 'operator-abc',
    createConnection: async () => ({ query: async (sql) => sql.startsWith('SELECT CURRENT_USER') ? [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]] : (ddl.push(sql), [[]]), end: async () => {} }),
    migrationFiles: files, inspectMigration: async () => { throw new Error('sensitive driver text'); },
  });
  assert.equal(result.state, 'schema_inspection_failed');
  assert.deepEqual(ddl, []);
});

test('inspectMigration classifies database and evaluator exceptions as ambiguous', async () => {
  const spec = { 'test.sql': { schema: [['central_telegram_deliveries', 'ambiguous_status']] } };
  assert.equal(await inspectMigration({ execute: async () => { throw new Error('private'); } }, 'test.sql', spec), 'ambiguous');
  const row = new Proxy({}, { get() { throw new Error('private'); } });
  assert.equal(await inspectMigration({ execute: async () => [[row]] }, 'test.sql', spec), 'ambiguous');
});

test('all applied and all unapplied are valid complete preflight states', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  for (const state of ['applied', 'unapplied']) {
    const result = await runProductionMigration({ config, createConnection: async () => ({ query: async () => [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]], end: async () => {} }), migrationFiles: files, inspectMigration: async () => state });
    assert.equal(result.state, 'preflight_complete');
  }
});


test('execution applies only unapplied migrations in order after full preflight', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  const sequence = [];
  const calls = new Map();
  const result = await runProductionMigration({
    config, productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: true,
    backupReference: 'backup-123', operatorId: 'operator-abc',
    createConnection: async () => ({
      query: async (sql) => { if (sql.startsWith('SELECT CURRENT_USER')) return [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]]; sequence.push(sql); return [[]]; },
      end: async () => {},
    }), migrationFiles: files,
    inspectMigration: async (_conn, name) => {
      const count = calls.get(name) || 0; calls.set(name, count + 1);
      sequence.push(`inspect:${name}`);
      return count === 0 ? 'unapplied' : 'applied';
    },
  });
  assert.equal(result.state, 'applied');
  const inspectedAll = sequence.slice(0, MIGRATIONS.length).map((item) => item.replace('inspect:', ''));
  assert.deepEqual(inspectedAll, MIGRATIONS);
  const ddlStarts = sequence.filter((item) => typeof item === 'string' && !item.startsWith('inspect:'));
  assert.equal(ddlStarts.length > MIGRATIONS.length, true);
  const firstStatementIndexes = files.map((file) => ddlStarts.indexOf(splitSqlStatements(file.sql)[0]));
  assert.equal(firstStatementIndexes.every((index) => index >= 0), true);
  assert.deepEqual(firstStatementIndexes, firstStatementIndexes.slice().sort((left, right) => left - right));
  assert.deepEqual(MIGRATIONS.map((name) => calls.get(name)), MIGRATIONS.map(() => 2));
});

test('migration failure stops later migration files without rollback', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  let ddlCount = 0;
  let inspectCalls = 0;
  const result = await runProductionMigration({
    config, productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: true,
    backupReference: 'backup-123', operatorId: 'operator-abc',
    createConnection: async () => ({ query: async (sql) => { if (sql.startsWith('SELECT CURRENT_USER')) return [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]]; ddlCount += 1; if (ddlCount === 1) throw new Error('ambiguous'); return [[]]; }, end: async () => {} }),
    migrationFiles: files, inspectMigration: async () => { inspectCalls += 1; return 'unapplied'; }, logger: { error() {} },
  });
  assert.equal(result.state, 'manual_inspection_required');
  assert.equal(ddlCount, 1);
  assert.equal(inspectCalls, MIGRATIONS.length);
});

test('each missing execution acknowledgement leaves preflight non-executing', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'secret', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'ca fixture', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  for (const missing of ['productionConfirmed', 'backupAcknowledged', 'accountDesignReviewed', 'migrationConfirmed']) {
    const options = { productionConfirmed: true, backupAcknowledged: true, accountDesignReviewed: true, migrationConfirmed: true, backupReference: 'backup-123', operatorId: 'operator-abc' };
    options[missing] = false;
    let ddl = 0;
    const result = await runProductionMigration({ ...options, config,
      createConnection: async () => ({ query: async (sql) => { if (sql.startsWith('SELECT CURRENT_USER')) return [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]]; ddl += 1; return [[]]; }, end: async () => {} }),
      migrationFiles: files, inspectMigration: async () => 'unapplied',
    });
    assert.equal(result.state, 'preflight_complete');
    assert.equal(ddl, 0);
  }
});

test('ordinary production npm script contains no approval arguments', () => {
  assert.equal(packageJson.scripts['db:migrate-production'], 'node db/productionMigrate.js');
});

test('each statement failure in every migration stops at that exact statement', async (t) => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'test-only', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'test-only-ca', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  const statementLists = files.map((file) => splitSqlStatements(file.sql));

  for (let migrationIndex = 0; migrationIndex < files.length; migrationIndex += 1) {
    for (let statementIndex = 0; statementIndex < statementLists[migrationIndex].length; statementIndex += 1) {
      await t.test(`${files[migrationIndex].name} statement ${statementIndex + 1}`, async () => {
        const executed = [];
        const inspectionCalls = new Map();
        let failureInjected = false;
        const result = await runProductionMigration({
          config,
          productionConfirmed: true,
          backupAcknowledged: true,
          accountDesignReviewed: true,
          migrationConfirmed: true,
          backupReference: 'backup-fixture-001',
          operatorId: 'operator-fixture-001',
          logger: { error() {} },
          createConnection: async () => ({
            query: async (sql) => {
              if (sql.startsWith('SELECT CURRENT_USER()')) {
                return [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]];
              }
              executed.push(sql);
              const currentMigration = files.findIndex((file) => statementLists[files.indexOf(file)].includes(sql));
              const currentStatement = statementLists[currentMigration].indexOf(sql);
              if (currentMigration === migrationIndex && currentStatement === statementIndex) {
                failureInjected = true;
                const error = new Error('simulated ambiguous DDL result');
                error.code = 'SIMULATED_FAILURE';
                throw error;
              }
              return [[]];
            },
            end: async () => {},
          }),
          migrationFiles: files,
          inspectMigration: async (_connection, name) => {
            const count = inspectionCalls.get(name) || 0;
            inspectionCalls.set(name, count + 1);
            if (count === 0) return 'unapplied';
            return 'applied';
          },
        });

        const expectedExecuted = statementLists.slice(0, migrationIndex).flat().concat(statementLists[migrationIndex].slice(0, statementIndex + 1));
        assert.equal(failureInjected, true);
        assert.equal(result.ok, false);
        assert.equal(result.state, 'manual_inspection_required');
        assert.deepEqual(executed, expectedExecuted);
        assert.equal(inspectionCalls.size, MIGRATIONS.length);
        assert.deepEqual(MIGRATIONS.map((name) => inspectionCalls.get(name)), MIGRATIONS.map((_name, index) => index < migrationIndex ? 2 : 1));
      });
    }
  }
});

test('post-apply inspection failure stops before the next migration', async () => {
  const config = { host: 'db.example.com', port: 3306, database: 'mecha_prod', user: 'mecha_schema_migrator', password: 'test-only', expectedAccount: 'mecha_schema_migrator@db.example.com', ssl: { ca: 'test-only-ca', rejectUnauthorized: true, verifyIdentity: true, servername: 'db.example.com' } };
  const files = MIGRATIONS.map((name) => ({ name, sql: fs.readFileSync(path.join(__dirname, '../db', name), 'utf8') }));
  const executed = [];
  const inspections = new Map();
  const result = await runProductionMigration({
    config,
    productionConfirmed: true,
    backupAcknowledged: true,
    accountDesignReviewed: true,
    migrationConfirmed: true,
    backupReference: 'backup-fixture-001',
    operatorId: 'operator-fixture-001',
    createConnection: async () => ({
      query: async (sql) => {
        if (sql.startsWith('SELECT CURRENT_USER()')) return [[{ authenticated_account: config.expectedAccount, selected_database: config.database }]];
        executed.push(sql);
        return [[]];
      },
      end: async () => {},
    }),
    migrationFiles: files,
    inspectMigration: async (_connection, name) => {
      const count = inspections.get(name) || 0;
      inspections.set(name, count + 1);
      if (count === 0) return 'unapplied';
      if (name === MIGRATIONS[0]) throw new Error('simulated inspection failure');
      return 'applied';
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.state, 'post_apply_inspection_failed');
  assert.deepEqual(executed, splitSqlStatements(files[0].sql));
  assert.equal(inspections.get(MIGRATIONS[1]), 1);
  assert.equal(inspections.get(MIGRATIONS[0]), 2);
});
