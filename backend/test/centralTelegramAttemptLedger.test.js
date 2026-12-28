// Verifies durable Central Telegram attempt claims and per-claim fencing.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCentralTelegramDeliveryWorker } = require('../services/centralTelegramDeliveryWorker');

function createDatabase() {
  const deliveries = new Map([[1, {
    id: 1, event_type: 'TASK_ASSIGNED', payload: '{}', status: 'pending', attempt_count: 0,
    max_attempts: 5, next_retry_at: null, lease_owner: null, lease_expires_at: null,
    bot_version_snapshot: 1, chat_id_snapshot: '-1001', message_thread_id_snapshot: 2,
  }]]);
  const attempts = [];
  const authorizedRetries = new Set();
  let nextAttemptId = 1;
  let queue = Promise.resolve();

  async function execute(sql, params = []) {
    if (sql.includes("SET status = 'ambiguous'")) {
      const [id, token] = params;
      const row = deliveries.get(id);
      if (!row || row.status !== 'processing' || row.lease_owner !== token || row.lease_expires_at >= new Date()) return [{ affectedRows: 0 }, {}];
      Object.assign(row, { status: 'ambiguous', lease_owner: null, lease_expires_at: null });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes("SET outcome = 'ambiguous'")) {
      const [id, token] = params;
      const attempt = attempts.find((item) => item.delivery_id === id && item.claim_token === token && item.request_started_at && !item.completed_at && item.lease_expires_at < new Date());
      if (!attempt) return [{ affectedRows: 0 }, {}];
      Object.assign(attempt, { outcome: 'ambiguous', telegram_error_code: 'LEASE_EXPIRED_IN_FLIGHT', completed_at: new Date() });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes("SET status = 'failed'") && sql.includes('lease_expires_at < NOW()')) {
      const row = deliveries.get(params[0]);
      if (!row || row.status !== 'processing' || row.lease_expires_at >= new Date() || row.attempt_count < row.max_attempts) return [{ affectedRows: 0 }, {}];
      Object.assign(row, { status: 'failed', lease_owner: null, lease_expires_at: null });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes("SET outcome = 'lease_expired'")) {
      const [id, token] = params;
      for (const attempt of attempts.filter((item) => item.delivery_id === id && item.claim_token === token && !item.completed_at && !item.request_started_at && item.lease_expires_at < new Date())) Object.assign(attempt, { outcome: 'lease_expired', completed_at: new Date() });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes("SET status = 'processing'")) {
      const [token, seconds, id] = params;
      const row = deliveries.get(id);
      const safeToReclaim = row && attempts.some((item) => item.delivery_id === id && item.claim_token === row.lease_owner && !item.request_started_at && !item.completed_at);
      const validAuthorization = row && row.status === 'retry_authorized' && authorizedRetries.has(row.id);
      if (!row || !(['pending', 'retry_scheduled'].includes(row.status) || validAuthorization || (row.status === 'processing' && row.lease_expires_at < new Date() && safeToReclaim)) || row.attempt_count >= row.max_attempts) return [{ affectedRows: 0 }, {}];
      Object.assign(row, { status: 'processing', lease_owner: token, lease_expires_at: new Date(Date.now() + seconds * 1000), attempt_count: row.attempt_count + 1 });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes('SELECT') && sql.includes('central_telegram_deliveries') && sql.includes('FOR UPDATE')) {
      const row = deliveries.get(params[0]);
      const active = row && row.status === 'processing' && row.lease_owner === params[1] && row.lease_expires_at > new Date();
      const expired = row && row.status === 'processing' && row.lease_expires_at < new Date();
      const safeToReclaim = row && attempts.some((item) => item.delivery_id === row.id && item.claim_token === row.lease_owner && !item.request_started_at && !item.completed_at);
      const validAuthorization = row && row.status === 'retry_authorized' && authorizedRetries.has(row.id);
      return [[row && ((sql.includes('lease_expires_at > NOW()') && active) || (sql.includes('lease_expires_at < NOW()') && expired) || (sql.includes('status IN') && (['pending','retry_scheduled'].includes(row.status) || validAuthorization || (expired && safeToReclaim)))) ? { id: row.id, status: row.status, lease_owner: row.lease_owner } : undefined].filter(Boolean), {}];
    }
    if (sql.includes('SELECT * FROM central_telegram_deliveries')) {
      const row = deliveries.get(params[0]);
      return [[row ? { ...row } : undefined].filter(Boolean), {}];
    }
    if (sql.includes('INSERT INTO central_telegram_delivery_attempts')) {
      const attempt = { id: nextAttemptId++, delivery_id: params[0], attempt_number: params[1], claim_token: params[2], worker_id: params[3], lease_expires_at: params[4], outcome: 'not_started', claimed_at: new Date(), request_started_at: null, completed_at: null };
      attempts.push(attempt);
      return [{ affectedRows: 1, insertId: attempt.id }, {}];
    }
    if (sql.includes('UPDATE central_telegram_delivery_attempts') && sql.includes("outcome = 'in_flight'")) {
      const [attemptId, deliveryId, token] = params;
      const attempt = attempts.find((item) => item.id === attemptId && item.claim_token === token && item.delivery_id === deliveryId);
      const row = deliveries.get(deliveryId);
      if (!attempt || attempt.outcome !== 'not_started' || !row || row.lease_owner !== token || row.status !== 'processing' || row.lease_expires_at <= new Date()) return [{ affectedRows: 0 }, {}];
      Object.assign(attempt, { outcome: 'in_flight', request_started_at: new Date() });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes('UPDATE central_telegram_deliveries SET status = ?')) {
      const id = params[params.length - 2];
      const token = params[params.length - 1];
      const row = deliveries.get(id);
      if (!row || row.status !== 'processing' || row.lease_owner !== token || row.lease_expires_at <= new Date()) return [{ affectedRows: 0 }, {}];
      Object.assign(row, { status: params[0], lease_owner: null, lease_expires_at: null, telegram_message_id: params.includes('message-1') ? 'message-1' : null, next_retry_at: params[0] === 'retry_scheduled' ? new Date(Date.now() + 30000) : null });
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes('UPDATE central_telegram_delivery_attempts') && sql.includes('completed_at')) {
      const id = params[6];
      const token = params[8];
      const attempt = attempts.find((item) => item.id === id && item.claim_token === token);
      if (!attempt) return [{ affectedRows: 0 }, {}];
      Object.assign(attempt, { outcome: params[0], telegram_error_code: params[1], http_status: params[2], telegram_message_id: params[3], retry_decision: params[4], retry_after_seconds: params[5], completed_at: new Date() });
      return [{ affectedRows: 1 }, {}];
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  }

  async function query(sql, params = []) {
    if (sql.includes('JOIN central_telegram_delivery_attempts')) return [[...deliveries.values()].filter((row) => row.status === 'processing' && row.lease_expires_at < new Date() && attempts.some((item) => item.delivery_id === row.id && item.claim_token === row.lease_owner && item.request_started_at && !item.completed_at)).map(({ id }) => ({ id })), {}];
    if (sql.includes('attempt_count >= max_attempts')) return [[...deliveries.values()].filter((row) => row.status === 'processing' && row.lease_expires_at < new Date() && row.attempt_count >= row.max_attempts && attempts.some((item) => item.delivery_id === row.id && item.claim_token === row.lease_owner && !item.request_started_at && !item.completed_at)).map(({ id }) => ({ id })), {}];
    if (sql.includes('SELECT * FROM central_telegram_deliveries')) { const row = deliveries.get(params[0]); return [[row ? { ...row } : undefined].filter(Boolean), {}]; }
    if (sql.includes('SELECT d.id FROM central_telegram_deliveries d')) return [[...deliveries.values()].filter((row) => ['pending', 'retry_scheduled'].includes(row.status) || (row.status === 'retry_authorized' && authorizedRetries.has(row.id)) || (row.status === 'processing' && row.lease_expires_at < new Date() && attempts.some((item) => item.delivery_id === row.id && item.claim_token === row.lease_owner && !item.request_started_at && !item.completed_at))).map(({ id }) => ({ id })), {}];
    if (sql.includes('FROM central_telegram_bot_config')) return [[{ connection_status: 'connected', bot_version: 1, token_ciphertext: 'cipher', token_iv: 'iv', token_tag: 'tag' }], {}];
    throw new Error(`Unexpected query: ${sql}`);
  }

  async function withTx(fn) {
    let release;
    const previous = queue;
    queue = new Promise((resolve) => { release = resolve; });
    await previous;
    const deliverySnapshot = structuredClone([...deliveries.entries()]);
    const attemptSnapshot = structuredClone(attempts);
    const idSnapshot = nextAttemptId;
    try { return await fn({ execute, query }); }
    catch (error) {
      deliveries.clear();
      for (const [id, row] of deliverySnapshot) deliveries.set(id, row);
      attempts.splice(0, attempts.length, ...attemptSnapshot);
      nextAttemptId = idSnapshot;
      throw error;
    } finally { release(); }
  }

  return { deliveries, attempts, authorizedRetries, execute, query, withTx };
}

function makeWorker(db, overrides = {}) {
  return createCentralTelegramDeliveryWorker({ workerId: 'worker-test', query: db.query, execute: db.execute, withTx: db.withTx,
    decryptCentralTelegramToken: () => 'not-a-real-token', sendMessage: async () => ({ ok: true, messageId: 'message-1' }), ...overrides });
}

test('claim creates one ordered attempt with a unique fencing token', async () => {
  const db = createDatabase();
  const [job] = await makeWorker(db).claim();
  assert.equal(db.attempts.length, 1);
  assert.equal(db.attempts[0].attempt_number, 1);
  assert.match(db.attempts[0].claim_token, /^[0-9a-f-]{36}$/i);
  assert.equal(job.claim_token, db.attempts[0].claim_token);
});

test('delivery claim rolls back if attempt insertion fails', async () => {
  const db = createDatabase();
  const broken = { ...db, withTx: (fn) => db.withTx((conn) => fn({ ...conn, execute: async (sql, params) => {
    if (sql.includes('INSERT INTO central_telegram_delivery_attempts')) throw new Error('ledger unavailable');
    return conn.execute(sql, params);
  } })) };
  await assert.rejects(makeWorker(broken).claim(), /ledger unavailable/);
  assert.equal(db.deliveries.get(1).status, 'pending');
  assert.equal(db.deliveries.get(1).attempt_count, 0);
  assert.equal(db.attempts.length, 0);
});

test('concurrent workers cannot claim one row and reclaim uses a fresh token', async () => {
  const db = createDatabase();
  const [left, right] = await Promise.all([makeWorker(db).claim(), makeWorker(db).claim()]);
  assert.equal(left.length + right.length, 1);
  const originalToken = (left[0] || right[0]).claim_token;
  db.deliveries.get(1).lease_expires_at = new Date(Date.now() - 1);
  db.attempts[0].lease_expires_at = new Date(Date.now() - 1);
  const [reclaimed] = await makeWorker(db).claim();
  assert.notEqual(reclaimed.claim_token, originalToken);
  assert.deepEqual(db.attempts.map(({ attempt_number }) => attempt_number), [1, 2]);
  assert.equal(db.attempts[0].outcome, 'lease_expired');
});

test('stale attempt cannot complete a delivery reclaimed by the same worker', async () => {
  const db = createDatabase();
  const worker = makeWorker(db);
  const [oldClaim] = await worker.claim();
  db.deliveries.get(1).lease_expires_at = new Date(Date.now() - 1);
  db.attempts[0].lease_expires_at = new Date(Date.now() - 1);
  const [newClaim] = await worker.claim();
  assert.equal(await worker.process(oldClaim), false);
  assert.equal(db.deliveries.get(1).lease_owner, newClaim.claim_token);
  assert.equal(db.deliveries.get(1).status, 'processing');
});

test('request lifecycle records safe success metadata', async () => {
  const db = createDatabase();
  const [claim] = await makeWorker(db).claim();
  let sends = 0;
  const worker = makeWorker(db, { sendMessage: async () => { sends += 1; return { ok: true, messageId: 'message-1' }; } });
  await worker.process(claim);
  await worker.process(claim);
  assert.equal(sends, 1);
  assert.equal(db.attempts[0].outcome, 'sent');
  assert.ok(db.attempts[0].request_started_at);
  assert.ok(db.attempts[0].completed_at);
  assert.equal(db.attempts[0].telegram_message_id, 'message-1');
  assert.equal(Object.keys(db.attempts[0]).some((key) => /body|message_content/i.test(key)), false);
});

test('stale attempts cannot fail or reschedule a newer claim', async () => {
  for (const result of [
    { ok: false, permanent: true, code: 'BOT_UNAUTHORIZED' },
    { ok: false, outcome: 'retryable_failure', code: 'RATE_LIMITED', retryAfter: 30 },
  ]) {
    const db = createDatabase();
    let sends = 0;
    const worker = makeWorker(db, { sendMessage: async () => { sends += 1; return result; } });
    const [oldClaim] = await worker.claim();
    db.deliveries.get(1).lease_expires_at = new Date(Date.now() - 1);
    const [newClaim] = await worker.claim();
    assert.equal(await worker.process(oldClaim), false);
    assert.equal(sends, 0);
    assert.equal(db.deliveries.get(1).lease_owner, newClaim.claim_token);
    assert.equal(db.deliveries.get(1).status, 'processing');
  }
});

test('expired lease cannot authorize completion', async () => {
  const db = createDatabase();
  let sends = 0;
  const [claim] = await makeWorker(db, { sendMessage: async () => { sends += 1; return { ok: true, messageId: 'message-1' }; } }).claim();
  db.deliveries.get(1).lease_expires_at = new Date(Date.now() - 1);
  assert.equal(await makeWorker(db).process(claim), false);
  assert.equal(sends, 0);
  assert.equal(db.deliveries.get(1).status, 'processing');
});

test('attempt errors persist only sanitized categories and fixed messages', async () => {
  const db = createDatabase();
  const [claim] = await makeWorker(db, { sendMessage: async () => ({ ok: false, permanent: true, code: 'INVALID_REQUEST' }) }).claim();
  const worker = makeWorker(db, { sendMessage: async () => ({ ok: false, permanent: true, code: 'INVALID_REQUEST' }) });
  await worker.process(claim);
  assert.equal(db.attempts[0].outcome, 'permanent_failure');
  assert.equal(db.attempts[0].telegram_error_code, 'INVALID_REQUEST');
  assert.equal(JSON.stringify(db.attempts).includes('not-a-real-token'), false);
  assert.equal(JSON.stringify(db.attempts).includes('raw'), false);
});

test('ambiguous send becomes terminal and is never automatically claimed again', async () => {
  const db = createDatabase();
  const [claim] = await makeWorker(db, { sendMessage: async () => ({ ok: false, outcome: 'ambiguous', ambiguous: true, code: 'AMBIGUOUS_TIMEOUT', httpStatus: 200 }) }).claim();
  const worker = makeWorker(db, { sendMessage: async () => ({ ok: false, outcome: 'ambiguous', ambiguous: true, code: 'AMBIGUOUS_TIMEOUT', httpStatus: 200 }) });
  assert.equal(await worker.process(claim), true);
  assert.equal(db.deliveries.get(1).status, 'ambiguous');
  assert.equal(db.attempts[0].outcome, 'ambiguous');
  assert.equal(db.attempts[0].http_status, 200);
  assert.equal(db.deliveries.get(1).next_retry_at, null);
  assert.deepEqual(await worker.claim(), []);
});

test('expired in-flight attempt is made ambiguous instead of being reclaimed', async () => {
  const db = createDatabase();
  let signalStarted;
  let resolveSend;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const sendMessage = () => new Promise((resolve) => { resolveSend = resolve; signalStarted(); });
  const worker = makeWorker(db, { sendMessage });
  const [claim] = await worker.claim();
  const processing = worker.process(claim);
  await started;
  db.deliveries.get(1).lease_expires_at = new Date(Date.now() - 1);
  db.attempts[0].lease_expires_at = new Date(Date.now() - 1);
  assert.deepEqual(await worker.claim(), []);
  assert.equal(db.deliveries.get(1).status, 'ambiguous');
  assert.equal(db.attempts[0].outcome, 'ambiguous');
  resolveSend({ ok: true, messageId: 'late-success' });
  assert.equal(await processing, false);
  assert.equal(db.deliveries.get(1).status, 'ambiguous');
});

test('definitive retryable result schedules bounded retry and records retryable outcome', async () => {
  const db = createDatabase();
  const [claim] = await makeWorker(db, { sendMessage: async () => ({ ok: false, outcome: 'retryable_failure', code: 'RATE_LIMITED', retryAfter: 300 }) }).claim();
  const worker = makeWorker(db, { sendMessage: async () => ({ ok: false, outcome: 'retryable_failure', code: 'RATE_LIMITED', retryAfter: 300 }) });
  assert.equal(await worker.process(claim), true);
  assert.equal(db.deliveries.get(1).status, 'retry_scheduled');
  assert.equal(db.attempts[0].outcome, 'retryable_failure');
  assert.equal(db.attempts[0].retry_after_seconds, 300);
  assert.ok(db.deliveries.get(1).next_retry_at > new Date());
});


test('only a durable retry_authorized state can be claimed, and one claim consumes that eligibility', async () => {
  const db = createDatabase();
  db.deliveries.get(1).status = 'ambiguous';
  const worker = makeWorker(db);
  assert.deepEqual(await worker.claim(), []);
  db.deliveries.get(1).status = 'retry_authorized';
  db.authorizedRetries.add(1);
  const [retry] = await worker.claim();
  assert.equal(retry.attempt_count, 1);
  assert.equal(db.deliveries.get(1).status, 'processing');
  assert.deepEqual(await worker.claim(), []);
  assert.equal(db.attempts.length, 1);
});
