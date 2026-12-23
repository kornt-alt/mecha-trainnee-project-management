// backend/config/env.js — ที่เดียวที่อ่าน process.env
//
// ค่าที่ขาดไม่ได้ให้ fail fast ตั้งแต่ตอน start ไม่ใช่รอให้ request แรกพัง
// เพิ่มค่าใหม่ใน .env เมื่อไหร่ ให้เพิ่มที่ไฟล์นี้ + .env.example ด้วยเสมอ (ห้ามอ่าน process.env ที่ไฟล์อื่น)
'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { loadRuntimeEnvironment } = require('./runtimeEnvironment');
const { parseTelegramWorkerSettings } = require('./telegramWorkerSettings');
const source = loadRuntimeEnvironment();

// DB_PASSWORD ไม่อยู่ในลิสต์เพราะ user ที่ตั้งแบบไม่มีรหัสผ่านก็มีจริง
// JWT_SECRET ห้ามมีค่า default ที่เดาได้ (บทเรียนจาก MECHA1_DAILY_RECORD)
const runtimeMode = source.DB_RUNTIME_MODE || 'development';
const databaseRequired = runtimeMode === 'production'
  ? ['DB_PRODUCTION_HOST', 'DB_PRODUCTION_PORT', 'DB_PRODUCTION_USER', 'DB_PRODUCTION_PASSWORD', 'DB_PRODUCTION_NAME', 'DB_PRODUCTION_TLS_CA']
  : ['DB_HOST', 'DB_USER', 'DB_NAME'];
const REQUIRED = [...databaseRequired, 'JWT_SECRET'];

const missing = REQUIRED.filter((key) => !source[key]);
if (missing.length > 0) {
  console.error(`[env] ขาดค่าใน backend/.env : ${missing.join(', ')}`);
  console.error('[env] ดูเทมเพลตได้ที่ backend/.env.example');
  process.exit(1);
}

const env = {
  PORT: parseInt(source.PORT, 10) || 3011,

  // prefix ที่แอปถูก mount ไว้หลัง Apache reverse proxy
  // ⚠️ ต้องตรงกับ APP_BASE ใน frontend/src/utils/config.js และ homepage ใน frontend/package.json
  APP_BASE: (source.APP_BASE || '/PROJECT-MANAGEMENT').replace(/\/+$/, ''),

  // Database (MariaDB)
  DB_RUNTIME_MODE: source.DB_RUNTIME_MODE || 'development',
  DB_HOST: source.DB_HOST,
  DB_PORT: parseInt(source.DB_PORT, 10) || 3306,
  DB_USER: source.DB_USER,
  DB_PASSWORD: source.DB_PASSWORD || '',
  DB_NAME: source.DB_NAME,
  DB_PRODUCTION_HOST: source.DB_PRODUCTION_HOST,
  DB_PRODUCTION_PORT: source.DB_PRODUCTION_PORT,
  DB_PRODUCTION_USER: source.DB_PRODUCTION_USER,
  DB_PRODUCTION_PASSWORD: source.DB_PRODUCTION_PASSWORD,
  DB_PRODUCTION_NAME: source.DB_PRODUCTION_NAME,
  DB_PRODUCTION_TLS_CA: source.DB_PRODUCTION_TLS_CA,
  DB_PRODUCTION_TLS_VERIFY: source.DB_PRODUCTION_TLS_VERIFY,
  DB_POOL_MAX: parseInt(source.DB_POOL_MAX, 10) || 10,

  // ลายเซ็น JWT — เปลี่ยนค่านี้ = ทุกคนต้อง login ใหม่
  JWT_SECRET: source.JWT_SECRET,
  // อายุ token (ชั่วโมง) — 12 = หนึ่งกะ
  JWT_HOURS: Number(source.JWT_HOURS) > 0 ? Number(source.JWT_HOURS) : 12,

  // กุญแจเข้ารหัส Telegram Bot Token (Base64 ของ 32 bytes — ตรวจสอบแบบ fail-closed ใน telegramTokenCrypto.js)
  TELEGRAM_TOKEN_ENCRYPTION_KEY: source.TELEGRAM_TOKEN_ENCRYPTION_KEY || '',

  ...parseTelegramWorkerSettings(source),
};

module.exports = env;
