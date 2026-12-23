// Verifies the local-only test outbox inserts exactly one selected delivery.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLocalCentralTestDelivery } = require('../scripts/localCentralTestDelivery');
const { encryptCentralTelegramToken } = require('../utils/telegramTokenCrypto');

const requestId = '31f00f22-72c7-42fc-bebb-e51d378a419e';
const localEnv = { DB_RUNTIME_MODE: 'development', DB_HOST: '127.0.0.1', DB_PORT: 3306, DB_NAME: 'project_management_dev', DB_USER: 'mecha_dev_app', TELEGRAM_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64') };
const encryptedFixture = encryptCentralTelegramToken('offline-placeholder-token', localEnv.TELEGRAM_TOKEN_ENCRYPTION_KEY);
function harness({ existing = [], selected = [{ id: 7, display_name: 'private destination', chat_id: 'private-chat', message_thread_id: 19, destination_version: 3, bot_version: 4, token_ciphertext: encryptedFixture.ciphertext, token_iv: encryptedFixture.iv, token_tag: encryptedFixture.tag }], identityPass = true, decryptToken, lockAcquired = 1, insertError } = {}) {
  const log = []; let inserted = 0; let released = false; let committed = false;
  const runQuery = async (sql, params = []) => {
      log.push({ sql, params });
      if (sql.includes('GET_LOCK')) return [[{ acquired: lockAcquired }]];
      if (sql.includes('RELEASE_LOCK')) return [[{ released: 1 }]];
      if (sql.includes('SELECT id FROM central_telegram_deliveries')) return [existing.map((id) => ({ id }))];
      if (sql.includes('FROM central_telegram_destinations d')) return [selected];
      if (sql.includes('INSERT INTO central_telegram_deliveries')) { if (insertError) throw insertError; inserted += 1; return [{ affectedRows: 1, insertId: 900 }]; }
      throw new Error('unexpected query');
    };
  const connection = { query: runQuery, execute: runQuery, beginTransaction: async () => { log.push({ action: 'begin' }); },
    commit: async () => { committed = true; log.push({ action: 'commit' }); },
    rollback: async () => { log.push({ action: 'rollback' }); },
    release: () => { released = true; },
  };
  const pool = { getConnection: async () => connection };
  const service = createLocalCentralTestDelivery({ pool, env: localEnv, validateIdentity: async () => ({ overallPass: identityPass }), ...(decryptToken ? { decryptToken } : {}) });
  return { service, log, get inserted() { return inserted; }, get released() { return released; }, get committed() { return committed; }, get connectionReleased() { return released; } };
}

test('creates one fixed test delivery for only the selected destination', async () => {
  const setup = harness();
  const result = await setup.service.create({ destinationId: 7, requestId });
  assert.equal(result.created, true);
  assert.equal(setup.inserted, 1);
  assert.equal(setup.committed, true);
  assert.equal(setup.released, true);
  assert.equal(setup.log.some((entry) => entry.sql?.includes('RELEASE_LOCK')), true);
  const insert = setup.log.find((entry) => entry.sql?.includes('INSERT INTO central_telegram_deliveries'));
  assert.deepEqual(insert.params.slice(0, 3), [`LOCAL_CENTRAL_TEST_${requestId}`, 'LOCAL_TEST_DELIVERY', 7]);
  const payload = JSON.parse(insert.params.at(-1));
  assert.equal(payload.reason.includes('LOCAL TEST'), true);
  const { formatCentralMessage } = require('../services/centralTelegramDeliveryWorker');
  const rendered = formatCentralMessage({ event_type: insert.params[1], payload: insert.params.at(-1) });
  assert.equal(rendered.includes('LOCAL TEST DELIVERY'), true);
  assert.equal(setup.log.some((entry) => entry.params?.includes(8)), false);
});

test('rejects duplicate request keys without inserting another delivery', async () => {
  const setup = harness({ existing: [899] });
  await assert.rejects(setup.service.create({ destinationId: 7, requestId }), { code: 'DUPLICATE_TEST_REQUEST' });
  assert.equal(setup.inserted, 0);
  assert.equal(setup.committed, false);
});

test('rejects production targets before opening a database connection', async () => {
  let connections = 0;
  const service = createLocalCentralTestDelivery({ pool: { getConnection: async () => { connections += 1; } }, env: { ...localEnv, DB_NAME: 'production' }, validateIdentity: async () => ({ overallPass: true }) });
  await assert.rejects(service.create({ destinationId: 7, requestId }), { code: 'DATABASE_TARGET_REJECTED' });
  assert.equal(connections, 0);
});

test('rejects failed identity before any delivery query', async () => {
  const setup = harness({ identityPass: false });
  await assert.rejects(setup.service.create({ destinationId: 7, requestId }), { code: 'IDENTITY_REJECTED' });
  assert.equal(setup.inserted, 0);
  assert.equal(setup.connectionReleased, true);
});

test('validates destination and request id before connecting', async () => {
  let connections = 0;
  const service = createLocalCentralTestDelivery({ pool: { getConnection: async () => { connections += 1; } }, env: localEnv, validateIdentity: async () => ({ overallPass: true }) });
  await assert.rejects(service.create({ destinationId: 0, requestId: 'bad' }), { code: 'TEST_REQUEST_INVALID' });
  assert.equal(connections, 0);
});

test('rejects disabled or unavailable destinations without inserting', async () => {
  const setup = harness({ selected: [] });
  await assert.rejects(setup.service.create({ destinationId: 7, requestId }), { code: 'DESTINATION_UNAVAILABLE' });
  assert.equal(setup.inserted, 0);
  assert.equal(setup.committed, false);
});

test('rejects an invalid encryption key before acquiring a connection', async () => {
  let connections = 0;
  const service = createLocalCentralTestDelivery({ pool: { getConnection: async () => { connections += 1; } }, env: { ...localEnv, TELEGRAM_TOKEN_ENCRYPTION_KEY: 'invalid' }, validateIdentity: async () => ({ overallPass: true }) });
  await assert.rejects(service.create({ destinationId: 7, requestId }), { code: 'LOCAL_ENCRYPTION_KEY_INVALID' });
  assert.equal(connections, 0);
});

test('CLI maps rejected production configuration to fixed sanitized output', async () => {
  const { main } = require('../scripts/localCentralTestDelivery');
  const output = [];
  const code = await main(['--destination-id', '7', '--request-id', requestId], {
    env: { ...localEnv, DB_NAME: 'not-local' },
    pool: { getConnection: async () => { throw new Error('must not connect'); } },
    write: (line) => output.push(line),
  });
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(output[0]), { status: 'NOT_CREATED', error: 'DATABASE_TARGET_REJECTED' });
});

test('rejects undecryptable bot credentials without inserting a delivery', async () => {
  const setup = harness({ decryptToken: () => { throw new Error('secret token detail'); } });
  await assert.rejects(setup.service.create({ destinationId: 7, requestId }), { code: 'BOT_CONFIGURATION_INVALID' });
  assert.equal(setup.inserted, 0);
  assert.equal(setup.committed, false);
});

test('does not insert when the idempotency lock is already held and releases the connection', async () => {
  const setup = harness({ lockAcquired: 0 });
  await assert.rejects(setup.service.create({ destinationId: 7, requestId }), { code: 'TEST_REQUEST_IN_PROGRESS' });
  assert.equal(setup.inserted, 0);
  assert.equal(setup.connectionReleased, true);
});

test('maps a unique-key collision to duplicate and rolls back/releases', async () => {
  const setup = harness({ insertError: Object.assign(new Error('duplicate sensitive details'), { code: 'ER_DUP_ENTRY' }) });
  await assert.rejects(setup.service.create({ destinationId: 7, requestId }), { code: 'DUPLICATE_TEST_REQUEST' });
  assert.equal(setup.inserted, 0);
  assert.equal(setup.committed, false);
  assert.equal(setup.connectionReleased, true);
  assert.equal(setup.log.some((entry) => entry.action === 'rollback'), true);
  assert.equal(setup.log.some((entry) => entry.sql?.includes('RELEASE_LOCK')), true);
});

test('uses the real runtime identity validator on the same connection before inserting', async () => {
  const { EXPECTED } = require('../services/runtimeDatabaseIdentity');
  const rows = [{ databaseName: EXPECTED.databaseName, hostname: EXPECTED.hostname, bindAddress: EXPECTED.bindAddress, port: EXPECTED.port, currentUser: EXPECTED.currentUser, connectedUser: 'mecha_dev_app@localhost' }];
  let inserted = 0;
  let released = false;
  let identityQueries = 0;
  const connection = {
    query: async (sql) => {
      if (sql.startsWith('SELECT CURRENT_USER()')) { identityQueries += 1; return [rows]; }
      if (sql.includes('GET_LOCK')) return [[{ acquired: 1 }]];
      if (sql.includes('RELEASE_LOCK')) return [[{ released: 1 }]];
      throw new Error('unexpected query');
    },
    execute: async (sql) => {
      if (sql.includes('SELECT id FROM central_telegram_deliveries')) return [[]];
      if (sql.includes('FROM central_telegram_destinations d')) return [[{ id: 7, display_name: 'private destination', chat_id: 'private-chat', message_thread_id: 19, destination_version: 3, bot_version: 4, token_ciphertext: encryptedFixture.ciphertext, token_iv: encryptedFixture.iv, token_tag: encryptedFixture.tag }]];
      if (sql.includes('INSERT INTO central_telegram_deliveries')) { inserted += 1; return [{ affectedRows: 1 }]; }
      throw new Error('unexpected query');
    },
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => { released = true; },
  };
  const service = createLocalCentralTestDelivery({ pool: { getConnection: async () => connection }, env: localEnv });
  const result = await service.create({ destinationId: 7, requestId });
  assert.equal(result.created, true);
  assert.equal(identityQueries, 1);
  assert.equal(inserted, 1);
  assert.equal(released, true);
});
test('accepts the runtime database wrapper and validates through its underlying pool without IPC', async () => {
  const { EXPECTED } = require('../services/runtimeDatabaseIdentity');
  const identityRow = { databaseName: EXPECTED.databaseName, hostname: EXPECTED.hostname, bindAddress: EXPECTED.bindAddress, port: EXPECTED.port, currentUser: EXPECTED.currentUser, connectedUser: 'mecha_dev_app@localhost' };
  const connection = {
    query: async (sql) => sql.startsWith('SELECT CURRENT_USER()') ? [[identityRow]] : [[{ acquired: 1 }]],
    execute: async (sql) => {
      if (sql.includes('SELECT id FROM central_telegram_deliveries')) return [[]];
      if (sql.includes('FROM central_telegram_destinations d')) return [[{ id: 7, display_name: 'private destination', chat_id: 'private-chat', message_thread_id: 19, destination_version: 3, bot_version: 4, token_ciphertext: encryptedFixture.ciphertext, token_iv: encryptedFixture.iv, token_tag: encryptedFixture.tag }]];
      if (sql.includes('INSERT INTO central_telegram_deliveries')) return [{ affectedRows: 1 }];
      throw new Error('unexpected query');
    },
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
  };
  const underlyingPool = { getConnection: async () => connection };
  const runtimeWrapper = { pool: underlyingPool, query() {}, execute() {}, withTx() {} };
  const service = createLocalCentralTestDelivery({ pool: runtimeWrapper, env: localEnv });
  const result = await service.create({ destinationId: 7, requestId });
  assert.equal(result.created, true);
});


test('local test-delivery CLI rejects non-development mode before pool loader or connection use', async () => {
  const { main } = require('../scripts/localCentralTestDelivery');
  let poolLoads = 0;
  let connections = 0;
  const output = [];
  const code = await main(['--destination-id', '7', '--request-id', requestId], {
    env: { ...localEnv, DB_RUNTIME_MODE: 'production' },
    loadPool: () => { poolLoads += 1; return { getConnection: async () => { connections += 1; } }; },
    write: (line) => output.push(line),
  });
  assert.equal(code, 1);
  assert.equal(poolLoads, 0);
  assert.equal(connections, 0);
  assert.deepEqual(JSON.parse(output[0]), { status: 'NOT_CREATED', error: 'DATABASE_TARGET_REJECTED' });
});

test('local test-delivery CLI rejects missing and malformed runtime mode before pool use', async () => {
  const { main } = require('../scripts/localCentralTestDelivery');
  for (const mode of [undefined, 'prod', '']) {
    let poolLoads = 0;
    const output = [];
    const env = { ...localEnv, DB_RUNTIME_MODE: mode };
    const code = await main(['--destination-id', '7', '--request-id', requestId], {
      env, loadPool: () => { poolLoads += 1; return {}; }, write: (line) => output.push(line),
    });
    assert.equal(code, 1);
    assert.equal(poolLoads, 0);
    assert.deepEqual(JSON.parse(output[0]), { status: 'NOT_CREATED', error: 'DATABASE_TARGET_REJECTED' });
  }
});
