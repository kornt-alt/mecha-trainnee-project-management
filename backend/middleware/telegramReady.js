// backend/middleware/telegramReady.js — ระบบ Telegram เปิดใช้หรือยัง (มี TELEGRAM_TOKEN_ENCRYPTION_KEY ที่ถูกต้องใน .env)
'use strict';

const { AppError } = require('./errorHandler');
const { resolveEncryptionKey } = require('../utils/telegramTokenCrypto');

const isTelegramEnabled = () => {
  try { resolveEncryptionKey(); return true; } catch { return false; }
};

const telegramReady = (_req, _res, next) => next(isTelegramEnabled()
  ? undefined
  : new AppError('ระบบ Telegram ยังไม่เปิดใช้ — ผู้ดูแลต้องตั้ง TELEGRAM_TOKEN_ENCRYPTION_KEY ใน backend/.env', 503));

module.exports = { isTelegramEnabled, telegramReady };
