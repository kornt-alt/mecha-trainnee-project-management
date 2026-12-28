// backend/worker.js — โปรเซสแยกที่ส่งข้อความ Telegram จากคิวใน DB (API ไม่ส่งเอง)
//
// npm run worker          = เปิดตาม TELEGRAM_*_WORKER_ENABLED ใน .env
// npm run worker:central  = Bot กลางอย่างเดียว ไม่สนค่าใน .env
'use strict';

const { createTelegramWorkerRuntime } = require('./services/telegramWorkerRuntime');

const log = (level, event, fields = {}) => {
  console[level](JSON.stringify({ timestamp: new Date().toISOString(), level, component: 'telegram-worker', event, ...fields }));
};
const CENTRAL_ONLY = {
  TELEGRAM_POLLING_WORKER_ENABLED: false, TELEGRAM_DELIVERY_WORKER_ENABLED: false, TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: true,
};

async function main(options = {}) {
  const centralOnly = options.mode === 'central-only' || process.argv.includes('--central-only');
  const config = { ...(options.env || require('./config/env')), ...(centralOnly ? CENTRAL_ONLY : {}) };
  if (!config.TELEGRAM_POLLING_WORKER_ENABLED && !config.TELEGRAM_DELIVERY_WORKER_ENABLED && !config.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED) {
    log('info', 'workers_disabled');
    return { enabled: false };
  }
  // กุญแจผิด / ว่าง = ถอดรหัส token ไม่ได้ทุกแถว — หยุดตั้งแต่ต้นดีกว่าปล่อยให้คิวล้มทีละรายการ
  try {
    require('./utils/telegramTokenCrypto').resolveEncryptionKey(config.TELEGRAM_TOKEN_ENCRYPTION_KEY || '');
  } catch {
    log('error', 'encryption_key_invalid', { field: 'TELEGRAM_TOKEN_ENCRYPTION_KEY' });
    process.exitCode = 1;
    return { enabled: true, failed: true };
  }

  const db = options.pool || require('./db/pool');
  const runtime = createTelegramWorkerRuntime({
    config,
    ping: db.ping,
    closePool: db.close || (() => db.pool.end()),
    createPollingWorker: options.createPollingWorker || require('./services/telegramPollingWorker').createTelegramPollingWorker,
    createDeliveryWorker: options.createDeliveryWorker || require('./services/telegramDeliveryWorker').createTelegramDeliveryWorker,
    createCentralDeliveryWorker: options.createCentralDeliveryWorker
      || require('./services/centralTelegramDeliveryWorker').createCentralTelegramDeliveryWorker,
    logger: options.logger || console,
    signalSource: options.signalSource || process,
    sleep: options.sleep,
    forceExit: options.forceExit || ((code) => process.exit(code)),
  });
  try {
    await runtime.start();
    return runtime;
  } catch {
    process.exitCode = 1; // runtime log สาเหตุไว้แล้ว
    return { enabled: true, failed: true };
  }
}

if (require.main === module) {
  main().catch(() => {
    log('error', 'worker_process_failed', { code: 'INITIALIZATION_FAILED' });
    process.exitCode = 1;
  });
}

module.exports = { main };
