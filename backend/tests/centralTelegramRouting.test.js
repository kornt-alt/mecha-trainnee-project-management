// Regression tests for Central Bot routing, destination snapshots, discovery and delivery.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCentralTelegramRoutingService, validateDestination } = require('../services/centralTelegramRoutingService');
const { createCentralTelegramDeliveryWorker, formatCentralMessage } = require('../services/centralTelegramDeliveryWorker');

test('validates Supergroup/topic destination identity and rejects malformed values', () => {
  assert.deepEqual(validateDestination({ displayName: 'Ops', chatId: '-100123456789', messageThreadId: '7' }), {
    displayName: 'Ops', chatId: '-100123456789', messageThreadId: '7', description: null,
  });
  assert.throws(() => validateDestination({ displayName: 'Ops', chatId: '123', messageThreadId: '0' }), { status: 400 });
});

test('route save rejects duplicate destination IDs and unsupported event types', async () => {
  const service = createCentralTelegramRoutingService({ withTx: (fn) => fn({ execute: async () => [[{ id: 1 }, { id: 2 }], {}] }) });
  await assert.rejects(service.saveRoute('TASK_ASSIGNED', { destinationIds: [1, 1] }), { status: 400 });
  await assert.rejects(service.saveRoute('NOT_A_REAL_EVENT', { destinationIds: [] }), { status: 400 });
});

test('route save persists explicit enabled state and validates active destination references', async () => {
  const writes = [];
  const conn = { execute: async (sql, params = []) => {
    writes.push({ sql, params });
    if (sql.includes('SELECT id FROM central_telegram_destinations')) return [[{ id: 9 }], {}];
    return [{ affectedRows: 1 }, {}];
  } };
  const service = createCentralTelegramRoutingService({ withTx: (fn) => fn(conn) });
  assert.deepEqual(await service.saveRoute('TASK_ASSIGNED', { destinationIds: [9], enabled: false }), { eventType: 'TASK_ASSIGNED', enabled: false, destinationIds: [9] });
  assert.ok(writes.some(({ sql, params }) => sql.includes('central_telegram_event_route_settings') && params[1] === 0));
  assert.ok(writes.some(({ sql }) => sql.includes('INSERT INTO central_telegram_event_routes')));
  const blocked = createCentralTelegramRoutingService({ withTx: (fn) => fn({ execute: async () => [[], {}] }) });
  await assert.rejects(blocked.saveRoute('TASK_ASSIGNED', { destinationIds: [9] }), { status: 400 });
});

test('enqueue writes immutable destination and bot snapshots and records unrouted events', async () => {
  const calls = [];
  const conn = { execute: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM central_telegram_event_route_settings')) return [[{
      id: 4, display_name: 'Ops', chat_id: '-100123456789', message_thread_id: 8,
      destination_version: 3, bot_version: 2, bot_status: 'connected',
    }], {}];
    return [{ insertId: 1, affectedRows: 1 }, {}];
  } };
  const service = createCentralTelegramRoutingService();
  const result = await service.enqueueEvent(conn, { eventId: 'evt-1', eventType: 'TASK_ASSIGNED', payload: { taskTitle: '<script>' } });
  assert.deepEqual(result, { enqueued: 1, unrouted: false });
  const insert = calls.find((call) => call.sql.includes('INSERT INTO central_telegram_deliveries'));
  assert.deepEqual(insert.params.slice(0, 8), ['evt-1', 'TASK_ASSIGNED', 4, 'Ops', '-100123456789', 8, 3, 2]);
  assert.equal(calls.some((call) => call.sql.includes('telegram_deliveries') && call.sql.includes('telegram_bots')), false);
});

test('missing Central Bot or route records explicit skip reason without an outbox job', async () => {
  for (const [rows, expected] of [[[], 'NO_ENABLED_ROUTE'], [[{ id: 2, bot_status: 'disconnected' }], 'CENTRAL_BOT_UNAVAILABLE']]) {
    const calls = [];
    const service = createCentralTelegramRoutingService();
    const result = await service.enqueueEvent({ execute: async (sql, params = []) => {
      calls.push({ sql, params });
      return sql.includes('FROM central_telegram_event_route_settings') ? [rows, {}] : [{ affectedRows: 1 }, {}];
    } }, { eventId: `event-${expected}`, eventType: 'TASK_ASSIGNED' });
    assert.equal(result.reason, expected);
    assert.ok(calls.some(({ sql, params }) => sql.includes('central_telegram_unrouted_events') && params[2] === expected));
    assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO central_telegram_deliveries')), false);
  }
});

test('duplicate Central delivery uses database idempotency key', async () => {
  let insert;
  const service = createCentralTelegramRoutingService();
  await service.enqueueEvent({ execute: async (sql, params) => {
    if (sql.includes('FROM central_telegram_event_route_settings')) return [[{ id: 1, display_name: 'A', chat_id: '-100123456789', message_thread_id: 3, destination_version: 1, bot_version: 1, bot_status: 'connected' }], {}];
    insert = { sql, params }; return [{ affectedRows: 0 }, {}];
  } }, { eventId: 'same-event', eventType: 'TASK_ASSIGNED' });
  assert.match(insert.sql, /ON DUPLICATE KEY UPDATE/);
  assert.match(insert.sql, /UNIQUE|/, 'database migration provides the unique constraint');
});

test('HTML template escapes user content and includes topic details', () => {
  const text = formatCentralMessage({ event_type: 'TASK_ASSIGNED', payload: { taskTitle: '<img onerror="x">', projectName: 'A&B' } });
  assert.match(text, /&lt;img onerror=&quot;x&quot;&gt;/);
  assert.match(text, /A&amp;B/);
  assert.doesNotMatch(text, /<img/);
});

test('worker records permanent and ambiguous failures without automatic retries', async () => {
  for (const result of [
    { ok: false, permanent: true, code: 'BOT_UNAUTHORIZED' },
    { ok: false, ambiguous: true, code: 'AMBIGUOUS_TIMEOUT' },
  ]) {
    const updates = [];
    const delivery = { id: 12, event_type: 'TASK_ASSIGNED', payload: '{}', chat_id_snapshot: '-100123456789', message_thread_id_snapshot: 5, bot_version_snapshot: 2, attempt_count: 1, max_attempts: 5 };
    const worker = createCentralTelegramDeliveryWorker({
      workerId: 'central-test',
      query: async (sql) => sql.includes('FROM central_telegram_bot_config')
        ? [[{ connection_status: 'connected', bot_version: 2, token_ciphertext: 'c', token_iv: 'i', token_tag: 't' }], {}]
        : [[], {}],
      execute: async (sql, params) => { updates.push({ sql, params }); return [{ affectedRows: 1 }, {}]; },
      decryptCentralTelegramToken: () => 'secret', sendMessage: async () => result,
    });
    await worker.process(delivery);
    assert.ok(updates.some(({ params }) => params[0] === 'failed' && params.includes(result.code)));
    assert.equal(updates.some(({ params }) => params[0] === 'retry_scheduled'), false);
  }
});

test('worker sends Central Bot messages to snapshot chat and topic and confirms only API success', async () => {
  const queries = [];
  const updates = [];
  const delivery = { id: 11, event_type: 'TASK_ASSIGNED', payload: '{}', chat_id_snapshot: '-100123456789', message_thread_id_snapshot: 5, bot_version_snapshot: 2, attempt_count: 1, max_attempts: 5 };
  const worker = createCentralTelegramDeliveryWorker({
    workerId: 'central-test',
    query: async (sql) => {
      queries.push(sql);
      if (sql.includes('FROM central_telegram_deliveries WHERE id')) return [[delivery], {}];
      if (sql.includes('FROM central_telegram_bot_config')) return [[{ connection_status: 'connected', bot_version: 2, token_ciphertext: 'c', token_iv: 'i', token_tag: 't' }], {}];
      if (sql.includes('SELECT id FROM central_telegram_deliveries')) return [[{ id: 11 }], {}];
      return [[], {}];
    },
    execute: async (sql, params) => { updates.push({ sql, params }); return [{ affectedRows: 1 }, {}]; },
    decryptCentralTelegramToken: () => 'central-secret-token-not-logged',
    sendMessage: async (_token, payload) => { assert.equal(payload.chatId, '-100123456789'); assert.equal(payload.messageThreadId, '5'); assert.equal(payload.parseMode, 'HTML'); return { ok: true, messageId: '91' }; },
  });
  const jobs = await worker.claim();
  assert.equal(jobs.length, 1);
  await worker.process(jobs[0]);
  assert.ok(updates.some(({ sql, params }) => sql.includes('SET status = ?') && params.includes('sent') && params.includes('91')));
});


test('Central delivery worker starts only when its dedicated opt-in is enabled', async () => {
  const { createTelegramWorkerRuntime } = require('../services/telegramWorkerRuntime');
  const started = [];
  const makeWorker = (name) => ({ start: async () => started.push(name), stop: async () => true });
  const runtime = createTelegramWorkerRuntime({
    config: { TELEGRAM_POLLING_WORKER_ENABLED: false, TELEGRAM_DELIVERY_WORKER_ENABLED: false,
      TELEGRAM_CENTRAL_DELIVERY_WORKER_ENABLED: true, TELEGRAM_CENTRAL_DELIVERY_INTERVAL_MS: 15000,
      TELEGRAM_CENTRAL_DELIVERY_CONCURRENCY: 2, TELEGRAM_WORKER_SHUTDOWN_TIMEOUT_MS: 2000 },
    ping: async () => null, closePool: async () => {},
    createPollingWorker: () => makeWorker('employee-polling'), createDeliveryWorker: () => makeWorker('employee-delivery'),
    createCentralDeliveryWorker: (settings) => { assert.equal(settings.concurrency, 2); return makeWorker('central-delivery'); },
    signalSource: { on() {}, removeListener() {} }, logger: { info() {}, warn() {}, error() {} },
  });
  await runtime.start();
  assert.deepEqual(started, ['central-delivery']);
  assert.deepEqual(await runtime.shutdown(), { complete: true });
});
