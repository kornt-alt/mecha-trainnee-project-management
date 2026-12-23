// backend/services/telegramWorkerRuntime.js — Orchestrates explicitly enabled Telegram workers
'use strict';

const DB_READY_ATTEMPTS = 5;
const DB_RETRY_BASE_MS = 250;
const DB_RETRY_MAX_MS = 2000;

function safeErrorFields(error) {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
    ? error.code
    : undefined;
  const name = typeof error?.name === 'string' && /^[A-Za-z]+Error$/.test(error.name)
    ? error.name
    : 'WorkerError';
  return { name, ...(code ? { code } : {}) };
}

function createTelegramWorkerRuntime({
  config,
  ping,
  verifyIdentity,
  closePool,
  createPollingWorker,
  createDeliveryWorker,
  createCentralDeliveryWorker = () => ({ start: async () => true, stop: async () => true }),
  logger = console,
  signalSource = process,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  forceExit = () => {},
}) {
  const workers = [];
  let startPromise = null;
  let shutdownPromise = null;
  let stopping = false;
  let started = false;
  let handlers = null;

  function log(level, event, fields = {}) {
    const record = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      component: 'telegram-worker',
      event,
      ...fields,
    });
    if (typeof logger[level] === 'function') logger[level](record);
  }

  function reportWorkerError(role, error, phase) {
    log('error', 'worker_operation_failed', { role, phase, ...safeErrorFields(error) });
  }

  async function waitForDatabase() {
    for (let attempt = 1; attempt <= DB_READY_ATTEMPTS; attempt += 1) {
      if (stopping) return false;
      try {
        if (!(await ping())) {
          return !stopping;
        }
      } catch {
        // The error value may contain deployment details; logs intentionally omit it.
      }
      log('warn', 'database_not_ready', { attempt, maxAttempts: DB_READY_ATTEMPTS });
      if (stopping) return false;
      if (attempt < DB_READY_ATTEMPTS) {
        const delay = Math.min(DB_RETRY_BASE_MS * (2 ** (attempt - 1)), DB_RETRY_MAX_MS);
        await sleep(delay);
      }
    }
    throw new Error('Database readiness check failed after bounded retries');
  }

  function installSignalHandlers() {
    if (handlers) return;
    const onSignal = (signal) => {
      void shutdown(signal).catch(() => forceExit(1));
    };
    handlers = { SIGTERM: () => onSignal('SIGTERM'), SIGINT: () => onSignal('SIGINT') };
    signalSource.on('SIGTERM', handlers.SIGTERM);
    signalSource.on('SIGINT', handlers.SIGINT);
  }

  function removeSignalHandlers() {
    if (!handlers) return;
    signalSource.removeListener('SIGTERM', handlers.SIGTERM);
    signalSource.removeListener('SIGINT', handlers.SIGINT);
    handlers = null;
  }

  function start() {
    if (stopping) return Promise.reject(new Error('Worker runtime is shutting down'));
    if (startPromise) return startPromise;
    if (started) return Promise.resolve({ enabled: true });

    const pollingEnabled = config.TELEGRAM_POLLING_WORKER_ENABLED;
    const deliveryEnabled = config.TELEGRAM_DELIVERY_WORKER_ENABLED;
    const centralDeliveryEnabled = config.TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED;
    if (!pollingEnabled && !deliveryEnabled && !centralDeliveryEnabled) {
      log('info', 'workers_disabled');
      startPromise = Promise.resolve({ enabled: false });
      return startPromise;
    }

    installSignalHandlers();
    startPromise = (async () => {
      try {
        if (typeof verifyIdentity !== 'function') {
          const error = new Error('DB_IDENTITY_CHECK_FAILED');
          error.code = 'DB_IDENTITY_CHECK_FAILED';
          throw error;
        }
        await verifyIdentity();
        const databaseReady = await waitForDatabase();
        if (!databaseReady || stopping) return { enabled: false, interrupted: true };
        if (pollingEnabled) {
          workers.push({
            role: 'polling',
            started: false,
            worker: createPollingWorker({
              maxConcurrentBots: config.TELEGRAM_POLLING_CONCURRENCY,
              pollIntervalMs: config.TELEGRAM_POLLING_INTERVAL_MS,
              shutdownTimeoutMs: config.TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS,
              onError: (error, phase) => reportWorkerError('polling', error, phase),
            }),
          });
        }
        if (deliveryEnabled) {
          workers.push({
            role: 'delivery',
            started: false,
            worker: createDeliveryWorker({
              concurrency: config.TELEGRAM_DELIVERY_CONCURRENCY,
              pollIntervalMs: config.TELEGRAM_DELIVERY_INTERVAL_MS,
              onError: (error, phase) => reportWorkerError('delivery', error, phase),
            }),
          });
        }
        if (centralDeliveryEnabled) {
          workers.push({
            role: 'central_delivery',
            started: false,
            worker: createCentralDeliveryWorker({
              concurrency: config.TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY,
              pollIntervalMs: config.TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS,
              onError: (error, phase) => reportWorkerError('central_delivery', error, phase),
            }),
          });
        }
        for (const entry of workers) {
          if (stopping) return { enabled: false, interrupted: true };
          entry.started = true;
          await entry.worker.start();
          log('info', 'worker_started', { role: entry.role });
        }
        started = true;
        return { enabled: true };
      } catch (error) {
        log('error', 'worker_initialization_failed', safeErrorFields(error));
        if (!shutdownPromise) await shutdown('initialization_failure');
        throw error;
      }
    })();
    return startPromise;
  }

  function shutdown(reason = 'requested') {
    if (shutdownPromise) return shutdownPromise;
    stopping = true;
    removeSignalHandlers();
    log('info', 'shutdown_started', { reason });

    shutdownPromise = (async () => {
      const shutdownWork = (async () => {
        if (reason !== 'initialization_failure' && startPromise && !started) {
          await startPromise.catch(() => {});
        }
        const activeWorkers = workers.filter((entry) => entry.started);
        const results = await Promise.allSettled(activeWorkers.map((entry) => {
          try { return Promise.resolve(entry.worker.stop()); }
          catch (error) { return Promise.reject(error); }
        }));
        if (results.some((result) => result.status === 'rejected' || result.value === false)) {
          return { complete: false, reason: 'worker_stop_failed' };
        }
        try {
          await closePool();
        } catch (error) {
          log('error', 'database_pool_close_failed', safeErrorFields(error));
          return { complete: false, reason: 'pool_close_failed' };
        }
        started = false;
        log('info', 'shutdown_complete');
        return { complete: true };
      })();

      let timeoutHandle;
      const timeout = new Promise((resolve) => {
        timeoutHandle = setTimeout(() => resolve({ complete: false, reason: 'shutdown_timeout' }), config.TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS);
      });
      const result = await Promise.race([shutdownWork, timeout]);
      clearTimeout(timeoutHandle);
      if (!result.complete) {
        log('error', 'shutdown_incomplete', { reason: result.reason });
        forceExit(1);
      }
      return result;
    })();
    return shutdownPromise;
  }

  return { start, shutdown };
}

module.exports = { createTelegramWorkerRuntime };
