// backend/test/telegramCentralBot.test.js — Covers Central Bot credentials, admin APIs, and secret-safe responses.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const { createTelegramCentralBotService } = require('../services/telegramCentralBotService');
const { getMe } = require('../services/telegramApiClient');
const { encryptCentralTelegramToken, decryptCentralTelegramToken } = require('../utils/telegramTokenCrypto');
const { createTelegramCentralBotRouter } = require('../routes/telegramCentralBot');
const { errorHandler, AppError } = require('../middleware/errorHandler');

const TOKEN = '1234567890:synthetic-central-token-value';
const TEST_KEY = crypto.randomBytes(32).toString('base64');

function createDb() {
  const state = { row: null };
  async function execute(sql, params = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized.startsWith('SELECT singleton_id, bot_id, bot_username, display_name, connection_status, bot_version, created_at, updated_at FROM central_telegram_bot_config')) {
      return [state.row ? [{ ...state.row }] : []];
    }
    if (normalized.startsWith('SELECT singleton_id FROM central_telegram_bot_config')) {
      return [state.row ? [{ singleton_id: state.row.singleton_id }] : []];
    }
    if (normalized.startsWith('INSERT INTO central_telegram_bot_config')) {
      const [botId, username, displayName, ciphertext, iv, tag] = params;
      const version = state.row ? state.row.bot_version + 1 : 1;
      state.row = {
        singleton_id: 1, bot_id: botId, bot_username: username, display_name: displayName,
        token_ciphertext: ciphertext, token_iv: iv, token_tag: tag,
        connection_status: 'connected', bot_version: version,
        created_at: state.row?.created_at || 'created', updated_at: 'updated',
      };
      return [{ affectedRows: 1 }];
    }
    if (normalized.startsWith("UPDATE central_telegram_bot_config SET connection_status = 'disconnected'")) {
      if (state.row) {
        state.row.connection_status = 'disconnected';
        state.row.token_ciphertext = null;
        state.row.token_iv = null;
        state.row.token_tag = null;
        state.row.bot_version += 1;
        state.row.updated_at = 'disconnected';
      }
      return [{ affectedRows: state.row ? 1 : 0 }];
    }
    throw new Error(`Unhandled SQL: ${normalized}`);
  }
  return {
    state,
    query: execute,
    withTx: (fn) => fn({ execute }),
  };
}

function serviceFor(db, overrides = {}) {
  return createTelegramCentralBotService({
    ...db,
    getMe: async (token) => {
      if (token !== TOKEN && token !== 'replacement-token-value-000000') throw new AppError('Telegram Bot Token ไม่ถูกต้องหรือถูกยกเลิกแล้ว', 400);
      return { botId: token === TOKEN ? '991' : '992', botUsername: 'central_mecha_bot', displayName: 'MECHA Central' };
    },
    encryptTelegramToken: (token) => encryptCentralTelegramToken(token, TEST_KEY),
    ...overrides,
  });
}

function adminOnly(req, _res, next) {
  const role = req.get('x-test-role');
  if (!role) return next(new AppError('กรุณาเข้าสู่ระบบก่อน', 401));
  if (role !== 'ADMIN') return next(new AppError('งานนี้ต้องเข้าสู่ระบบเป็น ADMIN', 403));
  req.user = { userid: 'admin-test', role };
  return next();
}

async function withServer(app, run) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('Central Bot status exposes safe metadata only', async () => {
  const db = createDb();
  const service = serviceFor(db);
  const result = await service.getStatus();
  assert.deepEqual(result, { configured: false, status: 'not_configured', botId: null, botUsername: null, displayName: null, botVersion: null, createdAt: null, updatedAt: null });
  await service.connect(TOKEN);
  const connected = await service.getStatus();
  assert.equal(connected.status, 'connected');
  assert.equal(connected.botUsername, 'central_mecha_bot');
  assert.equal(JSON.stringify(connected).includes(TOKEN), false);
  assert.equal(JSON.stringify(connected).includes(db.state.row.token_ciphertext), false);
  assert.notEqual(db.state.row.token_ciphertext, TOKEN);
  assert.equal(decryptCentralTelegramToken({ ciphertext: db.state.row.token_ciphertext, iv: db.state.row.token_iv, tag: db.state.row.token_tag }, TEST_KEY), TOKEN);
});

test('invalid Telegram credentials are rejected before Central Bot storage', async () => {
  const db = createDb();
  const service = serviceFor(db);
  await assert.rejects(() => service.connect('invalid-token-value'), (error) => error.status === 400);
  assert.equal(db.state.row, null);
});

test('Central Bot replacement increments version and disconnect removes stored credential', async () => {
  const db = createDb();
  const service = serviceFor(db);
  await service.connect(TOKEN);
  const replaced = await service.replace('replacement-token-value-000000');
  assert.equal(replaced.botId, '992');
  assert.equal(replaced.botVersion, 2);
  const disconnected = await service.disconnect();
  assert.equal(disconnected.status, 'disconnected');
  assert.equal(disconnected.botVersion, 3);
  assert.equal(db.state.row.token_ciphertext, null);
});

test('Central Bot routes require Admin, validate with getMe, and never return either token form', async () => {
  const db = createDb();
  const app = express();
  app.use(express.json());
  app.use('/api/telegram/central-bot', createTelegramCentralBotRouter({ service: serviceFor(db), requireAdmin: adminOnly }));
  app.use(errorHandler);
  await withServer(app, async (base) => {
    const unauth = await fetch(`${base}/api/telegram/central-bot`);
    assert.equal(unauth.status, 401);
    const nonAdmin = await fetch(`${base}/api/telegram/central-bot`, { headers: { 'x-test-role': 'USER' } });
    assert.equal(nonAdmin.status, 403);
    assert.equal(db.state.row, null);

    const connected = await fetch(`${base}/api/telegram/central-bot`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-role': 'ADMIN' }, body: JSON.stringify({ token: TOKEN }),
    });
    assert.equal(connected.status, 200);
    const body = await connected.json();
    assert.equal(body.status, 'connected');
    assert.equal(JSON.stringify(body).includes(TOKEN), false);
    assert.equal(JSON.stringify(body).includes(db.state.row.token_ciphertext), false);

    const replaced = await fetch(`${base}/api/telegram/central-bot`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-test-role': 'ADMIN' }, body: JSON.stringify({ token: 'replacement-token-value-000000' }),
    });
    assert.equal(replaced.status, 200);
    const disconnected = await fetch(`${base}/api/telegram/central-bot`, { method: 'DELETE', headers: { 'x-test-role': 'ADMIN' } });
    assert.equal(disconnected.status, 200);
    assert.equal((await disconnected.json()).status, 'disconnected');
  });
});


test('getMe returns the safe Telegram display name for Central Bot metadata', async () => {
  const data = { ok: true, result: { id: 991, is_bot: true, username: 'central_mecha_bot', first_name: 'MECHA Central' } };
  const response = await getMe(TOKEN, {
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      body: new ReadableStream({ start(controller) { controller.enqueue(Buffer.from(JSON.stringify(data))); controller.close(); } }),
    }),
  });
  assert.deepEqual(response, { botId: '991', botUsername: 'central_mecha_bot', displayName: 'MECHA Central' });
});


test('sendMessage supports Topic thread ID and HTML parse mode for Central deliveries', async () => {
  const { sendMessage } = require('../services/telegramApiClient');
  let requestBody;
  const response = await sendMessage(TOKEN, {
    chatId: '-100123456789', messageThreadId: '12', parseMode: 'HTML', text: '<b>MECHA</b>',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return { status: 200, ok: true, body: JSON.stringify({ ok: true, result: { message_id: 1 } }) };
    },
  });
  assert.equal(response.ok, true);
  assert.deepEqual(requestBody, { chat_id: '-100123456789', text: '<b>MECHA</b>', message_thread_id: 12, parse_mode: 'HTML' });
});
