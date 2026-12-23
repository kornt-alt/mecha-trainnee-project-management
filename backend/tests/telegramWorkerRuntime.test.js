// backend/tests/telegramWorkerRuntime.test.js — Tests for explicit Telegram worker bootstrap and lifecycle
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { parseTelegramWorkerSettings } = require('../config/telegramWorkerSettings');
const { createTelegramWorkerRuntime } = require('../services/telegramWorkerRuntime');

function makeRuntime(options = {}) {
  const events = [];
  const counters = { ping: 0, identity: 0, close: 0, pollingCreated: 0, deliveryCreated: 0, starts: [], stops: [] };
  const signalSource = options.signalSource || new EventEmitter();
  const config = options.config || {
    TELEGRAM_POLLING_WORKER_ENABLED: false,
    TELEGRAM_DELIVERY_WORKER_ENABLED: false,
    TELEGRAM_POLLING_INTERVAL_MS: 2000,
    TELEGRAM_POLLING_CONCURRENCY: 5,
    TELEGRAM_DELIVERY_INTERVAL_MS: 15000,
    TELEGRAM_DELIVERY_CONCURRENCY: 3,
    TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000,
  };
  const runtime = createTelegramWorkerRuntime({
    config,
    verifyIdentity: async () => { counters.identity += 1; if (options.identityError) throw options.identityError; },
    ping: async () => {
      counters.ping += 1;
      return options.ping ? options.ping(counters.ping) : null;
    },
    closePool: async () => { counters.close += 1; if (options.onClose) await options.onClose(counters); },
    createPollingWorker: (settings) => {
      counters.pollingCreated += 1;
      return options.createPollingWorker ? options.createPollingWorker(settings, counters) : {
        start: async () => counters.starts.push('polling'),
        stop: async () => counters.stops.push('polling'),
      };
    },
    createDeliveryWorker: (settings) => {
      counters.deliveryCreated += 1;
      return options.createDeliveryWorker ? options.createDeliveryWorker(settings, counters) : {
        start: async () => counters.starts.push('delivery'),
        stop: async () => counters.stops.push('delivery'),
      };
    },
    logger: {
      info: (line) => events.push(JSON.parse(line)),
      warn: (line) => events.push(JSON.parse(line)),
      error: (line) => events.push(JSON.parse(line)),
    },
    signalSource,
    sleep: options.sleep || (async () => {}),
    forceExit: options.forceExit || (() => {}),
  });
  return { runtime, counters, events, signalSource };
}

test('worker settings default both workers off and validate booleans and bounded integers', () => {
  const defaults = parseTelegramWorkerSettings({});
  assert.equal(defaults.TELEGRAM_POLLING_WORKER_ENABLED, false);
  assert.equal(defaults.TELEGRAM_DELIVERY_WORKER_ENABLED, false);
  assert.equal(defaults.TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS, 30000);
  assert.equal(defaults.TELEGRAM_POLLING_INTERVAL_MS, 2000);
  assert.equal(defaults.TELEGRAM_POLLING_CONCURRENCY, 5);
  assert.equal(defaults.TELEGRAM_DELIVERY_INTERVAL_MS, 15000);
  assert.equal(defaults.TELEGRAM_DELIVERY_CONCURRENCY, 3);
  assert.equal(parseTelegramWorkerSettings({ TELEGRAM_POLLING_WORKER_ENABLED: 'true' }).TELEGRAM_POLLING_WORKER_ENABLED, true);
  assert.throws(() => parseTelegramWorkerSettings({ TELEGRAM_DELIVERY_WORKER_ENABLED: 'yes' }), /TELEGRAM_DELIVERY_WORKER_ENABLED/);
  assert.throws(() => parseTelegramWorkerSettings({ TELEGRAM_POLLING_CONCURRENCY: '6' }), /TELEGRAM_POLLING_CONCURRENCY/);
  assert.throws(() => parseTelegramWorkerSettings({ TELEGRAM_DELIVERY_INTERVAL_MS: '0' }), /TELEGRAM_DELIVERY_INTERVAL_MS/);
  assert.throws(() => parseTelegramWorkerSettings({ TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: '300000' }), /TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS/);
});

test('disabled-by-default runtime creates no workers and does not ping or close the database pool', async () => {
  const { runtime, counters } = makeRuntime();
  const firstStart = runtime.start();
  assert.equal(runtime.start(), firstStart);
  const result = await firstStart;
  assert.deepEqual(result, { enabled: false });
  assert.equal(counters.ping, 0);
  assert.equal(counters.pollingCreated, 0);
  assert.equal(counters.deliveryCreated, 0);
  assert.equal(counters.close, 0);
});

test('polling-only, delivery-only, and both-enabled configurations start only the requested workers', async (t) => {
  const configurations = [
    ['polling-only', true, false, ['polling']],
    ['delivery-only', false, true, ['delivery']],
    ['both', true, true, ['polling', 'delivery']],
  ];
  for (const [name, pollingEnabled, deliveryEnabled, expected] of configurations) {
    await t.test(name, async () => {
      const { runtime, counters } = makeRuntime({ config: {
        TELEGRAM_POLLING_WORKER_ENABLED: pollingEnabled,
        TELEGRAM_DELIVERY_WORKER_ENABLED: deliveryEnabled,
        TELEGRAM_POLLING_INTERVAL_MS: 1500,
        TELEGRAM_POLLING_CONCURRENCY: 4,
        TELEGRAM_DELIVERY_INTERVAL_MS: 9000,
        TELEGRAM_DELIVERY_CONCURRENCY: 2,
        TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000,
      } });
      await runtime.start();
      assert.deepEqual(counters.starts, expected);
      assert.equal(counters.ping, 1);
      const result = await runtime.shutdown();
      assert.equal(result.complete, true);
      assert.equal(counters.close, 1);
    });
  }
});

test('DB readiness retries with bounded backoff and starts workers after recovery', async () => {
  const delays = [];
  const { runtime, counters, events } = makeRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
    ping: (attempt) => attempt < 3 ? 'ignored error detail' : null,
    sleep: async (ms) => delays.push(ms),
  });
  await runtime.start();
  assert.equal(counters.ping, 3);
  assert.deepEqual(delays, [250, 500]);
  assert.equal(counters.starts[0], 'polling');
  assert.equal(events.some((event) => JSON.stringify(event).includes('ignored error detail')), false);
  await runtime.shutdown();
});

test('DB readiness exhaustion starts no workers and closes pool on shutdown', async () => {
  const { runtime, counters, events } = makeRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
    ping: () => 'must not be logged',
  });
  await assert.rejects(() => runtime.start(), /readiness/);
  assert.equal(counters.ping, 5);
  assert.equal(counters.pollingCreated, 0);
  assert.equal(counters.close, 1);
  assert.equal(events.some((event) => JSON.stringify(event).includes('must not be logged')), false);
});

test('startup failure drains previously started workers and closes pool', async () => {
  const { runtime, counters } = makeRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: true,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
    createDeliveryWorker: (_settings, state) => ({
      start: async () => { throw new Error('start failed'); },
      stop: async () => state.stops.push('delivery'),
    }),
  });
  await assert.rejects(() => runtime.start(), /start failed/);
  assert.deepEqual(counters.stops, ['polling', 'delivery']);
  assert.equal(counters.close, 1);
});

test('startup and shutdown are idempotent; SIGTERM and SIGINT share one drain', async () => {
  const { runtime, counters, signalSource } = makeRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: true,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
  });
  const firstStart = runtime.start();
  assert.equal(runtime.start(), firstStart);
  await firstStart;
  signalSource.emit('SIGTERM');
  const firstStop = runtime.shutdown();
  signalSource.emit('SIGINT');
  assert.equal(runtime.shutdown(), firstStop);
  const result = await firstStop;
  assert.equal(result.complete, true);
  assert.deepEqual(counters.stops, ['polling', 'delivery']);
  assert.equal(counters.close, 1);
});

test('pool closes after workers drain; shutdown timeout reports incomplete and leaves pool open', async (t) => {
  await t.test('ordered close', async () => {
    const finished = { value: false };
    const { runtime, counters } = makeRuntime({
      config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: true,
        TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
        TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
        TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
      createDeliveryWorker: () => ({ start: async () => {}, stop: async () => { finished.value = true; } }),
      onClose: async () => assert.equal(finished.value, true),
      forceExit: () => assert.fail('clean shutdown forced exit'),
    });
    await runtime.start();
    const result = await runtime.shutdown();
    assert.equal(result.complete, true);
    assert.equal(finished.value, true);
    assert.equal(counters.close, 1);
  });
  await t.test('timeout', async () => {
    let forcedExitCode = null;
    const { runtime, counters } = makeRuntime({
      config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
        TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
        TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
        TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 1 },
      createPollingWorker: () => ({ start: async () => {}, stop: () => new Promise(() => {}) }),
      forceExit: (code) => { forcedExitCode = code; },
    });
    await runtime.start();
    const result = await runtime.shutdown();
    assert.deepEqual(result, { complete: false, reason: 'shutdown_timeout' });
    assert.equal(forcedExitCode, 1);
    assert.equal(counters.close, 0);
  });
});

test('polling shutdown timeout leaves the database pool open', async () => {
  const { runtime, counters } = makeRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
    createPollingWorker: () => ({ start: async () => {}, stop: async () => false }),
    forceExit: () => {},
  });
  await runtime.start();
  const result = await runtime.shutdown();
  assert.deepEqual(result, { complete: false, reason: 'worker_stop_failed' });
  assert.equal(counters.close, 0);
});

test('worker entrypoint is separate and importing it does not load API server or start workers', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const pollingWorkerPath = require.resolve('../services/telegramPollingWorker');
  const deliveryWorkerPath = require.resolve('../services/telegramDeliveryWorker');
  const entrypoint = require('../worker');
  assert.equal(typeof entrypoint.main, 'function');
  assert.equal(require.cache[require.resolve('../index')], undefined);
  assert.equal(require.cache[pollingWorkerPath], undefined);
  assert.equal(require.cache[deliveryWorkerPath], undefined);
  const apiSource = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8');
  assert.doesNotMatch(apiSource, /createTelegram(?:Polling|Delivery)Worker/);
});

test('SIGTERM during DB readiness cancels startup before workers are constructed', async () => {
  let markPingStarted;
  let resolvePing;
  const pingStarted = new Promise((resolve) => { markPingStarted = resolve; });
  const pendingPing = new Promise((resolve) => { resolvePing = resolve; });
  const signalSource = new EventEmitter();
  const { runtime, counters } = makeRuntime({
    signalSource,
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: true,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
    ping: async () => { markPingStarted(); return pendingPing; },
  });
  const starting = runtime.start();
  await pingStarted;
  signalSource.emit('SIGTERM');
  resolvePing(null);
  assert.deepEqual(await starting, { enabled: false, interrupted: true });
  const shutdown = await runtime.shutdown();
  assert.equal(shutdown.complete, true);
  assert.equal(counters.pollingCreated, 0);
  assert.equal(counters.deliveryCreated, 0);
  assert.equal(counters.close, 1);
});


test('SIGINT triggers the same graceful shutdown path', async () => {
  const signalSource = new EventEmitter();
  const { runtime, counters } = makeRuntime({
    signalSource,
    config: { TELEGRAM_POLLING_WORKER_ENABLED: false, TELEGRAM_DELIVERY_WORKER_ENABLED: true,
      TELEGRAM_POLLING_INTERVAL_MS: 2000, TELEGRAM_POLLING_CONCURRENCY: 5,
      TELEGRAM_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_DELIVERY_CONCURRENCY: 3,
      TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
  });
  await runtime.start();
  signalSource.emit('SIGINT');
  const result = await runtime.shutdown();
  assert.equal(result.complete, true);
  assert.deepEqual(counters.stops, ['delivery']);
  assert.equal(counters.close, 1);
});


test('worker identity failure prevents database readiness and worker startup', async () => {
  const setup = makeRuntime({ identityError: Object.assign(new Error('sensitive driver detail'), { code: 'DB_IDENTITY_CHECK_FAILED' }), config: {
    TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
    TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: true, TELEGRAM_POLLING_INTERVAL_MS: 2000,
    TELEGRAM_POLLING_CONCURRENCY: 1, TELEGRAM_DELIVERY_INTERVAL_MS: 15000,
    TELEGRAM_DELIVERY_CONCURRENCY: 1, TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: true,
    TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS: 15000, TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY: 1,
    TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000,
  } });
  await assert.rejects(setup.runtime.start(), { code: 'DB_IDENTITY_CHECK_FAILED' });
  assert.equal(setup.counters.identity, 1);
  assert.equal(setup.counters.ping, 0);
  assert.equal(setup.counters.pollingCreated, 0);
  assert.equal(setup.counters.deliveryCreated, 0);
  assert.equal(setup.events.some((event) => JSON.stringify(event).includes('sensitive driver detail')), false);
  assert.equal(setup.counters.close, 1);
});

test('worker validates database identity before ping and before workers start', async () => {
  const setup = makeRuntime({ config: {
    TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
    TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: false, TELEGRAM_POLLING_INTERVAL_MS: 2000,
    TELEGRAM_POLLING_CONCURRENCY: 1, TELEGRAM_DELIVERY_INTERVAL_MS: 15000,
    TELEGRAM_DELIVERY_CONCURRENCY: 1, TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000,
  } });
  await setup.runtime.start();
  assert.equal(setup.counters.identity, 1);
  assert.equal(setup.counters.ping, 1);
  assert.deepEqual(setup.counters.starts, ['polling']);
  await setup.runtime.shutdown();
});


test('worker runtime fails closed when no identity verifier is supplied', async () => {
  const runtime = createTelegramWorkerRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: true, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: false, TELEGRAM_POLLING_INTERVAL_MS: 2000,
      TELEGRAM_POLLING_CONCURRENCY: 1, TELEGRAM_DELIVERY_INTERVAL_MS: 15000,
      TELEGRAM_DELIVERY_CONCURRENCY: 1, TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 30000 },
    ping: async () => null, closePool: async () => {},
    createPollingWorker: () => { throw new Error('worker must not be constructed'); },
    createDeliveryWorker: () => { throw new Error('worker must not be constructed'); },
  });
  await assert.rejects(runtime.start(), { code: 'DB_IDENTITY_CHECK_FAILED' });
});
