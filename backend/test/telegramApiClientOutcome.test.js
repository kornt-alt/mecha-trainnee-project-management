// Exercises sendMessage outcome certainty using mocked Telegram responses only.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const { sendMessage } = require('../services/telegramApiClient');

const token = '1111111111:AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH1111';

function response(status, payload) {
  return {
    status,
    ok: status >= 200 && status < 300,
    body: Buffer.from(JSON.stringify(payload)),
  };
}

function send(fetchImpl, options = {}) {
  return sendMessage(token, { chatId: '-100123', text: 'test', fetchImpl, ...options });
}

test('valid Telegram success requires an integer message ID', async () => {
  const success = await send(async () => response(200, { ok: true, result: { message_id: 12 } }));
  assert.deepEqual(success, { ok: true, outcome: 'sent', messageId: '12', httpStatus: 200 });
  for (const message_id of [undefined, 0, -1, 'bad', 1.5]) {
    const result = await send(async () => response(200, { ok: true, result: { message_id } }));
    assert.equal(result.outcome, 'ambiguous');
    assert.equal(result.ambiguous, true);
  }
});

test('valid explicit 4xx Telegram rejections are permanent', async () => {
  for (const [status, code] of [[400, 'INVALID_REQUEST'], [401, 'BOT_UNAUTHORIZED'], [403, 'BOT_BLOCKED_OR_FORBIDDEN'], [404, 'INVALID_DESTINATION']]) {
    const result = await send(async () => response(status, { ok: false, error_code: status, description: 'private response text' }));
    assert.equal(result.outcome, 'permanent_failure');
    assert.equal(result.code, code);
    assert.equal(result.permanent, true);
    assert.doesNotMatch(JSON.stringify(result), /private response text|AAAABBBB/);
  }
});

test('valid 429 response retries after bounded retry_after', async () => {
  const result = await send(async () => response(429, { ok: false, error_code: 429, parameters: { retry_after: 9000 } }));
  assert.equal(result.outcome, 'retryable_failure');
  assert.equal(result.retryAfter, 300);
  assert.equal(result.code, 'RATE_LIMITED');
});

test('malformed, incomplete, or contradictory error responses are ambiguous', async () => {
  const responses = [
    { status: 400, ok: false, body: Buffer.from('{broken') },
    response(403, { ok: false }),
    response(429, { ok: false, error_code: 400 }),
    response(429, { ok: false, error_code: 429 }),
  ];
  for (const item of responses) {
    const result = await send(async () => item);
    assert.equal(result.outcome, 'ambiguous');
    assert.equal(result.retryAfter, null);
  }
});

test('transport and response failures after fetch invocation are ambiguous', async () => {
  const failures = [
    async () => { throw new Error('connection reset'); },
    async () => { const error = new Error('timed out'); error.name = 'AbortError'; throw error; },
    async () => ({ status: 200, ok: true, body: null }),
    async () => ({ status: 200, ok: true, body: new ReadableStream({ pull() { throw new Error('stream broke'); } }) }),
    async () => response(500, { ok: false, error_code: 500 }),
    async () => response(200, { ok: true, result: {} }),
    async () => ({ status: 200, ok: true, body: Buffer.from('{"ok":true') }),
  ];
  for (const fetchImpl of failures) {
    const result = await send(fetchImpl);
    assert.equal(result.outcome, 'ambiguous');
    assert.equal(result.ambiguous, true);
  }
});

test('failure before a transport call is retryable and invalid input is permanent', async () => {
  const unavailable = await send(null);
  assert.equal(unavailable.outcome, 'retryable_failure');
  let called = false;
  const invalid = await send(async () => { called = true; return response(200, {}); }, { chatId: 'invalid' });
  assert.equal(invalid.outcome, 'permanent_failure');
  assert.equal(called, false);
});
