// backend/db/pool.js — mysql2 pool + helper (ลอกจาก MECHA2_QC_GAUGE_SYSTEM)
//
// กติกา: เรียกผ่าน query() / execute() เท่านั้น ห้าม require('mysql2') ตรง ๆ ที่อื่น
// (ยกเว้น db/migrate.js ที่ต้องมี connection ของตัวเอง)
'use strict';

const mysql = require('mysql2/promise');
const env = require('../config/env');
const { resolveRuntimeDatabaseConfig } = require('../config/runtimeDatabase');
const { validateRuntimeConnectionIdentity } = require('../services/runtimeDatabaseIdentity');
const { createIdentityCheckedPool } = require('../services/identityCheckedDatabasePool');
const { createTransactionRunner } = require('../services/transactionRunner');
const runtimeDatabase = resolveRuntimeDatabaseConfig(env);
const driverPool = mysql.createPool({
  ...runtimeDatabase,
  waitForConnections: true,
  connectionLimit: env.DB_POOL_MAX,
  queueLimit: 0,
  charset: 'utf8mb4_unicode_ci',
  // ⚠️ ห้ามเปิด multipleStatements ที่ pool หลัก — db/migrate.js สร้าง connection ของตัวเองต่างหาก
  multipleStatements: false,
});

const pool = createIdentityCheckedPool(driverPool, runtimeDatabase, validateRuntimeConnectionIdentity);
const { query, execute, verifyIdentity } = pool;

let closePromise = null;
const close = () => {
  if (!closePromise) closePromise = driverPool.end();
  return closePromise;
};

const withTx = createTransactionRunner(() => pool.getConnection());

// เช็คตอน start ว่าต่อ DB ได้ — คืน error message หรือ null
const ping = async () => {
  try { await query('SELECT 1'); return null; }
  catch (error) { return error?.code === 'DB_IDENTITY_CHECK_FAILED' ? 'DB_IDENTITY_CHECK_FAILED' : 'DB_CONNECTION_FAILED'; }
};

pool.end = close;
module.exports = { pool, query, execute, withTx, ping, close, verifyIdentity };
