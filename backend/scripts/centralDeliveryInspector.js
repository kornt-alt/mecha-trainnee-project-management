// Provides a local-only, read-only Central Telegram readiness inspection.
'use strict';
const { decryptCentralTelegramToken, resolveEncryptionKey } = require('../utils/telegramTokenCrypto');
const ACCOUNT = "'mecha_delivery_inspector'@'127.0.0.1'";
const DEPLOYMENT = Object.freeze({ host: '127.0.0.1', port: 3306, database: 'project_management_dev', account: 'mecha_delivery_inspector@127.0.0.1', serverHostname: 'kie', bindAddress: '127.0.0.1' });
const IDENTITY = Object.freeze({ currentUser: DEPLOYMENT.account, connectedUser: DEPLOYMENT.account, databaseName: DEPLOYMENT.database, hostname: DEPLOYMENT.serverHostname, bindAddress: DEPLOYMENT.bindAddress });
const COLUMN_NAMES = Object.freeze({
  central_telegram_bot_config: ['singleton_id','connection_status','token_ciphertext','token_iv','token_tag'],
  central_telegram_deliveries: ['status','attempt_count','max_attempts','next_retry_at','lease_expires_at','created_at','updated_at'],
  central_telegram_delivery_attempts: ['delivery_id','outcome','request_started_at','completed_at','lease_expires_at','claimed_at'],
});
const EXPECTED_COLUMNS = new Set(Object.entries(COLUMN_NAMES).flatMap(([table, names]) => names.map((column) => `project_management_dev|${table}|${column}|SELECT|NO|${ACCOUNT}`)));
const QUERIES = Object.freeze({
  identity: 'SELECT CURRENT_USER() AS currentUser, USER() AS connectedUser, DATABASE() AS databaseName, @@hostname AS hostname, @@bind_address AS bindAddress',
  columns: 'SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName, IS_GRANTABLE AS isGrantable FROM information_schema.COLUMN_PRIVILEGES WHERE GRANTEE = ?',
  tables: 'SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, IS_GRANTABLE AS isGrantable FROM information_schema.TABLE_PRIVILEGES WHERE GRANTEE = ?',
  schemas: 'SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, TABLE_SCHEMA AS tableSchema, IS_GRANTABLE AS isGrantable FROM information_schema.SCHEMA_PRIVILEGES WHERE GRANTEE = ?',
  globals: 'SELECT GRANTEE AS grantee, PRIVILEGE_TYPE AS privilegeType, IS_GRANTABLE AS isGrantable FROM information_schema.USER_PRIVILEGES WHERE GRANTEE = ?',
  grants: 'SHOW GRANTS FOR CURRENT_USER',
  bot: 'SELECT singleton_id, connection_status, token_ciphertext, token_iv, token_tag FROM central_telegram_bot_config WHERE singleton_id = 1',
  deliveryCounts: 'SELECT status, COUNT(*) AS count FROM central_telegram_deliveries GROUP BY status',
  attemptCounts: 'SELECT outcome, COUNT(*) AS count FROM central_telegram_delivery_attempts GROUP BY outcome',
  totalAttempts: 'SELECT COUNT(*) AS count FROM central_telegram_delivery_attempts',
  expiredAttempts: 'SELECT COUNT(*) AS count FROM central_telegram_delivery_attempts WHERE completed_at IS NULL AND lease_expires_at < CURRENT_TIMESTAMP',
});
function fail(code) { const error = new Error(code); error.code = code; return error; }
function rows(result) { return Array.isArray(result) ? result[0] : result; }
function validateTcpConfig(config = {}) { if (config.host !== '127.0.0.1' || Number(config.port) !== 3306 || config.socketPath) throw fail('TCP_CONFIGURATION_REJECTED'); }
function assertIdentity(identity) { if (Object.keys(IDENTITY).some((key) => identity[key] !== IDENTITY[key])) throw fail('IDENTITY_MISMATCH'); }
function canonical(row) { return `${row.tableSchema}|${row.tableName}|${row.columnName}|${row.privilegeType}|${row.isGrantable}|${row.grantee}`; }
function parseGrantStatement(statement) {
  if (typeof statement !== 'string' || !/^GRANT\s+/i.test(statement)) throw fail('ROLE_GRANT_OUTPUT_INVALID');
  if (/WITH\s+GRANT\s+OPTION\s*$/i.test(statement)) throw fail('UNEXPECTED_DIRECT_PRIVILEGE');
  const normalized = statement.replace(/\s+/g, ' ').trim();
  const usage = normalized.match(/^GRANT USAGE ON \*\.\* TO `mecha_delivery_inspector`@`127\.0\.0\.1`$/i);
  if (usage) return 'USAGE';
  const grant = normalized.match(/^GRANT SELECT\s*\(([^()]*)\) ON `project_management_dev`\.`(central_telegram_bot_config|central_telegram_deliveries|central_telegram_delivery_attempts)` TO `mecha_delivery_inspector`@`127\.0\.0\.1`$/i);
  if (!grant) {
    if (/\sON\s/i.test(normalized)) throw fail('UNEXPECTED_DIRECT_PRIVILEGE');
    throw fail('UNEXPECTED_ROLE_ASSIGNMENT');
  }
  const columns = grant[1].split(',').map((column) => column.trim()).filter(Boolean);
  if (columns.length !== new Set(columns).size || columns.some((column) => !/^`[A-Za-z0-9_]+`$/.test(column))) throw fail('ROLE_GRANT_OUTPUT_INVALID');
  const names = columns.map((column) => column.slice(1, -1));
  const expected = COLUMN_NAMES[grant[2]];
  if (names.length !== expected.length || new Set(names).size !== expected.length || names.some((name) => !expected.includes(name))) throw fail('UNEXPECTED_DIRECT_PRIVILEGE');
  return `SELECT|${grant[2]}|${[...names].sort().join(',')}`;
}
function assertNoRoleGrants(grantRows) {
  if (!Array.isArray(grantRows) || grantRows.length !== Object.keys(COLUMN_NAMES).length + 1) throw fail('ROLE_GRANT_OUTPUT_INVALID');
  const statements = grantRows.map((row) => {
    if (!row || Object.keys(row).length !== 1) throw fail('ROLE_GRANT_OUTPUT_INVALID');
    return parseGrantStatement(Object.values(row)[0]);
  });
  const expected = new Set(['USAGE', ...Object.keys(COLUMN_NAMES).map((table) => `SELECT|${table}|${[...COLUMN_NAMES[table]].sort().join(',')}`)]);
  if (statements.length !== new Set(statements).size || statements.some((statement) => !expected.has(statement))) throw fail('ROLE_GRANT_OUTPUT_INVALID');
}
function assertPrivileges(privileges) {
  const actual = privileges.columns.map(canonical);
  if (new Set(actual).size !== actual.length || actual.length !== EXPECTED_COLUMNS.size || !actual.every((key) => EXPECTED_COLUMNS.has(key))) throw fail('UNEXPECTED_COLUMN_PRIVILEGE');
  const scopeRows = [...privileges.tables, ...privileges.schemas];
  if (scopeRows.length || scopeRows.some((row) => row.grantee !== ACCOUNT)) throw fail('UNEXPECTED_SCOPED_PRIVILEGE');
  const globalRows = privileges.globals.map((row) => `${row.grantee}|${row.privilegeType}|${row.isGrantable}`);
  if (globalRows.length !== 1 || globalRows[0] !== `${ACCOUNT}|USAGE|NO`) throw fail('UNEXPECTED_GLOBAL_PRIVILEGE');
  assertNoRoleGrants(privileges.grants);
}
async function inspect({ query, encryptionKey, connection, roleVerification } = {}) {
  try {
    if (!roleVerification || typeof roleVerification.assertCurrent !== 'function') throw fail('ROLE_VERIFICATION_REQUIRED');
    await roleVerification.assertCurrent();
    validateTcpConfig(connection);
    assertIdentity(rows(await query(QUERIES.identity)) || {});
    const [columns, tables, schemas, globals, grants] = await Promise.all([query(QUERIES.columns, [ACCOUNT]), query(QUERIES.tables, [ACCOUNT]), query(QUERIES.schemas, [ACCOUNT]), query(QUERIES.globals, [ACCOUNT]), query(QUERIES.grants)]);
    assertPrivileges({ columns: rows(columns) || [], tables: rows(tables) || [], schemas: rows(schemas) || [], globals: rows(globals) || [], grants: rows(grants) || [] });
    const bot = (rows(await query(QUERIES.bot)) || [])[0];
    let encryptionKeyValid = false; let tokenDecryptionValid = false;
    try { resolveEncryptionKey(encryptionKey); encryptionKeyValid = true; } catch {}
    if (bot && encryptionKeyValid && bot.token_ciphertext && bot.token_iv && bot.token_tag) {
      let plaintext;
      try { plaintext = decryptCentralTelegramToken({ ciphertext: bot.token_ciphertext, iv: bot.token_iv, tag: bot.token_tag }, encryptionKey); tokenDecryptionValid = typeof plaintext === 'string' && plaintext.length > 0; } catch { tokenDecryptionValid = false; }
      // JavaScript strings cannot be deterministically wiped; release the reference promptly.
      plaintext = undefined;
    }
    const [deliveryCounts, attemptCounts, totalAttempts, expiredAttempts] = await Promise.all([query(QUERIES.deliveryCounts), query(QUERIES.attemptCounts), query(QUERIES.totalAttempts), query(QUERIES.expiredAttempts)]);
    return { centralBot: { configurationRecordPresent: Boolean(bot), encryptedTokenPresent: Boolean(bot?.token_ciphertext && bot?.token_iv && bot?.token_tag), encryptionKeyValid, tokenDecryptionValid, ready: Boolean(bot && bot.connection_status === 'connected' && encryptionKeyValid && tokenDecryptionValid) }, queue: { deliveryCounts: rows(deliveryCounts) || [], attemptCounts: rows(attemptCounts) || [], totalAttempts: Number(rows(totalAttempts)?.[0]?.count || 0), expiredUnfinishedAttempts: Number(rows(expiredAttempts)?.[0]?.count || 0) } };
  } catch (error) {
    const safeCodes = new Set(['TCP_CONFIGURATION_REJECTED', 'IDENTITY_MISMATCH', 'ROLE_GRANT_OUTPUT_INVALID', 'UNEXPECTED_ROLE_ASSIGNMENT', 'UNEXPECTED_DIRECT_PRIVILEGE', 'UNEXPECTED_COLUMN_PRIVILEGE', 'UNEXPECTED_SCOPED_PRIVILEGE', 'UNEXPECTED_GLOBAL_PRIVILEGE', 'ROLE_VERIFICATION_REQUIRED', 'ROLE_STATE_CHANGED', 'ROLE_VERIFICATION_STALE']);
    throw fail(safeCodes.has(error.code) ? error.code : 'INSPECTION_FAILED');
  }
}
module.exports = { ACCOUNT, EXPECTED_COLUMNS, QUERIES, IDENTITY, DEPLOYMENT, assertIdentity, assertPrivileges, assertNoRoleGrants, validateTcpConfig, inspect };
if (require.main === module) { const { createInspectorPool } = require('../db/centralDeliveryInspectorPool'); const { loadInspectorConfig, loadInspectorKey } = require('../config/centralDeliveryInspectorConfig'); const config = loadInspectorConfig(); const pool = createInspectorPool(config); inspect({ query: pool.query.bind(pool), encryptionKey: loadInspectorKey(), connection: config }).then((result) => process.stdout.write(`${JSON.stringify(result)}\n`)).catch((error) => { process.stderr.write(`${error.code || 'INSPECTION_FAILED'}\n`); process.exitCode = 1; }).finally(() => pool.end()); }
