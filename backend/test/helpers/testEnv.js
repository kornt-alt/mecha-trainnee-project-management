// backend/test/helpers/testEnv.js — ค่า .env หลอกสำหรับเทส (dotenv ไม่ทับค่าที่ตั้งไว้แล้ว)
// ⚠️ require เป็นบรรทัดแรกของเทสที่โหลด db/pool — ชี้ไปพอร์ตที่ไม่มีใครฟัง เทสที่ลืม mock จะได้ไม่ไปโดน DB จริงใน .env
'use strict';

Object.assign(process.env, {
  DB_HOST: '127.0.0.1', DB_PORT: '1', DB_USER: 'test', DB_PASSWORD: '', DB_NAME: 'test_only', JWT_SECRET: 'test-only-secret',
  TELEGRAM_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  TELEGRAM_POLLING_WORKER_ENABLED: 'false', TELEGRAM_DELIVERY_WORKER_ENABLED: 'false', TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: 'false',
});
