// backend/services/telegramLinkService.js — Secure Multi-Bot Telegram account linking & /start update processing
//
// All link tokens are 32-byte random URL-safe Base64, stored as SHA-256 hashes only,
// bound to (userid, telegram_bot_id), single-use, and expire in 10 minutes.
// Telegram user/chat IDs are always handled as strings.
'use strict';

const crypto = require('crypto');
const defaultPool = require('../db/pool');
const { AppError } = require('../middleware/errorHandler');

const LINK_TTL_MINUTES = 10;

function hashLinkToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function parseStartCommand(text, expectedBotUsername) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  const match = trimmed.match(/^\/start(?:@([A-Za-z0-9_]+))?\s+([A-Za-z0-9_-]{16,128})$/);
  if (!match) return null;

  const [, mentionedBot, token] = match;
  if (mentionedBot && expectedBotUsername && mentionedBot.toLowerCase() !== expectedBotUsername.toLowerCase()) {
    return null;
  }
  return token;
}

function createTelegramLinkService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const withTx = deps.withTx || defaultPool.withTx;
  const logger = deps.logger || console;
  const pollingLeaseSeconds = deps.pollingLeaseSeconds ?? 60;

  function logStartOutcome(level, event, fields) {
    try {
      const output = typeof logger[level] === 'function' ? logger[level] : logger.log;
      output?.call(logger, JSON.stringify({ component: 'telegram-link', event, ...fields }));
    } catch { /* Diagnostics must not change link processing. */ }
  }

  async function startLinking(userid) {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashLinkToken(rawToken);
    const expiresAt = new Date(Date.now() + LINK_TTL_MINUTES * 60 * 1000);

    const result = await withTx(async (conn) => {
      const [botRows] = await conn.execute(
        `SELECT id, bot_username, status
         FROM telegram_bots
         WHERE userid = ?
         FOR UPDATE`,
        [userid]
      );
      const bot = botRows[0];
      if (!bot || bot.status !== 'active') {
        throw new AppError('กรุณาเชื่อมต่อและเปิดใช้งาน Telegram Bot ก่อน', 400);
      }

      const [activeRows] = await conn.execute(
        `SELECT id, expires_at
         FROM telegram_link_tokens
         WHERE userid = ? AND telegram_bot_id = ? AND used_at IS NULL AND expires_at > NOW()
         ORDER BY id DESC
         LIMIT 1
         FOR UPDATE`,
        [userid, bot.id]
      );
      if (activeRows[0]) {
        return {
          token: null,
          deepLinkUrl: null,
          expiresAt: activeRows[0].expires_at,
          botUsername: bot.bot_username,
          reused: true,
        };
      }

      await conn.execute(
        `INSERT INTO telegram_link_tokens (userid, telegram_bot_id, token_hash, expires_at)
         VALUES (?, ?, ?, ?)`,
        [userid, bot.id, tokenHash, expiresAt]
      );

      const [linkRows] = await conn.execute(
        `SELECT id, status FROM telegram_links WHERE userid = ? FOR UPDATE`,
        [userid]
      );
      if (linkRows.length === 0) {
        await conn.execute(
          `INSERT INTO telegram_links (userid, telegram_bot_id, status)
           VALUES (?, ?, 'pending')`,
          [userid, bot.id]
        );
      } else if (linkRows[0].status !== 'connected') {
        await conn.execute(
          `UPDATE telegram_links
           SET telegram_bot_id = ?, status = 'pending', updated_at = NOW()
           WHERE userid = ?`,
          [bot.id, userid]
        );
      }

      return {
        token: rawToken,
        deepLinkUrl: `https://t.me/${bot.bot_username}?start=${rawToken}`,
        expiresAt: expiresAt.toISOString(),
        botUsername: bot.bot_username,
      };
    });

    return result;
  }

  async function getLinkStatus(userid) {
    const [botRows] = await query(
      `SELECT bot_username, status FROM telegram_bots WHERE userid = ?`,
      [userid]
    );
    const bot = botRows[0] || null;

    const [linkRows] = await query(
      `SELECT status, telegram_username, linked_at FROM telegram_links WHERE userid = ?`,
      [userid]
    );
    const link = linkRows[0] || null;

    const [tokenRows] = await query(
      `SELECT expires_at
       FROM telegram_link_tokens
       WHERE userid = ? AND used_at IS NULL AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1`,
      [userid]
    );
    const activeToken = tokenRows[0] || null;

    const linked = Boolean(link && link.status === 'connected');
    let status = link ? link.status : 'not_connected';
    if (!linked && status === 'pending' && !activeToken) {
      status = 'expired';
    }

    return {
      configured: Boolean(bot && bot.status === 'active'),
      botUsername: bot ? bot.bot_username : null,
      botStatus: bot ? bot.status : 'not_configured',
      linked,
      status,
      telegramUsername: linked ? (link.telegram_username || null) : null,
      linkedAt: linked ? (link.linked_at || null) : null,
      linkExpiresAt: activeToken ? activeToken.expires_at : null,
    };
  }

  async function disconnectLink(userid) {
    return withTx(async (conn) => {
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

      return {
        disconnected: true,
        status: 'disconnected',
      };
    });
  }

  async function processStartUpdate({ botId, botVersion, update, pollingContext }) {
    // Polling ownership is server-side context; HTTP routes must never forward client-supplied worker IDs.
    if (pollingContext !== undefined && (typeof pollingContext?.workerId !== 'string' || !pollingContext.workerId.trim()
      || (pollingContext.shouldContinue !== undefined && typeof pollingContext.shouldContinue !== 'function'))) {
      throw new Error('Invalid Telegram polling lease context');
    }
    if (!update || update.update_id === undefined || update.update_id === null) {
      return { status: 'ignored', handled: false };
    }
    const msg = update.message;
    if (!msg || !msg.chat || msg.chat.type !== 'private' || !msg.from || msg.from.id === undefined || msg.chat.id === undefined) {
      return { status: 'ignored', handled: false };
    }

    const telegramUserId = String(msg.from.id);
    const telegramChatId = String(msg.chat.id);
    const telegramUsername = typeof msg.from.username === 'string' ? msg.from.username : null;
    const telegramMessageDate = Number.isSafeInteger(msg.date) && msg.date > 0 ? msg.date : null;

    return withTx(async (conn) => {
      const pollingWorkerId = pollingContext?.workerId;
      let botRows;
      if (pollingWorkerId) {
        [botRows] = await conn.execute(
          `SELECT id, userid, bot_username, bot_version, status, poll_locked_by
           FROM telegram_bots
           WHERE id = ?
           FOR UPDATE`,
          [botId]
        );
        const lockedBot = botRows[0];
        if (
          !lockedBot ||
          Number(lockedBot.bot_version) !== Number(botVersion) ||
          lockedBot.status !== 'active' ||
          lockedBot.poll_locked_by !== pollingWorkerId
        ) {
          throw new Error('Telegram polling lease is no longer valid');
        }
        const [leaseRows] = await conn.execute(
          `SELECT id
           FROM telegram_bots
           WHERE id = ?
             AND bot_version = ?
             AND status = 'active'
             AND poll_locked_by = ?
             AND poll_lease_expires_at > NOW()`,
          [botId, botVersion, pollingWorkerId]
        );
        if (leaseRows.length === 0) {
          throw new Error('Telegram polling lease is no longer valid');
        }
      } else {
        [botRows] = await conn.execute(
          `SELECT id, userid, bot_username, bot_version, status
           FROM telegram_bots
           WHERE id = ?
           FOR UPDATE`,
          [botId]
        );
      }
      const bot = botRows[0];
      const finish = async (result) => {
        if (pollingWorkerId) {
          if (pollingContext.shouldContinue && !pollingContext.shouldContinue()) {
            throw new Error('Telegram polling lease is no longer valid');
          }
          const [fenceResult] = await conn.execute(
            `UPDATE telegram_bots
             SET poll_lease_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
             WHERE id = ?
               AND bot_version = ?
               AND status = 'active'
               AND poll_locked_by = ?
               AND poll_lease_expires_at > NOW()`,
            [pollingLeaseSeconds, botId, botVersion, pollingWorkerId]
          );
          if (fenceResult.affectedRows !== 1) {
            throw new Error('Telegram polling lease is no longer valid');
          }
        }
        return result;
      };
      if (!bot || bot.status !== 'active') {
      logStartOutcome('info', 'start_rejected', { botId, updateId: update.update_id, reason: 'bot_inactive' });
      return finish({ status: 'bot_inactive', handled: false });
      }
      if (botVersion !== undefined && Number(bot.bot_version) !== Number(botVersion)) {
      logStartOutcome('info', 'start_rejected', { botId, updateId: update.update_id, reason: 'bot_version_mismatch' });
      return finish({ status: 'bot_version_mismatch', handled: false });
      }

      const rawToken = parseStartCommand(msg.text, bot.bot_username);
      if (!rawToken) {
      logStartOutcome('info', 'start_rejected', { botId, updateId: update.update_id, reason: 'missing_or_malformed_payload' });
      return finish({ status: 'ignored', handled: false });
      }

      // Deduplicate update_id per bot inside the transaction
      const [dupRes] = await conn.execute(
        `INSERT IGNORE INTO telegram_updates (telegram_bot_id, update_id) VALUES (?, ?)`,
        [bot.id, String(update.update_id)]
      );
      if (dupRes.affectedRows === 0) {
        logStartOutcome('info', 'start_rejected', { botId, updateId: update.update_id, reason: 'duplicate_update' });
        return finish({ status: 'duplicate', handled: false });
      }

      const tokenHash = hashLinkToken(rawToken);
      const [tokenRows] = await conn.execute(
        `SELECT id, userid, telegram_bot_id
         FROM telegram_link_tokens
         WHERE token_hash = ?
           AND telegram_bot_id = ?
           AND used_at IS NULL
           AND (
             expires_at > NOW()
             OR (
               ? IS NOT NULL
               AND created_at <= FROM_UNIXTIME(?)
               AND expires_at > FROM_UNIXTIME(?)
               AND FROM_UNIXTIME(?) <= DATE_ADD(NOW(), INTERVAL 60 SECOND)
             )
           )
         FOR UPDATE`,
        [tokenHash, bot.id, telegramMessageDate, telegramMessageDate, telegramMessageDate, telegramMessageDate]
      );
      const tokenRow = tokenRows[0];
      if (!tokenRow || tokenRow.userid !== bot.userid) {
        let reason = tokenRow ? 'bot_ownership_mismatch' : 'token_not_found_or_hash_mismatch';
        if (!tokenRow) {
          const [matchingRows] = await conn.execute(
            `SELECT id, userid, telegram_bot_id, used_at, expires_at
             FROM telegram_link_tokens
             WHERE token_hash = ?
             LIMIT 1
             FOR UPDATE`,
            [tokenHash]
          );
          const matchingToken = matchingRows[0];
          if (matchingToken) {
            if (matchingToken.telegram_bot_id !== bot.id || matchingToken.userid !== bot.userid) {
              reason = 'bot_ownership_mismatch';
            } else if (matchingToken.used_at) {
              reason = 'token_already_consumed_or_invalidated';
            } else if (new Date(matchingToken.expires_at).getTime() <= Date.now()) {
              reason = 'token_expired';
            }
          }
        }
        logStartOutcome('info', 'start_rejected', {
          botId,
          employeeId: bot.userid,
          updateId: update.update_id,
          reason,
        });
        return finish({ status: 'invalid_or_expired', handled: false });
      }

      // Prevent another employee from using the same Telegram account/chat
      const [otherLinks] = await conn.execute(
        `SELECT userid
         FROM telegram_links
         WHERE (telegram_user_id = ? OR telegram_chat_id = ?)
           AND userid <> ?
         FOR UPDATE`,
        [telegramUserId, telegramChatId, tokenRow.userid]
      );
      if (otherLinks.length > 0) {
        logStartOutcome('info', 'start_rejected', { botId, employeeId: tokenRow.userid, updateId: update.update_id, reason: 'telegram_identity_owned_by_another_employee' });
        return finish({ status: 'telegram_identity_conflict', handled: false });
      }

      // Prevent silent replacement if current employee is already linked to a different Telegram account
      const [selfLinks] = await conn.execute(
        `SELECT id, status, telegram_user_id, telegram_chat_id
         FROM telegram_links
         WHERE userid = ?
         FOR UPDATE`,
        [tokenRow.userid]
      );
      const selfLink = selfLinks[0] || null;
      if (
        selfLink &&
        selfLink.status === 'connected' &&
        (selfLink.telegram_user_id !== telegramUserId || selfLink.telegram_chat_id !== telegramChatId)
      ) {
        logStartOutcome('info', 'start_rejected', { botId, employeeId: tokenRow.userid, updateId: update.update_id, reason: 'employee_already_linked_to_another_telegram_account' });
        return finish({ status: 'employee_already_linked', handled: false });
      }

      // Consume token atomically
      await conn.execute(
        `UPDATE telegram_link_tokens SET used_at = NOW() WHERE id = ?`,
        [tokenRow.id]
      );

      if (!selfLink) {
        await conn.execute(
          `INSERT INTO telegram_links
             (userid, telegram_bot_id, telegram_user_id, telegram_chat_id, telegram_username, status, linked_at)
           VALUES (?, ?, ?, ?, ?, 'connected', NOW())`,
          [tokenRow.userid, bot.id, telegramUserId, telegramChatId, telegramUsername]
        );
      } else {
        await conn.execute(
          `UPDATE telegram_links
           SET telegram_bot_id = ?,
               telegram_user_id = ?,
               telegram_chat_id = ?,
               telegram_username = ?,
               status = 'connected',
               linked_at = NOW(),
               disconnected_at = NULL,
               updated_at = NOW()
           WHERE userid = ?`,
          [bot.id, telegramUserId, telegramChatId, telegramUsername, tokenRow.userid]
        );
      }

      return finish({
        status: 'linked',
        handled: true,
        userid: tokenRow.userid,
      });
    }).catch((error) => {
      logStartOutcome('error', 'start_transaction_failed', {
        botId,
        updateId: update?.update_id,
        reason: error?.message === 'Telegram polling lease is no longer valid' ? 'lease_fencing_failure' : 'transaction_or_database_failure',
      });
      throw error;
    });
  }

  return {
    startLinking,
    getLinkStatus,
    disconnectLink,
    processStartUpdate,
  };
}

module.exports = {
  createTelegramLinkService,
  hashLinkToken,
  parseStartCommand,
  LINK_TTL_MINUTES,
};
