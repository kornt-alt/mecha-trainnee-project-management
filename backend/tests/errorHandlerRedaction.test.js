// Verifies server error logs never serialize raw driver or secret-bearing errors.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { errorHandler } = require('../middleware/errorHandler');

test('redacts raw 5xx error details from logs and responses', () => {
  const original = console.error; const messages = []; console.error = (...args) => messages.push(args.join(' '));
  try {
    const response = { statusCode: 0, status(code) { this.statusCode = code; return this; }, json(payload) { this.payload = payload; } };
    errorHandler(Object.assign(new Error('password=secret SQL SELECT token_ciphertext'), { code: 'ER_ACCESS_DENIED_ERROR' }), { method: 'GET', originalUrl: '/api/notifications' }, response, () => {});
    assert.equal(response.statusCode, 500);
    assert.equal(messages.join(' ').includes('password=secret'), false);
    assert.equal(messages.join(' ').includes('token_ciphertext'), false);
    assert.equal(messages.join(' '), '[error] GET /api/notifications → http_500');
    assert.equal(response.payload.error.includes('password=secret'), false);
  } finally { console.error = original; }
});
