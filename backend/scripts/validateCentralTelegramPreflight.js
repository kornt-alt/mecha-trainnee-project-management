// Runs fixed, read-only Central Telegram schema and configuration checks.
'use strict';
const mysql = require('mysql2/promise');
const env = require('../config/env');
const { EXPECTED, IDENTITY_QUERY } = require('../services/runtimeDatabaseIdentity');
const { inspectMigration } = require('../db/migrate');
const CENTRAL_MIGRATION_FILES = Object.freeze(['telegram_central_routing.sql','telegram_central_delivery_attempts.sql','telegram_central_delivery_outcomes.sql','telegram_central_reconciliation.sql']);
const ALLOWED_TABLES = Object.freeze(['central_telegram_bot_config','central_telegram_destinations','central_telegram_event_route_settings','central_telegram_event_routes','central_telegram_deliveries','central_telegram_unrouted_events','central_telegram_delivery_attempts','central_telegram_reconciliations']);
const REQUIRED = Object.freeze({ central_telegram_bot_config: ['token_ciphertext','token_iv','token_tag'], central_telegram_destinations: ['chat_id','message_thread_id'], central_telegram_event_routes: ['event_type','destination_id'], central_telegram_deliveries: ['event_id','destination_id','payload'], central_telegram_delivery_attempts: ['delivery_id','claim_token','attempt_number'], central_telegram_reconciliations: ['delivery_id','attempt_id','admin_user_id'] });
const fixedFalse = (error = 'PREFLIGHT_FAILED', identity = false) => ({ identity, error, migrations: {}, schema: {}, configuration: {}, workerConfiguration: false });
function identityPass(row) { return row?.databaseName === EXPECTED.databaseName && row?.hostname === EXPECTED.hostname && row?.bindAddress === EXPECTED.bindAddress && Number(row?.port) === EXPECTED.port && row?.currentUser === 'mecha_dev_app@127.0.0.1' && typeof row?.connectedUser === 'string' && row.connectedUser.startsWith('mecha_dev_app@') && ['127.0.0.1','localhost'].includes(row.connectedUser.slice(row.connectedUser.lastIndexOf('@') + 1)); }
async function run(options = {}) {
  const connect = options.createConnection || mysql.createConnection;
  let conn;
  let stage = 'CONNECTION_FAILED';
  try {
    conn = await connect({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
    stage = 'IDENTITY_QUERY_FAILED';
    const [identityRows] = await conn.query(IDENTITY_QUERY);
    if (!identityPass(identityRows?.[0])) return fixedFalse('IDENTITY_REJECTED');
    stage = 'SCHEMA_QUERY_FAILED';
    const migrations = {};
    for (const name of CENTRAL_MIGRATION_FILES) { try { migrations[name] = await inspectMigration(conn, name); } catch { migrations[name] = 'unverified'; } }
    const marks = ALLOWED_TABLES.map(() => '?').join(',');
    let tables;
    try { [tables] = await conn.query(`SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${marks})`, ALLOWED_TABLES); } catch { return reportFailure('TABLE_LIST_QUERY_FAILED', migrations); }
    if (!Array.isArray(tables) || tables.some((row) => typeof row?.TABLE_NAME !== 'string')) return reportFailure('TABLE_LIST_RESULT_INVALID', migrations);
    const present = new Set(tables.map((row) => row.TABLE_NAME));
    let columns;
    try { [columns] = await conn.query(`SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${marks})`, ALLOWED_TABLES); } catch { return reportFailure('COLUMN_LIST_QUERY_FAILED', migrations); }
    if (!Array.isArray(columns) || columns.some((row) => typeof row?.TABLE_NAME !== 'string' || typeof row?.COLUMN_NAME !== 'string')) return reportFailure('COLUMN_LIST_RESULT_INVALID', migrations);
    const columnSet = new Set(columns.map((row) => `${row.TABLE_NAME}.${row.COLUMN_NAME}`));
    const schema = Object.fromEntries(Object.entries(REQUIRED).map(([table, fields]) => [table, present.has(table) && fields.every((field) => columnSet.has(`${table}.${field}`))]));
    let botRows; let destinationRows; let routeRows;
    try { [botRows] = await conn.query('SELECT COUNT(*) AS count, MAX(token_ciphertext IS NOT NULL AND token_iv IS NOT NULL AND token_tag IS NOT NULL) AS encrypted FROM central_telegram_bot_config WHERE singleton_id = 1'); } catch { return reportFailure('BOT_STATUS_QUERY_FAILED', migrations, schema); }
    try { [destinationRows] = await conn.query('SELECT COUNT(*) AS count, MAX(chat_id IS NOT NULL AND message_thread_id IS NOT NULL) AS topics FROM central_telegram_destinations'); } catch { return reportFailure('DESTINATION_STATUS_QUERY_FAILED', migrations, schema); }
    try { [routeRows] = await conn.query('SELECT COUNT(*) AS count FROM central_telegram_event_routes WHERE is_enabled = 1'); } catch { return reportFailure('ROUTE_STATUS_QUERY_FAILED', migrations, schema); }
    const bot = Array.isArray(botRows) ? botRows[0] : null; const destinations = Array.isArray(destinationRows) ? destinationRows[0] : null; const routes = Array.isArray(routeRows) ? routeRows[0] : null;
    if (!bot || !destinations || !routes || !Number.isFinite(Number(bot.count)) || !Number.isFinite(Number(destinations.count)) || !Number.isFinite(Number(routes.count))) return reportFailure('CONFIGURATION_RESULT_INVALID', migrations, schema);
    const configuration = { botRecord: Number(bot?.count || 0) > 0, encryptedToken: Boolean(bot?.encrypted), destinations: Number(destinations?.count || 0), topicFields: Boolean(destinations?.topics), enabledRoutes: Number(routes?.count || 0) };
    const workerConfiguration = Boolean(env.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED) && Number(env.TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS) > 0 && Number(env.TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY) > 0 && Boolean(env.TELEGRAM_TOKEN_ENCRYPTION_KEY);
    const result = { identity: true, error: null, migrations, schema, configuration, workerConfiguration };
    if (options.log !== false) console.log(JSON.stringify(result));
    return result;
  } catch { const result = fixedFalse(stage, stage === 'SCHEMA_QUERY_FAILED'); if (options.log !== false) console.log(JSON.stringify(result)); return result; }
  finally { if (conn) await conn.end().catch(() => {}); }
}
function reportFailure(error, migrations, schema = {}) { return { identity: true, error, migrations, schema, configuration: {}, workerConfiguration: false }; }
async function runCli({ diagnostic = run, write = (line) => process.stdout.write(`${line}\n`) } = {}) {
  let result;
  try { result = await diagnostic({ log: false }); } catch { result = fixedFalse('DIAGNOSTIC_INTERNAL_ERROR'); }
  if (!result || typeof result !== 'object') result = fixedFalse('DIAGNOSTIC_INTERNAL_ERROR');
  write(JSON.stringify(result));
  return !result.identity || Boolean(result.error) ? 1 : 0;
}
if (require.main === module) runCli().then((code) => { process.exitCode = code; }).catch(() => { process.stdout.write('{"identity":false,"error":"DIAGNOSTIC_INTERNAL_ERROR","migrations":{},"schema":{},"configuration":{},"workerConfiguration":false}\n'); process.exitCode = 1; });
module.exports = { run, runCli, ALLOWED_TABLES, REQUIRED, identityPass, reportFailure };
