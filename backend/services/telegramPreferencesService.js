// backend/services/telegramPreferencesService.js — Per-employee Telegram notification preferences
//
// Event types and defaults match frontend/src/utils/telegramNotificationRules.js.
// Ownership is derived exclusively from req.user.userid.
'use strict';

const defaultPool = require('../db/pool');
const { AppError } = require('../middleware/errorHandler');

const TELEGRAM_EVENT_TYPES = Object.freeze([
  'TASK_ASSIGNED',
  'TASK_SUBMITTED_FOR_REVIEW',
  'TASK_APPROVED',
  'TASK_REVISION_REQUESTED',
  'TASK_REASSIGNED',
]);

const DEFAULT_TELEGRAM_PREFERENCES = Object.freeze({
  TASK_ASSIGNED: true,
  TASK_SUBMITTED_FOR_REVIEW: true,
  TASK_APPROVED: true,
  TASK_REVISION_REQUESTED: true,
  TASK_REASSIGNED: true,
});

function validatePreferencesPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('รูปแบบข้อมูลการตั้งค่าไม่ถูกต้อง', 400);
  }

  const source =
    body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)
      ? body.preferences
      : body;

  const entries = [];
  for (const [key, value] of Object.entries(source)) {
    // Ignore client-supplied userid if sent, never use it as authority
    if (key === 'userid' || key === 'employeeId') continue;

    if (!TELEGRAM_EVENT_TYPES.includes(key)) {
      throw new AppError(`ไม่รองรับประเภทการแจ้งเตือน: ${key}`, 400);
    }
    if (typeof value !== 'boolean') {
      throw new AppError(`ค่าของ ${key} ต้องเป็น boolean`, 400);
    }
    entries.push([key, value]);
  }

  if (entries.length === 0) {
    throw new AppError('กรุณาระบุการตั้งค่าอย่างน้อย 1 รายการ', 400);
  }

  return entries;
}

function createTelegramPreferencesService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const withTx = deps.withTx || defaultPool.withTx;

  async function getPreferences(userid) {
    const [rows] = await query(
      `SELECT event_type, enabled FROM telegram_preferences WHERE userid = ?`,
      [userid]
    );
    const result = { ...DEFAULT_TELEGRAM_PREFERENCES };
    for (const row of rows) {
      if (TELEGRAM_EVENT_TYPES.includes(row.event_type)) {
        result[row.event_type] = Boolean(Number(row.enabled));
      }
    }
    return result;
  }

  async function updatePreferences(userid, body) {
    const entries = validatePreferencesPayload(body);

    return withTx(async (conn) => {
      for (const [eventType, enabled] of entries) {
        await conn.execute(
          `INSERT INTO telegram_preferences (userid, event_type, enabled)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), updated_at = NOW()`,
          [userid, eventType, enabled ? 1 : 0]
        );
      }

      const [rows] = await conn.execute(
        `SELECT event_type, enabled FROM telegram_preferences WHERE userid = ?`,
        [userid]
      );
      const result = { ...DEFAULT_TELEGRAM_PREFERENCES };
      for (const row of rows) {
        if (TELEGRAM_EVENT_TYPES.includes(row.event_type)) {
          result[row.event_type] = Boolean(Number(row.enabled));
        }
      }
      return result;
    });
  }

  return {
    getPreferences,
    updatePreferences,
  };
}

module.exports = {
  createTelegramPreferencesService,
  validatePreferencesPayload,
  TELEGRAM_EVENT_TYPES,
  DEFAULT_TELEGRAM_PREFERENCES,
};
