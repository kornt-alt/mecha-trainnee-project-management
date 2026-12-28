// backend/test/telegramCentralCrypto.test.js — Ensures Central Bot ciphertext is isolated from employee Bot credentials.
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { encryptTelegramToken, decryptTelegramToken, encryptCentralTelegramToken, decryptCentralTelegramToken } = require('../utils/telegramTokenCrypto');

const key = crypto.randomBytes(32).toString('base64');
const token = 'synthetic-central-bot-token';

test('Central Bot tokens round-trip but cannot be decrypted using the employee credential context', () => {
  const encrypted = encryptCentralTelegramToken(token, key);
  assert.equal(decryptCentralTelegramToken(encrypted, key), token);
  assert.throws(() => decryptTelegramToken(encrypted, key), /Failed to decrypt/);
  const employeeEncrypted = encryptTelegramToken(token, key);
  assert.throws(() => decryptCentralTelegramToken(employeeEncrypted, key), /Failed to decrypt/);
});
