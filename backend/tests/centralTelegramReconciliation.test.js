// Verifies audited Admin reconciliation without touching live Telegram or DB state.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCentralTelegramReconciliationService, MAX_BIGINT_UNSIGNED, parseId } = require('../services/centralTelegramReconciliationService');
const { AppError } = require('../middleware/errorHandler');

function makeService(overrides = {}) {
  const calls = [];
  const state = { delivery: { id: '12', status: 'ambiguous', attempt_count: 2 }, attempts: [{ id: '55', outcome: 'ambiguous' }] };
  const conn = { execute: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, status, attempt_count')) return [[state.delivery], {}];
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, outcome')) return [[state.attempts.at(-1)], {}];
    if (sql.includes('INSERT INTO central_telegram_reconciliations')) {
      state.decision = { id: 91, deliveryId: params[0], attemptId: params[1], adminId: params[2], decision: params[3], reason: params[4], ack: params[5], correlation: params[6], resulting: params[7] };
      return [{ affectedRows: 1 }, {}];
    }
    if (sql.includes('SELECT CAST(LAST_INSERT_ID() AS CHAR)')) return [[{ id: '91' }], {}];
    if (sql.includes('UPDATE central_telegram_deliveries SET status')) {
      state.delivery.status = params[0];
      return [{ affectedRows: 1 }, {}];
    }
    throw new Error(`Unexpected SQL ${sql}`);
  } };
  const service = createCentralTelegramReconciliationService({
    withTx: (fn) => fn(conn),
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.includes('WHERE status = \'ambiguous\' ORDER BY')) return [[{ id: 1, event_id: 'evt', event_type: 'TASK_ASSIGNED', destination_name_snapshot: 'Ops', chat_id_snapshot: '-100123', message_thread_id_snapshot: 2, status: 'ambiguous', attempt_count: 1, last_error_category: 'AMBIGUOUS_TIMEOUT', payload: 'secret', token: 'secret' }], {}];
      if (sql.includes('COUNT(*)')) return [[{ total: 1 }], {}];
      if (sql.includes('FROM central_telegram_deliveries WHERE id')) return [[{ id: '12', status: 'ambiguous', payload: 'secret', chat_id_snapshot: '-100123', destination_name_snapshot: 'Ops', event_id: 'evt', event_type: 'TASK_ASSIGNED', message_thread_id_snapshot: 2 }], {}];
      if (sql.includes('FROM central_telegram_delivery_attempts')) return [[{ id: '55', attempt_number: 2, outcome: 'ambiguous', claim_token: 'secret', telegram_message_id: null }], {}];
      if (sql.includes('FROM central_telegram_reconciliations')) return [[{ id: '91', attempt_id: '55', admin_user_id: 'admin-1', decision_type: 'delivery_not_found', reason: 'checked', duplicate_risk_acknowledged: 0, resulting_state: 'ambiguous' }], {}];
      throw new Error(`Unexpected query ${sql}`);
    }, ...overrides,
  });
  return { service, calls, state };
}

const admin = { userid: 'verified-admin', role: 'ADMIN' };

test('ambiguous list and detail expose sanitized destination and attempt history only', async () => {
  const { service } = makeService();
  const list = await service.listAmbiguous({ limit: 500, offset: -1 });
  assert.equal(list.limit, 100);
  assert.equal(list.offset, 0);
  assert.equal(list.items[0].status, 'ambiguous');
  assert.equal('payload' in list.items[0], false);
  assert.equal('token' in list.items[0], false);
  const details = await service.getDetails('12');
  assert.equal(details.attempts[0].outcome, 'ambiguous');
  assert.equal('claimToken' in details.attempts[0], false);
  assert.equal('payload' in details.delivery, false);
});

test('confirmed and not-found decisions are audited and remain terminal/quarantined', async () => {
  for (const [decisionType, expected] of [['confirmed_delivered', 'confirmed'], ['delivery_not_found', 'ambiguous']]) {
    const { service, state, calls } = makeService();
    const result = await service.reconcile(12, { decisionType, reason: 'Checked intended topic', attemptId: 55 }, admin, 'corr-1');
    assert.equal(result.resultingState, expected);
    assert.equal(state.delivery.status, expected);
    const insert = calls.find(({ sql }) => sql.includes('INSERT INTO central_telegram_reconciliations'));
    assert.equal(insert.params[0], '12');
    assert.equal(insert.params[1], '55');
    assert.equal(insert.params[2], 'verified-admin');
    assert.equal(insert.params[4], 'Checked intended topic');
    assert.equal(insert.params[6], 'corr-1');
  }
});

test('manual retry needs explicit risk acknowledgement and is authorized exactly once', async () => {
  const { service, state, calls } = makeService();
  await assert.rejects(service.reconcile(12, { decisionType: 'manual_retry_authorized', reason: 'reviewed', attemptId: 55 }, admin), { status: 400 });
  const result = await service.reconcile(12, { decisionType: 'manual_retry_authorized', reason: 'reviewed duplicate risk', attemptId: 55, confirmDuplicateRisk: true, userid: 'spoofed' }, admin);
  assert.equal(result.resultingState, 'retry_authorized');
  assert.equal(state.delivery.status, 'retry_authorized');
  const insert = calls.find(({ sql }) => sql.includes('INSERT INTO central_telegram_reconciliations'));
  assert.equal(insert.params[0], '12');
    assert.equal(insert.params[1], '55');
    assert.equal(insert.params[2], 'verified-admin');
  assert.equal(insert.params[5], 1);
  assert.equal(calls.some(({ sql }) => sql.includes('INSERT INTO central_telegram_deliveries')), false);
});

test('invalid role, non-ambiguous delivery, stale attempt, and invalid reasons are rejected', async () => {
  const { service } = makeService();
  await assert.rejects(service.reconcile(12, { decisionType: 'delivery_not_found', reason: 'x', attemptId: 55 }, { userid: 'u', role: 'USER' }), { status: 403 });
  await assert.rejects(service.reconcile(12, { decisionType: 'delivery_not_found', reason: 'x', attemptId: 54 }, admin), { status: 409 });
  await assert.rejects(service.reconcile(12, { decisionType: 'delivery_not_found', reason: '  ', attemptId: 55 }, admin), { status: 400 });
  await assert.rejects(service.reconcile(12, { decisionType: 'delivery_not_found', reason: 'x'.repeat(1001), attemptId: 55 }, admin), { status: 400 });
});

test('delivery row lock allows only one of two concurrent Admin decisions', async () => {
  const calls = [];
  let unlock;
  const locked = new Promise((resolve) => { unlock = resolve; });
  let firstHasLock = false;
  const state = { status: 'ambiguous', decisionCount: 0 };
  const conn = { execute: async (sql) => {
    calls.push(sql);
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, status, attempt_count')) {
      if (!firstHasLock) { firstHasLock = true; return [[{ id: 12, status: state.status }], {}]; }
      await locked;
      return [[{ id: 12, status: state.status }], {}];
    }
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, outcome')) return [[{ id: '55', outcome: 'ambiguous' }], {}];
    if (sql.includes('INSERT INTO central_telegram_reconciliations')) { state.decisionCount += 1; return [{ affectedRows: 1 }, {}]; }
    if (sql.includes('SELECT CAST(LAST_INSERT_ID() AS CHAR)')) return [[{ id: String(state.decisionCount) }], {}];
    if (sql.includes('SELECT CAST(LAST_INSERT_ID() AS CHAR)')) return [[{ id: '91' }], {}];
    if (sql.includes('UPDATE central_telegram_deliveries SET status')) { state.status = 'confirmed'; return [{ affectedRows: 1 }, {}]; }
    throw new Error(`Unexpected SQL ${sql}`);
  } };
  const service = createCentralTelegramReconciliationService({ withTx: async (fn) => {
    const result = await fn(conn);
    if (state.decisionCount === 1) unlock();
    return result;
  } });
  const input = { decisionType: 'confirmed_delivered', reason: 'checked message', attemptId: 55 };
  const first = service.reconcile(12, input, admin);
  await new Promise((resolve) => setImmediate(resolve));
  const second = service.reconcile(12, { ...input, decisionType: 'delivery_not_found' }, admin);
  const settled = await Promise.allSettled([first, second]);
  assert.equal(settled.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(state.decisionCount, 1);
  assert.equal(calls.filter((sql) => sql.includes('SELECT CAST(id AS CHAR) AS id, status, attempt_count') && sql.includes('FOR UPDATE')).length, 2);
});

test('reconciliation returns conflict if guarded delivery-state update affects no row', async () => {
  const { service } = makeService({ withTx: (fn) => fn({ execute: async (sql) => {
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, status, attempt_count')) return [[{ id: '12', status: 'ambiguous' }], {}];
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, outcome')) return [[{ id: '55', outcome: 'ambiguous' }], {}];
    if (sql.includes('INSERT INTO central_telegram_reconciliations')) return [{ affectedRows: 1 }, {}];
    if (sql.includes('SELECT CAST(LAST_INSERT_ID() AS CHAR)')) return [[{ id: '1' }], {}];
    if (sql.includes('UPDATE central_telegram_deliveries SET status')) return [{ affectedRows: 0 }, {}];
    throw new Error(`Unexpected SQL ${sql}`);
  } }) });
  await assert.rejects(service.reconcile(12, { decisionType: 'confirmed_delivered', reason: 'checked message', attemptId: 55 }, admin), { status: 409 });
});


test('unsigned BIGINT IDs canonicalize as decimal strings without precision loss', () => {
  assert.equal(parseId(12), '12');
  assert.equal(parseId('00012'), '12');
  assert.equal(parseId('9007199254740992'), '9007199254740992');
  assert.equal(parseId(MAX_BIGINT_UNSIGNED), MAX_BIGINT_UNSIGNED);
  assert.equal(JSON.stringify({ id: parseId(MAX_BIGINT_UNSIGNED) }), `{"id":"${MAX_BIGINT_UNSIGNED}"}`);
});

test('unsigned BIGINT ID parser rejects invalid and out-of-range input', () => {
  for (const value of ['', '-1', '1.5', '1e3', 'abc', '18446744073709551616', Number.MAX_SAFE_INTEGER + 1, 1.5, 0]) {
    assert.throws(() => parseId(value), { status: 400 });
  }
});

test('large reconciliation IDs remain exact in queries, inserts, and JSON responses', async () => {
  const deliveryId = '9007199254740993';
  const attemptId = '18446744073709551615';
  const calls = [];
  const conn = { execute: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, status, attempt_count')) return [[{ id: deliveryId, status: 'ambiguous' }], {}];
    if (sql.includes('SELECT CAST(id AS CHAR) AS id, outcome')) return [[{ id: attemptId, outcome: 'ambiguous' }], {}];
    if (sql.includes('INSERT INTO central_telegram_reconciliations')) return [{ affectedRows: 1 }, {}];
    if (sql.includes('LAST_INSERT_ID')) return [[{ id: attemptId }], {}];
    if (sql.includes('UPDATE central_telegram_deliveries SET status')) return [{ affectedRows: 1 }, {}];
    throw new Error(`Unexpected SQL ${sql}`);
  } };
  const service = createCentralTelegramReconciliationService({ withTx: (fn) => fn(conn) });
  const result = await service.reconcile(deliveryId, { decisionType: 'confirmed_delivered', reason: 'verified', attemptId }, admin);
  assert.deepEqual(calls.find((call) => call.sql.includes('WHERE id = ? FOR UPDATE')).params, [deliveryId]);
  const insert = calls.find((call) => call.sql.includes('INSERT INTO central_telegram_reconciliations'));
  assert.deepEqual(insert.params.slice(0, 2), [deliveryId, attemptId]);
  assert.equal(result.deliveryId, deliveryId);
  assert.equal(result.attemptId, attemptId);
  assert.equal(JSON.parse(JSON.stringify(result)).attemptId, attemptId);
});

test('application exposes reconciliation reads and inserts only; no audit mutation path exists', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '../services/centralTelegramReconciliationService.js'), 'utf8');
  assert.match(source, /INSERT INTO central_telegram_reconciliations/);
  assert.match(source, /FROM central_telegram_reconciliations/);
  assert.doesNotMatch(source, /(?:UPDATE|DELETE)\s+(?:FROM\s+)?central_telegram_reconciliations/i);
});

test('reconciliation schema uses restrictive, same-delivery foreign keys and one decision per attempt', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const sql = fs.readFileSync(path.join(__dirname, '../db/telegram_central_reconciliation.sql'), 'utf8');
  assert.match(sql, /status ENUM\([\s\S]*'confirmed','retry_authorized'/);
  assert.match(sql, /resulting_state ENUM\('confirmed','ambiguous','retry_authorized'\)/);
  assert.match(sql, /UNIQUE KEY uq_central_reconciliation_attempt_decision \(attempt_id, decision_type\)/);
  assert.match(sql, /FOREIGN KEY \(delivery_id, attempt_id\)[\s\S]*REFERENCES central_telegram_delivery_attempts\(delivery_id, id\)/);
  assert.match(sql, /REFERENCES users\(userid\) ON DELETE RESTRICT/);
  assert.match(sql, /ON DELETE RESTRICT/);
  assert.doesNotMatch(sql, /^\s*(UPDATE|DELETE|DROP|TRUNCATE)\s+/im);
});
