// Creates one explicitly selected, local-only Central Telegram outbox test delivery.
'use strict';
const { validateDatabaseTarget } = require('../config/databaseTarget');
const { validateRuntimeDatabaseIdentity } = require('../services/runtimeDatabaseIdentity');
const { resolveEncryptionKey, decryptCentralTelegramToken } = require('../utils/telegramTokenCrypto');
const EVENT_TYPE = 'LOCAL_TEST_DELIVERY';
const REQUEST_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fixedError(code) { const error = new Error(code); error.code = code; return error; }
function requireDevelopmentMode(env) { if (env?.DB_RUNTIME_MODE !== 'development') throw fixedError('DATABASE_TARGET_REJECTED'); }
function getConnectionPool(pool) {
  if (typeof pool?.getConnection === 'function') return pool;
  if (typeof pool?.pool?.getConnection === 'function') return pool.pool;
  throw fixedError('TEST_DELIVERY_UNAVAILABLE');
}
function validateRequest({ destinationId, requestId }) {
  const id = typeof destinationId === 'string' && /^\d+$/.test(destinationId) ? Number(destinationId) : destinationId;
  if (!Number.isSafeInteger(id) || id < 1 || typeof requestId !== 'string' || !REQUEST_PATTERN.test(requestId)) throw fixedError('TEST_REQUEST_INVALID');
  return { destinationId: id, requestId: requestId.toLowerCase() };
}

function createLocalCentralTestDelivery({ pool, env, validateIdentity = (targetPool, targetEnv) => validateRuntimeDatabaseIdentity({
  pool: targetPool,
  config: { host: targetEnv.DB_HOST, port: targetEnv.DB_PORT, database: targetEnv.DB_NAME, user: targetEnv.DB_USER },
}), decryptToken = decryptCentralTelegramToken } = {}) {
  const connectionPool = getConnectionPool(pool);
  return {
    async create(input) {
      const { destinationId, requestId } = validateRequest(input || {});
      requireDevelopmentMode(env);
      validateDatabaseTarget({ host: env?.DB_HOST, port: env?.DB_PORT, database: env?.DB_NAME, user: env?.DB_USER }, 'runtime');
      try { const key = resolveEncryptionKey(env?.TELEGRAM_TOKEN_ENCRYPTION_KEY); key.fill(0); } catch { throw fixedError('LOCAL_ENCRYPTION_KEY_INVALID'); }
      const eventId = `LOCAL_CENTRAL_TEST_${requestId}`;
      const lockName = `mecha-local-test:${requestId}`;
      const connection = await connectionPool.getConnection();
      let lockAcquired = false;
      let transactionStarted = false;
      try {
        let identity;
        try {
          const identityPool = { getConnection: async () => ({ query: connection.query.bind(connection), release: () => {} }) };
          identity = await validateIdentity(identityPool, env);
        } catch { throw fixedError('IDENTITY_REJECTED'); }
        if (!identity?.overallPass) throw fixedError('IDENTITY_REJECTED');
        const [lockRows] = await connection.query('SELECT GET_LOCK(?, 0) AS acquired', [lockName]);
        if (Number(lockRows?.[0]?.acquired) !== 1) throw fixedError('TEST_REQUEST_IN_PROGRESS');
        lockAcquired = true;
        await connection.beginTransaction();
        transactionStarted = true;
        const [existing] = await connection.execute('SELECT id FROM central_telegram_deliveries WHERE event_id = ? LIMIT 1 FOR UPDATE', [eventId]);
        if (existing.length) throw fixedError('DUPLICATE_TEST_REQUEST');
        const [destinations] = await connection.execute(`SELECT d.id, d.display_name, d.chat_id, d.message_thread_id,
            d.destination_version, b.bot_version, b.token_ciphertext, b.token_iv, b.token_tag
          FROM central_telegram_destinations d
          JOIN central_telegram_bot_config b ON b.singleton_id = 1
          WHERE d.id = ? AND d.is_enabled = 1 AND d.chat_id <> '' AND d.message_thread_id > 0
            AND b.connection_status = 'connected' AND b.token_ciphertext IS NOT NULL
            AND b.token_iv IS NOT NULL AND b.token_tag IS NOT NULL FOR UPDATE`, [destinationId]);
        const destination = destinations[0];
        if (!destination) throw fixedError('DESTINATION_UNAVAILABLE');
        try {
          const token = decryptToken({ ciphertext: destination.token_ciphertext, iv: destination.token_iv, tag: destination.token_tag }, env.TELEGRAM_TOKEN_ENCRYPTION_KEY);
          if (typeof token !== 'string' || !token) throw new Error();
        } catch { throw fixedError('BOT_CONFIGURATION_INVALID'); }
        const payload = {
          actor: { displayName: 'MECHA LOCAL TEST', userId: null, role: null },
          reason: `LOCAL TEST DELIVERY ${requestId}`,
        };
        const [insert] = await connection.execute(`INSERT INTO central_telegram_deliveries
          (event_id, event_type, destination_id, destination_name_snapshot, chat_id_snapshot,
          message_thread_id_snapshot, destination_version_snapshot, bot_version_snapshot, payload)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [eventId, EVENT_TYPE, destination.id, destination.display_name,
          destination.chat_id, destination.message_thread_id, destination.destination_version,
          destination.bot_version, JSON.stringify(payload)]);
        if (insert.affectedRows !== 1) throw fixedError('DELIVERY_INSERT_REJECTED');
        await connection.commit();
        transactionStarted = false;
        return { created: true, destinationSelected: true };
      } catch (error) {
        if (transactionStarted) await connection.rollback().catch(() => {});
        if (['IDENTITY_REJECTED','BOT_CONFIGURATION_INVALID','TEST_REQUEST_IN_PROGRESS','DUPLICATE_TEST_REQUEST','DESTINATION_UNAVAILABLE','DELIVERY_INSERT_REJECTED'].includes(error?.code)) throw error;
        throw fixedError(error?.code === 'ER_DUP_ENTRY' ? 'DUPLICATE_TEST_REQUEST' : 'TEST_DELIVERY_FAILED');
      } finally {
        if (lockAcquired) await connection.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
        connection.release();
      }
    },
  };
}

function parseArguments(args) {
  if (args.length !== 4 || args[0] !== '--destination-id' || args[2] !== '--request-id') throw fixedError('TEST_REQUEST_INVALID');
  return { destinationId: args[1], requestId: args[3] };
}

async function main(args = process.argv.slice(2), dependencies = {}) {
  let pool;
  try {
    let env = dependencies.env;
    if (!env) {
      const runtimeSource = require('../config/runtimeEnvironment').loadRuntimeEnvironment();
      requireDevelopmentMode(runtimeSource);
      env = require('../config/env');
    } else {
      requireDevelopmentMode(env);
    }
    validateDatabaseTarget({ host: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME, user: env.DB_USER }, 'runtime');
    const loadPool = dependencies.loadPool || ((runtimeEnv) => require('../config/runtimeDatabase').loadRuntimePool(runtimeEnv, 'worker'));
    const targetPool = dependencies.pool || loadPool(env);
    pool = targetPool;
    const result = await createLocalCentralTestDelivery({ pool, env, validateIdentity: dependencies.validateIdentity }).create(parseArguments(args));
    (dependencies.write || ((text) => process.stdout.write(`${text}\n`)))(JSON.stringify({ status: 'CREATED', ...result }));
    return 0;
  } catch (error) {
    const allowed = ['TEST_REQUEST_INVALID','TEST_DELIVERY_UNAVAILABLE','DATABASE_TARGET_REJECTED','LOCAL_ENCRYPTION_KEY_INVALID','IDENTITY_REJECTED','BOT_CONFIGURATION_INVALID','TEST_REQUEST_IN_PROGRESS','DUPLICATE_TEST_REQUEST','DESTINATION_UNAVAILABLE','DELIVERY_INSERT_REJECTED','TEST_DELIVERY_FAILED'];
    const category = allowed.includes(error?.code) ? error.code : 'TEST_DELIVERY_FAILED';
    (dependencies.write || ((text) => process.stdout.write(`${text}\n`)))(JSON.stringify({ status: 'NOT_CREATED', error: category }));
    return 1;
  } finally {
    if (pool && !dependencies.pool) {
      if (typeof pool.close === 'function') await pool.close().catch(() => {});
      else if (typeof pool.end === 'function') await pool.end().catch(() => {});
    }
  }
}

if (require.main === module) main().then((code) => { process.exitCode = code; }).catch(() => { process.stdout.write('{"status":"NOT_CREATED","error":"TEST_DELIVERY_FAILED"}\n'); process.exitCode = 1; });
module.exports = { EVENT_TYPE, validateRequest, getConnectionPool, createLocalCentralTestDelivery, parseArguments, main, requireDevelopmentMode };
