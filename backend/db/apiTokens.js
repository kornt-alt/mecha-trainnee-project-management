// backend/db/apiTokens.js — token ส่วนตัว (pmt_…) สำหรับ MCP / สคริปต์ภายนอก · เก็บแค่ sha256 ของ token
//
// ⚠️ token จริงแสดงครั้งเดียวตอนสร้าง (scripts/token.js) — DB มีแต่ hash ตามหา token เดิมไม่ได้
'use strict';

const crypto = require('crypto');
const { query, execute } = require('./pool');

const PREFIX = 'pmt_';
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const generateToken = () => `${PREFIX}${crypto.randomBytes(24).toString('hex')}`;
const isApiToken = (token) => typeof token === 'string' && token.startsWith(PREFIX);

// คืน { userid, scope } หรือ null (ไม่มี / ถูกเพิกถอน) · อัปเดต last_used_at แบบไม่รอ
const findActive = async (token) => {
  const hash = hashToken(token);
  const [rows] = await query('SELECT id, userid, scope FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL', [hash]);
  const row = rows[0];
  if (!row) return null;
  execute('UPDATE api_tokens SET last_used_at = NOW() WHERE id = ?', [row.id]).catch(() => {});
  return { userid: row.userid, scope: row.scope };
};

const create = async (userid, name) => {
  const token = generateToken();
  await execute('INSERT INTO api_tokens (userid, name, token_hash, scope) VALUES (?, ?, ?, ?)', [userid, name, hashToken(token), 'read']);
  return token;
};

const revoke = async (id) => {
  const [res] = await execute('UPDATE api_tokens SET revoked_at = NOW() WHERE id = ? AND revoked_at IS NULL', [Number(id)]);
  return res.affectedRows > 0;
};

const list = async () => {
  const [rows] = await query('SELECT id, userid, name, scope, created_at, last_used_at, revoked_at FROM api_tokens ORDER BY id');
  return rows;
};

module.exports = { PREFIX, hashToken, isApiToken, findActive, create, revoke, list };
