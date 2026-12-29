// backend/config/env.js — ที่เดียวที่อ่าน process.env
//
// ค่าที่ขาดไม่ได้ให้ fail fast ตั้งแต่ตอน start ไม่ใช่รอให้ request แรกพัง
// เพิ่มค่าใหม่ใน .env เมื่อไหร่ ให้เพิ่มที่ไฟล์นี้ + .env.example ด้วยเสมอ (ห้ามอ่าน process.env ที่ไฟล์อื่น)
'use strict';

const path = require('path');

const { parseTelegramWorkerSettings } = require('./telegramWorkerSettings');

require('dotenv').config();

// DB_PASSWORD ไม่อยู่ในลิสต์เพราะ user ที่ตั้งแบบไม่มีรหัสผ่านก็มีจริง
// JWT_SECRET ห้ามมีค่า default ที่เดาได้ (บทเรียนจาก MECHA1_DAILY_RECORD)
const REQUIRED = ['DB_HOST', 'DB_USER', 'DB_NAME', 'JWT_SECRET'];

const missing = REQUIRED.filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(`[env] ขาดค่าใน backend/.env : ${missing.join(', ')}`);
  console.error('[env] ดูเทมเพลตได้ที่ backend/.env.example');
  process.exit(1);
}

const env = {
  PORT: parseInt(process.env.PORT, 10) || 3011,

  // prefix ที่แอปถูก mount ไว้หลัง Apache reverse proxy
  // ⚠️ ต้องตรงกับ APP_BASE ใน frontend/src/utils/config.js และ homepage ใน frontend/package.json
  APP_BASE: (process.env.APP_BASE || '/PROJECT-MANAGEMENT').replace(/\/+$/, ''),

  // Database (MariaDB)
  DB_HOST: process.env.DB_HOST,
  DB_PORT: parseInt(process.env.DB_PORT, 10) || 3306,
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD || '',
  DB_NAME: process.env.DB_NAME,
  DB_POOL_MAX: parseInt(process.env.DB_POOL_MAX, 10) || 10,

  // ลายเซ็น JWT — เปลี่ยนค่านี้ = ทุกคนต้อง login ใหม่
  JWT_SECRET: process.env.JWT_SECRET,
  // อายุ token (ชั่วโมง) — 12 = หนึ่งกะ
  JWT_HOURS: Number(process.env.JWT_HOURS) > 0 ? Number(process.env.JWT_HOURS) : 12,

  CORS_ORIGINS: (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',').map((origin) => origin.trim()).filter(Boolean),

  // ความลับที่ตั้งไว้ฝั่ง GitHub / GitLab / Gitea ตอนสร้าง webhook (routes/integrations.js) — ว่าง = ปิด webhook (ตอบ 503)
  GIT_WEBHOOK_SECRET: process.env.GIT_WEBHOOK_SECRET || '',

  // โฟลเดอร์เก็บไฟล์แนบของงาน (routes/attachments.js) — แบบเดียวกับโปรเจกต์อื่นบนเครื่อง Linux (DIGITAL_DRAWING_MECHA1)
  // path สัมพัทธ์คิดจากโฟลเดอร์ backend/ ไม่ใช่โฟลเดอร์ที่สั่งรัน · ไม่ใส่ = ../uploads (นอก backend, git-ignored)
  UPLOAD_PATH: path.resolve(__dirname, '..', process.env.UPLOAD_PATH || '../uploads'),

  // กุญแจเข้ารหัส Telegram Bot Token ใน DB (Base64 ของ 32 bytes) — ว่าง = ปิดระบบ Telegram ทั้งหมด (/telegram ตอบ 503 · ไม่สร้างคิวส่ง)
  TELEGRAM_TOKEN_ENCRYPTION_KEY: process.env.TELEGRAM_TOKEN_ENCRYPTION_KEY || '',
  // TELEGRAM_*_ENABLED / _INTERVAL_MS / _CONCURRENCY ใช้เฉพาะ worker.js (โปรเซสแยก)
  ...parseTelegramWorkerSettings(process.env),
};

module.exports = env;
