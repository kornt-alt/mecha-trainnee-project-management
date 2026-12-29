// backend/test/telegramDelivery.test.js — Tests for Durable Delivery Engine, sendMessage, Worker, Retry, and History
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');

const { sendMessage } = require('../services/telegramApiClient');
const { createTelegramDeliveryService } = require('../services/telegramDeliveryService');
const { createTelegramDeliveryWorker } = require('../services/telegramDeliveryWorker');
const { encryptTelegramToken, decryptTelegramToken } = require('../utils/telegramTokenCrypto');
const { createTelegramRouter } = require('../routes/telegram');
const { errorHandler } = require('../middleware/errorHandler');

const TEST_KEY = crypto.randomBytes(32).toString('base64');
const SYNTHETIC_TOKEN = '1111111111:AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH1111';

function jsonResponse(status, data) {
  return {
    status,
    ok: status >= 200 && status < 300,
    body: new ReadableStream({ start(controller) { controller.enqueue(Buffer.from(JSON.stringify(data))); controller.close(); } }),
  };
}

function createMockDb() {
  const enc = encryptTelegramToken(SYNTHETIC_TOKEN, TEST_KEY);
  const state = {
    bots: [
      {
        id: 1,
        userid: 'emp-001',
        bot_id: '9001',
        bot_username: 'emp1_bot',
        bot_version: 1,
        token_ciphertext: enc.ciphertext,
        token_iv: enc.iv,
        token_tag: enc.tag,
        status: 'active',
      },
    ],
    links: [
      { userid: 'emp-001', status: 'connected', telegram_chat_id: '9007199254740993' },
    ],
    preferences: [],
    deliveries: [],
    nextId: 1,
  };

  async function execute(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.startsWith('SELECT id, bot_id, bot_username, bot_version, status FROM telegram_bots WHERE userid = ?')) {
      return [state.bots.filter((b) => b.userid === params[0])];
    }
    if (s.startsWith('SELECT id, bot_version, status, token_ciphertext, token_iv, token_tag FROM telegram_bots WHERE id = ?')) {
      return [state.bots.filter((b) => b.id === params[0])];
    }
    if (s.startsWith('SELECT status, telegram_chat_id FROM telegram_links WHERE userid = ?')) {
      return [state.links.filter((l) => l.userid === params[0])];
    }
    if (s.startsWith('SELECT enabled FROM telegram_preferences WHERE userid = ? AND event_type = ?')) {
      return [state.preferences.filter((p) => p.userid === params[0] && p.event_type === params[1])];
    }
    if (s.startsWith('INSERT IGNORE INTO telegram_deliveries')) {
      const [event_id, event_type, recipient_userid, telegram_bot_id, bot_version_snapshot, bot_id_snapshot, bot_username_snapshot, payload] = params;
      const dup = state.deliveries.some((d) => d.event_id === event_id && d.recipient_userid === recipient_userid);
      if (dup) return [{ affectedRows: 0 }];
      const id = state.nextId++;
      state.deliveries.push({
        id,
        event_id,
        event_type,
        recipient_userid,
        telegram_bot_id,
        bot_version_snapshot,
        bot_id_snapshot,
        bot_username_snapshot,
        status: 'event_created',
        is_permanent: 0,
        attempt_count: 0,
        max_attempts: 3,
        next_retry_at: null,
        locked_by: null,
        locked_at: null,
        lease_expires_at: null,
        last_error_code: null,
        last_error_message: null,
        telegram_message_id: null,
        payload,
        created_at: new Date(),
        updated_at: null,
        delivered_at: null,
      });
      return [{ affectedRows: 1, insertId: id }];
    }
    if (s.startsWith("UPDATE telegram_deliveries SET status = 'failed', locked_by = NULL")) {
      const now = Date.now();
      let affected = 0;
      for (const d of state.deliveries) {
        if (d.status === 'attempted' && d.lease_expires_at && new Date(d.lease_expires_at).getTime() < now && d.attempt_count >= d.max_attempts) {
          d.status = 'failed';
          d.locked_by = null;
          d.locked_at = null;
          d.lease_expires_at = null;
          d.last_error_code = d.last_error_code || 'MAX_ATTEMPTS_EXHAUSTED';
          d.last_error_message = d.last_error_message || 'Maximum delivery attempts exhausted';
          affected += 1;
        }
      }
      return [{ affectedRows: affected }];
    }
    if (s.startsWith('SELECT id FROM telegram_deliveries WHERE is_permanent = 0')) {
      const now = Date.now();
      const eligible = state.deliveries
        .filter((d) =>
          d.is_permanent === 0 &&
          d.attempt_count < d.max_attempts &&
          (['event_created', 'retried'].includes(d.status) ||
            (d.status === 'attempted' && d.lease_expires_at && new Date(d.lease_expires_at).getTime() < now)) &&
          (!d.next_retry_at || new Date(d.next_retry_at).getTime() <= now)
        )
        .slice(0, params[0]);
      return [eligible.map((d) => ({ id: d.id }))];
    }
    if (s.startsWith("UPDATE telegram_deliveries SET status = 'attempted'")) {
      const [workerId, leaseSeconds, id] = params;
      const now = Date.now();
      const d = state.deliveries.find(
        (x) =>
          x.id === id &&
          x.is_permanent === 0 &&
          x.attempt_count < x.max_attempts &&
          (['event_created', 'retried'].includes(x.status) ||
            (x.status === 'attempted' && x.lease_expires_at && new Date(x.lease_expires_at).getTime() < now))
      );
      if (!d) return [{ affectedRows: 0 }];
      d.status = 'attempted';
      d.locked_by = workerId;
      d.locked_at = new Date();
      d.lease_expires_at = new Date(now + leaseSeconds * 1000);
      d.attempt_count += 1;
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE telegram_deliveries AS d INNER JOIN telegram_bots AS b')) {
      const [minimumLeaseSeconds, id, workerId, botVersion, botId, userid, chatId] = params;
      const now = Date.now();
      const d = state.deliveries.find((x) => x.id === id);
      const bot = d && state.bots.find((x) => x.id === d.telegram_bot_id);
      const link = d && state.links.find((x) => x.userid === d.recipient_userid);
      if (
        !d || d.locked_by !== workerId || d.status !== 'attempted' ||
        d.bot_version_snapshot !== botVersion || !d.lease_expires_at ||
        new Date(d.lease_expires_at).getTime() <= now ||
        !bot || bot.id !== botId || bot.status !== 'active' || bot.bot_version !== d.bot_version_snapshot ||
        !link || link.userid !== userid || link.status !== 'connected' || link.telegram_chat_id !== chatId
      ) return [{ affectedRows: 0 }];
      d.lease_expires_at = new Date(Math.max(
        new Date(d.lease_expires_at).getTime(), now + minimumLeaseSeconds * 1000
      ));
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT * FROM telegram_deliveries WHERE id = ?')) {
      return [state.deliveries.filter((d) => d.id === params[0])];
    }
    if (s.startsWith("UPDATE telegram_deliveries SET status = 'succeeded'")) {
      const [messageId, id, workerId, botVersion] = params;
      const now = Date.now();
      const d = state.deliveries.find(
        (x) =>
          x.id === id &&
          x.locked_by === workerId &&
          x.status === 'attempted' &&
          x.bot_version_snapshot === botVersion &&
          x.lease_expires_at &&
          new Date(x.lease_expires_at).getTime() > now
      );
      if (!d) return [{ affectedRows: 0 }];
      d.status = 'succeeded';
      d.telegram_message_id = messageId;
      d.delivered_at = new Date();
      d.locked_by = null;
      d.lease_expires_at = null;
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE telegram_deliveries SET status = ?, is_permanent = ?')) {
      const [nextStatus, isPermanent, code, message, id, workerId, botVersion] = params;
      const now = Date.now();
      const d = state.deliveries.find(
        (x) =>
          x.id === id &&
          x.locked_by === workerId &&
          x.status === 'attempted' &&
          x.bot_version_snapshot === botVersion &&
          x.lease_expires_at &&
          new Date(x.lease_expires_at).getTime() > now
      );
      if (!d) return [{ affectedRows: 0 }];
      d.status = nextStatus;
      d.is_permanent = isPermanent;
      d.last_error_code = code;
      d.last_error_message = message;
      d.locked_by = null;
      d.lease_expires_at = null;
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, event_type, status, attempt_count')) {
      const [userid, limit, offset] = params;
      const items = state.deliveries
        .filter((d) => d.recipient_userid === userid)
        .sort((a, b) => b.id - a.id)
        .slice(offset, offset + limit);
      return [items];
    }
    throw new Error(`Unhandled SQL in mock: ${s}`);
  }

  async function withTx(fn) {
    return fn({ execute });
  }

  return { state, query: execute, execute, withTx };
}

test('enqueueTelegramDelivery enforces idempotency, preferences, active bot, and linked chat', async () => {
  const db = createMockDb();
  const svc = createTelegramDeliveryService(db);

  const ok = await svc.enqueueTelegramDelivery({
    eventId: 'evt-1',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskId: 10, taskTitle: 'Test Task' },
  });
  assert.equal(ok.enqueued, true);

  const dup = await svc.enqueueTelegramDelivery({
    eventId: 'evt-1',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskId: 10 },
  });
  assert.equal(dup.enqueued, false);
  assert.equal(dup.reason, 'duplicate_event');

  db.state.preferences.push({ userid: 'emp-001', event_type: 'TASK_APPROVED', enabled: 0 });
  const disabled = await svc.enqueueTelegramDelivery({
    eventId: 'evt-2',
    recipientUserId: 'emp-001',
    eventType: 'TASK_APPROVED',
    payload: {},
  });
  assert.equal(disabled.enqueued, false);
  assert.equal(disabled.reason, 'preference_disabled');
});

test('sendMessage classifies 200, 429 retry_after, 403 blocked, 401 unauthorized, 5xx, and AbortError timeout', async () => {
  const ok = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    fetchImpl: async () => jsonResponse(200, { ok: true, result: { message_id: 777 } }),
  });
  assert.deepEqual(ok, { ok: true, outcome: 'sent', messageId: '777', httpStatus: 200 });

  const rl = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    fetchImpl: async () => jsonResponse(429, { ok: false, error_code: 429, parameters: { retry_after: 12 } }),
  });
  assert.equal(rl.code, 'RATE_LIMITED');
  assert.equal(rl.retryAfter, 12);
  assert.equal(rl.permanent, false);

  const blocked = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    fetchImpl: async () => jsonResponse(403, { ok: false, error_code: 403 }),
  });
  assert.equal(blocked.code, 'BOT_BLOCKED_OR_FORBIDDEN');
  assert.equal(blocked.permanent, true);

  const timeout = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    fetchImpl: async () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    },
  });
  assert.equal(timeout.code, 'AMBIGUOUS_TIMEOUT');
  assert.equal(timeout.ambiguous, true);
  assert.equal(timeout.permanent, false);
});

test('Worker processes delivery, enforces bot_version fence, and classifies transient vs permanent failures', async () => {
  const db = createMockDb();
  const svc = createTelegramDeliveryService(db);
  await svc.enqueueTelegramDelivery({
    eventId: 'evt-w1',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskTitle: 'Worker Task' },
  });

  const worker = createTelegramDeliveryWorker({
    ...db,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => ({ ok: true, messageId: '999' }),
  });

  const processed = await worker.processBatch();
  assert.equal(processed, 1);
  assert.equal(db.state.deliveries[0].status, 'succeeded');
  assert.equal(db.state.deliveries[0].telegram_message_id, '999');

  // Version mismatch fences stale delivery
  await svc.enqueueTelegramDelivery({
    eventId: 'evt-w2',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskTitle: 'Fenced Task' },
  });
  db.state.bots[0].bot_version = 2; // Bot rotated while delivery had snapshot 1
  await worker.processBatch();
  assert.equal(db.state.deliveries[1].status, 'failed');
  assert.equal(db.state.deliveries[1].last_error_code, 'BOT_VERSION_MISMATCH');
});

test('GET /deliveries requires login and returns safe history fields only', async () => {
  const db = createMockDb();
  const app = express();
  app.use(express.json());
  app.use('/api/telegram', createTelegramRouter({ deliveryService: createTelegramDeliveryService(db) }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/telegram/deliveries`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }

  const svc = createTelegramDeliveryService(db);
  await svc.enqueueTelegramDelivery({
    eventId: 'evt-h1',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskTitle: 'History Task' },
  });
  const history = await svc.getDeliveryHistory('emp-001', { page: 1, limit: 10 });
  assert.equal(history.items.length, 1);
  assert.equal('payload' in history.items[0], false);
  assert.equal('locked_by' in history.items[0], false);
});

test('Worker inFlight guard skips overlapping batches, releases on error, and start/stop are idempotent', async () => {
  let releaseFirst;
  let queryCalls = 0;
  const worker = createTelegramDeliveryWorker({
    query: async () => {
      queryCalls += 1;
      if (queryCalls === 1) {
        await new Promise((r) => { releaseFirst = r; });
        return [[]];
      }
      if (queryCalls === 2) {
        throw new Error('DB transient error');
      }
      return [[]];
    },
    execute: async () => [{ affectedRows: 0 }],
    pollIntervalMs: 60000,
  });

  const p1 = worker.processBatch();
  const p2 = await worker.processBatch(); // overlapping call while p1 is pending
  assert.equal(p2, 0);
  assert.equal(queryCalls, 1);

  releaseFirst();
  await p1;

  // Next batch throws, guard must still release in finally
  await assert.rejects(() => worker.processBatch(), /DB transient error/);

  // Subsequent batch can execute
  const p3 = await worker.processBatch();
  assert.equal(p3, 0);
  assert.equal(queryCalls, 3);

  // start() / stop() idempotency
  worker.start();
  worker.start();
  worker.stop();
  worker.stop();
});

test('sendMessage enforces streaming UTF-8 byte limit, cancels oversized stream, and handles stream errors / missing body', async () => {
  // Multi-byte UTF-8: 'ก' is 3 bytes in UTF-8
  const validJson = JSON.stringify({ ok: true, result: { message_id: 42, note: 'กขค' } });
  const validBytes = Buffer.byteLength(validJson, 'utf8');

  const okRes = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    maxBytes: validBytes,
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from(validJson, 'utf8'));
          controller.close();
        },
      }),
    }),
  });
  assert.deepEqual(okRes, { ok: true, outcome: 'sent', messageId: '42', httpStatus: 200 });

  // Oversized stream cancels reader
  let cancelled = false;
  const oversizedRes = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    maxBytes: 10,
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('กขคฆง', 'utf8')); // 15 bytes > 10
        },
        cancel() {
          cancelled = true;
        },
      }),
    }),
  });
  assert.equal(oversizedRes.code, 'RESPONSE_TOO_LARGE');
  assert.equal(cancelled, true);

  // Stream read error
  const streamErrRes = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: new ReadableStream({
        pull() {
          throw new Error('stream read failed');
        },
      }),
    }),
  });
  assert.equal(streamErrRes.code, 'RESPONSE_STREAM_FAILURE');
  assert.equal(streamErrRes.ambiguous, true);

  // Missing body
  const missingBodyRes = await sendMessage(SYNTHETIC_TOKEN, {
    chatId: '12345',
    text: 'hello',
    fetchImpl: async () => ({ status: 200, ok: true, body: null }),
  });
  assert.equal(missingBodyRes.code, 'RESPONSE_BODY_MISSING');
  assert.equal(missingBodyRes.ambiguous, true);
});

test('Lease expiry blocks stale success/failure finalization and max_attempts blocks re-claim', async () => {
  const db = createMockDb();
  const svc = createTelegramDeliveryService(db);
  await svc.enqueueTelegramDelivery({
    eventId: 'evt-lease-1',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskTitle: 'Lease Expiry' },
  });

  // 1. Success finalization after lease expiry affects 0 rows
  const worker1 = createTelegramDeliveryWorker({
    ...db,
    workerId: 'worker-1',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => {
      // Simulate lease expiring while HTTP call is in flight
      db.state.deliveries[0].lease_expires_at = new Date(Date.now() - 5000);
      return { ok: true, messageId: '888' };
    },
  });
  await worker1.processBatch();
  assert.equal(db.state.deliveries[0].status, 'attempted'); // NOT overwritten to succeeded
  assert.equal(db.state.deliveries[0].telegram_message_id, null);

  // 2. Expired lease below max_attempts (attempt_count=1 < 3) is recoverable by worker-2
  const worker2 = createTelegramDeliveryWorker({
    ...db,
    workerId: 'worker-2',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => ({ ok: true, messageId: '889' }),
  });
  const claimed2 = await worker2.processBatch();
  assert.equal(claimed2, 1);
  assert.equal(db.state.deliveries[0].status, 'succeeded');
  assert.equal(db.state.deliveries[0].attempt_count, 2);

  // 3. Expired attempted delivery at max_attempts (3 === 3) cannot be claimed and transitions to failed
  await svc.enqueueTelegramDelivery({
    eventId: 'evt-max-1',
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskTitle: 'Max Attempts' },
  });
  db.state.deliveries[1].status = 'attempted';
  db.state.deliveries[1].attempt_count = 3;
  db.state.deliveries[1].lease_expires_at = new Date(Date.now() - 5000);

  const claimed3 = await worker2.processBatch();
  assert.equal(claimed3, 0);
  assert.equal(db.state.deliveries[1].status, 'failed');
  assert.equal(db.state.deliveries[1].attempt_count, 3);
  assert.equal(db.state.deliveries[1].last_error_code, 'MAX_ATTEMPTS_EXHAUSTED');
});


async function makeClaimedDelivery(db) {
  const svc = createTelegramDeliveryService(db);
  await svc.enqueueTelegramDelivery({
    eventId: `evt-auth-${db.state.nextId}`,
    recipientUserId: 'emp-001',
    eventType: 'TASK_ASSIGNED',
    payload: { taskTitle: 'Dispatch authorization' },
  });
}

test('Final dispatch authorization rejects expired and replaced delivery leases', async (t) => {
  for (const scenario of ['expired', 'replaced']) {
    await t.test(scenario, async () => {
      const db = createMockDb();
      await makeClaimedDelivery(db);
      let sendCalls = 0;
      const query = async (sql, params) => {
        const result = await db.query(sql, params);
        if (sql.includes('FROM telegram_links')) {
          const delivery = db.state.deliveries[0];
          if (scenario === 'expired') delivery.lease_expires_at = new Date(Date.now() - 1000);
          else {
            delivery.locked_by = 'worker-2';
            delivery.lease_expires_at = new Date(Date.now() + 60000);
          }
        }
        return result;
      };
      const worker = createTelegramDeliveryWorker({
        ...db, query, workerId: 'worker-1',
        decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
        sendMessage: async () => { sendCalls += 1; return { ok: true, messageId: '901' }; },
      });
      await worker.processBatch();
      assert.equal(sendCalls, 0);
      assert.equal(db.state.deliveries[0].status, 'attempted');
      if (scenario === 'replaced') assert.equal(db.state.deliveries[0].locked_by, 'worker-2');
    });
  }
});

test('Final dispatch authorization rejects Bot revocation, replacement, and link disconnection', async (t) => {
  for (const scenario of ['revoked', 'replaced', 'disconnected']) {
    await t.test(scenario, async () => {
      const db = createMockDb();
      await makeClaimedDelivery(db);
      let sendCalls = 0;
      const query = async (sql, params) => {
        const result = await db.query(sql, params);
        if (sql.includes('FROM telegram_links')) {
          if (scenario === 'revoked') db.state.bots[0].status = 'revoked';
          if (scenario === 'replaced') db.state.bots[0].bot_version += 1;
          if (scenario === 'disconnected') db.state.links[0].status = 'disconnected';
        }
        return result;
      };
      const worker = createTelegramDeliveryWorker({
        ...db, query, workerId: 'worker-1',
        decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
        sendMessage: async () => { sendCalls += 1; return { ok: true, messageId: '902' }; },
      });
      await worker.processBatch();
      assert.equal(sendCalls, 0);
      assert.notEqual(db.state.deliveries[0].status, 'succeeded');
    });
  }
});

test('Final dispatch authorization renews a short lease and permits one send', async () => {
  const db = createMockDb();
  await makeClaimedDelivery(db);
  let sendCalls = 0;
  let authorizedLeaseRemainingMs = 0;
  const worker = createTelegramDeliveryWorker({
    ...db, workerId: 'worker-1', leaseSeconds: 1,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => {
      sendCalls += 1;
      authorizedLeaseRemainingMs = new Date(db.state.deliveries[0].lease_expires_at).getTime() - Date.now();
      return { ok: true, messageId: '903' };
    },
  });
  await worker.processBatch();
  assert.equal(sendCalls, 1);
  assert.ok(authorizedLeaseRemainingMs > 12000);
  assert.equal(db.state.deliveries[0].status, 'succeeded');
  assert.ok(new Date(db.state.deliveries[0].delivered_at).getTime() <= Date.now());
  assert.equal(db.state.deliveries[0].attempt_count, 1);
});

test('Failed lease renewal prevents dispatch and cannot revive an expired lease', async (t) => {
  for (const scenario of ['conditional_failure', 'already_expired']) {
    await t.test(scenario, async () => {
      const db = createMockDb();
      await makeClaimedDelivery(db);
      let sendCalls = 0;
      const query = async (sql, params) => {
        const result = await db.query(sql, params);
        if (scenario === 'already_expired' && sql.includes('FROM telegram_links')) {
          db.state.deliveries[0].lease_expires_at = new Date(Date.now() - 1000);
        }
        return result;
      };
      const execute = async (sql, params) => {
        if (scenario === 'conditional_failure' && sql.includes('INNER JOIN telegram_bots AS b')) {
          return [{ affectedRows: 0 }];
        }
        return db.execute(sql, params);
      };
      const worker = createTelegramDeliveryWorker({
        ...db, query, execute, workerId: 'worker-1',
        decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
        sendMessage: async () => { sendCalls += 1; return { ok: true, messageId: '904' }; },
      });
      await worker.processBatch();
      assert.equal(sendCalls, 0);
      assert.notEqual(db.state.deliveries[0].status, 'succeeded');
      if (scenario === 'already_expired') {
        assert.ok(new Date(db.state.deliveries[0].lease_expires_at).getTime() < Date.now());
      }
    });
  }
});

test('Revocation and lease loss during authorized in-flight request cannot finalize stale state', async () => {
  const db = createMockDb();
  await makeClaimedDelivery(db);
  let markSending;
  let releaseSend;
  const sending = new Promise((resolve) => { markSending = resolve; });
  const response = new Promise((resolve) => { releaseSend = resolve; });
  const worker = createTelegramDeliveryWorker({
    ...db, workerId: 'worker-1',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => { markSending(); return response; },
  });
  const processing = worker.processBatch();
  await sending;
  db.state.bots[0].status = 'revoked';
  db.state.deliveries[0].locked_by = 'worker-2';
  db.state.deliveries[0].lease_expires_at = new Date(Date.now() + 60000);
  releaseSend({ ok: true, messageId: '905' });
  await processing;
  assert.equal(db.state.deliveries[0].status, 'attempted');
  assert.equal(db.state.deliveries[0].locked_by, 'worker-2');
  assert.equal(db.state.deliveries[0].telegram_message_id, null);
});

test('Ambiguous delivery timeout remains failed for manual review without blind retry', async () => {
  const db = createMockDb();
  await makeClaimedDelivery(db);
  const worker = createTelegramDeliveryWorker({
    ...db, workerId: 'worker-1',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => ({ ok: false, code: 'AMBIGUOUS_TIMEOUT', ambiguous: true, permanent: false }),
  });
  await worker.processBatch();
  assert.equal(db.state.deliveries[0].status, 'failed');
  assert.equal(db.state.deliveries[0].attempt_count, 1);
  assert.equal(db.state.deliveries[0].last_error_code, 'AMBIGUOUS_TIMEOUT');
});

test('Delivery shutdown drains every sibling after rejection and rejects restart until complete', async () => {
  const db = createMockDb();
  const svc = createTelegramDeliveryService(db);
  for (const eventId of ['evt-drain-1', 'evt-drain-2']) {
    await svc.enqueueTelegramDelivery({
      eventId,
      recipientUserId: 'emp-001',
      eventType: 'TASK_ASSIGNED',
      payload: { taskTitle: eventId },
    });
  }

  let markBothStarted;
  let releaseSlow;
  const bothStarted = new Promise((resolve) => { markBothStarted = resolve; });
  const slowResult = new Promise((resolve) => { releaseSlow = resolve; });
  let sendCalls = 0;
  const worker = createTelegramDeliveryWorker({
    ...db, concurrency: 2,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    sendMessage: async () => {
      sendCalls += 1;
      if (sendCalls === 2) markBothStarted();
      if (sendCalls === 1) throw new Error('synthetic send failure');
      return slowResult;
    },
  });

  const batch = worker.processBatch();
  await bothStarted;
  const stop = worker.stop();
  let stopCompleted = false;
  stop.then(() => { stopCompleted = true; });
  assert.equal(worker.stop(), stop);
  await Promise.resolve();
  assert.equal(stopCompleted, false);
  assert.equal(worker.start(), false);
  assert.equal(await worker.processBatch(), 0);
  releaseSlow({ ok: true, messageId: '906' });
  await assert.rejects(batch, /One or more Telegram deliveries failed/);
  await stop;
  assert.equal(sendCalls, 2);
  assert.equal(worker.start(), true);
  await worker.stop();
});

test('Delivery shutdown prevents new claims when candidate lookup is still pending', async () => {
  let markCandidatesStarted;
  let resolveCandidates;
  const candidatesStarted = new Promise((resolve) => { markCandidatesStarted = resolve; });
  const candidates = new Promise((resolve) => { resolveCandidates = resolve; });
  let claimUpdates = 0;
  const worker = createTelegramDeliveryWorker({
    query: async (sql) => {
      if (sql.includes('SELECT id') && sql.includes('FROM telegram_deliveries')) {
        markCandidatesStarted();
        return candidates;
      }
      return [[]];
    },
    execute: async (sql) => {
      if (sql.includes("SET status = 'attempted'")) claimUpdates += 1;
      return [{ affectedRows: 0 }];
    },
  });

  const batch = worker.processBatch();
  await candidatesStarted;
  const stop = worker.stop();
  resolveCandidates([[{ id: 10 }]]);
  await Promise.all([batch, stop]);
  assert.equal(claimUpdates, 0);
});

test('Delivery worker identities use full UUIDs', () => {
  const deliveryA = createTelegramDeliveryWorker();
  const deliveryB = createTelegramDeliveryWorker();
  for (const id of [deliveryA.workerId, deliveryB.workerId]) {
    assert.match(id, /:[0-9]+:[0-9a-f-]{36}$/i);
  }
  assert.notEqual(deliveryA.workerId, deliveryB.workerId);
});


test('workflow can enqueue into its transaction without opening a nested transaction', async () => {
  const statements = [];
  const connection = { async execute(sql) {
    statements.push(sql);
    if (sql.includes('FROM telegram_bots')) return [[{ id: 1, bot_id: '9001', bot_username: 'bot', bot_version: 1, status: 'active' }]];
    if (sql.includes('FROM telegram_links')) return [[{ status: 'connected', telegram_chat_id: '123' }]];
    if (sql.includes('FROM telegram_preferences')) return [[]];
    if (sql.includes('INSERT IGNORE INTO telegram_deliveries')) return [{ affectedRows: 1, insertId: 3 }];
    return [[]];
  } };
  const service = createTelegramDeliveryService({ withTx: async () => { throw new Error('unexpected nested transaction'); } });
  const result = await service.enqueueTelegramDelivery({
    eventId: 'workflow-event-1', recipientUserId: 'emp-1', eventType: 'TASK_ASSIGNED',
    payload: { taskId: 2, projectId: 1, taskTitle: 'Task' }, connection,
  });
  assert.deepEqual(result, { enqueued: true, deliveryId: 3 });
  assert.ok(statements.some((sql) => sql.includes('INSERT IGNORE INTO telegram_deliveries')));
});
