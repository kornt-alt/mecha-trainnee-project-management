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
