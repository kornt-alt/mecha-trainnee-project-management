// Verifies runtime DB identity diagnostics with mocked pool connections only.
'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const { IDENTITY_QUERY, RUNTIME_IDENTITY_QUERY, validateRuntimeConnectionIdentity, validateRuntimeDatabaseIdentity } = require('../services/runtimeDatabaseIdentity');
const config = { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_dev_app' };
const good = { currentUser: 'mecha_dev_app@127.0.0.1', connectedUser: 'mecha_dev_app@127.0.0.1', databaseName: 'project_management_dev', hostname: 'kie', bindAddress: '127.0.0.1', port: 3306 };
function pool(row = good, error = null) { let released = false; return { get released() { return released; }, async getConnection() { if (error) throw error; return { query: async (sql) => { assert.equal(sql, IDENTITY_QUERY); return [[row]]; }, release() { released = true; } }; } }; }
test('returns only sanitized passing booleans and releases the runtime connection', async () => { const result = await validateRuntimeDatabaseIdentity({ pool: pool(), config }); assert.deepEqual(result, { connectionAvailable: true, databaseMatches: true, principalMatches: true, serverHostMatches: true, bindAddressMatches: true, portMatches: true, configuredTcpMatches: true, connectedUserMatches: true, overallPass: true }); });
test('fails closed for every identity mismatch and localhost USER variant is accepted', async () => { for (const field of ['databaseName', 'currentUser', 'hostname', 'bindAddress', 'port']) { const row = { ...good, [field]: 'wrong' }; await assert.doesNotReject(validateRuntimeDatabaseIdentity({ pool: pool(row), config }).then((result) => assert.equal(result.overallPass, false))); } const result = await validateRuntimeDatabaseIdentity({ pool: pool({ ...good, connectedUser: 'mecha_dev_app@localhost' }), config }); assert.equal(result.overallPass, true); });
test('rejects unsafe configuration, connection failure, query failure, and releases after query failure', async () => { await assert.rejects(validateRuntimeDatabaseIdentity({ pool: pool(), config: { ...config, host: 'localhost' } }), { code: 'IDENTITY_CONFIGURATION_MISMATCH' }); await assert.rejects(validateRuntimeDatabaseIdentity({ pool: pool(good, new Error('password secret')), config }), { code: 'IDENTITY_DIAGNOSTIC_FAILED' }); const connection = { query: async () => { throw new Error('raw SQL secret'); }, release: () => { connection.released = true; } }; await assert.rejects(validateRuntimeDatabaseIdentity({ pool: { getConnection: async () => connection }, config }), { code: 'IDENTITY_DIAGNOSTIC_FAILED' }); assert.equal(connection.released, true); });
test('does not auto-run or expose raw identity', () => { assert.equal(JSON.stringify({ IDENTITY_QUERY }).includes(good.currentUser), false); });


test('validates USER username and host independently using the final delimiter', async () => {
  const cases = [
    ['mecha_dev_app@127.0.0.1', true],
    ['mecha_dev_app@localhost', true],
    ['unexpected@127.0.0.1', false],
    ['mecha_dev_app@remote', false],
    ['', false],
    [null, false],
    [undefined, false],
    [42, false],
    ['mecha_dev_app', false],
    ['@127.0.0.1', false],
    ['mecha_dev_app@', false],
    ['mecha_dev_app@extra@127.0.0.1', false],
  ];
  for (const [connectedUser, expected] of cases) {
    const result = await validateRuntimeDatabaseIdentity({ pool: pool({ ...good, connectedUser }), config });
    assert.equal(result.connectedUserMatches, expected);
    assert.equal(result.overallPass, expected);
  }
});

test('CURRENT_USER mismatch still fails independently of USER host validation', async () => {
  const result = await validateRuntimeDatabaseIdentity({ pool: pool({ ...good, currentUser: 'different@127.0.0.1' }), config });
  assert.equal(result.connectedUserMatches, true);
  assert.equal(result.principalMatches, false);
  assert.equal(result.overallPass, false);
});


test('same-connection identity accepts exact production account and selected database', async () => {
  let queries = 0;
  const connection = { query: async (sql) => { queries += 1; assert.equal(sql, RUNTIME_IDENTITY_QUERY); return [[{ currentUser: 'mecha_runtime_app@%', databaseName: 'mecha_production' }]]; } };
  assert.equal(await validateRuntimeConnectionIdentity(connection, { user: 'mecha_runtime_app', database: 'mecha_production' }), true);
  assert.equal(queries, 1);
});

test('same-connection identity rejects mismatched account, database, malformed rows, and query errors safely', async () => {
  const cases = [
    { currentUser: 'other_runtime@%', databaseName: 'mecha_production' },
    { currentUser: 'mecha_runtime_app@%', databaseName: 'other_database' },
    { currentUser: 'malformed', databaseName: 'mecha_production' },
    null,
  ];
  for (const row of cases) {
    await assert.rejects(validateRuntimeConnectionIdentity({ query: async () => [[row].filter(Boolean)] }, { user: 'mecha_runtime_app', database: 'mecha_production' }), { code: 'DB_IDENTITY_CHECK_FAILED' });
  }
  await assert.rejects(validateRuntimeConnectionIdentity({ query: async () => { throw new Error('password token secret'); } }, { user: 'mecha_runtime_app', database: 'mecha_production' }), (error) => error.code === 'DB_IDENTITY_CHECK_FAILED' && !error.message.includes('secret'));
});

test('same-connection development identity checks configured account and database', async () => {
  assert.equal(await validateRuntimeConnectionIdentity({ query: async () => [[{ currentUser: 'mecha_dev_app@127.0.0.1', databaseName: 'project_management_dev' }]] }, { user: 'mecha_dev_app', database: 'project_management_dev' }), true);
  await assert.rejects(validateRuntimeConnectionIdentity({ query: async () => [[{ currentUser: 'mecha_dev_migrator@localhost', databaseName: 'project_management_dev' }]] }, { user: 'mecha_dev_app', database: 'project_management_dev' }), { code: 'DB_IDENTITY_CHECK_FAILED' });
});
