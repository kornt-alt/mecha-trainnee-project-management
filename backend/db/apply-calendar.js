// Calendar-only installer: deliberately independent of the numbered migration ledger.
'use strict';
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const target = process.argv[process.argv.indexOf('--database') + 1];
if (!target) throw new Error('ต้องระบุ --database <database-name>');
if (target === process.env.DB_NAME && !process.argv.includes('--allow-live')) throw new Error('ปฏิเสธฐานข้อมูลที่ตั้งค่าไว้ ต้องระบุ --allow-live');
const normalizeType = (value) => value.replace(/\(\d+\)/g, '');
const expectedColumns = {
  id: ['int unsigned', 'NO'], title: ['varchar(200)', 'NO'], date: ['date', 'NO'], description: ['varchar(2000)', 'YES'],
  created_by: ['varchar(20)', 'YES'], created_at: ['datetime', 'NO'], updated_at: ['datetime(6)', 'YES'],
};
const expectedIndexes = { PRIMARY: [['id', 0]], uq_company_holidays_date_title: [['date', 0], ['title', 0]], idx_company_holidays_date: [['date', 1]] };
const sql = fs.readFileSync(path.join(__dirname, 'migrations/010_company_holidays.sql'), 'utf8').replace(/^--.*\n/, '').trim().replace(/;$/, '');
const check = async (db) => {
  const [tables] = await db.execute("SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='company_holidays'");
  const [users] = await db.execute("SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='userid' AND DATA_TYPE='varchar' AND CHARACTER_MAXIMUM_LENGTH=20 AND IS_NULLABLE='NO'");
  if (!Number(users[0].n)) throw new Error('incompatible users(userid): expected NOT NULL VARCHAR(20)');
  if (!Number(tables[0].n)) return false;
  const [columns] = await db.execute("SELECT COLUMN_NAME,LOWER(COLUMN_TYPE) type,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='company_holidays'");
  for (const [name, [type, nullable]] of Object.entries(expectedColumns)) { const got = columns.find((c) => c.COLUMN_NAME === name); if (!got || normalizeType(got.type) !== normalizeType(type) || got.IS_NULLABLE !== nullable) throw new Error(`incompatible company_holidays column: ${name}`); }
  const [indexes] = await db.execute("SELECT INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='company_holidays' ORDER BY INDEX_NAME,SEQ_IN_INDEX");
  for (const [name, parts] of Object.entries(expectedIndexes)) { const got = indexes.filter((i) => i.INDEX_NAME === name).map((i) => [i.COLUMN_NAME, Number(i.NON_UNIQUE)]); if (JSON.stringify(got) !== JSON.stringify(parts)) throw new Error(`incompatible company_holidays index: ${name}`); }
  const [fks] = await db.execute("SELECT k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS r JOIN information_schema.KEY_COLUMN_USAGE k USING (CONSTRAINT_SCHEMA,CONSTRAINT_NAME) WHERE r.CONSTRAINT_SCHEMA=DATABASE() AND k.TABLE_NAME='company_holidays' AND k.COLUMN_NAME='created_by'");
  if (fks.length !== 1 || fks[0].REFERENCED_TABLE_NAME !== 'users' || fks[0].REFERENCED_COLUMN_NAME !== 'userid' || fks[0].DELETE_RULE !== 'SET NULL') throw new Error('incompatible company_holidays created_by foreign key');
  return true;
};
(async () => { const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER, password: process.env.DB_PASSWORD || '', database: target, multipleStatements: false }); try { if (await check(db)) { console.log('Calendar schema already compatible; no changes made'); return; } await db.execute(sql); if (!(await check(db))) throw new Error('Calendar schema was not created'); console.log('Calendar schema installed'); } finally { await db.end(); } })().catch((e) => { console.error(`[calendar-migrate] ${e.message}`); process.exitCode = 1; });
