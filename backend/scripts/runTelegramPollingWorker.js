// backend/scripts/runTelegramPollingWorker.js — Starts only the explicitly requested local polling worker.
'use strict';

async function runPollingWorker(startWorker) {
  process.env.TELEGRAM_POLLING_WORKER_ENABLED = 'true';
  process.env.TELEGRAM_DELIVERY_WORKER_ENABLED = 'false';
  const start = startWorker || require('../worker').main;
  return start();
}

if (require.main === module) {
  runPollingWorker().catch(() => {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      component: 'telegram-worker',
      event: 'polling_worker_process_failed',
      code: 'INITIALIZATION_FAILED',
    }));
    process.exitCode = 1;
  });
}

module.exports = { runPollingWorker };
