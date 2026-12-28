// backend/services/telegramBotService.js — Multi-Bot management service (per-employee Bot CRUD & lifecycle)
//
// Ownership is always derived from req.user.userid.
// Never returns raw tokens, ciphertext, IV, or auth tags.
'use strict';

const defaultPool = require('../db/pool');
const defaultApiClient = require('./telegramApiClient');
const defaultCrypto = require('../utils/telegramTokenCrypto');
const { AppError } = require('../middleware/errorHandler');

function toSafeBotMetadata(row) {
  if (!row) {
    return {
      configured: false,
      botId: null,
      botUsername: null,
      botVersion: null,
      status: 'not_configured',
      createdAt: null,
      updatedAt: null,
    };
  }
  return {
    configured: row.status === 'active',
    botId: row.bot_id,
    botUsername: row.bot_username,
    botVersion: row.bot_version,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createTelegramBotService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const withTx = deps.withTx || defaultPool.withTx;
  const getMe = deps.getMe || defaultApiClient.getMe;
  const encryptTelegramToken = deps.encryptTelegramToken || defaultCrypto.encryptTelegramToken;

  async function getMyBot(userid) {
    const [rows] = await query(
      `SELECT id, bot_id, bot_username, bot_version, status, created_at, updated_at
       FROM telegram_bots
       WHERE userid = ?`,
      [userid]
    );
    return toSafeBotMetadata(rows[0] || null);
  }

  async function registerOrReplaceBot(userid, rawToken) {
    // 1. Validate token with Telegram getMe outside DB transaction
    const { botId, botUsername } = await getMe(rawToken);
    // 2. Encrypt token before DB transaction
    const { ciphertext, iv, tag } = encryptTelegramToken(rawToken.trim());

    const savedRow = await withTx(async (conn) => {
      const [existingRows] = await conn.execute(
        `SELECT id, bot_id, bot_version, status
         FROM telegram_bots
         WHERE userid = ?
         FOR UPDATE`,
        [userid]
      );
      const existing = existingRows[0] || null;

      // Prevent another employee from claiming the same Telegram Bot
      const [conflictRows] = await conn.execute(
        `SELECT userid
         FROM telegram_bots
         WHERE bot_id = ? AND userid <> ?
         FOR UPDATE`,
        [botId, userid]
      );
      if (conflictRows.length > 0) {
        throw new AppError('Telegram Bot นี้ถูกผูกกับพนักงานคนอื่นแล้ว', 409);
      }

      if (!existing) {
        await conn.execute(
          `INSERT INTO telegram_bots
             (userid, bot_id, bot_username, bot_version, token_ciphertext, token_iv, token_tag, status)
           VALUES (?, ?, ?, 1, ?, ?, ?, 'active')`,
          [userid, botId, botUsername, ciphertext, iv, tag]
        );
      } else if (existing.bot_id === botId) {
        const nextVersion = Number(existing.bot_version) + 1;
        await conn.execute(
          `UPDATE telegram_bots
           SET bot_username = ?,
               bot_version = ?,
               token_ciphertext = ?,
               token_iv = ?,
               token_tag = ?,
               status = 'active',
               updated_at = NOW()
           WHERE id = ?`,
          [botUsername, nextVersion, ciphertext, iv, tag, existing.id]
        );
        // Rebind eligible unleased pending deliveries to the new version
        await conn.execute(
          `UPDATE telegram_deliveries
           SET bot_version_snapshot = ?,
               bot_username_snapshot = ?,
               updated_at = NOW()
           WHERE telegram_bot_id = ?
             AND status IN ('event_created', 'retried')
             AND (locked_by IS NULL OR lease_expires_at < NOW())`,
          [nextVersion, botUsername, existing.id]
        );
      } else {
        const nextVersion = Number(existing.bot_version) + 1;
        await conn.execute(
          `UPDATE telegram_bots
           SET bot_id = ?,
               bot_username = ?,
               bot_version = ?,
               token_ciphertext = ?,
               token_iv = ?,
               token_tag = ?,
               status = 'active',
               updated_at = NOW()
           WHERE id = ?`,
          [botId, botUsername, nextVersion, ciphertext, iv, tag, existing.id]
        );
        // Invalidate unused linking tokens
        await conn.execute(
          `UPDATE telegram_link_tokens
           SET used_at = NOW()
           WHERE userid = ? AND used_at IS NULL`,
          [userid]
        );
        // Disconnect old private chat link
        await conn.execute(
          `UPDATE telegram_links
           SET status = 'disconnected',
               telegram_bot_id = NULL,
               telegram_user_id = NULL,
               telegram_chat_id = NULL,
               disconnected_at = NOW(),
               updated_at = NOW()
           WHERE userid = ?`,
          [userid]
        );
        // Mark eligible unleased pending deliveries for the old Bot as permanent BOT_REPLACED
        await conn.execute(
          `UPDATE telegram_deliveries
           SET status = 'failed',
               is_permanent = 1,
               last_error_code = 'BOT_REPLACED',
               last_error_message = 'Bot replaced by user',
               updated_at = NOW()
           WHERE telegram_bot_id = ?
             AND status IN ('event_created', 'retried')
             AND (locked_by IS NULL OR lease_expires_at < NOW())`,
          [existing.id]
        );
      }

      const [updatedRows] = await conn.execute(
        `SELECT id, bot_id, bot_username, bot_version, status, created_at, updated_at
         FROM telegram_bots
         WHERE userid = ?`,
        [userid]
      );
      return updatedRows[0];
    });

    return toSafeBotMetadata(savedRow);
  }

  async function revokeMyBot(userid) {
    return withTx(async (conn) => {
      const [existingRows] = await conn.execute(
        `SELECT id, bot_version, status
         FROM telegram_bots
         WHERE userid = ?
         FOR UPDATE`,
        [userid]
      );
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError('ไม่พบ Telegram Bot ที่ผูกไว้', 404);
      }

      const nextVersion = Number(existing.bot_version) + 1;
      await conn.execute(
        `UPDATE telegram_bots
         SET status = 'revoked',
             bot_version = ?,
             updated_at = NOW()
         WHERE id = ?`,
        [nextVersion, existing.id]
      );

      await conn.execute(
        `UPDATE telegram_link_tokens
         SET used_at = NOW()
         WHERE userid = ? AND used_at IS NULL`,
        [userid]
      );

      await conn.execute(
        `UPDATE telegram_links
         SET status = 'disconnected',
             telegram_bot_id = NULL,
             telegram_user_id = NULL,
             telegram_chat_id = NULL,
             disconnected_at = NOW(),
             updated_at = NOW()
         WHERE userid = ?`,
        [userid]
      );

      await conn.execute(
        `UPDATE telegram_deliveries
         SET status = 'failed',
             is_permanent = 1,
             last_error_code = 'BOT_REVOKED',
             last_error_message = 'Bot revoked by user',
             updated_at = NOW()
         WHERE telegram_bot_id = ?
           AND status IN ('event_created', 'retried')
           AND (locked_by IS NULL OR lease_expires_at < NOW())`,
        [existing.id]
      );

      return {
        revoked: true,
        status: 'revoked',
      };
    });
  }

  return {
    getMyBot,
    registerOrReplaceBot,
    revokeMyBot,
  };
}

module.exports = {
  createTelegramBotService,
  toSafeBotMetadata,
};
