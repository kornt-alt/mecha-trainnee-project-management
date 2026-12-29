// backend/test/telegramBotManagement.test.js — Tests for Multi-Bot Management API & Service
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');

const { getMe } = require('../services/telegramApiClient');
const { createTelegramBotService } = require('../services/telegramBotService');
const { encryptTelegramToken } = require('../utils/telegramTokenCrypto');
const { errorHandler } = require('../middleware/errorHandler');
const { createTelegramRouter } = require('../routes/telegram');

const TEST_KEY = crypto.randomBytes(32).toString('base64');
const SYNTHETIC_TOKEN_1 = '1111111111:AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH1111';
const SYNTHETIC_TOKEN_2 = '2222222222:AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH2222';

function jsonResponse(status, data) {
  return {
    status,
    ok: status >= 200 && status < 300,
    body: new ReadableStream({ start(controller) { controller.enqueue(Buffer.from(JSON.stringify(data))); controller.close(); } }),
  };
}

function createMockDb() {
  const state = {
    bots: [],
    links: [],
    linkTokens: [],
    deliveries: [],
    nextBotId: 1,
  };

  async function execute(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.startsWith('SELECT id, bot_id, bot_username, bot_version, status, created_at, updated_at FROM telegram_bots WHERE userid = ?')) {
      return [state.bots.filter((b) => b.userid === params[0])];
    }
    if (
      s.startsWith('SELECT id, bot_id, bot_version, status FROM telegram_bots WHERE userid = ? FOR UPDATE') ||
      s.startsWith('SELECT id, bot_version, status FROM telegram_bots WHERE userid = ? FOR UPDATE')
    ) {
      return [state.bots.filter((b) => b.userid === params[0])];
    }
    if (s.startsWith('SELECT userid FROM telegram_bots WHERE bot_id = ? AND userid <> ? FOR UPDATE')) {
      return [state.bots.filter((b) => b.bot_id === params[0] && b.userid !== params[1])];
    }
    if (s.startsWith('INSERT INTO telegram_bots')) {
      const [userid, bot_id, bot_username, token_ciphertext, token_iv, token_tag] = params;
      const now = new Date().toISOString();
      state.bots.push({
        id: state.nextBotId++,
        userid,
        bot_id,
        bot_username,
        bot_version: 1,
        token_ciphertext,
        token_iv,
        token_tag,
        status: 'active',
        created_at: now,
        updated_at: null,
      });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE telegram_bots SET bot_username = ?, bot_version = ?')) {
      const [bot_username, bot_version, token_ciphertext, token_iv, token_tag, id] = params;
      const bot = state.bots.find((b) => b.id === id);
      if (bot) {
        Object.assign(bot, { bot_username, bot_version, token_ciphertext, token_iv, token_tag, status: 'active', updated_at: new Date().toISOString() });
      }
      return [{ affectedRows: bot ? 1 : 0 }];
    }
    if (s.startsWith('UPDATE telegram_bots SET bot_id = ?, bot_username = ?')) {
      const [bot_id, bot_username, bot_version, token_ciphertext, token_iv, token_tag, id] = params;
      const bot = state.bots.find((b) => b.id === id);
      if (bot) {
        Object.assign(bot, { bot_id, bot_username, bot_version, token_ciphertext, token_iv, token_tag, status: 'active', updated_at: new Date().toISOString() });
      }
      return [{ affectedRows: bot ? 1 : 0 }];
    }
    if (s.startsWith("UPDATE telegram_bots SET status = 'revoked'")) {
      const [bot_version, id] = params;
      const bot = state.bots.find((b) => b.id === id);
      if (bot) {
        Object.assign(bot, { status: 'revoked', bot_version, updated_at: new Date().toISOString() });
      }
      return [{ affectedRows: bot ? 1 : 0 }];
    }
    if (s.startsWith('UPDATE telegram_deliveries SET bot_version_snapshot = ?')) {
      const [bot_version_snapshot, bot_username_snapshot, telegram_bot_id] = params;
      for (const d of state.deliveries) {
        if (d.telegram_bot_id === telegram_bot_id && ['event_created', 'retried'].includes(d.status) && !d.locked_by) {
          d.bot_version_snapshot = bot_version_snapshot;
          d.bot_username_snapshot = bot_username_snapshot;
        }
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE telegram_link_tokens SET used_at = NOW()')) {
      for (const t of state.linkTokens) {
        if (t.userid === params[0] && !t.used_at) t.used_at = new Date().toISOString();
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE telegram_links SET status = 'disconnected'")) {
      for (const l of state.links) {
        if (l.userid === params[0]) {
          l.status = 'disconnected';
          l.telegram_bot_id = null;
          l.telegram_user_id = null;
          l.telegram_chat_id = null;
        }
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE telegram_deliveries SET status = 'failed'")) {
      const telegram_bot_id = params[0];
      const isReplaced = s.includes('BOT_REPLACED');
      const code = isReplaced ? 'BOT_REPLACED' : 'BOT_REVOKED';
      const msg = isReplaced ? 'Bot replaced by user' : 'Bot revoked by user';
      for (const d of state.deliveries) {
        if (d.telegram_bot_id === telegram_bot_id && ['event_created', 'retried'].includes(d.status) && !d.locked_by) {
          d.status = 'failed';
          d.is_permanent = 1;
          d.last_error_code = code;
          d.last_error_message = msg;
        }
      }
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Unhandled SQL in mock: ${s}`);
  }

  async function withTx(fn) {
    const snapshot = structuredClone(state);
    try {
      return await fn({ execute });
    } catch (err) {
      state.bots = snapshot.bots;
      state.links = snapshot.links;
      state.linkTokens = snapshot.linkTokens;
      state.deliveries = snapshot.deliveries;
      state.nextBotId = snapshot.nextBotId;
      throw err;
    }
  }

  return { state, query: execute, withTx };
}

test('1. Unauthenticated request to /bot is rejected with 401', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/telegram', createTelegramRouter({ botService: createTelegramBotService(createMockDb()) }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/telegram/bot`);
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('2. Valid token creates Bot record with encrypted fields only', async () => {
  const db = createMockDb();
  const svc = createTelegramBotService({
    ...db,
    getMe: async () => ({ botId: '9001', botUsername: 'emp1_bot' }),
    encryptTokenImpl: (t) => encryptTelegramToken(t, TEST_KEY),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });

  const result = await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);
  assert.equal(result.configured, true);
  assert.equal(result.botId, '9001');
  assert.equal(result.botUsername, 'emp1_bot');
  assert.equal(db.state.bots.length, 1);
  assert.ok(db.state.bots[0].token_ciphertext);
  assert.ok(db.state.bots[0].token_iv);
  assert.ok(db.state.bots[0].token_tag);
  assert.equal(JSON.stringify(db.state.bots[0]).includes(SYNTHETIC_TOKEN_1), false);
});

test('3-5. getMe rejects invalid token, network timeout, and server error without saving Bot', async () => {
  await assert.rejects(
    () => getMe(SYNTHETIC_TOKEN_1, {
      fetchImpl: async () => jsonResponse(401, { ok: false }),
    }),
    (err) => err.status === 400
  );

  await assert.rejects(
    () => getMe(SYNTHETIC_TOKEN_1, {
      fetchImpl: async () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      },
    }),
    (err) => err.status === 504
  );

  await assert.rejects(
    () => getMe(SYNTHETIC_TOKEN_1, {
      fetchImpl: async () => jsonResponse(500, { ok: false }),
    }),
    (err) => err.status === 502
  );

  await assert.rejects(
    () => getMe(SYNTHETIC_TOKEN_1, {
      maxBytes: 1,
      fetchImpl: async () => jsonResponse(200, { ok: true, result: { id: 9001, is_bot: true, username: 'emp1_bot' } }),
    }),
    (err) => err.status === 502
  );
});

test('6-7. GET returns safe metadata only and never returns token/ciphertext/IV/tag', async () => {
  const db = createMockDb();
  const svc = createTelegramBotService({
    ...db,
    getMe: async () => ({ botId: '9001', botUsername: 'emp1_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });
  await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);
  const meta = await svc.getMyBot('emp-001');
  assert.equal(meta.configured, true);
  assert.equal('token_ciphertext' in meta, false);
  assert.equal('token_iv' in meta, false);
  assert.equal('token_tag' in meta, false);
  assert.equal('token' in meta, false);
});

test('8-10. Employee A cannot access, replace, or revoke Employee B Bot', async () => {
  const db = createMockDb();
  const svc = createTelegramBotService({
    ...db,
    getMe: async () => ({ botId: '9001', botUsername: 'emp1_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });
  await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);

  const emp2Meta = await svc.getMyBot('emp-002');
  assert.equal(emp2Meta.configured, false);

  await assert.rejects(() => svc.registerOrReplaceBot('emp-002', SYNTHETIC_TOKEN_1), (err) => err.status === 409);
  await assert.rejects(() => svc.revokeMyBot('emp-002'), (err) => err.status === 404);
});

test('11-12. Same Bot identity rotation increments version, preserves link, rebinds unleased pending deliveries only', async () => {
  const db = createMockDb();
  db.state.links.push({ userid: 'emp-001', status: 'connected', telegram_bot_id: 1, telegram_chat_id: '12345' });
  db.state.deliveries.push(
    { id: 1, telegram_bot_id: 1, bot_version_snapshot: 1, status: 'event_created', locked_by: null },
    { id: 2, telegram_bot_id: 1, bot_version_snapshot: 1, status: 'attempted', locked_by: 'worker-1' }
  );

  const svc = createTelegramBotService({
    ...db,
    getMe: async () => ({ botId: '9001', botUsername: 'emp1_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });
  await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);
  const updated = await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_2);

  assert.equal(updated.botVersion, 2);
  assert.equal(db.state.links[0].status, 'connected');
  assert.equal(db.state.deliveries[0].bot_version_snapshot, 2);
  assert.equal(db.state.deliveries[1].bot_version_snapshot, 1); // leased delivery untouched
});

test('13-14. New Bot identity invalidates old link tokens, disconnects link, marks pending deliveries BOT_REPLACED', async () => {
  const db = createMockDb();
  db.state.links.push({ userid: 'emp-001', status: 'connected', telegram_bot_id: 1, telegram_chat_id: '12345' });
  db.state.linkTokens.push({ userid: 'emp-001', used_at: null });
  db.state.deliveries.push({ id: 1, telegram_bot_id: 1, bot_version_snapshot: 1, status: 'event_created', locked_by: null });

  let call = 0;
  const svc = createTelegramBotService({
    ...db,
    getMe: async () => (++call === 1 ? { botId: '9001', botUsername: 'old_bot' } : { botId: '9002', botUsername: 'new_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });

  await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);
  const replaced = await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_2);

  assert.equal(replaced.botId, '9002');
  assert.equal(db.state.links[0].status, 'disconnected');
  assert.ok(db.state.linkTokens[0].used_at);
  assert.equal(db.state.deliveries[0].status, 'failed');
  assert.equal(db.state.deliveries[0].is_permanent, 1);
  assert.equal(db.state.deliveries[0].last_error_code, 'BOT_REPLACED');
});

test('15-16. Revocation marks pending deliveries BOT_REVOKED and increments bot_version to fence stale workers', async () => {
  const db = createMockDb();
  db.state.deliveries.push({ id: 1, telegram_bot_id: 1, bot_version_snapshot: 1, status: 'retried', locked_by: null });

  const svc = createTelegramBotService({
    ...db,
    getMe: async () => ({ botId: '9001', botUsername: 'emp1_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });
  await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);
  const res = await svc.revokeMyBot('emp-001');

  assert.equal(res.revoked, true);
  assert.equal(db.state.bots[0].status, 'revoked');
  assert.equal(db.state.bots[0].bot_version, 2);
  assert.equal(db.state.deliveries[0].last_error_code, 'BOT_REVOKED');
});

test('17. Database transaction rollback preserves previous configuration', async () => {
  const db = createMockDb();
  const svc = createTelegramBotService({
    ...db,
    getMe: async () => ({ botId: '9001', botUsername: 'emp1_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });
  await svc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_1);

  const failingSvc = createTelegramBotService({
    query: db.query,
    withTx: async (fn) => db.withTx(async (conn) => {
      await fn(conn);
      throw new Error('simulated DB failure');
    }),
    getMe: async () => ({ botId: '9002', botUsername: 'new_bot' }),
    encryptTelegramToken: (t) => encryptTelegramToken(t, TEST_KEY),
  });

  await assert.rejects(() => failingSvc.registerOrReplaceBot('emp-001', SYNTHETIC_TOKEN_2), /simulated DB failure/);
  assert.equal(db.state.bots[0].bot_id, '9001');
});
