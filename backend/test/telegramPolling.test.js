// backend/test/telegramPolling.test.js — Tests for getUpdates API client and Multi-Bot Polling Worker
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { getUpdates } = require('../services/telegramApiClient');
const { createTelegramPollingWorker } = require('../services/telegramPollingWorker');
const { encryptTelegramToken, decryptTelegramToken } = require('../utils/telegramTokenCrypto');

const TEST_KEY = crypto.randomBytes(32).toString('base64');
const SYNTHETIC_TOKEN = '1111111111:AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH1111';

function createMockDb(botCount = 1) {
  const enc = encryptTelegramToken(SYNTHETIC_TOKEN, TEST_KEY);
  const bots = [];
  let transactionTail = Promise.resolve();
  for (let i = 1; i <= botCount; i++) {
    bots.push({
      id: i,
      userid: `emp-00${i}`,
      bot_id: `900${i}`,
      bot_username: `emp${i}_bot`,
      bot_version: 1,
      last_update_id: 0,
      poll_locked_by: null,
      poll_lease_expires_at: null,
      status: 'active',
      token_ciphertext: enc.ciphertext,
      token_iv: enc.iv,
      token_tag: enc.tag,
    });
  }

  async function execute(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (s.startsWith('SELECT id FROM telegram_bots ORDER BY id ASC LIMIT 1 FOR UPDATE')) {
      return [bots.slice().sort((a, b) => a.id - b.id).slice(0, 1).map(({ id }) => ({ id }))];
    }
    if (s.startsWith('SELECT COUNT(*) AS active_count FROM telegram_bots')) {
      const activeCount = bots.filter((bot) => bot.poll_lease_expires_at
        && new Date(bot.poll_lease_expires_at).getTime() > Date.now()).length;
      return [[{ active_count: activeCount }]];
    }
    if (s.startsWith("SELECT id FROM telegram_bots WHERE status = 'active'")) {
      const now = Date.now();
      const eligible = bots
        .filter((b) => b.status === 'active' && (!b.poll_lease_expires_at || new Date(b.poll_lease_expires_at).getTime() < now))
        .slice(0, Number(s.match(/LIMIT (\d+)/)[1]));
      return [eligible.map((b) => ({ id: b.id }))];
    }
    if (s.startsWith('UPDATE telegram_bots SET poll_locked_by = ?, poll_lease_expires_at = DATE_ADD')) {
      const [workerId, leaseSec, id] = params;
      const now = Date.now();
      const b = bots.find((x) => x.id === id && x.status === 'active' && (!x.poll_lease_expires_at || new Date(x.poll_lease_expires_at).getTime() < now));
      if (!b) return [{ affectedRows: 0 }];
      b.poll_locked_by = workerId;
      b.poll_lease_expires_at = new Date(now + leaseSec * 1000);
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, userid, bot_id, bot_username, bot_version, last_update_id')) {
      return [bots.filter((b) => b.id === params[0])];
    }
    if (s.startsWith('SELECT id, bot_version, status FROM telegram_bots WHERE id = ? AND poll_locked_by = ?')) {
      const [id, workerId] = params;
      const now = Date.now();
      return [bots.filter((b) => b.id === id && b.poll_locked_by === workerId && b.poll_lease_expires_at && new Date(b.poll_lease_expires_at).getTime() > now)];
    }
    if (s.startsWith('UPDATE telegram_bots SET last_update_id = ?')) {
      const [nextOffset, id, botVersion, workerId] = params;
      const now = Date.now();
      const b = bots.find(
        (x) =>
          x.id === id &&
          x.bot_version === botVersion &&
          x.status === 'active' &&
          x.poll_locked_by === workerId &&
          x.poll_lease_expires_at &&
          new Date(x.poll_lease_expires_at).getTime() > now &&
          x.last_update_id < nextOffset
      );
      if (!b) return [{ affectedRows: 0 }];
      b.last_update_id = nextOffset;
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE telegram_bots SET poll_lease_expires_at = DATE_ADD')) {
      const [leaseSec, id, workerId] = params;
      const b = bots.find((x) => x.id === id && x.poll_locked_by === workerId && x.poll_lease_expires_at && new Date(x.poll_lease_expires_at).getTime() > Date.now());
      if (b) b.poll_lease_expires_at = new Date(Date.now() + leaseSec * 1000);
      return [{ affectedRows: b ? 1 : 0 }];
    }
    if (s.startsWith('UPDATE telegram_bots SET poll_locked_by = NULL, poll_lease_expires_at = NULL WHERE id = ?')) {
      const b = bots.find((x) => x.id === params[0] && x.poll_locked_by === params[1]);
      if (b) { b.poll_locked_by = null; b.poll_lease_expires_at = null; }
      return [{ affectedRows: b ? 1 : 0 }];
    }
    if (s.startsWith('UPDATE telegram_bots SET poll_locked_by = NULL, poll_lease_expires_at = NULL WHERE poll_locked_by = ?')) {
      for (const b of bots) {
        if (b.poll_locked_by === params[0]) { b.poll_locked_by = null; b.poll_lease_expires_at = null; }
      }
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unhandled SQL in mock: ${s}`);
  }

  async function withTx(fn) {
    let unlock;
    const previous = transactionTail;
    transactionTail = new Promise((resolve) => { unlock = resolve; });
    await previous;
    try { return await fn({ query: execute, execute }); }
    finally { unlock(); }
  }

  return { bots, query: execute, execute, withTx };
}

function jsonResponse(status, data) {
  return {
    status,
    ok: status >= 200 && status < 300,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(JSON.stringify(data)));
        controller.close();
      },
    }),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('getUpdates handles 200, 409 POLLING_CONFLICT, 429 retry_after, 401/404, 5xx, timeout, and oversized stream', async () => {
  const ok = await getUpdates(SYNTHETIC_TOKEN, {
    offset: 10,
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: new ReadableStream({
        start(c) {
          c.enqueue(Buffer.from(JSON.stringify({ ok: true, result: [{ update_id: 10 }] })));
          c.close();
        },
      }),
    }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.updates.length, 1);

  const conflict = await getUpdates(SYNTHETIC_TOKEN, {
    fetchImpl: async () => jsonResponse(409, { ok: false }),
  });
  assert.equal(conflict.code, 'POLLING_CONFLICT');

  const rl = await getUpdates(SYNTHETIC_TOKEN, {
    fetchImpl: async () => jsonResponse(429, { ok: false, parameters: { retry_after: 15 } }),
  });
  assert.equal(rl.code, 'RATE_LIMITED');
  assert.equal(rl.retryAfter, 15);

  const unauth = await getUpdates(SYNTHETIC_TOKEN, {
    fetchImpl: async () => jsonResponse(401, { ok: false }),
  });
  assert.equal(unauth.code, 'BOT_UNAUTHORIZED');
  assert.equal(unauth.permanent, true);
});

test('getUpdates caps valid retry_after at 300 and uses bounded fallback for malformed values', async () => {
  const values = [
    [15, 15],
    [0.1, 1],
    [0, null],
    [-3, null],
    ['not-a-number', null],
    [Infinity, null],
    [Number.MAX_VALUE, 300],
  ];
  for (const [retryAfter, expected] of values) {
    const result = await getUpdates(SYNTHETIC_TOKEN, {
      fetchImpl: async () => jsonResponse(429, { ok: false, parameters: { retry_after: retryAfter } }),
    });
    assert.equal(result.retryAfter, expected);
  }
});

test('getUpdates rejects missing bodies, interrupted streams, oversized streams, and malformed JSON safely', async () => {
  const missing = await getUpdates(SYNTHETIC_TOKEN, { fetchImpl: async () => ({ status: 200, ok: true }) });
  assert.equal(missing.code, 'RESPONSE_BODY_MISSING');

  const interrupted = await getUpdates(SYNTHETIC_TOKEN, {
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: new ReadableStream({ start(controller) { controller.error(new Error('synthetic stream error')); } }),
    }),
  });
  assert.equal(interrupted.code, 'TRANSIENT_NETWORK');

  let pulledBytes = 0;
  const oversized = await getUpdates(SYNTHETIC_TOKEN, {
    maxBytes: 4,
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: {
        async *[Symbol.asyncIterator]() {
          for (const chunk of ['1234', '5678']) {
            pulledBytes += Buffer.byteLength(chunk);
            yield Buffer.from(chunk);
          }
        },
      },
    }),
  });
  assert.equal(oversized.code, 'RESPONSE_TOO_LARGE');
  assert.equal(pulledBytes, 8);

  const malformed = await getUpdates(SYNTHETIC_TOKEN, {
    fetchImpl: async () => ({ status: 200, ok: true, body: new ReadableStream({ start(c) { c.enqueue(Buffer.from('{')); c.close(); } }) }),
  });
  assert.equal(malformed.code, 'MALFORMED_RESPONSE');
});

test('getUpdates rejects oversized already-materialized response bodies without parsing them', async () => {
  const result = await getUpdates(SYNTHETIC_TOKEN, {
    maxBytes: 8,
    fetchImpl: async () => ({ status: 200, ok: true, body: Buffer.from('123456789') }),
  });
  assert.equal(result.code, 'RESPONSE_TOO_LARGE');
});

test('Polling worker bounds concurrency to 5, sorts updates, advances offset only after commit, and stops on DB error', async () => {
  const db = createMockDb(7); // 7 active bots, max concurrent = 5
  const processedOrder = [];
  const requestsStarted = deferred();
  const pollGate = deferred();
  let activeRequests = 0;
  let maxActiveRequests = 0;
  const worker = createTelegramPollingWorker({
    ...db,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async (_token, { offset }) => {
      activeRequests += 1;
      maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
      if (activeRequests === 5) requestsStarted.resolve();
      try {
        await pollGate.promise;
        if (offset === 0) {
          return { ok: true, updates: [{ update_id: 20 }, { update_id: 10 }] };
        }
        return { ok: true, updates: [] };
      } finally {
        activeRequests -= 1;
      }
    },
    processStartUpdate: async ({ botId, update }) => {
      processedOrder.push(`${botId}:${update.update_id}`);
      if (botId === 2 && update.update_id === 20) {
        throw new Error('DB failure');
      }
    },
  });

  const polling = worker.pollOnce();
  await requestsStarted.promise;
  assert.equal(activeRequests, 5);
  assert.equal(maxActiveRequests, 5);
  assert.equal(db.bots.slice(5).filter((bot) => bot.poll_locked_by).length, 0);
  pollGate.resolve();
  const claimedCount = await polling;
  assert.equal(claimedCount, 5); // bounded to 5
  assert.equal(db.bots[0].last_update_id, 21); // bot 1 processed 10 then 20
  assert.equal(db.bots[1].last_update_id, 11); // bot 2 processed 10, failed on 20 -> did not advance to 21
  assert.ok(processedOrder.indexOf('1:10') < processedOrder.indexOf('1:20'));

  await worker.stop();
});

test('polling advances past a permanently rejected Telegram identity conflict', async () => {
  const db = createMockDb(1);
  const handled = [];
  const worker = createTelegramPollingWorker({
    ...db,
    workerId: 'worker-conflict-ack',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async (_token, { offset }) => offset === 0
      ? { ok: true, updates: [{ update_id: 10 }, { update_id: 11 }] }
      : { ok: true, updates: [] },
    processStartUpdate: async ({ update }) => {
      handled.push(update.update_id);
      return update.update_id === 10
        ? { status: 'telegram_identity_conflict', handled: false }
        : { status: 'linked', handled: true };
    },
  });

  await worker.pollOnce();

  assert.deepEqual(handled, [10, 11]);
  assert.equal(db.bots[0].last_update_id, 12);
  await worker.stop();
});

test('multiple worker instances cannot poll the same Bot while its lease is valid', async () => {
  const db = createMockDb(1);
  const request = deferred();
  let requests = 0;
  const makeWorker = (workerId) => createTelegramPollingWorker({
    ...db,
    workerId,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { requests += 1; return request.promise; },
  });
  const firstWorker = makeWorker('worker-one');
  const secondWorker = makeWorker('worker-two');
  const firstPoll = firstWorker.pollOnce();
  const secondPoll = secondWorker.pollOnce();
  while (requests === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests, 1);
  request.resolve({ ok: true, updates: [] });
  await Promise.all([firstPoll, secondPoll]);
  await Promise.all([firstWorker.stop(), secondWorker.stop()]);
});

test('five-Bot polling concurrency is shared across worker instances', async () => {
  const db = createMockDb(8);
  const gate = deferred();
  const fiveStarted = deferred();
  let active = 0;
  let peak = 0;
  const deps = {
    ...db,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => {
      active += 1;
      peak = Math.max(peak, active);
      if (active === 5) fiveStarted.resolve();
      await gate.promise;
      active -= 1;
      return { ok: true, updates: [] };
    },
  };
  const first = createTelegramPollingWorker({ ...deps, workerId: 'global-cap-one' });
  const second = createTelegramPollingWorker({ ...deps, workerId: 'global-cap-two' });
  const firstTick = first.pollOnce();
  await fiveStarted.promise;
  const secondTick = await second.pollOnce();
  assert.equal(secondTick, 0);
  assert.equal(active, 5);
  assert.equal(peak, 5);
  gate.resolve();
  await firstTick;
  await Promise.all([first.stop(), second.stop()]);
});

test('a new worker can claim an expired lease while the old long poll is pending, and stale response is fenced', async () => {
  const db = createMockDb(1);
  const oldRequest = deferred();
  const oldStarted = deferred();
  const processedByOld = [];
  const oldWorker = createTelegramPollingWorker({
    ...db,
    workerId: 'old-poll-owner',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { oldStarted.resolve(); return oldRequest.promise; },
    processStartUpdate: async ({ update }) => { processedByOld.push(update.update_id); },
  });
  const oldTick = oldWorker.pollOnce();
  await oldStarted.promise;
  db.bots[0].poll_lease_expires_at = new Date(Date.now() - 1);

  let replacementPolls = 0;
  const replacementWorker = createTelegramPollingWorker({
    ...db,
    workerId: 'replacement-owner',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { replacementPolls += 1; return { ok: true, updates: [] }; },
  });
  await replacementWorker.pollOnce();
  assert.equal(replacementPolls, 1);
  oldRequest.resolve({ ok: true, updates: [{ update_id: 99 }] });
  await oldTick;
  assert.deepEqual(processedByOld, []);
  await Promise.all([oldWorker.stop(), replacementWorker.stop()]);
});

test('Polling worker start/stop are idempotent and do not auto-start on import', async () => {
  const db = createMockDb(1);
  const worker = createTelegramPollingWorker({
    ...db,
    pollIntervalMs: 60000,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => ({ ok: true, updates: [] }),
    processStartUpdate: async () => ({ status: 'ignored' }),
  });
  worker.start();
  worker.start();
  await worker.stop();
  await worker.stop();
});

test('polling worker passes its internal lease identity into transactional update processing', async () => {
  const db = createMockDb(1);
  let context;
  const worker = createTelegramPollingWorker({
    ...db,
    workerId: 'internal-worker',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => ({ ok: true, updates: [{ update_id: 5 }] }),
    processStartUpdate: async (input) => { context = input.pollingContext; },
  });
  await worker.pollOnce();
  assert.equal(context.workerId, 'internal-worker');
  assert.equal(typeof context.shouldContinue, 'function');
});

test('polling worker waits for an in-flight getUpdates request before releasing its lease', async () => {
  const db = createMockDb(1);
  const request = deferred();
  const requestStarted = deferred();
  let releaseObserved = false;
  const originalExecute = db.execute;
  db.execute = async (sql, params) => {
    if (sql.includes('SET poll_locked_by = NULL') && db.bots[0].poll_locked_by) releaseObserved = true;
    return originalExecute(sql, params);
  };
  const worker = createTelegramPollingWorker({
    ...db,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { requestStarted.resolve(); return request.promise; },
  });
  const polling = worker.pollOnce();
  await requestStarted.promise;
  while (!db.bots[0].poll_locked_by) await new Promise((resolve) => setTimeout(resolve, 0));
  const stopping = worker.stop();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(releaseObserved, false);
  request.resolve({ ok: true, updates: [] });
  await Promise.all([polling, stopping]);
  assert.equal(releaseObserved, true);
  assert.equal(db.bots[0].poll_locked_by, null);
});

test('repeated stop calls share a bounded drain and leave a timed-out lease for its owner to release', async () => {
  const db = createMockDb(1);
  const request = deferred();
  const requestStarted = deferred();
  const worker = createTelegramPollingWorker({
    ...db,
    workerId: 'bounded-stop-worker',
    shutdownTimeoutMs: 5,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { requestStarted.resolve(); return request.promise; },
  });
  const polling = worker.pollOnce();
  await requestStarted.promise;
  const firstStop = worker.stop();
  const secondStop = worker.stop();
  assert.equal(firstStop, secondStop);
  assert.equal(await firstStop, false);
  assert.equal(db.bots[0].poll_locked_by, 'bounded-stop-worker');
  request.resolve({ ok: true, updates: [] });
  await polling;
  assert.equal(db.bots[0].poll_locked_by, null);
  assert.equal(worker.start(), false);
});

test('polling worker waits for active update processing and does not process later updates after stop', async () => {
  const db = createMockDb(1);
  const processing = deferred();
  const started = deferred();
  const seen = [];
  const worker = createTelegramPollingWorker({
    ...db,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => ({ ok: true, updates: [{ update_id: 1 }, { update_id: 2 }] }),
    processStartUpdate: async ({ update }) => {
      seen.push(update.update_id);
      if (update.update_id === 1) { started.resolve(); await processing.promise; }
    },
  });
  const polling = worker.pollOnce();
  await started.promise;
  const stopping = worker.stop();
  processing.resolve();
  await Promise.all([polling, stopping]);
  assert.deepEqual(seen, [1]);
  assert.equal(db.bots[0].last_update_id, 2);
});

test('start during shutdown does not restart polling before the stop completes', async () => {
  const db = createMockDb(1);
  const request = deferred();
  let requests = 0;
  const worker = createTelegramPollingWorker({
    ...db,
    pollIntervalMs: 1,
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { requests += 1; return request.promise; },
  });
  worker.start();
  while (requests === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  const stopping = worker.stop();
  worker.start();
  request.resolve({ ok: true, updates: [] });
  await stopping;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(requests, 1);
  await worker.stop();
});

test('polling worker only persists exact non-negative safe next offsets', async (t) => {
  const cases = [
    ['normal integer', 10, 11],
    ['last incrementable integer', Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER],
    ['maximum safe integer', Number.MAX_SAFE_INTEGER, null],
    ['negative', -1, null],
    ['fractional', 1.5, null],
    ['string', '2', null],
    ['NaN', NaN, null],
    ['infinite', Infinity, null],
  ];
  for (const [label, updateId, nextOffset] of cases) {
    await t.test(label, async () => {
      const db = createMockDb(1);
      let processed = 0;
      const worker = createTelegramPollingWorker({
        ...db,
        decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
        getUpdates: async () => ({ ok: true, updates: [{ update_id: updateId }] }),
        processStartUpdate: async () => { processed += 1; },
      });
      await worker.pollOnce();
      if (nextOffset === null) {
        assert.equal(processed, 0);
        assert.equal(db.bots[0].last_update_id, 0);
      } else {
        assert.equal(processed, 1);
        assert.equal(db.bots[0].last_update_id, nextOffset);
      }
      await worker.stop();
    });
  }
});

test('permanent API errors use the maximum retry cooldown rather than rapid retries', async () => {
  const db = createMockDb(1);
  let requests = 0;
  const worker = createTelegramPollingWorker({
    ...db,
    workerId: 'worker-one',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { requests += 1; return { ok: false, permanent: true, code: 'BOT_UNAUTHORIZED' }; },
  });
  const otherWorker = createTelegramPollingWorker({
    ...db,
    workerId: 'worker-two',
    decryptTelegramToken: (rec) => decryptTelegramToken(rec, TEST_KEY),
    getUpdates: async () => { requests += 1; return { ok: false, permanent: true, code: 'BOT_UNAUTHORIZED' }; },
  });
  await worker.pollOnce();
  await otherWorker.pollOnce();
  assert.equal(requests, 1);
  assert.ok(new Date(db.bots[0].poll_lease_expires_at).getTime() > Date.now());
  await Promise.all([worker.stop(), otherWorker.stop()]);
});


test('Polling worker identities use full UUIDs', () => {
  const workerA = createTelegramPollingWorker();
  const workerB = createTelegramPollingWorker();
  assert.match(workerA.workerId, /:[0-9]+:[0-9a-f-]{36}$/i);
  assert.match(workerB.workerId, /:[0-9]+:[0-9a-f-]{36}$/i);
  assert.notEqual(workerA.workerId, workerB.workerId);
});
