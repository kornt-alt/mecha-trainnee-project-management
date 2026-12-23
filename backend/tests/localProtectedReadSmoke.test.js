// Verifies authenticated read-only smoke-test behavior without real credentials or HTTP.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ENDPOINTS, readEndpoint, runSmoke } = require('../scripts/localProtectedReadSmoke');
const token = 'private-jwt';
const goodLogin = { ok: true, status: 200, json: async () => ({ token, user: { userid: 'mecha_smoke_20261222', role: 'USER' } }) };
test('runs the fixed GET endpoints and returns sanitized results', async () => { const methods = []; const result = await runSmoke('private-password', async (url, options) => { methods.push(options.method); return url.endsWith('/auth/login') ? goodLogin : { ok: true, status: 200, json: async () => ({ data: [] }) }; }); assert.deepEqual(result.endpoints.map((entry) => entry.path), ENDPOINTS); assert.deepEqual(methods, ['POST', ...ENDPOINTS.map(() => 'GET')]); assert.doesNotMatch(JSON.stringify(result), /private-jwt|private-password/); });
test('reports unauthorized and malformed responses as failures', async () => { const unauthorized = await readEndpoint('/auth/me', token, async () => ({ ok: false, status: 401, json: async () => ({ token: 'secret' }) })); assert.deepEqual(unauthorized, { path: '/auth/me', status: 401, pass: false }); const malformed = await readEndpoint('/notifications', token, async () => ({ ok: true, status: 200, json: async () => [] })); assert.equal(malformed.pass, false); });
test('fails safely on network errors during login', async () => { await assert.rejects(runSmoke('private-password', async () => { throw new Error('secret network detail'); }), { message: /LOGIN_FAILED|fetch/ }); });
