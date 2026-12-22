// Exercises protected read routes with isolated identity and service fixtures.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const secret = 'protected-read-route-test-secret';
const envPath = require.resolve('../config/env');
const usersPath = require.resolve('../db/users');
const poolPath = require.resolve('../db/pool');
const notificationsPath = require.resolve('../db/notifications');
const previous = new Map([[envPath, require.cache[envPath]], [usersPath, require.cache[usersPath]], [poolPath, require.cache[poolPath]], [notificationsPath, require.cache[notificationsPath]]]);
const records = new Map([
  ['user-a', { userid: 'user-a', name: 'Employee A', role: 'USER', is_active: 1 }],
  ['user-b', { userid: 'user-b', name: 'Employee B', role: 'USER', is_active: 1 }],
  ['inactive', { userid: 'inactive', name: 'Inactive', role: 'USER', is_active: 0 }],
]);
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: { JWT_SECRET: secret, JWT_HOURS: 1 } };
require.cache[usersPath] = { id: usersPath, filename: usersPath, loaded: true, exports: { findById: async (id) => records.get(id) || null } };
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { query: async () => { throw new Error('unexpected default query'); }, withTx: async () => { throw new Error('unexpected transaction'); } } };
const notificationCalls = [];
require.cache[notificationsPath] = { id: notificationsPath, filename: notificationsPath, loaded: true, exports: { listForUser: async (userid) => { notificationCalls.push(userid); return [{ id: 1, userid, title: 'Private notification', message: 'Only for recipient', is_read: 0 }]; } } };

const authRouter = require('../routes/auth');
const notificationsRouter = require('../routes/notifications');
const { createTelegramRouter } = require('../routes/telegram');
const { createTelegramBotService } = require('../services/telegramBotService');
const { createTelegramLinkService } = require('../services/telegramLinkService');
const { createTelegramPreferencesService } = require('../services/telegramPreferencesService');
const { createTelegramDeliveryService } = require('../services/telegramDeliveryService');
const { errorHandler } = require('../middleware/errorHandler');

function token(userid = 'user-a') { return jwt.sign({ userid, role: 'ADMIN' }, secret, { expiresIn: '1h' }); }
function appWithRoutes() {
  const calls = { bot: [], link: [], preferences: [], deliveries: [] };
  let failBot = false;
  const botService = createTelegramBotService({ query: async (_sql, params) => {
    calls.bot.push(params[0]);
    if (failBot) throw new Error('private SQL token_ciphertext /bot123:SECRET');
    return [[{ id: 1, bot_id: '77', bot_username: 'safe_bot', bot_version: 1, status: 'active', token_ciphertext: 'CIPHERTEXT_SECRET', token_iv: 'IV_SECRET', token_tag: 'TAG_SECRET', created_at: null, updated_at: null }]];
  } });
  const linkService = createTelegramLinkService({ query: async (sql, params) => {
    calls.link.push(params[0]);
    if (sql.includes('FROM telegram_bots')) return [[{ bot_username: 'safe_bot', status: 'active' }]];
    if (sql.includes('FROM telegram_links')) return [[{ status: 'connected', telegram_username: 'safe_user', linked_at: null, token: 'LINK_TOKEN_SECRET' }]];
    return [[{ expires_at: null, token: 'LINK_TOKEN_SECRET' }]];
  } });
  const preferencesService = createTelegramPreferencesService({ query: async (_sql, params) => {
    calls.preferences.push(params[0]);
    return [[]];
  } });
  const deliveryService = createTelegramDeliveryService({ query: async (_sql, params) => {
    calls.deliveries.push(params[0]);
    return [[{ id: 5, event_type: 'TASK_ASSIGNED', status: 'failed', attempt_count: 1, last_error_code: 'BOT_UNAUTHORIZED', last_error_message: 'Permanent delivery failure' }]];
  } });

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/telegram', createTelegramRouter({ botService, linkService, preferencesService, deliveryService }));
  app.use(errorHandler);
  return { app, calls, setFailBot: (value) => { failBot = value; } };
}

async function withServer(app, run) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try { await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

test('protected read routes reject missing, invalid, and inactive identities', async () => {
  const { app } = appWithRoutes();
  const paths = ['/api/auth/me', '/api/notifications', '/api/telegram/bot', '/api/telegram/link', '/api/telegram/preferences', '/api/telegram/deliveries'];
  await withServer(app, async (base) => {
    for (const path of paths) {
      assert.equal((await fetch(base + path)).status, 401, path);
      assert.equal((await fetch(base + path, { headers: { Authorization: 'Bearer malformed' } })).status, 401, path);
      assert.equal((await fetch(base + path, { headers: { Authorization: `Bearer ${token('inactive')}` } })).status, 401, path);
    }
  });
});

test('protected read routes use the active database identity and omit credential fields', async () => {
  notificationCalls.length = 0;
  const { app, calls } = appWithRoutes();
  await withServer(app, async (base) => {
    const paths = ['/api/auth/me?userid=user-b', '/api/notifications?userid=user-b', '/api/telegram/bot?userid=user-b', '/api/telegram/link?userid=user-b', '/api/telegram/preferences?userid=user-b', '/api/telegram/deliveries?userid=user-b'];
    const outputs = [];
    for (const path of paths) {
      const response = await fetch(base + path, { headers: { Authorization: `Bearer ${token('user-a')}` } });
      assert.equal(response.status, 200, path);
      outputs.push(await response.text());
    }
    assert.match(outputs[0], /user-a/);
    assert.doesNotMatch(outputs[0], /user-b|password|rfid/);
    assert.deepEqual(notificationCalls, ['user-a']);
    assert.deepEqual(calls.bot, ['user-a']);
    assert.deepEqual(calls.link, ['user-a', 'user-a', 'user-a']);
    assert.deepEqual(calls.preferences, ['user-a']);
    assert.deepEqual(calls.deliveries, ['user-a']);
    const joined = outputs.join('\n');
    for (const sensitive of ['CIPHERTEXT_SECRET', 'IV_SECRET', 'TAG_SECRET', 'LINK_TOKEN_SECRET']) assert.equal(joined.includes(sensitive), false);
    assert.match(joined, /Permanent delivery failure/);
  });
});

test('delivery pagination is bounded and failed bot reads return sanitized errors', async () => {
  const { app, calls, setFailBot } = appWithRoutes();
  await withServer(app, async (base) => {
    const auth = { Authorization: `Bearer ${token()}` };
    const delivery = await fetch(`${base}/api/telegram/deliveries?page=bad&limit=5000`, { headers: auth });
    assert.equal(delivery.status, 200);
    assert.deepEqual(await delivery.json(), { page: 1, limit: 50, items: [{ id: 5, eventType: 'TASK_ASSIGNED', status: 'failed', attemptCount: 1, errorCode: 'BOT_UNAUTHORIZED', errorMessage: 'Permanent delivery failure' }] });
    assert.deepEqual(calls.deliveries, ['user-a']);
    setFailBot(true);
    const failed = await fetch(`${base}/api/telegram/bot`, { headers: auth });
    assert.equal(failed.status, 500);
    const text = await failed.text();
    assert.match(text, /เกิดข้อผิดพลาดที่เซิร์ฟเวอร์/);
    assert.doesNotMatch(text, /private SQL|token_ciphertext|SECRET/);
  });
});

test.after(() => {
  for (const [path, entry] of previous) {
    if (entry) require.cache[path] = entry;
    else delete require.cache[path];
  }
});
