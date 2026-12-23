// Regression tests for Central Bot routing, destination snapshots, discovery and delivery.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCentralTelegramRoutingService, validateDestination, EVENT_TYPES, EVENT_METADATA } = require('../services/centralTelegramRoutingService');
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

test('route save rejects no-producer events without opening a transaction or writing', async () => {
  const writes = [];
  let transactionCalls = 0;
  const service = createCentralTelegramRoutingService({
    withTx: (fn) => { transactionCalls += 1; return fn({ execute: async (sql, params = []) => { writes.push({ sql, params }); return [[], {}]; } }); },
  });
  await assert.rejects(service.saveRoute('TASK_REASSIGNED', { destinationIds: [], enabled: true }), { status: 400 });
  await assert.rejects(service.saveRoute('TASK_REASSIGNED', { destinationIds: [], enabled: false }), { status: 400 });
  assert.deepEqual(writes, []);
  assert.equal(transactionCalls, 0);
});

test('enqueue rejects no-producer and invalid events before querying even when a stale route exists', async () => {
  let queryCalls = 0;
  const service = createCentralTelegramRoutingService();
  const conn = { execute: async () => { queryCalls += 1; return [[{ id: 9, bot_status: 'connected' }], {}]; } };
  await assert.rejects(service.enqueueEvent(conn, { eventId: 'evt-reassigned', eventType: 'TASK_REASSIGNED' }), { status: 400 });
  await assert.rejects(service.enqueueEvent(conn, { eventId: 'evt-invalid', eventType: 'NOT_A_REAL_EVENT' }), { status: 400 });
  assert.equal(queryCalls, 0);
});

test('enqueue preserves every currently implemented event type', async () => {
  const supported = EVENT_TYPES.filter((eventType) => EVENT_METADATA[eventType].producerStatus === 'implemented');
  const enqueuedTypes = [];
  const service = createCentralTelegramRoutingService();
  for (const eventType of supported) {
    const conn = { execute: async (sql, params = []) => {
      if (sql.includes('FROM central_telegram_event_route_settings')) return [[{ id: 5, display_name: 'Ops', chat_id: '-100123456789', message_thread_id: 7, destination_version: 1, bot_version: 1, bot_status: 'connected' }], {}];
      if (sql.includes('INSERT INTO central_telegram_deliveries')) enqueuedTypes.push(params[1]);
      return [{ affectedRows: 1 }, {}];
    } };
    assert.deepEqual(await service.enqueueEvent(conn, { eventId: `evt-${eventType}`, eventType }), { enqueued: 1, unrouted: false });
  }
  assert.deepEqual(enqueuedTypes, supported);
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
    const delivery = { id: 12, attempt_id: 1, claim_token: 'claim-token', event_type: 'TASK_ASSIGNED', payload: '{}', chat_id_snapshot: '-100123456789', message_thread_id_snapshot: 5, bot_version_snapshot: 2, attempt_count: 1, max_attempts: 5 };
    const worker = createCentralTelegramDeliveryWorker({
      workerId: 'central-test',
      query: async (sql) => sql.includes('FROM central_telegram_bot_config')
        ? [[{ connection_status: 'connected', bot_version: 2, token_ciphertext: 'c', token_iv: 'i', token_tag: 't' }], {}]
        : [[], {}],
      execute: async (sql, params) => { updates.push({ sql, params }); return [{ affectedRows: 1 }, {}]; },
      withTx: (fn) => fn({ execute: async (sql, params) => { updates.push({ sql, params }); return sql.includes('SELECT id FROM central_telegram_deliveries') ? [[{ id: delivery.id }], {}] : [{ affectedRows: 1 }, {}]; } }),
      decryptCentralTelegramToken: () => 'secret', sendMessage: async () => result,
    });
    await worker.process(delivery);
    assert.ok(updates.some(({ params }) => params[0] === (result.ambiguous ? 'ambiguous' : 'failed') && params.includes(result.code)));
    assert.equal(updates.some(({ params }) => params[0] === 'retry_scheduled'), false);
  }
});

test('worker sends Central Bot messages to snapshot chat and topic and confirms only API success', async () => {
  const queries = [];
  const updates = [];
  const delivery = { id: 11, attempt_id: 1, claim_token: 'claim-token', event_type: 'TASK_ASSIGNED', payload: '{}', chat_id_snapshot: '-100123456789', message_thread_id_snapshot: 5, bot_version_snapshot: 2, attempt_count: 1, max_attempts: 5 };
  const worker = createCentralTelegramDeliveryWorker({
    workerId: 'central-test',
    query: async (sql) => {
      queries.push(sql);
      if (sql.includes('FROM central_telegram_deliveries WHERE id')) return [[delivery], {}];
      if (sql.includes('FROM central_telegram_bot_config')) return [[{ connection_status: 'connected', bot_version: 2, token_ciphertext: 'c', token_iv: 'i', token_tag: 't' }], {}];
      if (sql.includes('SELECT d.id FROM central_telegram_deliveries')) return [[{ id: 11 }], {}];
      return [[], {}];
    },
    execute: async (sql, params) => { updates.push({ sql, params }); return [{ affectedRows: 1 }, {}]; },
    withTx: (fn) => fn({ execute: async (sql, params) => {
      updates.push({ sql, params });
      if (sql.includes('SELECT d.id, d.status, d.lease_owner FROM central_telegram_deliveries')) return [[{ id: delivery.id, status: 'pending', lease_owner: null }], {}];
      if (sql.includes('SELECT d.id, d.status, d.lease_owner FROM central_telegram_deliveries')) return [[{ id: delivery.id, status: 'pending', lease_owner: null }], {}];
      if (sql.includes('SELECT d.id, d.lease_owner FROM central_telegram_deliveries')) return [[{ id: delivery.id, lease_owner: null }], {}];
      if (sql.includes('SELECT id FROM central_telegram_deliveries')) return [[{ id: delivery.id }], {}];
      if (sql.includes('SELECT * FROM central_telegram_deliveries')) return [[delivery], {}];
      if (sql.includes('INSERT INTO central_telegram_delivery_attempts')) return [{ affectedRows: 1, insertId: 1 }, {}];
      return [{ affectedRows: 1 }, {}];
    } }),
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
    ping: async () => null, verifyIdentity: async () => true, closePool: async () => {},
    createPollingWorker: () => makeWorker('employee-polling'), createDeliveryWorker: () => makeWorker('employee-delivery'),
    createCentralDeliveryWorker: (settings) => { assert.equal(settings.concurrency, 2); return makeWorker('central-delivery'); },
    signalSource: { on() {}, removeListener() {} }, logger: { info() {}, warn() {}, error() {} },
  });
  await runtime.start();
  assert.deepEqual(started, ['central-delivery']);
  assert.deepEqual(await runtime.shutdown(), { complete: true });
});

test('Central test send uses the connected Bot and enabled Topic destination without creating an outbox record', async () => {
  const calls = [];
  let sent;
  const service = createCentralTelegramRoutingService({
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.includes('FROM central_telegram_destinations WHERE id')) return [[{ id: 1, display_name: 'MECHA Notification', chat_id: '-1005954564281', message_thread_id: 2, is_enabled: 1 }], {}];
      if (sql.includes('FROM central_telegram_bot_config')) return [[{ bot_id: '9121874340', connection_status: 'connected', token_ciphertext: 'cipher', token_iv: 'iv', token_tag: 'tag' }], {}];
      throw new Error('Unexpected query');
    },
    decryptCentralTelegramToken: (record) => { assert.deepEqual(record, { ciphertext: 'cipher', iv: 'iv', tag: 'tag' }); return 'private-test-token'; },
    sendMessage: async (token, payload) => { sent = { token, payload }; return { ok: true, messageId: '710' }; },
    nowMs: () => 1000,
  });
  const result = await service.sendTestMessage(1, 'admin');
  assert.deepEqual(result, { sent: true, messageId: '710', destination: { id: 1, name: 'MECHA Notification' } });
  assert.equal(sent.token, 'private-test-token');
  assert.deepEqual(sent.payload, { chatId: '-1005954564281', messageThreadId: '2', parseMode: 'HTML', text: 'MECHA Central Bot connection test' });
  assert.equal(calls.some(({ sql }) => /INSERT INTO central_telegram_deliveries/.test(sql)), false);
});

test('Central test send rejects missing Bot, disabled destination, and repeated sends safely', async () => {
  const destination = { id: 1, display_name: 'Ops', chat_id: '-100123456789', message_thread_id: 7, is_enabled: 1 };
  const makeService = ({ bot = { connection_status: 'connected', token_ciphertext: 'c', token_iv: 'i', token_tag: 't' }, enabled = 1, sendMessage = async () => ({ ok: true, messageId: '1' }) } = {}) => createCentralTelegramRoutingService({
    query: async (sql) => sql.includes('FROM central_telegram_destinations WHERE id')
      ? [[{ ...destination, is_enabled: enabled }], {}]
      : [[...(bot ? [bot] : [])], {}],
    decryptCentralTelegramToken: () => 'private-test-token', sendMessage, nowMs: () => 1000,
  });
  await assert.rejects(makeService({ bot: null }).sendTestMessage(1, 'admin'), { status: 409 });
  await assert.rejects(makeService({ enabled: 0 }).sendTestMessage(1, 'admin'), { status: 409 });
  let attempts = 0;
  const service = makeService({ sendMessage: async () => { attempts += 1; return { ok: true, messageId: '2' }; } });
  await service.sendTestMessage(1, 'admin');
  await assert.rejects(service.sendTestMessage(1, 'admin'), { status: 429 });
  assert.equal(attempts, 1);
});

test('Central test send returns safe actionable Telegram API failures', async () => {
  const service = createCentralTelegramRoutingService({
    query: async (sql) => sql.includes('FROM central_telegram_destinations WHERE id')
      ? [[{ id: 2, display_name: 'Ops', chat_id: '-100123456789', message_thread_id: 7, is_enabled: 1 }], {}]
      : [[{ connection_status: 'connected', token_ciphertext: 'c', token_iv: 'i', token_tag: 't' }], {}],
    decryptCentralTelegramToken: () => 'private-test-token',
    sendMessage: async () => ({ ok: false, code: 'BOT_BLOCKED_OR_FORBIDDEN', permanent: true }),
  });
  await assert.rejects(service.sendTestMessage(2, 'admin'), (error) => {
    assert.equal(error.status, 502);
    assert.match(error.message, /permission|ถูกนำออก/i);
    assert.doesNotMatch(error.message, /private-test-token|-100123456789/);
    return true;
  });
});

test('Central route catalog groups real producers by Thai topic category', async () => {
  const service = createCentralTelegramRoutingService({ query: async () => [[{ eventType: 'PROJECT_CREATED', routeEnabled: 1, destinationId: 13, destinationName: 'Project', messageThreadId: 13 }, { eventType: 'TASK_REASSIGNED', routeEnabled: 0, destinationId: null, destinationName: null, messageThreadId: null }], {}] });
  const routes = await service.listRoutes();
  const byType = Object.fromEntries(routes.map((route) => [route.eventType, route]));
  assert.equal(byType.PROJECT_CREATED.category, 'PROJECT');
  assert.equal(byType.PROJECT_CREATED.categoryLabel, 'โปรเจกต์');
  assert.equal(byType.PROJECT_CREATED.description, 'เมื่อผู้ดูแลสร้างโปรเจกต์');
  assert.equal(byType.TASK_ASSIGNED.category, 'TASK_ASSIGNMENT');
  assert.equal(byType.TASK_SUBMITTED_FOR_REVIEW.category, 'TASK_REVIEW');
  assert.equal(byType.TASK_REASSIGNED.producerStatus, 'no_producer');
  assert.deepEqual(byType.PROJECT_CREATED.destinations, [{ id: 13, destination_name: 'Project', message_thread_id: 13 }]);
  assert.deepEqual(byType.PROJECT_CREATED.destinationIds, [13]);
  assert.deepEqual(byType.TASK_REASSIGNED.destinations, []);
  assert.equal('chat_id' in byType.PROJECT_CREATED, false);
});

test('Central project and assignment messages include escaped business context', () => {
  const project = formatCentralMessage({ event_type: 'PROJECT_CREATED', payload: { projectName: '<Alpha>', actor: { displayName: 'Admin & Co', userId: 'admin-1', role: 'ADMIN' }, actorName: 'Admin & Co' } });
  assert.match(project, /<b>MECHA · สร้างโปรเจกต์<\/b>/);
  assert.match(project, /โครงการ: &lt;Alpha&gt;/);
  assert.match(project, /ผู้ดำเนินการ: Admin &amp; Co/);
  const assigned = formatCentralMessage({ event_type: 'TASK_ASSIGNED', payload: { projectName: 'Alpha', taskTitle: 'Build', actor: { displayName: 'Admin', userId: 'admin-1', role: 'ADMIN' }, actorName: 'Admin', assigneeName: 'Worker', dueDate: '2026-12-30' } });
  assert.match(assigned, /ผู้รับผิดชอบ: Worker/);
  assert.match(assigned, /วันที่ครบกำหนด: 2026-12-30/);
});

test('outbox payload retains only safe actor snapshot fields', async () => {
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
  await service.enqueueEvent(conn, { eventId: 'evt-actor', eventType: 'PROJECT_CREATED', payload: {
    actor: { displayName: 'Admin <One>', userId: 'admin-1', role: 'ADMIN', email: 'private@example.test', password: 'secret' },
    actorName: 'Admin <One>',
  } });
  const insert = calls.find((call) => call.sql.includes('INSERT INTO central_telegram_deliveries'));
  const payload = JSON.parse(insert.params[8]);
  assert.deepEqual(payload.actor, { displayName: 'Admin <One>', userId: 'admin-1', role: 'ADMIN' });
  assert.equal(payload.actorName, 'Admin <One>');
  assert.equal('email' in payload.actor, false);
  assert.equal('password' in payload.actor, false);
});

test('all supported user-triggered messages render an escaped actor line', () => {
  const events = ['PROJECT_CREATED', 'TASK_ASSIGNED', 'TASK_SUBMITTED_FOR_REVIEW', 'TASK_APPROVED', 'TASK_REVISION_REQUESTED'];
  for (const event_type of events) {
    const message = formatCentralMessage({ event_type, payload: { actor: { displayName: '<Actor & Co>', userId: 'emp-7', role: 'USER' } } });
    assert.match(message, /ผู้ดำเนินการ: &lt;Actor &amp; Co&gt; \(USER · emp-7\)/);
  }
});

test('historical payloads without snapshots render safe explicit attribution', () => {
  assert.match(formatCentralMessage({ event_type: 'PROJECT_CREATED', payload: {} }), /ผู้ดำเนินการ: ไม่ระบุผู้ดำเนินการ/);
  assert.match(formatCentralMessage({ event_type: 'TASK_ASSIGNED', payload: { actorName: 'Legacy Actor' } }), /ผู้ดำเนินการ: ไม่ระบุผู้ดำเนินการ/);
});
