'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const { createTelegramTestMessageService, TEST_MESSAGE } = require('../services/telegramTestMessageService');
const { createTelegramRouter } = require('../routes/telegram');
const { sendMessage } = require('../services/telegramApiClient');
const { encryptTelegramToken, decryptTelegramToken } = require('../utils/telegramTokenCrypto');
const { errorHandler } = require('../middleware/errorHandler');

const TEST_KEY = crypto.randomBytes(32).toString('base64');
const TEST_TOKEN = '1234567890:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi';

function response(status, data) {
  return {
    status,
    ok: status >= 200 && status < 300,
    body: new ReadableStream({ start(controller) { controller.enqueue(Buffer.from(JSON.stringify(data))); controller.close(); } }),
  };
}

function serviceFor({ bot = true, link = true, now } = {}) {
  const queries = [];
  const encrypted = encryptTelegramToken(TEST_TOKEN, TEST_KEY);
  const service = createTelegramTestMessageService({
    now,
    query: async (sql, params) => {
      queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), userid: params[0] });
      if (sql.includes('FROM telegram_bots')) return [bot ? [{ token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv, token_tag: encrypted.tag, id: 9, status: bot === 'inactive' ? 'revoked' : 'active' }] : []];
      if (sql.includes('FROM telegram_links')) return [link ? [{ telegram_bot_id: 9, status: 'connected', telegram_chat_id: '987654321' }] : []];
      throw new Error('Unexpected query');
    },
    decryptTelegramToken: (record) => decryptTelegramToken(record, TEST_KEY),
    sendMessage: (token, options) => sendMessage(token, { ...options, fetchImpl: service.fetchImpl }),
  });
  service.fetchImpl = async () => response(200, { ok: true, result: { message_id: 42 } });
  return { service, queries };
}

test('sends the fixed test message through the existing Telegram API client without creating a delivery', async () => {
  const { service, queries } = serviceFor();
  let request;
  service.fetchImpl = async (url, options) => {
    request = { url, options };
    return response(200, { ok: true, result: { message_id: 42 } });
  };

  assert.deepEqual(await service.sendTestMessage('employee-a'), { sent: true });
  assert.match(request.url, /\/sendMessage$/);
  assert.deepEqual(JSON.parse(request.options.body), { chat_id: '987654321', text: TEST_MESSAGE });
  assert.deepEqual(queries.map((item) => item.userid), ['employee-a', 'employee-a']);
  assert.equal(queries.some((item) => item.sql.includes('telegram_deliveries')), false);
});

test('rejects a missing or inactive Bot connection', async () => {
  const missing = serviceFor({ bot: false });
  await assert.rejects(() => missing.service.sendTestMessage('employee-a'), (error) => error.status === 400);
  const inactive = serviceFor({ bot: 'inactive' });
  await assert.rejects(() => inactive.service.sendTestMessage('employee-a'), (error) => error.status === 400);
});

test('rejects a missing linked Telegram chat', async () => {
  const { service } = serviceFor({ link: false });
  await assert.rejects(() => service.sendTestMessage('employee-a'), (error) => error.status === 400);
});

test('maps Bot blocked and Telegram/network failures to safe errors', async () => {
  const blocked = serviceFor();
  blocked.service.fetchImpl = async () => response(403, { ok: false, description: 'blocked' });
  await assert.rejects(() => blocked.service.sendTestMessage('employee-a'), (error) => error.status === 502 && !error.message.includes('987654321'));

  const invalidToken = serviceFor();
  invalidToken.service.fetchImpl = async () => response(401, { ok: false });
  await assert.rejects(() => invalidToken.service.sendTestMessage('employee-a'), (error) => error.status === 502 && !error.message.includes(TEST_TOKEN));

  const unavailable = serviceFor();
  unavailable.service.fetchImpl = async () => { throw new Error('network detail'); };
  await assert.rejects(() => unavailable.service.sendTestMessage('employee-a'), (error) => error.status === 502 && !error.message.includes('network detail'));
});

test('enforces a 60-second per-user cooldown', async () => {
  let time = 1000;
  const { service } = serviceFor({ now: () => time });
  await service.sendTestMessage('employee-a');
  await assert.rejects(() => service.sendTestMessage('employee-a'), (error) => error.status === 429);
  time += 60001;
  assert.deepEqual(await service.sendTestMessage('employee-a'), { sent: true });
});

test('test-message endpoint derives ownership from authenticated req.user, not request body', async () => {
  let receivedUserId;
  const app = express();
  app.use(express.json());
  app.use('/api/telegram', createTelegramRouter({
    requireLogin: (req, _res, next) => { req.user = { userid: 'employee-authenticated' }; next(); },
    testMessageService: { sendTestMessage: async (userid) => { receivedUserId = userid; return { sent: true }; } },
  }));
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/api/telegram/test-message`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userid: 'other-employee' }),
    });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { sent: true });
    assert.equal(receivedUserId, 'employee-authenticated');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});


test('test-message endpoint rejects unauthenticated requests', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/telegram', createTelegramRouter());
  app.use(errorHandler);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const result = await fetch(`http://127.0.0.1:${server.address().port}/api/telegram/test-message`, { method: 'POST' });
    assert.equal(result.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
