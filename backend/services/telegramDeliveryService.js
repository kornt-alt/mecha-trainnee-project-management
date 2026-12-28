// backend/services/telegramDeliveryService.js — Durable Telegram delivery enqueue & history
'use strict';

const defaultPool = require('../db/pool');
const { TELEGRAM_EVENT_TYPES, DEFAULT_TELEGRAM_PREFERENCES } = require('./telegramPreferencesService');
const { AppError } = require('../middleware/errorHandler');

function sanitizePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {};
  }
  const safe = {};
  if (payload.taskId !== undefined) safe.taskId = String(payload.taskId);
  if (payload.projectId !== undefined) safe.projectId = String(payload.projectId);
  if (typeof payload.taskTitle === 'string') safe.taskTitle = payload.taskTitle.slice(0, 200);
  return safe;
}

function createTelegramDeliveryService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const withTx = deps.withTx || defaultPool.withTx;

  async function enqueueTelegramDelivery({ eventId, recipientUserId, eventType, payload, connection = null }) {
    if (typeof eventId !== 'string' || !eventId.trim()) {
      throw new AppError('eventId ไม่ถูกต้อง', 400);
    }
    if (typeof recipientUserId !== 'string' || !recipientUserId.trim()) {
      throw new AppError('recipientUserId ไม่ถูกต้อง', 400);
    }
    if (!TELEGRAM_EVENT_TYPES.includes(eventType)) {
      throw new AppError(`ไม่รองรับประเภทการแจ้งเตือน: ${eventType}`, 400);
    }

    const safePayload = sanitizePayload(payload);

    const enqueueWithConnection = async (conn) => {
      const [botRows] = await conn.execute(
        `SELECT id, bot_id, bot_username, bot_version, status
         FROM telegram_bots
         WHERE userid = ?`,
        [recipientUserId]
      );
      const bot = botRows[0];
      if (!bot || bot.status !== 'active') {
        return { enqueued: false, reason: 'bot_not_active' };
      }

      const [linkRows] = await conn.execute(
        `SELECT status, telegram_chat_id
         FROM telegram_links
         WHERE userid = ?`,
        [recipientUserId]
      );
      const link = linkRows[0];
      if (!link || link.status !== 'connected' || !link.telegram_chat_id) {
        return { enqueued: false, reason: 'telegram_not_linked' };
      }

      const [prefRows] = await conn.execute(
        `SELECT enabled
         FROM telegram_preferences
         WHERE userid = ? AND event_type = ?`,
        [recipientUserId, eventType]
      );
      const enabled = prefRows.length > 0
        ? Boolean(Number(prefRows[0].enabled))
        : Boolean(DEFAULT_TELEGRAM_PREFERENCES[eventType]);

      if (!enabled) {
        return { enqueued: false, reason: 'preference_disabled' };
      }

      const [ins] = await conn.execute(
        `INSERT IGNORE INTO telegram_deliveries
           (event_id, event_type, recipient_userid, telegram_bot_id, bot_version_snapshot, bot_id_snapshot, bot_username_snapshot, status, payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'event_created', ?)`,
        [
          eventId.trim(),
          eventType,
          recipientUserId,
          bot.id,
          bot.bot_version,
          bot.bot_id,
          bot.bot_username,
          JSON.stringify(safePayload),
        ]
      );

      if (ins.affectedRows === 0) {
        return { enqueued: false, reason: 'duplicate_event' };
      }

      return { enqueued: true, deliveryId: ins.insertId || null };
    };
    return connection ? enqueueWithConnection(connection) : withTx(enqueueWithConnection);
  }

  async function getDeliveryHistory(userid, { page = 1, limit = 20 } = {}) {
    const p = Number.isInteger(Number(page)) && Number(page) >= 1 ? Number(page) : 1;
    const l = Number.isInteger(Number(limit)) && Number(limit) >= 1 ? Math.min(Number(limit), 50) : 20;
    const offset = (p - 1) * l;

    const [rows] = await query(
      `SELECT id, event_type, status, attempt_count, created_at, updated_at, delivered_at, last_error_code, last_error_message
       FROM telegram_deliveries
       WHERE recipient_userid = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
      [userid, l, offset]
    );

    return {
      page: p,
      limit: l,
      items: rows.map((r) => ({
        id: r.id,
        eventType: r.event_type,
        status: r.status,
        attemptCount: r.attempt_count,
        createdAt: r.created_at,
        lastAttemptedAt: r.updated_at,
        deliveredAt: r.delivered_at,
        errorCode: r.last_error_code || null,
        errorMessage: r.last_error_message || null,
      })),
    };
  }

  return {
    enqueueTelegramDelivery,
    getDeliveryHistory,
  };
}

module.exports = {
  createTelegramDeliveryService,
  sanitizePayload,
};
