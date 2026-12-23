// Safely verifies the local smoke-test account through the normal login route.
'use strict';

const readline = require('node:readline');

const LOGIN_URL = 'http://127.0.0.1:3011/PROJECT-MANAGEMENT/api/auth/login';
const USERID = 'mecha_smoke_20261222';

function readHiddenPassword(input = process.stdin, output = process.stdout) {
  if (!input.isTTY || !output.isTTY) throw new Error('INTERACTIVE_TTY_REQUIRED');
  return new Promise((resolve, reject) => {
    const prompt = readline.createInterface({ input, output, terminal: true });
    let asked = false;
    prompt._writeToOutput = (text) => {
      if (!asked) {
        output.write(text);
        asked = true;
      }
    };
    prompt.question('Password (hidden): ', (password) => {
      prompt.close();
      resolve(password);
    });
    input.once('close', () => reject(new Error('PASSWORD_INPUT_CLOSED')));
  });
}

async function login(password, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(LOGIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userid: USERID, password }),
  });
  let body;
  try {
    body = await response.json();
    if (!response.ok || typeof body?.token !== 'string' || !body.token ||
        body?.user?.userid !== USERID || body?.user?.role !== 'USER') {
      const error = new Error('LOGIN_FAILED');
      error.status = response.status;
      throw error;
    }
    return { status: response.status, success: true, identityMatches: true, role: 'USER', tokenPresent: true };
  } catch (error) {
    if (error.message === 'LOGIN_FAILED') throw error;
    throw new Error('LOGIN_RESPONSE_INVALID');
  } finally {
    body = null;
  }
}

async function main() {
  let password = '';
  try {
    password = await readHiddenPassword();
    const result = await login(password);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : null;
    process.stdout.write(`${JSON.stringify({ status, success: false, identityMatches: false, role: null, tokenPresent: false, error: 'LOGIN_FAILED' })}\n`);
    process.exitCode = 1;
  } finally {
    password = '';
  }
}

if (require.main === module) main();

module.exports = { LOGIN_URL, USERID, readHiddenPassword, login };
