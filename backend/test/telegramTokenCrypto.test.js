// backend/test/telegramTokenCrypto.test.js — Unit tests for AES-256-GCM Telegram Bot Token encryption
'use strict';

require('./helpers/testEnv');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const {
  encryptTelegramToken,
  decryptTelegramToken,
  resolveEncryptionKey,
} = require('../utils/telegramTokenCrypto');

const TEST_KEY_1 = crypto.randomBytes(32).toString('base64');
const TEST_KEY_2 = crypto.randomBytes(32).toString('base64');
const SAMPLE_TOKEN = 'test-bot-token-000000:synthetic-value';

test('1. Encrypting a valid token produces ciphertext, iv, and tag', () => {
  const result = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  assert.equal(typeof result.ciphertext, 'string');
  assert.equal(typeof result.iv, 'string');
  assert.equal(typeof result.tag, 'string');
  assert.ok(result.ciphertext.length > 0);
  assert.equal(Buffer.from(result.iv, 'base64').length, 12);
  assert.equal(Buffer.from(result.tag, 'base64').length, 16);
});

test('2. Decrypting the encrypted result returns exactly the original token', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  const decrypted = decryptTelegramToken(encrypted, TEST_KEY_1);
  assert.equal(decrypted, SAMPLE_TOKEN);
});

test('3. Two encryptions of the same token use different IVs', () => {
  const a = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  const b = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  assert.notEqual(a.iv, b.iv);
});

test('4. Two encryptions of the same token produce different ciphertexts', () => {
  const a = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  const b = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  assert.notEqual(a.ciphertext, b.ciphertext);
});

test('5. Empty plaintext is rejected', () => {
  assert.throws(() => encryptTelegramToken('', TEST_KEY_1), /non-empty/);
  assert.throws(() => encryptTelegramToken('   ', TEST_KEY_1), /non-empty/);
  assert.throws(() => encryptTelegramToken(null, TEST_KEY_1), /non-empty/);
});

test('6. Missing encrypted fields are rejected', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  assert.throws(() => decryptTelegramToken(null, TEST_KEY_1), /object/);
  assert.throws(() => decryptTelegramToken({ iv: encrypted.iv, tag: encrypted.tag }, TEST_KEY_1), /ciphertext/);
  assert.throws(() => decryptTelegramToken({ ciphertext: encrypted.ciphertext, tag: encrypted.tag }, TEST_KEY_1), /iv/);
  assert.throws(() => decryptTelegramToken({ ciphertext: encrypted.ciphertext, iv: encrypted.iv }, TEST_KEY_1), /tag/);
});

test('7. Invalid Base64 data is rejected', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  assert.throws(() => decryptTelegramToken({ ...encrypted, ciphertext: 'not!valid!base64!' }, TEST_KEY_1), /Base64/);
  assert.throws(() => decryptTelegramToken({ ...encrypted, iv: '$$$' }, TEST_KEY_1), /Base64/);
});

test('8. Invalid IV length is rejected', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  const shortIv = crypto.randomBytes(8).toString('base64');
  assert.throws(() => decryptTelegramToken({ ...encrypted, iv: shortIv }, TEST_KEY_1), /IV length/);
});

test('9. Modified ciphertext fails authentication', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  const buf = Buffer.from(encrypted.ciphertext, 'base64');
  buf[0] ^= 0xff;
  assert.throws(
    () => decryptTelegramToken({ ...encrypted, ciphertext: buf.toString('base64') }, TEST_KEY_1),
    /Failed to decrypt/
  );
});

test('10. Modified authentication tag fails authentication', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  const buf = Buffer.from(encrypted.tag, 'base64');
  buf[0] ^= 0xff;
  assert.throws(
    () => decryptTelegramToken({ ...encrypted, tag: buf.toString('base64') }, TEST_KEY_1),
    /Failed to decrypt/
  );
});

test('11. A different encryption key cannot decrypt the ciphertext', () => {
  const encrypted = encryptTelegramToken(SAMPLE_TOKEN, TEST_KEY_1);
  assert.throws(() => decryptTelegramToken(encrypted, TEST_KEY_2), /Failed to decrypt/);
});

test('12. Missing or invalid encryption-key configuration fails closed', () => {
  assert.throws(() => resolveEncryptionKey(''), /missing/);
  assert.throws(() => resolveEncryptionKey(null), /missing/);
  assert.throws(() => resolveEncryptionKey('not-base64!'), /Base64/);
  assert.throws(() => resolveEncryptionKey(crypto.randomBytes(16).toString('base64')), /32 bytes/);
});
