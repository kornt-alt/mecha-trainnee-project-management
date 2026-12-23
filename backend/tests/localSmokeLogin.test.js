// Verifies the local smoke-login helper without real credentials or HTTP.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { LOGIN_URL, USERID, login, readHiddenPassword } = require('../scripts/localSmokeLogin');

test('hidden password prompt rejects non-TTY input', async () => {
  assert.throws(() => readHiddenPassword(new EventEmitter(), { isTTY: false }), { message: 'INTERACTIVE_TTY_REQUIRED' });
});

test('login submits credentials and returns only sanitized facts', async () => {
  const password = 'never-print-this';
  let request;
  const result = await login(password, async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => ({ token: 'private-jwt', user: { userid: USERID, role: 'USER', name: 'Private Name' } }) };
  });
  assert.equal(request.url, LOGIN_URL);
  assert.deepEqual(JSON.parse(request.options.body), { userid: USERID, password });
  assert.deepEqual(result, { status: 200, success: true, identityMatches: true, role: 'USER', tokenPresent: true });
  assert.doesNotMatch(JSON.stringify(result), /never-print-this|private-jwt|Private Name/);
});

test('HTTP errors and malformed or mismatched responses fail closed', async () => {
  const cases = [
    { ok: false, status: 401, json: async () => ({ token: 'secret', user: { userid: USERID, role: 'USER' } }) },
    { ok: true, status: 200, json: async () => ({ token: 'secret', user: { userid: 'other', role: 'USER' } }) },
    { ok: true, status: 200, json: async () => ({ token: 'secret', user: { userid: USERID, role: 'ADMIN' } }) },
    { ok: true, status: 200, json: async () => { throw new Error('private response'); } },
  ];
  for (const response of cases) {
    await assert.rejects(login('private-password', async () => response), { message: /LOGIN_FAILED|LOGIN_RESPONSE_INVALID/ });
  }
});
