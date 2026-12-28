// backend/utils/telegramTokenCrypto.js — AES-256-GCM encryption with credential-specific Telegram token contexts.
// Employee records keep their original AAD for backward compatibility; Central Bot credentials use a distinct AAD.
'use strict';

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const AAD = Buffer.from('mecha:telegram-bot-token:v1', 'utf8');
const CENTRAL_AAD = Buffer.from('mecha:telegram-central-bot-token:v1', 'utf8');

function decodeBase64Strict(value, label) {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`Invalid ${label}: expected non-empty Base64 string`);
  const normalized = value.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) || normalized.length % 4 !== 0) throw new Error(`Invalid ${label}: malformed Base64`);
  const buf = Buffer.from(normalized, 'base64');
  if (buf.toString('base64') !== normalized) throw new Error(`Invalid ${label}: non-canonical Base64`);
  return buf;
}

function resolveEncryptionKey(keyOverride) {
  let rawKey = keyOverride;
  if (rawKey === undefined) {
    const env = require('../config/env');
    rawKey = env.TELEGRAM_TOKEN_ENCRYPTION_KEY;
  }
  if (typeof rawKey !== 'string' || rawKey.trim().length === 0) throw new Error('Telegram token encryption key is missing');
  const keyBuf = decodeBase64Strict(rawKey, 'encryption key');
  if (keyBuf.length !== KEY_LENGTH) throw new Error(`Invalid encryption key length: expected ${KEY_LENGTH} bytes`);
  return keyBuf;
}

function encryptWithContext(plaintext, keyOverride, aad) {
  if (typeof plaintext !== 'string' || plaintext.trim().length === 0) throw new Error('Telegram bot token must be a non-empty string');
  const key = resolveEncryptionKey(keyOverride);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

function decryptWithContext(encryptedRecord, keyOverride, aad) {
  if (!encryptedRecord || typeof encryptedRecord !== 'object') throw new Error('Encrypted token record must be an object');
  const { ciphertext, iv, tag } = encryptedRecord;
  const key = resolveEncryptionKey(keyOverride);
  const ciphertextBuf = decodeBase64Strict(ciphertext, 'ciphertext');
  const ivBuf = decodeBase64Strict(iv, 'iv');
  const tagBuf = decodeBase64Strict(tag, 'tag');
  if (ivBuf.length !== IV_LENGTH) throw new Error(`Invalid IV length: expected ${IV_LENGTH} bytes`);
  if (tagBuf.length !== TAG_LENGTH) throw new Error(`Invalid authentication tag length: expected ${TAG_LENGTH} bytes`);
  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, ivBuf, { authTagLength: TAG_LENGTH });
    decipher.setAAD(aad);
    decipher.setAuthTag(tagBuf);
    return Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Failed to decrypt Telegram bot token');
  }
}

function encryptTelegramToken(plaintext, keyOverride) { return encryptWithContext(plaintext, keyOverride, AAD); }
function decryptTelegramToken(record, keyOverride) { return decryptWithContext(record, keyOverride, AAD); }
function encryptCentralTelegramToken(plaintext, keyOverride) { return encryptWithContext(plaintext, keyOverride, CENTRAL_AAD); }
function decryptCentralTelegramToken(record, keyOverride) { return decryptWithContext(record, keyOverride, CENTRAL_AAD); }

module.exports = {
  encryptTelegramToken,
  decryptTelegramToken,
  encryptCentralTelegramToken,
  decryptCentralTelegramToken,
  resolveEncryptionKey,
  AAD_CONTEXT: 'mecha:telegram-bot-token:v1',
  CENTRAL_AAD_CONTEXT: 'mecha:telegram-central-bot-token:v1',
};
