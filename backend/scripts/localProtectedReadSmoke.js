// Safely smoke-tests authenticated local read-only API routes without exposing credentials.
'use strict';

const { login, readHiddenPassword, LOGIN_URL, USERID } = require('./localSmokeLogin');

const API_BASE = 'http://127.0.0.1:3011/PROJECT-MANAGEMENT/api';
const ENDPOINTS = Object.freeze(['/auth/me', '/notifications', '/tasks/mine', '/telegram/bot', '/telegram/link', '/telegram/preferences', '/telegram/deliveries']);

async function readEndpoint(path, token, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(`${API_BASE}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
  let body;
  try {
    body = await response.json();
    if (!response.ok || !body || typeof body !== 'object' || Array.isArray(body)) throw new Error('READ_FAILED');
    return { path, status: response.status, pass: true };
  } catch (error) {
    if (error.message === 'READ_FAILED') return { path, status: response.status, pass: false };
    return { path, status: response.status, pass: false };
  } finally { body = null; }
}

async function runSmoke(password, fetchImpl = globalThis.fetch) {
  const { result: loginResult, token } = await loginToken(password, fetchImpl);
  const results = [];
  try {
    for (const path of ENDPOINTS) results.push(await readEndpoint(path, token, fetchImpl));
    return { login: loginResult, endpoints: results };
  } finally { results.forEach((result) => { result.token = undefined; }); }
}

async function loginToken(password, fetchImpl) {
  let response;
  try { response = await fetchImpl(LOGIN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userid: USERID, password }) }); } catch { throw new Error('LOGIN_FAILED'); }
  try {
    const body = await response.json();
    if (!response.ok || typeof body?.token !== 'string' || !body.token || body?.user?.userid !== USERID || body?.user?.role !== 'USER') throw new Error('LOGIN_FAILED');
    return { token: body.token, result: { status: response.status, success: true, identityMatches: true, role: 'USER', tokenPresent: true } };
  } catch { throw new Error('LOGIN_FAILED'); }
}

async function main() {
  let password = '';
  try {
    password = await readHiddenPassword();
    const result = await runSmoke(password);
    for (const endpoint of result.endpoints) process.stdout.write(`${endpoint.path} ${endpoint.status} ${endpoint.pass ? 'PASS' : 'FAIL'}\n`);
    if (result.endpoints.some((endpoint) => !endpoint.pass)) process.exitCode = 1;
  } catch {
    process.stdout.write('LOGIN 0 FAIL\n');
    process.exitCode = 1;
  } finally { password = ''; }
}

if (require.main === module) main();
module.exports = { API_BASE, ENDPOINTS, readEndpoint, runSmoke };
