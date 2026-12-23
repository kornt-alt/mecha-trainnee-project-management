// Runs one-statement, checksum-verified migrations with explicit recovery states.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const missingDb = ['DB_HOST', 'DB_USER', 'DB_NAME'].filter((key) => !process.env[key]);
if (missingDb.length) throw new Error(`Missing migration database settings: ${missingDb.join(', ')}`);
const env = { DB_HOST: process.env.DB_HOST, DB_PORT: Number(process.env.DB_PORT) || 3306, DB_USER: process.env.DB_USER, DB_PASSWORD: process.env.DB_PASSWORD || '', DB_NAME: process.env.DB_NAME };

const MIGRATIONS = path.join(__dirname, 'migrations');
const LOCK = 'mecha_schema_migrations';
const DDL_RE = /^(CREATE|ALTER)\s+/i;
const sqlFiles = () => fs.readdirSync(MIGRATIONS).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
const checksum = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const splitStatements = (text) => text.replace(/(^|\n)\s*--.*(?=\n|$)/g, '').split(';').map((s) => s.trim()).filter(Boolean);
const migrationInfo = (file) => { const text = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'); const statements = splitStatements(text); if (statements.length !== 1 || !DDL_RE.test(statements[0])) throw new Error(`${file}: expected exactly one CREATE/ALTER DDL statement`); return { file, version: file.slice(0, file.indexOf('_')), description: file.replace(/^\d+_|\.sql$/g, '').replace(/_/g, ' '), sql: statements[0], checksum: checksum(text) }; };
const expected = (info) => ({ version: info.version, description: info.description, checksum: info.checksum });

const INDEX_CONTRACTS = {
  '000': { table: 'schema_migrations', indexes: { PRIMARY: [['version', 0]], idx_schema_migrations_state: [['state', 1]], idx_schema_migrations_applied_at: [['applied_at', 1]] } },
  '001': { table: 'task_checklist_groups', indexes: { PRIMARY: [['id', 0]], idx_checklist_groups_task_sort: [['task_id', 1], ['sort', 1], ['id', 1]] } },
  '003': { table: 'task_checklist_items', indexes: { idx_checklist_items_group: [['group_id', 1]] } },
  '005': { table: 'task_assignment_history', indexes: { PRIMARY: [['id', 0]], uq_task_assignment_source_event: [['source_event_key', 0]], uq_task_assignment_task_index: [['task_id', 0], ['source_index', 0]], idx_task_assignment_task_time: [['task_id', 1], ['changed_at', 1], ['id', 1]], idx_task_assignment_assignee_time: [['assignee_id', 1], ['changed_at', 1]], idx_task_assignment_changed_by: [['changed_by', 1]] } },
  '006': { table: 'task_status_history', indexes: { PRIMARY: [['id', 0]], uq_task_status_source_event: [['source_event_key', 0]], uq_task_status_task_index: [['task_id', 0], ['source_index', 0]], idx_task_status_task_time: [['task_id', 1], ['changed_at', 1], ['id', 1]], idx_task_status_to_status_time: [['to_status', 1], ['changed_at', 1]], idx_task_status_changed_by: [['changed_by', 1]] } },
  '008': { table: 'notifications', indexes: { idx_notifications_user_read_at: [['userid', 1], ['read_at', 1], ['created_at', 1], ['id', 1]] } },
  '009': { table: 'user_preferences', indexes: { PRIMARY: [['userid', 0]] } },
  '010': { table: 'company_holidays', indexes: { PRIMARY: [['id', 0]], idx_company_holidays_date: [['date', 1]], uq_company_holidays_date_title: [['date', 0], ['title', 0]] } },
};
const COLUMN_CONTRACTS = { '002': ['task_checklist_items', 'group_id'], '007': ['notifications', 'read_at'] };
const TABLE_CONTRACTS = { '001': 'task_checklist_groups', '005': 'task_assignment_history', '006': 'task_status_history', '009': 'user_preferences', '010': 'company_holidays' };
const normalizeIndexRows = (rows) => rows.map((row) => row.map((value) => value == null ? null : value)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const verifyPostflight = async (conn, info) => {
  const contract = INDEX_CONTRACTS[info.version];
  const tableName = TABLE_CONTRACTS[info.version] || contract?.table;
  if (tableName) { const [rows] = await q(conn, 'SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [tableName]); if (!Number(rows[0].n)) throw new Error(`postflight table missing: ${info.file}`); }
  const column = COLUMN_CONTRACTS[info.version];
  if (column) { const [rows] = await q(conn, 'SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', column); if (!Number(rows[0].n)) throw new Error(`postflight column missing: ${info.file}`); }
  if (contract) {
    const names = Object.keys(contract.indexes); const [rows] = await q(conn, `SELECT INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, COLLATION, SUB_PART, INDEX_TYPE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME IN (${names.map(() => '?').join(',')}) ORDER BY INDEX_NAME, SEQ_IN_INDEX`, [contract.table, ...names]);
    const actual = rows.map((r) => [r.INDEX_NAME, Number(r.NON_UNIQUE), Number(r.SEQ_IN_INDEX), r.COLUMN_NAME, r.COLLATION, r.SUB_PART, r.INDEX_TYPE]);
    const expectedRows = Object.entries(contract.indexes).flatMap(([name, parts]) => parts.map(([column, nonUnique], i) => [name, nonUnique, i + 1, column, 'A', null, 'BTREE']));
    const normalizedActual = normalizeIndexRows(actual);
    const normalizedExpected = normalizeIndexRows(expectedRows);
    const same = normalizedActual.length === normalizedExpected.length && normalizedActual.every((r, i) => JSON.stringify(r) === JSON.stringify(normalizedExpected[i]));
    if (!same) throw new Error(`postflight index mismatch: ${info.file}`);
  }
};

const connect = async () => {
  const target = process.argv.includes('--database') ? process.argv[process.argv.indexOf('--database') + 1] : null;
  const allowLive = process.argv.includes('--allow-live');
  if (!target) throw new Error('ต้องระบุ --database <isolated-db>; การรัน live ต้องระบุ --allow-live เพิ่มเติม');
  if (target === env.DB_NAME && !allowLive) throw new Error('ปฏิเสธการเชื่อมต่อฐานข้อมูลที่ตั้งค่าไว้โดยไม่มี --allow-live');
  return mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: target, multipleStatements: false });
};
const q = (conn, sql, args = []) => conn.execute(sql, args);
const ensureLedger = async (conn) => { const info = migrationInfo('000_schema_migrations.sql'); const [rows] = await q(conn, "SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations'"); if (!rows[0].n) { await q(conn, info.sql); await q(conn, "INSERT INTO schema_migrations (version, description, checksum, state, started_at, applied_at) VALUES (?, ?, ?, 'applied', NOW(6), NOW(6))", [info.version, info.description, info.checksum]); } };
const acquire = async (conn) => { const [rows] = await q(conn, 'SELECT GET_LOCK(?, 60) acquired', [LOCK]); if (!rows[0].acquired) throw new Error('migration lock unavailable'); };
const release = async (conn) => { await q(conn, 'SELECT RELEASE_LOCK(?)', [LOCK]).catch(() => {}); };
const reconcile = async () => {
  const version = process.argv[process.argv.indexOf('--version') + 1];
  const operator = process.argv[process.argv.indexOf('--operator') + 1];
  const reason = process.argv[process.argv.indexOf('--reason') + 1];
  if (!version || !operator || !reason) throw new Error('reconcile ต้องระบุ --version, --operator และ --reason');
  const conn = await connect(); let locked = false;
  try {
    await ensureLedger(conn); await acquire(conn); locked = true;
    const [rows] = await q(conn, "SELECT version, checksum, state FROM schema_migrations WHERE version=?", [version]);
    if (!rows.length || rows[0].state !== 'reconcile_required') throw new Error('migration is not reconcile_required');
    const file = sqlFiles().find((name) => name.startsWith(`${version}_`)); if (!file) throw new Error('migration file not found');
    const info = migrationInfo(file); if (rows[0].checksum !== info.checksum) throw new Error('checksum mismatch');
    try { await verifyPostflight(conn, info); } catch (err) {
      if (!process.argv.includes('--retry')) throw err;
      const column = COLUMN_CONTRACTS[version];
      if (!column) throw err;
      const [tableRows] = await q(conn, 'SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [column[0]]);
      const [columnRows] = await q(conn, 'SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', column);
      if (!Number(tableRows[0].n) || Number(columnRows[0].n)) throw new Error(`unsafe retry state: ${file}`);
      await q(conn, info.sql);
      await verifyPostflight(conn, info);
    }
    await q(conn, "UPDATE schema_migrations SET state='applied', applied_at=NOW(6), operator_note=? WHERE version=?", [`operator=${operator}; reason=${reason}`, version]); console.log(`reconciled ${version}`);
  } finally { if (locked) await release(conn); await conn.end(); }
};
const run = async () => {
  const conn = await connect(); let locked = false;
  try {
    await ensureLedger(conn); await acquire(conn); locked = true;
    const files = sqlFiles();
    for (const file of files) {
      const info = migrationInfo(file);
      const [existing] = await q(conn, 'SELECT version, checksum, state FROM schema_migrations WHERE version = ?', [info.version]);
      if (existing.length && existing[0].checksum !== info.checksum) throw new Error(`checksum mismatch: ${file}`);
      if (existing.length && existing[0].state === 'applied') continue;
      if (existing.length && existing[0].state === 'reconcile_required') throw new Error(`reconciliation required: ${file}`);
      const started = Date.now();
      if (existing.length) await q(conn, "UPDATE schema_migrations SET state='started', started_at=NOW(6), failed_at=NULL, last_error=NULL WHERE version=?", [info.version]);
      else await q(conn, "INSERT INTO schema_migrations (version,description,checksum,state,started_at) VALUES (?,?,?,'started',NOW(6))", [info.version, info.description, info.checksum]);
      try {
        await q(conn, info.sql);
        await verifyPostflight(conn, info);
        await q(conn, "UPDATE schema_migrations SET state='applied', applied_at=NOW(6), execution_ms=? WHERE version=?", [Date.now() - started, info.version]);
      } catch (err) {
        await q(conn, "UPDATE schema_migrations SET state='reconcile_required', last_error=? WHERE version=?", [err.message, info.version]).catch(() => {});
        throw err;
      }
    }
    console.log('migrations applied');
  } finally { if (locked) await release(conn); await conn.end(); }
};
if (require.main === module) (process.argv[2] === 'reconcile' ? reconcile() : run()).catch((err) => { console.error(`[migrate] ${err.message}`); process.exitCode = 1; });
module.exports = { checksum, splitStatements, migrationInfo, normalizeIndexRows, verifyPostflight, INDEX_CONTRACTS, COLUMN_CONTRACTS, TABLE_CONTRACTS };
// Applies one explicitly selected schema file with ordered, statement-aware execution.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { loadMigrationConfig, parseMigrationConfig, loadMigrationTestConfig, parseMigrationTestConfig } = require('../config/migrationDatabase');

const CENTRAL_MIGRATIONS = {
  'telegram_central_bot.sql': {
    checksum: '3b09727cf17c6a41087243e4a132615591be006df47eeef9f81c258a36654141',
    schema: [['central_telegram_bot_config', 'table']],
  },
  'telegram_central_routing.sql': {
    checksum: '8af611c977e3ea829514bea0b07bdb33b172d1fe96401d4835ee666a3b095b4c',
    dependsOn: 'telegram_central_bot.sql',
    schema: [
      ['central_telegram_destinations', 'table'], ['central_telegram_destinations', 'display_name'], ['central_telegram_destinations', 'chat_id'], ['central_telegram_destinations', 'message_thread_id'],
      ['central_telegram_destinations', 'uq_central_destination_group_topic'],
      ['central_telegram_event_route_settings', 'table'], ['central_telegram_event_route_settings', 'event_type'],
      ['central_telegram_event_routes', 'table'], ['central_telegram_event_routes', 'event_type'], ['central_telegram_event_routes', 'destination_id'],
      ['central_telegram_event_routes', 'fk_central_route_destination'],
      ['central_telegram_deliveries', 'table'], ['central_telegram_deliveries', 'event_id'], ['central_telegram_deliveries', 'destination_id'], ['central_telegram_deliveries', 'payload'], ['central_telegram_deliveries', 'uq_central_delivery_event_destination'],
      ['central_telegram_unrouted_events', 'table'], ['central_telegram_unrouted_events', 'event_id'],
    ],
  },
  'telegram_central_delivery_attempts.sql': {
    checksum: 'c30599a1a8715a1ae692da7937b99322173fa9d44614aa10654c42f8df77e86c',
    dependsOn: 'telegram_central_routing.sql',
    schema: [
      ['central_telegram_delivery_attempts', 'table'],
      ['central_telegram_delivery_attempts', 'claim_token'],
      ['central_telegram_delivery_attempts', 'attempt_number'],
      ['central_telegram_delivery_attempts', 'delivery_id'],
      ['central_telegram_delivery_attempts', 'uq_central_delivery_attempt_number'],
      ['central_telegram_delivery_attempts', 'uq_central_delivery_claim_token'],
      ['central_telegram_delivery_attempts', 'fk_central_delivery_attempt_delivery'],
    ],
  },
  'telegram_central_delivery_outcomes.sql': {
    checksum: '388179e2256708e398efc636fc18e6dcdf70284b85ef9998a4d4dc81ebc1f28b',
    dependsOn: 'telegram_central_delivery_attempts.sql',
    schema: [
      ['central_telegram_deliveries', 'ambiguous_status'],
      ['central_telegram_delivery_attempts', 'http_status'],
      ['central_telegram_delivery_attempts', 'retry_outcomes'],
    ],
  },
  'telegram_central_reconciliation.sql': {
    checksum: '4e3e004123f7a866fbd6e3c7dc80b6d4cbc1356abf65223a9b03c97f579d8162',
    dependsOn: 'telegram_central_delivery_outcomes.sql',
    schema: [
      ['central_telegram_delivery_attempts', 'reconciliation_attempt_key'],
      ['central_telegram_deliveries', 'reconciliation_statuses'],
      ['central_telegram_reconciliations', 'table'],
      ['central_telegram_reconciliations', 'delivery_id'], ['central_telegram_reconciliations', 'attempt_id'],
      ['central_telegram_reconciliations', 'admin_user_id'], ['central_telegram_reconciliations', 'decision_type'],
      ['central_telegram_reconciliations', 'reason'], ['central_telegram_reconciliations', 'resulting_state'],
      ['central_telegram_reconciliations', 'uq_central_reconciliation_attempt_decision'],
      ['central_telegram_reconciliations', 'fk_central_reconciliation_delivery'],
      ['central_telegram_reconciliations', 'fk_central_reconciliation_attempt'],
      ['central_telegram_reconciliations', 'fk_central_reconciliation_admin'],
    ],
  },
};

const ATTEMPT_COLUMNS = [
  ['id','bigint(20) unsigned','NO',null,'auto_increment'],['delivery_id','bigint(20) unsigned','NO',null,''],['attempt_number','int(10) unsigned','NO',null,''],
  ['claim_token','char(36)','NO',null,''],['worker_id','varchar(100)','NO',null,''],['claimed_at','datetime','NO','current_timestamp()',''],['lease_expires_at','datetime','NO',null,''],
  ['request_started_at','datetime','YES','NULL',''],['completed_at','datetime','YES','NULL',''],['outcome',"enum('not_started','in_flight','sent','failed','ambiguous','retry_scheduled','lease_expired')",'NO',"'not_started'",''],
  ['telegram_error_code','varchar(64)','YES','NULL',''],['telegram_message_id','varchar(32)','YES','NULL',''],['retry_decision',"enum('retry','no_retry')",'YES','NULL',''],['retry_after_seconds','int(10) unsigned','YES','NULL',''],
];
const DELIVERY_COLUMNS = [
  ['id','bigint(20) unsigned','NO',null,'auto_increment'],['event_id','varchar(150)','NO',null,''],['event_type','varchar(64)','NO',null,''],['destination_id','bigint(20) unsigned','NO',null,''],
  ['destination_name_snapshot','varchar(120)','NO',null,''],['chat_id_snapshot','varchar(32)','NO',null,''],['message_thread_id_snapshot','bigint(20) unsigned','NO',null,''],
  ['destination_version_snapshot','int(10) unsigned','NO',null,''],['bot_version_snapshot','int(10) unsigned','NO',null,''],['payload','longtext','NO',null,''],
  ['status',"enum('pending','processing','sent','retry_scheduled','failed','skipped')",'NO',"'pending'",''],['attempt_count','int(10) unsigned','NO','0',''],['max_attempts','int(10) unsigned','NO','5',''],
  ['next_retry_at','datetime','YES','NULL',''],['lease_owner','varchar(100)','YES','NULL',''],['lease_expires_at','datetime','YES','NULL',''],['last_error_category','varchar(64)','YES','NULL',''],
  ['last_error_message','varchar(255)','YES','NULL',''],['telegram_message_id','varchar(32)','YES','NULL',''],['created_at','datetime','NO','current_timestamp()',''],['updated_at','datetime','NO','current_timestamp()','on update current_timestamp()'],['delivered_at','datetime','YES','NULL',''],
];
const RECON_COLUMNS = [
  ['id','bigint(20) unsigned','NO',null,'auto_increment'],['delivery_id','bigint(20) unsigned','NO',null,''],['attempt_id','bigint(20) unsigned','NO',null,''],['admin_user_id','varchar(20)','NO',null,''],
  ['decision_type',"enum('confirmed_delivered','delivery_not_found','manual_retry_authorized')",'NO',null,''],['reason','varchar(1000)','NO',null,''],['duplicate_risk_acknowledged','tinyint(1)','NO','0',''],
  ['decision_at','datetime','NO','current_timestamp()',''],['resulting_state',"enum('confirmed','ambiguous','retry_authorized')",'NO',null,''],['correlation_id','varchar(128)','YES','NULL',''],
];
function index(name, unique, columns) { return { name, unique, type: 'BTREE', columns, subParts: columns.map(() => null), collations: columns.map(() => 'A') }; }
const attemptsIndexes = [index('PRIMARY',true,['id']),index('uq_central_delivery_attempt_number',true,['delivery_id','attempt_number']),index('uq_central_delivery_claim_token',true,['claim_token']),index('idx_central_delivery_attempt_history',false,['delivery_id','attempt_number'])];
const deliveryIndexes = [index('PRIMARY',true,['id']),index('uq_central_delivery_event_destination',true,['event_id','destination_id']),index('idx_central_delivery_claim',false,['status','next_retry_at','lease_expires_at','id']),index('idx_central_delivery_created',false,['created_at','id'])];
const reconIndexes = [index('PRIMARY',true,['id']),index('uq_central_reconciliation_attempt_decision',true,['attempt_id','decision_type']),index('idx_central_reconciliation_delivery',false,['delivery_id','id']),index('idx_central_reconciliation_admin',false,['admin_user_id','decision_at']),index('fk_central_reconciliation_attempt',false,['delivery_id','attempt_id'])];
const fk = (name, columns, refTable, refColumns) => ({ name, columns, refTable, refColumns, onDelete:'RESTRICT', onUpdate:'RESTRICT' });
const attemptsFks = [fk('fk_central_delivery_attempt_delivery',['delivery_id'],'central_telegram_deliveries',['id'])];
const reconFks = [fk('fk_central_reconciliation_delivery',['delivery_id'],'central_telegram_deliveries',['id']),fk('fk_central_reconciliation_attempt',['delivery_id','attempt_id'],'central_telegram_delivery_attempts',['delivery_id','id']),fk('fk_central_reconciliation_admin',['admin_user_id'],'users',['userid'])];
function expectedTable(columns,indexes,foreignKeys=[],checks=[]) {
  const constraints = [['PRIMARY','PRIMARY KEY'], ...indexes.filter(item=>item.unique && item.name!=='PRIMARY').map(item=>[item.name,'UNIQUE']), ...foreignKeys.map(item=>[item.name,'FOREIGN KEY'])].sort((a,b)=>a[0].localeCompare(b[0]));
  return { columns,indexes,foreignKeys,constraints,checks,engine:'InnoDB',collation:'utf8mb4_unicode_ci' };
}
const ATTEMPTS_V1=expectedTable(ATTEMPT_COLUMNS,attemptsIndexes,attemptsFks);
const ATTEMPTS_V2=expectedTable(ATTEMPT_COLUMNS.flatMap(c=>c[0]==='outcome'?[['outcome',"enum('not_started','in_flight','sent','failed','ambiguous','retry_scheduled','lease_expired','permanent_failure','retryable_failure')",'NO',"'not_started'",''],['http_status','smallint(5) unsigned','YES','NULL','']]:[c]),attemptsIndexes,attemptsFks);
const DELIVERY_V1=expectedTable(DELIVERY_COLUMNS,deliveryIndexes,[],['json_valid(payload)']);
const DELIVERY_V2=expectedTable(DELIVERY_COLUMNS.map(c=>c[0]==='status'?['status',"enum('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous')",'NO',"'pending'",'']:c),deliveryIndexes,[],['json_valid(payload)']);
const DELIVERY_V3=expectedTable(DELIVERY_COLUMNS.map(c=>c[0]==='status'?['status',"enum('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous','confirmed','retry_authorized')",'NO',"'pending'",'']:c),deliveryIndexes,[],['json_valid(payload)']);
const ATTEMPTS_V3=expectedTable(ATTEMPTS_V2.columns,attemptsIndexes.concat([index('uq_central_attempt_delivery_id',true,['delivery_id','id'])]),attemptsFks);
const RECON=expectedTable(RECON_COLUMNS,reconIndexes,reconFks);
const CENTRAL_BOT_CONFIG = expectedTable([
  ['singleton_id','tinyint(3) unsigned','NO',null,''],
  ['bot_id','varchar(32)','NO',null,''],
  ['bot_username','varchar(100)','NO',null,''],
  ['display_name','varchar(255)','YES','NULL',''],
  ['token_ciphertext','varchar(512)','YES','NULL',''],
  ['token_iv','varchar(64)','YES','NULL',''],
  ['token_tag','varchar(64)','YES','NULL',''],
  ['connection_status',"enum('connected','disconnected')",'NO',"'connected'",''],
  ['bot_version','int(10) unsigned','NO','1',''],
  ['created_at','datetime','NO','current_timestamp()',''],
  ['updated_at','datetime','NO','current_timestamp()','on update current_timestamp()'],
], [index('PRIMARY',true,['singleton_id'])], [], ['singleton_id=1']);

const ROUTING_DESTINATIONS = expectedTable([
  ['id','bigint(20) unsigned','NO',null,'auto_increment'],['display_name','varchar(120)','NO',null,''],['chat_id','varchar(32)','NO',null,''],
  ['message_thread_id','bigint(20) unsigned','NO',null,''],['description','varchar(500)','YES','NULL',''],['is_enabled','tinyint(1)','NO','1',''],
  ['destination_version','int(10) unsigned','NO','1',''],['created_at','datetime','NO','current_timestamp()',''],['updated_at','datetime','NO','current_timestamp()','on update current_timestamp()'],
], [index('PRIMARY',true,['id']),index('uq_central_destination_group_topic',true,['chat_id','message_thread_id']),index('idx_central_destination_enabled',false,['is_enabled'])]);
const ROUTING_SETTINGS = expectedTable([
  ['event_type','varchar(64)','NO',null,''],['is_enabled','tinyint(1)','NO','1',''],['updated_at','datetime','NO','current_timestamp()','on update current_timestamp()'],
], [index('PRIMARY',true,['event_type'])]);
const ROUTES = expectedTable([
  ['event_type','varchar(64)','NO',null,''],['destination_id','bigint(20) unsigned','NO',null,''],['is_enabled','tinyint(1)','NO','1',''],
  ['created_at','datetime','NO','current_timestamp()',''],['updated_at','datetime','NO','current_timestamp()','on update current_timestamp()'],
], [index('PRIMARY',true,['event_type','destination_id']),index('idx_central_route_destination',false,['destination_id'])],
[fk('fk_central_route_destination',['destination_id'],'central_telegram_destinations',['id'])]);
const UNROUTED_EVENTS = expectedTable([
  ['event_id','varchar(150)','NO',null,''],['event_type','varchar(64)','NO',null,''],['reason','varchar(64)','NO',"'NO_ENABLED_ROUTE'",''],['created_at','datetime','NO','current_timestamp()',''],
], [index('PRIMARY',true,['event_id','event_type'])]);

const CENTRAL_CONTRACTS = {
  'telegram_central_bot.sql': {
    tables: { central_telegram_bot_config: CENTRAL_BOT_CONFIG },
    baselines: { central_telegram_bot_config: null },
  },
  'telegram_central_routing.sql': {
    tables: {
      central_telegram_destinations: ROUTING_DESTINATIONS,
      central_telegram_event_route_settings: ROUTING_SETTINGS,
      central_telegram_event_routes: ROUTES,
      central_telegram_deliveries: DELIVERY_V1,
      central_telegram_unrouted_events: UNROUTED_EVENTS,
    },
    baselines: {
      central_telegram_destinations: null, central_telegram_event_route_settings: null, central_telegram_event_routes: null,
      central_telegram_deliveries: null, central_telegram_unrouted_events: null,
    },
    appliedVariants: [
      { central_telegram_destinations: ROUTING_DESTINATIONS, central_telegram_event_route_settings: ROUTING_SETTINGS, central_telegram_event_routes: ROUTES, central_telegram_deliveries: DELIVERY_V1, central_telegram_unrouted_events: UNROUTED_EVENTS },
      { central_telegram_destinations: ROUTING_DESTINATIONS, central_telegram_event_route_settings: ROUTING_SETTINGS, central_telegram_event_routes: ROUTES, central_telegram_deliveries: DELIVERY_V2, central_telegram_unrouted_events: UNROUTED_EVENTS },
      { central_telegram_destinations: ROUTING_DESTINATIONS, central_telegram_event_route_settings: ROUTING_SETTINGS, central_telegram_event_routes: ROUTES, central_telegram_deliveries: DELIVERY_V3, central_telegram_unrouted_events: UNROUTED_EVENTS },
    ],
  },
  'telegram_central_delivery_attempts.sql': { tables: { central_telegram_delivery_attempts: ATTEMPTS_V1, central_telegram_deliveries: DELIVERY_V1 }, baselines: { central_telegram_delivery_attempts: null, central_telegram_deliveries: DELIVERY_V1 }, appliedVariants: [
    { central_telegram_delivery_attempts: ATTEMPTS_V1, central_telegram_deliveries: DELIVERY_V1 },
    { central_telegram_delivery_attempts: ATTEMPTS_V2, central_telegram_deliveries: DELIVERY_V2 },
    { central_telegram_delivery_attempts: ATTEMPTS_V3, central_telegram_deliveries: DELIVERY_V3 },
  ] },
  'telegram_central_delivery_outcomes.sql': { tables: { central_telegram_delivery_attempts: ATTEMPTS_V2, central_telegram_deliveries: DELIVERY_V2 }, baselines: { central_telegram_delivery_attempts: null, central_telegram_deliveries: DELIVERY_V1 }, baselineVariants: [
    { central_telegram_delivery_attempts: null, central_telegram_deliveries: DELIVERY_V1 },
    { central_telegram_delivery_attempts: ATTEMPTS_V1, central_telegram_deliveries: DELIVERY_V1 },
  ], appliedVariants: [
    { central_telegram_delivery_attempts: ATTEMPTS_V2, central_telegram_deliveries: DELIVERY_V2 },
    { central_telegram_delivery_attempts: ATTEMPTS_V3, central_telegram_deliveries: DELIVERY_V3 },
  ] },
  'telegram_central_reconciliation.sql': { tables: { central_telegram_delivery_attempts: ATTEMPTS_V3, central_telegram_delivery_attempts_phase2: ATTEMPTS_V2, central_telegram_deliveries: DELIVERY_V3, central_telegram_reconciliations: RECON }, baselines: { central_telegram_delivery_attempts: null, central_telegram_delivery_attempts_phase2: null, central_telegram_deliveries: DELIVERY_V1, central_telegram_reconciliations: null }, baselineVariants: [
    { central_telegram_delivery_attempts: null, central_telegram_deliveries: DELIVERY_V1, central_telegram_reconciliations: null },
    { central_telegram_delivery_attempts: ATTEMPTS_V1, central_telegram_deliveries: DELIVERY_V1, central_telegram_reconciliations: null },
    { central_telegram_delivery_attempts: ATTEMPTS_V2, central_telegram_deliveries: DELIVERY_V2, central_telegram_reconciliations: null },
  ] },
};


function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'MIGRATION_FAILED';
}

function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];
    if (lineComment) {
      if (char === '\n') { lineComment = false; current += '\n'; }
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; index += 1; }
      else if (char === '\n') current += '\n';
      continue;
    }
    if (quote) {
      current += char;
      if (char === '\\' && quote !== '`' && next) { current += next; index += 1; }
      else if (char === quote && next === quote) { current += next; index += 1; }
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '-' && next === '-' && (index + 2 === sql.length || /\s/.test(sql[index + 2]))) { lineComment = true; index += 1; continue; }
    if (char === '#') { lineComment = true; continue; }
    if (char === '/' && next === '*' && sql[index + 2] === '!') throw new Error('Executable SQL comments are not supported in migration files');
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === '\'' || char === '"' || char === '`') { quote = char; current += char; continue; }
    if (char === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  if (quote || blockComment) throw new Error('Migration SQL has an unterminated quoted value or block comment');
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function migrationChecksum(sql) {
  return crypto.createHash('sha256').update(sql).digest('hex');
}

function schemaProbe([table, feature]) {
  const validIdentifier = (value) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(value);
  if (!validIdentifier(table) || !validIdentifier(feature)) throw new Error('Unsupported migration schema probe');
  const probe = (sql, params, evaluate = () => true) => ({ sql, params, evaluate });
  if (feature === 'table') {
    return probe('SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [table]);
  }
  if (feature === 'ambiguous_status' || feature === 'reconciliation_statuses' || feature === 'retry_outcomes') {
    const column = feature === 'retry_outcomes' ? 'outcome' : 'status';
    const baselines = feature === 'ambiguous_status'
      ? ["enum('pending','processing','sent','retry_scheduled','failed','skipped')"]
      : feature === 'reconciliation_statuses'
        ? [
          "enum('pending','processing','sent','retry_scheduled','failed','skipped')",
          "enum('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous')",
        ]
        : feature === 'retry_outcomes'
          ? ["enum('not_started','in_flight','sent','failed','ambiguous','retry_scheduled','lease_expired')"]
          : [];
    const expected = feature === 'ambiguous_status'
      ? "enum('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous')"
      : feature === 'reconciliation_statuses'
        ? "enum('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous','confirmed','retry_authorized')"
        : "enum('not_started','in_flight','sent','failed','ambiguous','retry_scheduled','lease_expired','permanent_failure','retryable_failure')";
    return probe('SELECT column_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, column], rows => {
      const row = rows[0];
      if (baselines.includes(row.column_type?.toLowerCase()) && row.is_nullable === 'NO' && row.column_default === (column === 'outcome' ? "'not_started'" : "'pending'")) return false;
      return row.column_type?.toLowerCase() === expected && row.is_nullable === 'NO' && row.column_default === (column === 'outcome' ? "'not_started'" : "'pending'") ? true : null;
    });
  }
  if (feature.startsWith('uq_') || feature === 'reconciliation_attempt_key') {
    const indexes = {
      uq_central_delivery_attempt_number: ['delivery_id,attempt_number', 1],
      uq_central_delivery_claim_token: ['claim_token', 1],
      uq_central_delivery_event_destination: ['event_id,destination_id', 1],
      uq_central_destination_group_topic: ['chat_id,message_thread_id', 1],
      uq_central_reconciliation_attempt_decision: ['attempt_id,decision_type', 1],
      reconciliation_attempt_key: ['delivery_id,id', 1],
    };
    const [columns, unique] = indexes[feature] || [];
    if (!columns) throw new Error('Unsupported migration schema probe');
    const name = feature === 'reconciliation_attempt_key' ? 'uq_central_attempt_delivery_id' : feature;
    return probe('SELECT index_name, non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_order FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? GROUP BY index_name, non_unique', [table, name], rows => {
      if (!rows[0]) return false;
      return rows[0].columns_in_order === columns && Number(rows[0].non_unique) === 1 - unique ? true : null;
    });
  }
  if (feature.startsWith('fk_')) {
    const foreignKeys = {
      fk_central_delivery_attempt_delivery: ['central_telegram_deliveries', 'delivery_id', 'id', 'RESTRICT', 'RESTRICT'],
      fk_central_route_destination: ['central_telegram_destinations', 'destination_id', 'id', 'RESTRICT', 'RESTRICT'],
      fk_central_reconciliation_delivery: ['central_telegram_deliveries', 'delivery_id', 'id', 'RESTRICT', 'RESTRICT'],
      fk_central_reconciliation_attempt: ['central_telegram_delivery_attempts', 'delivery_id,attempt_id', 'delivery_id,id', 'RESTRICT', 'RESTRICT'],
      fk_central_reconciliation_admin: ['users', 'admin_user_id', 'userid', 'RESTRICT', 'RESTRICT'],
    };
    const expected = foreignKeys[feature];
    if (!expected) throw new Error('Unsupported migration schema probe');
    return probe('SELECT k.constraint_name, k.referenced_table_name, GROUP_CONCAT(k.column_name ORDER BY k.ordinal_position) AS columns_in_order, GROUP_CONCAT(k.referenced_column_name ORDER BY k.ordinal_position) AS referenced_columns, r.update_rule, r.delete_rule FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ON r.constraint_schema = k.constraint_schema AND r.constraint_name = k.constraint_name WHERE k.constraint_schema = DATABASE() AND k.table_name = ? AND k.constraint_name = ? AND k.referenced_table_name IS NOT NULL GROUP BY k.constraint_name, k.referenced_table_name, r.update_rule, r.delete_rule', [table, feature], rows => {
      const row = rows[0];
      if (!row) return false;
      return row.referenced_table_name === expected[0] && row.columns_in_order === expected[1] && row.referenced_columns === expected[2] && row.update_rule === expected[3] && row.delete_rule === expected[4] ? true : null;
    });
  }
  const knownColumns = new Set(['display_name','chat_id','message_thread_id','event_type','destination_id','event_id','payload','delivery_id','claim_token','attempt_number','http_status','admin_user_id','attempt_id','decision_type','reason','resulting_state']);
  if (knownColumns.has(feature)) {
    return probe('SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?', [table, feature]);
  }
  throw new Error('Unsupported migration schema probe');
}

async function readTableContract(connection, tableName) {
  const [tables] = await connection.execute('SELECT engine, table_collation FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [tableName]);
  if (!tables.length) return null;
  const [columns] = await connection.execute('SELECT column_name, column_type, is_nullable, column_default, extra FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position', [tableName]);
  const [indexes] = await connection.execute('SELECT index_name, non_unique, seq_in_index, column_name, index_type, sub_part, collation FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? ORDER BY index_name, seq_in_index', [tableName]);
  const [tableConstraints] = await connection.execute("SELECT constraint_name, constraint_type FROM information_schema.table_constraints WHERE constraint_schema = DATABASE() AND table_name = ? AND constraint_type <> 'CHECK' ORDER BY constraint_name", [tableName]);
  const [checks] = await connection.execute("SELECT cc.constraint_name, cc.check_clause FROM information_schema.check_constraints cc JOIN information_schema.table_constraints tc ON tc.constraint_schema = cc.constraint_schema AND tc.constraint_name = cc.constraint_name WHERE tc.table_schema = DATABASE() AND tc.table_name = ? AND tc.constraint_type = 'CHECK'", [tableName]);
  const [foreignKeys] = await connection.execute('SELECT k.constraint_name, k.column_name, k.referenced_table_name, k.referenced_column_name, k.ordinal_position, r.update_rule, r.delete_rule FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ON r.constraint_schema = k.constraint_schema AND r.constraint_name = k.constraint_name WHERE k.constraint_schema = DATABASE() AND k.table_name = ? AND k.referenced_table_name IS NOT NULL ORDER BY k.constraint_name, k.ordinal_position', [tableName]);
  const indexMap = new Map();
  for (const row of indexes) {
    if (!indexMap.has(row.index_name)) indexMap.set(row.index_name, { name: row.index_name, unique: Number(row.non_unique) === 0, type: row.index_type, columns: [], subParts: [], collations: [] });
    indexMap.get(row.index_name).columns.push(row.column_name);
    indexMap.get(row.index_name).subParts.push(row.sub_part);
    indexMap.get(row.index_name).collations.push(row.collation);
  }
  const fkMap = new Map();
  for (const row of foreignKeys) {
    if (!fkMap.has(row.constraint_name)) fkMap.set(row.constraint_name, { name: row.constraint_name, columns: [], refTable: row.referenced_table_name, refColumns: [], onDelete: row.delete_rule, onUpdate: row.update_rule });
    const item = fkMap.get(row.constraint_name);
    item.columns.push(row.column_name);
    item.refColumns.push(row.referenced_column_name);
  }
  return {
    engine: tables[0].engine,
    collation: tables[0].table_collation,
    columns: columns.map(row => [row.column_name, row.column_type.toLowerCase(), row.is_nullable, row.column_default, row.extra || '']),
    indexes: [...indexMap.values()].sort((a,b) => a.name.localeCompare(b.name)),
    foreignKeys: [...fkMap.values()].sort((a,b) => a.name.localeCompare(b.name)),
    constraints: tableConstraints.map(row => [row.constraint_name, row.constraint_type]).sort((a,b) => a[0].localeCompare(b[0])),
    checks: [...new Map(checks.map(row => {
      if (typeof row.constraint_name !== 'string' || typeof row.check_clause !== 'string') throw new Error('Malformed CHECK metadata');
      const expression = row.check_clause.toLowerCase().replace(/`/g, '').replace(/\s+/g, '');
      return [`${row.constraint_name}\u0000${expression}`, expression];
    })).values()].sort(),
  };
}

function contractMatches(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify({
    engine: expected.engine,
    collation: expected.collation,
    columns: expected.columns,
    indexes: expected.indexes.slice().sort((a,b) => a.name.localeCompare(b.name)),
    foreignKeys: expected.foreignKeys.slice().sort((a,b) => a.name.localeCompare(b.name)),
    constraints: expected.constraints,
    checks: expected.checks,
  });
}

function isPartialTableContract(actual, expected) {
  if (!actual || actual.engine !== expected.engine || actual.collation !== expected.collation) return false;
  const columns = new Map(expected.columns.map(column => [column[0], column]));
  if (actual.columns.some(column => JSON.stringify(column) !== JSON.stringify(columns.get(column[0])))) return false;
  const indexes = new Map(expected.indexes.map(item => [item.name, item]));
  if (actual.indexes.some(item => JSON.stringify(item) !== JSON.stringify(indexes.get(item.name)))) return false;
  const foreignKeys = new Map(expected.foreignKeys.map(item => [item.name, item]));
  if (actual.foreignKeys.some(item => JSON.stringify(item) !== JSON.stringify(foreignKeys.get(item.name)))) return false;
  const expectedCounts = [expected.columns.length, expected.indexes.length, expected.foreignKeys.length, expected.constraints.length, expected.checks.length];
  const actualCounts = [actual.columns.length, actual.indexes.length, actual.foreignKeys.length, actual.constraints.length, actual.checks.length];
  return actualCounts.every((count, index) => count <= expectedCounts[index]) && actualCounts.some((count, index) => count < expectedCounts[index]);
}

async function inspectCentralContract(connection, fileName) {
  const config = CENTRAL_CONTRACTS[fileName];
  const expected = config.tables;
  const actual = {};
  try {
    for (const tableName of new Set(Object.keys(expected).map(name => name.replace(/_phase2$/, '')))) actual[tableName] = await readTableContract(connection, tableName);
  } catch {
    return 'ambiguous';
  }
  const finalNames = Object.keys(expected).filter(name => !name.endsWith('_phase2'));
  const appliedVariants = config.appliedVariants || [Object.fromEntries(finalNames.map(name => [name, expected[name]]))];
  if (appliedVariants.some(contract => finalNames.every(name => contract[name] && actual[name] && contractMatches(actual[name], contract[name])))) return 'applied';
  const baselines = config.baselineVariants || [config.baselines];
  const matchesBaseline = baseline => Object.entries(baseline).every(([name, contract]) => contract === null ? actual[name] === null : actual[name] && contractMatches(actual[name], contract));
  if (baselines.some(matchesBaseline)) return 'unapplied';
  const knownPartial = baselines.some(baseline => Object.entries(baseline).every(([name, base]) => {
    const target = expected[name];
    if (base === null) return actual[name] === null || contractMatches(actual[name], target) || isPartialTableContract(actual[name], target);
    return actual[name] && (contractMatches(actual[name], base) || contractMatches(actual[name], target) || isPartialTableContract(actual[name], target));
  }));
  if (knownPartial) return 'partial';
  return 'ambiguous';
}

async function inspectMigration(connection, fileName, migrations = CENTRAL_MIGRATIONS) {
  if (CENTRAL_CONTRACTS[fileName]) return inspectCentralContract(connection, fileName);
  const spec = migrations[fileName];
  if (!spec) return 'ambiguous';
  const results = [];
  for (const item of spec.schema) {
    const probe = schemaProbe(item);
    let rows;
    try { [rows] = await connection.execute(probe.sql, probe.params); }
    catch { return 'ambiguous'; }
    if (!rows.length) results.push(false);
    else {
      try { const result = probe.evaluate(rows); results.push(result === true ? true : result === false ? false : null); }
      catch { return 'ambiguous'; }
    }
  }
  if (results.includes(null)) return 'ambiguous';
  const present = results.filter(Boolean).length;
  if (present === 0) return 'unapplied';
  if (present === results.length) return 'applied';
  return 'partial';
}
async function main(options = {}) {
  const fileArg = options.fileName ?? process.argv[2];
  const logger = options.logger || console;
  if (!fileArg) throw new Error('Migration file name is required');
  const fileName = path.basename(fileArg);
  const filePath = path.join(__dirname, fileName);
  if (!fs.existsSync(filePath)) throw new Error('Migration file was not found');
  const sql = (options.readMigrationFile || ((target) => fs.readFileSync(target, 'utf8')))(filePath);
  const statements = splitSqlStatements(sql);
  if (!statements.length) throw new Error('Migration file contains no SQL statements');

  const spec = options.centralMigrations ? options.centralMigrations[fileName] : CENTRAL_MIGRATIONS[fileName];
  if (spec && migrationChecksum(sql) !== spec.checksum) {
    logger.error(`[migrate] ${fileName}: checksum mismatch; restore reviewed migration contents and inspect schema manually`);
    return { ok: false, state: 'checksum_drift' };
  }

  const testTarget = options.targetKind === 'migrationTest';
  const configParser = testTarget ? parseMigrationTestConfig : parseMigrationConfig;
  const configLoader = testTarget ? loadMigrationTestConfig : loadMigrationConfig;
  const config = options.config
    ? configParser(testTarget ? {
      DB_MIGRATION_TEST_HOST: options.config.host,
      DB_MIGRATION_TEST_PORT: String(options.config.port),
      DB_MIGRATION_TEST_NAME: options.config.database,
      DB_MIGRATION_TEST_USER: options.config.user,
      DB_MIGRATION_TEST_PASSWORD: options.config.password,
    } : {
      DB_MIGRATION_HOST: options.config.host,
      DB_MIGRATION_PORT: String(options.config.port),
      DB_MIGRATION_NAME: options.config.database,
      DB_MIGRATION_USER: options.config.user,
      DB_MIGRATION_PASSWORD: options.config.password,
    })
    : (options.loadConfig || configLoader)();

  let connection;
  try {
    connection = await (options.createConnection || mysql.createConnection)({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      multipleStatements: false,
    });
    if (testTarget) {
      const [identityRows] = await connection.query('SELECT CURRENT_USER() AS authenticated_account, DATABASE() AS selected_database');
      const identity = identityRows?.[0];
      if (!identity || identity.authenticated_account !== 'mecha_migration_test@127.0.0.1' || identity.selected_database !== 'project_management_migration_test') {
        logger.error('[migrate] migration test connection identity mismatch; no DDL executed');
        return { ok: false, state: 'identity_mismatch' };
      }
    }
    if (spec) {
      const state = await (options.inspectMigration || inspectMigration)(connection, fileName, options.centralMigrations || CENTRAL_MIGRATIONS);
      let prerequisite = spec.dependsOn;
      while (prerequisite) {
        if (await (options.inspectMigration || inspectMigration)(connection, prerequisite, options.centralMigrations || CENTRAL_MIGRATIONS) !== 'applied') {
          logger.error(`[migrate] ${fileName}: prerequisite ${prerequisite} is not fully applied; inspect schema before proceeding`);
          return { ok: false, state: 'dependency_blocked' };
        }
        prerequisite = CENTRAL_MIGRATIONS[prerequisite]?.dependsOn;
      }
      if (state === 'applied') {
        logger.info(`[migrate] ${fileName}: verified already applied; checksum ${spec.checksum}`);
        return { ok: true, state };
      }
      if (state !== 'unapplied') {
        logger.error(`[migrate] ${fileName}: schema is ${state}; do not rerun. Inspect: ${spec.schema.map((item) => `${item[0]}.${item[1]}`).join(', ')}`);
        return { ok: false, state };
      }
    }

    logger.info(`[migrate] applying ${fileName} (${statements.length} statements)`);
    for (let index = 0; index < statements.length; index += 1) {
      try {
        await connection.query(statements[index]);
      } catch (error) {
        const state = spec ? await (options.inspectMigration || inspectMigration)(connection, fileName, options.centralMigrations || CENTRAL_MIGRATIONS).catch(() => 'unknown') : 'unknown';
        logger.error(`[migrate] ${fileName} statement ${index + 1}/${statements.length} failed (${safeErrorCode(error)}); MariaDB DDL may already be committed; schema state=${state}; inspect before rerun`);
        return { ok: false, state: state === 'unknown' ? 'manual_inspection_required' : state, statementIndex: index + 1 };
      }
    }
    if (spec) {
      const state = await (options.inspectMigration || inspectMigration)(connection, fileName, options.centralMigrations || CENTRAL_MIGRATIONS);
      if (state !== 'applied') {
        logger.error(`[migrate] ${fileName}: statements completed but schema verification is ${state}; inspect before rerun`);
        return { ok: false, state };
      }
    }
    logger.info(`[migrate] complete ${fileName}${spec ? ` (checksum ${spec.checksum})` : ''}`);
    return { ok: true, state: 'applied' };
  } catch (error) {
    logger.error(`[migrate] ${fileName} failed (${safeErrorCode(error)}); inspect schema before rerun`);
    return { ok: false, state: 'manual_inspection_required' };
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

if (require.main === module) {
  main().then((result) => {
    if (!result.ok) process.exitCode = 1;
  }).catch((error) => {
    const message = error?.code === 'MIGRATION_CONFIG_INVALID' ? error.message : 'Migration command failed before connecting';
    console.error(`[migrate] ${message}`);
    process.exitCode = 1;
  });
}

module.exports = { main, splitSqlStatements, migrationChecksum, inspectMigration, readTableContract, contractMatches, CENTRAL_CONTRACTS, CENTRAL_MIGRATIONS };
