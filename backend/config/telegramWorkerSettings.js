// backend/config/telegramWorkerSettings.js — Parses validated Telegram worker settings
'use strict';

function parseBooleanSetting(source, name, fallback) {
  const value = source[name];
  if (value === undefined || String(value).trim() === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`Invalid ${name}: expected true or false`);
}

function parseIntegerSetting(source, name, fallback, minimum, maximum) {
  const value = source[name];
  if (value === undefined || String(value).trim() === '') return fallback;
  const normalized = String(value).trim();
  if (!/^\d+$/.test(normalized)) throw new Error(`Invalid ${name}: expected an integer`);
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`Invalid ${name}: expected ${minimum} through ${maximum}`);
  }
  return parsed;
}

function parseTelegramWorkerSettings(source = {}) {
  return {
    TELEGRAM_POLLING_WORKER_ENABLED: parseBooleanSetting(source, 'TELEGRAM_POLLING_WORKER_ENABLED', false),
    TELEGRAM_DELIVERY_WORKER_ENABLED: parseBooleanSetting(source, 'TELEGRAM_DELIVERY_WORKER_ENABLED', false),
    TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: parseBooleanSetting(source, 'TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED', false),
    TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: parseIntegerSetting(source, 'TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS', 30000, 1000, 120000),
    TELEGRAM_POLLING_INTERVAL_MS: parseIntegerSetting(source, 'TELEGRAM_POLLING_INTERVAL_MS', 2000, 1000, 60000),
    TELEGRAM_POLLING_CONCURRENCY: parseIntegerSetting(source, 'TELEGRAM_POLLING_CONCURRENCY', 5, 1, 5),
    TELEGRAM_DELIVERY_INTERVAL_MS: parseIntegerSetting(source, 'TELEGRAM_DELIVERY_INTERVAL_MS', 15000, 1000, 300000),
    TELEGRAM_DELIVERY_CONCURRENCY: parseIntegerSetting(source, 'TELEGRAM_DELIVERY_CONCURRENCY', 3, 1, 10),
    TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS: parseIntegerSetting(source, 'TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS', 15000, 1000, 300000),
    TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY: parseIntegerSetting(source, 'TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY', 2, 1, 10),
  };
}

module.exports = { parseTelegramWorkerSettings };
