// backend/services/telegramCentralBotService.js — Manages the single separately encrypted Central Telegram Bot credential.
'use strict';

const defaultPool = require('../db/pool');
const defaultApiClient = require('./telegramApiClient');
const defaultCrypto = require('../utils/telegramTokenCrypto');
const { AppError } = require('../middleware/errorHandler');

function toSafeMetadata(row) {
  if (!row) {
    return {
      configured: false,
      status: 'not_configured',
      botId: null,
      botUsername: null,
      displayName: null,
      botVersion: null,
      createdAt: null,
      updatedAt: null,
    };
  }
  return {
    configured: row.connection_status === 'connected',
    status: row.connection_status,
    botId: row.bot_id,
    botUsername: row.bot_username,
    displayName: row.display_name,
    botVersion: Number(row.bot_version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SAFE_SELECT = `SELECT singleton_id, bot_id, bot_username, display_name, connection_status,
                            bot_version, created_at, updated_at
                     FROM central_telegram_bot_config WHERE singleton_id = 1`;

function createTelegramCentralBotService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const withTx = deps.withTx || defaultPool.withTx;
  const getMe = deps.getMe || defaultApiClient.getMe;
  const encryptToken = deps.encryptTelegramToken || defaultCrypto.encryptCentralTelegramToken;

  async function getStatus() {
    const [rows] = await query(SAFE_SELECT);
    return toSafeMetadata(rows[0] || null);
  }

  async function connect(rawToken) {
    if (typeof rawToken !== 'string' || !rawToken.trim()) {
      throw new AppError('กรุณาระบุ Telegram Bot Token', 400);
    }
    const normalizedToken = rawToken.trim();
    const identity = await getMe(normalizedToken);
    const encrypted = encryptToken(normalizedToken);
    const botId = String(identity.botId || '');
    const botUsername = typeof identity.botUsername === 'string' ? identity.botUsername.trim() : '';
    if (!botId || !botUsername) throw new AppError('ข้อมูล Bot จาก Telegram API ไม่สมบูรณ์', 502);
    const displayName = typeof identity.displayName === 'string' && identity.displayName.trim()
      ? identity.displayName.trim()
      : null;

    return withTx(async (conn) => {
      await conn.execute(
        `INSERT INTO central_telegram_bot_config
           (singleton_id, bot_id, bot_username, display_name, token_ciphertext, token_iv, token_tag,
            connection_status, bot_version)
         VALUES (1, ?, ?, ?, ?, ?, ?, 'connected', 1)
         ON DUPLICATE KEY UPDATE
           bot_id = VALUES(bot_id),
           bot_username = VALUES(bot_username),
           display_name = VALUES(display_name),
           token_ciphertext = VALUES(token_ciphertext),
           token_iv = VALUES(token_iv),
           token_tag = VALUES(token_tag),
           connection_status = 'connected',
           bot_version = bot_version + 1,
           updated_at = NOW()`,
        [botId, botUsername, displayName, encrypted.ciphertext, encrypted.iv, encrypted.tag]
      );
      const [rows] = await conn.execute(SAFE_SELECT);
      return toSafeMetadata(rows[0] || null);
    });
  }

  async function disconnect() {
    return withTx(async (conn) => {
      const [existing] = await conn.execute(`${SAFE_SELECT} FOR UPDATE`);
      if (!existing[0]) return toSafeMetadata(null);
      await conn.execute(
        `UPDATE central_telegram_bot_config
         SET connection_status = 'disconnected',
             token_ciphertext = NULL,
             token_iv = NULL,
             token_tag = NULL,
             bot_version = bot_version + 1,
             updated_at = NOW()
         WHERE singleton_id = 1`
      );
      const [rows] = await conn.execute(SAFE_SELECT);
      return toSafeMetadata(rows[0] || null);
    });
  }

  return { getStatus, connect, replace: connect, disconnect };
}

module.exports = { createTelegramCentralBotService, toSafeMetadata };
