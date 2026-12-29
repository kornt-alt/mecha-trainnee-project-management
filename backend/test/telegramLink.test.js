// backend/test/telegramLink.test.js — Tests for Multi-Bot Telegram Account Linking & /start Processing
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const { createTelegramLinkService, hashLinkToken } = require('../services/telegramLinkService');
const { createTelegramRouter } = require('../routes/telegram');
const { errorHandler } = require('../middleware/errorHandler');

function createMockDb(options = {}) {
  const state = {
    bots: [],
    links: [],
    linkTokens: [],
    updates: [],
    nextTokenId: 1,
    nextLinkId: 1,
  };

  async function execute(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (s.startsWith('UPDATE telegram_bots SET poll_lease_expires_at = DATE_ADD')) {
      const [leaseSeconds, id, botVersion, workerId] = params;
      await options.beforeLeaseFence?.(state);
      const bot = state.bots.find((item) => item.id === id && item.bot_version === botVersion
        && item.status === 'active' && item.poll_locked_by === workerId
        && item.poll_lease_expires_at > Date.now());
      if (bot) bot.poll_lease_expires_at = Date.now() + leaseSeconds * 1000;
      return [{ affectedRows: bot ? 1 : 0 }];
    }
    if (s.startsWith('SELECT id, bot_username, status FROM telegram_bots WHERE userid = ? FOR UPDATE')) {
      return [state.bots.filter((b) => b.userid === params[0])];
    }
    if (s.startsWith('SELECT bot_username, status FROM telegram_bots WHERE userid = ?')) {
      return [state.bots.filter((b) => b.userid === params[0])];
    }
    if (s.startsWith('SELECT id, userid, bot_username, bot_version, status, poll_locked_by FROM telegram_bots WHERE id = ? FOR UPDATE')) {
      return [state.bots.filter((b) => b.id === params[0])];
    }
    if (s.startsWith('SELECT id FROM telegram_bots WHERE id = ? AND bot_version = ? AND status = \'active\' AND poll_locked_by = ? AND poll_lease_expires_at > NOW()')) {
      const [id, botVersion, workerId] = params;
      return [state.bots.filter((b) => b.id === id && b.bot_version === botVersion && b.status === 'active' && b.poll_locked_by === workerId && b.poll_lease_expires_at > Date.now()).map(({ id: botId }) => ({ id: botId }))];
    }
    if (s.startsWith('SELECT id, userid, bot_username, bot_version, status FROM telegram_bots WHERE id = ? FOR UPDATE')) {
      return [state.bots.filter((b) => b.id === params[0])];
    }
    if (s.startsWith('SELECT id, userid, telegram_bot_id, used_at, expires_at FROM telegram_link_tokens')) {
      const token = state.linkTokens.find((item) => item.token_hash === params[0]);
      return [token ? [token] : []];
    }
    if (s.startsWith('SELECT id, expires_at FROM telegram_link_tokens')) {
      const now = Date.now();
      const active = state.linkTokens.filter((t) => t.userid === params[0] && t.telegram_bot_id === params[1] && !t.used_at && new Date(t.expires_at).getTime() > now).sort((a, b) => b.id - a.id);
      return [active.slice(0, 1)];
    }
    if (s.startsWith('UPDATE telegram_link_tokens SET used_at = NOW() WHERE userid = ? AND used_at IS NULL')) {
      for (const t of state.linkTokens) {
        if (t.userid === params[0] && !t.used_at) t.used_at = new Date();
      }
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('INSERT INTO telegram_link_tokens')) {
      const [userid, telegram_bot_id, token_hash, expires_at] = params;
      state.linkTokens.push({ id: state.nextTokenId++, userid, telegram_bot_id, token_hash, created_at: new Date(), expires_at, used_at: null });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, status FROM telegram_links WHERE userid = ? FOR UPDATE')) {
      return [state.links.filter((l) => l.userid === params[0])];
    }
    if (s.startsWith('SELECT status, telegram_username, linked_at FROM telegram_links WHERE userid = ?')) {
      return [state.links.filter((l) => l.userid === params[0])];
    }
    if (s.startsWith('SELECT expires_at FROM telegram_link_tokens')) {
      const now = Date.now();
      const active = state.linkTokens
        .filter((t) => t.userid === params[0] && !t.used_at && new Date(t.expires_at).getTime() > now)
        .sort((a, b) => b.id - a.id);
      return [active.slice(0, 1)];
    }
    if (s.startsWith("INSERT INTO telegram_links (userid, telegram_bot_id, status) VALUES (?, ?, 'pending')")) {
      state.links.push({
        id: state.nextLinkId++,
        userid: params[0],
        telegram_bot_id: params[1],
        telegram_user_id: null,
        telegram_chat_id: null,
        telegram_username: null,
        status: 'pending',
        linked_at: null,
      });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith("UPDATE telegram_links SET telegram_bot_id = ?, status = 'pending'")) {
      const l = state.links.find((x) => x.userid === params[1]);
      if (l) { l.telegram_bot_id = params[0]; l.status = 'pending'; }
      return [{ affectedRows: l ? 1 : 0 }];
    }
    if (s.startsWith("UPDATE telegram_links SET status = 'disconnected'")) {
      const l = state.links.find((x) => x.userid === params[0]);
      if (l) {
        l.status = 'disconnected';
        l.telegram_bot_id = null;
        l.telegram_user_id = null;
        l.telegram_chat_id = null;
      }
      return [{ affectedRows: l ? 1 : 0 }];
    }
    if (s.startsWith('INSERT IGNORE INTO telegram_updates')) {
      const [telegram_bot_id, update_id] = params;
      const exists = state.updates.some((u) => u.telegram_bot_id === telegram_bot_id && u.update_id === update_id);
      if (exists) return [{ affectedRows: 0 }];
      state.updates.push({ telegram_bot_id, update_id });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('SELECT id, userid, telegram_bot_id FROM telegram_link_tokens')) {
      const [token_hash, telegram_bot_id] = params;
      const now = Date.now();
      const messageDate = params[2] === null || params[2] === undefined ? null : Number(params[2]) * 1000;
      return [
        state.linkTokens.filter(
          (t) => t.token_hash === token_hash
            && t.telegram_bot_id === telegram_bot_id
            && !t.used_at
            && (new Date(t.expires_at).getTime() > now || (
              messageDate !== null
              && new Date(t.created_at).getTime() <= messageDate
              && new Date(t.expires_at).getTime() > messageDate
              && messageDate <= now + 60000
            ))
        ),
      ];
    }
    if (s.startsWith('SELECT userid FROM telegram_links WHERE (telegram_user_id = ? OR telegram_chat_id = ?) AND userid <> ? FOR UPDATE')) {
      const [tgUser, tgChat, userid] = params;
      return [state.links.filter((l) => l.userid !== userid && (l.telegram_user_id === tgUser || l.telegram_chat_id === tgChat))];
    }
    if (s.startsWith('SELECT id, status, telegram_user_id, telegram_chat_id FROM telegram_links WHERE userid = ? FOR UPDATE')) {
      return [state.links.filter((l) => l.userid === params[0])];
    }
    if (s.startsWith('UPDATE telegram_link_tokens SET used_at = NOW() WHERE id = ?')) {
      const t = state.linkTokens.find((x) => x.id === params[0]);
      if (t) t.used_at = new Date();
      return [{ affectedRows: t ? 1 : 0 }];
    }
    if (s.startsWith("INSERT INTO telegram_links (userid, telegram_bot_id, telegram_user_id, telegram_chat_id, telegram_username, status, linked_at) VALUES (?, ?, ?, ?, ?, 'connected', NOW())")) {
      const [userid, telegram_bot_id, telegram_user_id, telegram_chat_id, telegram_username] = params;
      state.links.push({
        id: state.nextLinkId++,
        userid,
        telegram_bot_id,
        telegram_user_id,
        telegram_chat_id,
        telegram_username,
        status: 'connected',
        linked_at: new Date(),
      });
      return [{ affectedRows: 1 }];
    }
    if (s.startsWith('UPDATE telegram_links SET telegram_bot_id = ?, telegram_user_id = ?, telegram_chat_id = ?, telegram_username = ?')) {
      const [telegram_bot_id, telegram_user_id, telegram_chat_id, telegram_username, userid] = params;
      const l = state.links.find((x) => x.userid === userid);
      if (l) {
        Object.assign(l, { telegram_bot_id, telegram_user_id, telegram_chat_id, telegram_username, status: 'connected', linked_at: new Date() });
      }
      return [{ affectedRows: l ? 1 : 0 }];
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
      state.updates = snapshot.updates;
      state.nextTokenId = snapshot.nextTokenId;
      state.nextLinkId = snapshot.nextLinkId;
      throw err;
    }
  }

  return { state, query: execute, withTx };
}

test('Unauthenticated /link requests are rejected with 401', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/telegram', createTelegramRouter({ linkService: createTelegramLinkService(createMockDb()) }));
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/telegram/link`, { method: 'POST' });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('startLinking reuses a valid pending token and replaces it only after expiry', async () => {
  const db = createMockDb();
  const svc = createTelegramLinkService(db);
  await assert.rejects(() => svc.startLinking('emp-001'), (err) => err.status === 400);
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  const first = await svc.startLinking('emp-001');
  assert.ok(first.token.length >= 43);
  assert.equal(first.deepLinkUrl, `https://t.me/emp1_bot?start=${first.token}`);
  assert.equal(db.state.linkTokens[0].token_hash, hashLinkToken(first.token));
  const repeated = await svc.startLinking('emp-001');
  assert.equal(repeated.reused, true);
  assert.equal(repeated.token, null);
  assert.equal(repeated.deepLinkUrl, null);
  assert.equal(db.state.linkTokens.length, 1);
  assert.equal(db.state.linkTokens[0].used_at, null);
  db.state.linkTokens[0].expires_at = new Date(Date.now() - 1000);
  const replacement = await svc.startLinking('emp-001');
  assert.equal(replacement.reused, undefined);
  assert.ok(replacement.token);
  assert.equal(db.state.linkTokens.length, 2);
});

test('concurrent link-generation requests serialize and reuse one valid token', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  let tail = Promise.resolve();
  const serializedDb = {
    query: db.query,
    withTx: (callback) => {
      const transaction = tail.then(() => db.withTx(callback));
      tail = transaction.catch(() => undefined);
      return transaction;
    },
  };
  const svc = createTelegramLinkService(serializedDb);
  const results = await Promise.all([
    svc.startLinking('emp-001'),
    svc.startLinking('emp-001'),
    svc.startLinking('emp-001'),
  ]);
  assert.equal(db.state.linkTokens.length, 1);
  assert.equal(results.filter((result) => result.deepLinkUrl).length, 1);
  assert.equal(results.filter((result) => result.reused).length, 2);
  assert.equal(db.state.linkTokens[0].used_at, null);
});

test('getLinkStatus returns safe status without secrets', async () => {
  const db = createMockDb();
  const svc = createTelegramLinkService(db);

  const unconfigured = await svc.getLinkStatus('emp-001');
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.linked, false);

  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  await svc.startLinking('emp-001');
  const pending = await svc.getLinkStatus('emp-001');
  assert.equal(pending.configured, true);
  assert.equal(pending.status, 'pending');
  assert.ok(pending.linkExpiresAt);
  assert.equal('token_hash' in pending, false);
  assert.equal(db.state.linkTokens.length, 1);
  assert.equal(db.state.linkTokens[0].used_at, null);
});

test('invalid /start diagnostics expose only safe rejection metadata', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  const messages = [];
  const logger = { info: (message) => messages.push(message), error: (message) => messages.push(message) };
  const svc = createTelegramLinkService({ ...db, logger });
  const payload = 'private-link-payload-should-not-be-logged';
  const result = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: { update_id: 900, message: { chat: { id: '998877', type: 'private' }, from: { id: '998877' }, text: `/start ${payload}` } },
  });
  assert.equal(result.status, 'invalid_or_expired');
  const diagnostic = messages.find((message) => message.includes('start_rejected'));
  assert.ok(diagnostic);
  assert.match(diagnostic, /token_not_found_or_hash_mismatch/);
  assert.doesNotMatch(diagnostic, /private-link-payload-should-not-be-logged|998877/);
});

test('processStartUpdate handles valid /start, @bot_username, rejects groups/wrong bot/expired/used/conflicts, and preserves >MAX_SAFE_INTEGER IDs', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');

  // Group chat rejected
  const groupRes = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: { update_id: 100, message: { chat: { id: '-1001', type: 'group' }, from: { id: '9007199254740993' }, text: `/start ${token}` } },
  });
  assert.equal(groupRes.status, 'ignored');

  // Wrong @bot_username rejected
  const wrongMention = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: { update_id: 101, message: { chat: { id: '9007199254740993', type: 'private' }, from: { id: '9007199254740993' }, text: `/start@other_bot ${token}` } },
  });
  assert.equal(wrongMention.status, 'ignored');

  // Valid /start@emp1_bot with > Number.MAX_SAFE_INTEGER ID succeeds
  const bigId = '9007199254740993';
  const okRes = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: { update_id: 102, message: { chat: { id: bigId, type: 'private' }, from: { id: bigId, username: 'tg_emp1' }, text: `/start@emp1_bot ${token}` } },
  });
  assert.equal(okRes.status, 'linked');
  assert.equal(db.state.links[0].telegram_user_id, bigId);
  assert.equal(db.state.links[0].telegram_chat_id, bigId);

  // Duplicate update_id is idempotent
  const dupRes = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: { update_id: 102, message: { chat: { id: bigId, type: 'private' }, from: { id: bigId }, text: `/start ${token}` } },
  });
  assert.equal(dupRes.status, 'duplicate');

  // Another employee cannot link the same Telegram account
  db.state.bots.push({ id: 2, userid: 'emp-002', bot_username: 'emp2_bot', bot_version: 1, status: 'active' });
  const { token: token2 } = await svc.startLinking('emp-002');
  const conflictRes = await svc.processStartUpdate({
    botId: 2,
    botVersion: 1,
    update: { update_id: 201, message: { chat: { id: bigId, type: 'private' }, from: { id: bigId }, text: `/start ${token2}` } },
  });
  assert.equal(conflictRes.status, 'telegram_identity_conflict');
  assert.equal(db.state.links.find((link) => link.userid === 'emp-002').status, 'pending');
  assert.ok(db.state.updates.some((item) => item.telegram_bot_id === 2 && item.update_id === '201'));
});

test('processStartUpdate accepts a queued /start sent during token validity but polled after expiration', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');
  const nowSeconds = Math.floor(Date.now() / 1000);
  db.state.linkTokens[0].created_at = new Date((nowSeconds - 3) * 1000);
  db.state.linkTokens[0].expires_at = new Date((nowSeconds - 1) * 1000);

  const result = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: {
      update_id: 103,
      message: {
        date: nowSeconds - 2,
        chat: { id: '5103', type: 'private' },
        from: { id: '5103' },
        text: `/start ${token}`,
      },
    },
  });

  assert.equal(result.status, 'linked');
  assert.equal(db.state.links[0].userid, 'emp-001');
  assert.equal(db.state.links[0].telegram_bot_id, 1);
  assert.equal(db.state.links[0].telegram_chat_id, '5103');
  assert.ok(db.state.linkTokens[0].used_at);
});

test('processStartUpdate rejects an expired link token when Telegram received /start after expiry', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');
  const nowSeconds = Math.floor(Date.now() / 1000);
  db.state.linkTokens[0].created_at = new Date((nowSeconds - 5) * 1000);
  db.state.linkTokens[0].expires_at = new Date((nowSeconds - 3) * 1000);

  const result = await svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    update: {
      update_id: 104,
      message: {
        date: nowSeconds - 2,
        chat: { id: '5104', type: 'private' },
        from: { id: '5104' },
        text: `/start ${token}`,
      },
    },
  });

  assert.equal(result.status, 'invalid_or_expired');
  assert.equal(db.state.links[0].status, 'pending');
  assert.equal(db.state.linkTokens[0].used_at, null);
});

test('processStartUpdate refuses a lease replaced after the worker pre-check without mutating links or deduplication', async () => {
  const db = createMockDb();
  db.state.bots.push({
    id: 1,
    userid: 'emp-001',
    bot_username: 'emp1_bot',
    bot_version: 1,
    status: 'active',
    poll_locked_by: 'stale-worker',
    poll_lease_expires_at: Date.now() + 60000,
  });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');
  assert.equal(db.state.bots[0].poll_locked_by, 'stale-worker');
  db.state.bots[0].poll_locked_by = 'new-worker';

  await assert.rejects(
    () => svc.processStartUpdate({
      botId: 1,
      botVersion: 1,
      pollingContext: { workerId: 'stale-worker' },
      update: { update_id: 301, message: { chat: { id: '5001', type: 'private' }, from: { id: '5001' }, text: `/start ${token}` } },
    }),
    /polling lease/i
  );
  assert.equal(db.state.links[0].status, 'pending');
  assert.deepEqual(db.state.updates, []);
});

test('processStartUpdate refuses an expired polling lease before account-link mutation', async () => {
  const db = createMockDb();
  db.state.bots.push({
    id: 1,
    userid: 'emp-001',
    bot_username: 'emp1_bot',
    bot_version: 1,
    status: 'active',
    poll_locked_by: 'worker-1',
    poll_lease_expires_at: Date.now() - 1000,
  });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');

  await assert.rejects(
    () => svc.processStartUpdate({
      botId: 1,
      botVersion: 1,
      pollingContext: { workerId: 'worker-1' },
      update: { update_id: 302, message: { chat: { id: '5002', type: 'private' }, from: { id: '5002' }, text: `/start ${token}` } },
    }),
    /polling lease/i
  );
  assert.equal(db.state.links[0].status, 'pending');
  assert.deepEqual(db.state.updates, []);
});

test('processStartUpdate rolls back token consumption, dedupe, and link when lease expires before commit fence', async () => {
  let expiredAtFence = false;
  const db = createMockDb({ beforeLeaseFence: (state) => {
    if (!expiredAtFence) {
      state.bots[0].poll_lease_expires_at = Date.now() - 1;
      expiredAtFence = true;
    }
  } });
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1,
    status: 'active', poll_locked_by: 'worker-fenced', poll_lease_expires_at: Date.now() + 60000 });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');

  await assert.rejects(() => svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    pollingContext: { workerId: 'worker-fenced' },
    update: { update_id: 401, message: { chat: { id: '5401', type: 'private' },
      from: { id: '5401' }, text: `/start ${token}` } },
  }), /polling lease/i);

  assert.equal(db.state.linkTokens[0].used_at, null);
  assert.equal(db.state.links[0].status, 'pending');
  assert.deepEqual(db.state.updates, []);
});

test('processStartUpdate rolls back when shutdown cancels the lease before commit fence', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1,
    status: 'active', poll_locked_by: 'worker-stopping', poll_lease_expires_at: Date.now() + 60000 });
  const svc = createTelegramLinkService(db);
  const { token } = await svc.startLinking('emp-001');

  await assert.rejects(() => svc.processStartUpdate({
    botId: 1,
    botVersion: 1,
    pollingContext: { workerId: 'worker-stopping', shouldContinue: () => false },
    update: { update_id: 402, message: { chat: { id: '5402', type: 'private' },
      from: { id: '5402' }, text: `/start ${token}` } },
  }), /polling lease/i);

  assert.equal(db.state.linkTokens[0].used_at, null);
  assert.equal(db.state.links[0].status, 'pending');
  assert.deepEqual(db.state.updates, []);
});

test('disconnectLink clears link, invalidates tokens, preserves Bot, and is idempotent', async () => {
  const db = createMockDb();
  db.state.bots.push({ id: 1, userid: 'emp-001', bot_username: 'emp1_bot', bot_version: 1, status: 'active' });
  const svc = createTelegramLinkService(db);
  await svc.startLinking('emp-001');

  const res1 = await svc.disconnectLink('emp-001');
  assert.equal(res1.disconnected, true);
  assert.equal(db.state.links[0].status, 'disconnected');
  assert.equal(db.state.bots[0].status, 'active');

  const res2 = await svc.disconnectLink('emp-001');
  assert.equal(res2.disconnected, true);
});
