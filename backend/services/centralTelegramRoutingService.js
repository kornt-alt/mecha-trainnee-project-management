// Manages Central Bot topic destinations, routing, transactional outbox jobs and delivery history.
'use strict';

const defaultPool = require('../db/pool');
const { AppError } = require('../middleware/errorHandler');

const EVENT_TYPES = Object.freeze([
  'TASK_ASSIGNED', 'TASK_SUBMITTED_FOR_REVIEW', 'TASK_APPROVED',
  'TASK_REVISION_REQUESTED', 'TASK_REASSIGNED',
]);
const DESTINATION_SELECT = `SELECT id, display_name AS displayName, chat_id AS chatId,
  message_thread_id AS messageThreadId, description, is_enabled AS isEnabled,
  destination_version AS version, created_at AS createdAt, updated_at AS updatedAt
  FROM central_telegram_destinations`;
const MAX_TEXT = 4000;

function validateDestination(input = {}) {
  const displayName = String(input.displayName || '').trim();
  const chatId = String(input.chatId || '').trim();
  const thread = String(input.messageThreadId ?? '').trim();
  const description = String(input.description || '').trim();
  if (!displayName || displayName.length > 120) throw new AppError('กรุณาระบุชื่อปลายทางไม่เกิน 120 ตัวอักษร', 400);
  if (!/^-\d{5,20}$/.test(chatId)) throw new AppError('Chat ID ของ Supergroup ไม่ถูกต้อง', 400);
  if (!/^\d{1,18}$/.test(thread) || !Number.isSafeInteger(Number(thread)) || Number(thread) < 1) throw new AppError('Topic Thread ID ไม่ถูกต้อง', 400);
  if (description.length > 500) throw new AppError('รายละเอียดปลายทางยาวเกินกำหนด', 400);
  return { displayName, chatId, messageThreadId: thread, description: description || null };
}

function createCentralTelegramRoutingService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const withTx = deps.withTx || defaultPool.withTx;
  const now = deps.now || (() => new Date().toISOString());

  async function listDestinations() {
    const [rows] = await query(`${DESTINATION_SELECT} ORDER BY display_name, id`);
    return rows;
  }

  async function saveDestination(input, id = null) {
    const value = validateDestination(input);
    try {
      return await withTx(async (conn) => {
      if (id !== null) {
        const numericId = Number(id);
        if (!Number.isSafeInteger(numericId) || numericId < 1) throw new AppError('ไม่พบปลายทาง', 404);
        const [existing] = await conn.execute('SELECT id FROM central_telegram_destinations WHERE id = ? FOR UPDATE', [numericId]);
        if (!existing[0]) throw new AppError('ไม่พบปลายทาง', 404);
        await conn.execute(`UPDATE central_telegram_destinations SET display_name = ?, chat_id = ?,
          message_thread_id = ?, description = ?, is_enabled = ?, destination_version = destination_version + 1,
          updated_at = NOW() WHERE id = ?`, [value.displayName, value.chatId, value.messageThreadId, value.description,
          input.isEnabled === false ? 0 : 1, numericId]);
        return numericId;
      }
      const [result] = await conn.execute(`INSERT INTO central_telegram_destinations
        (display_name, chat_id, message_thread_id, description) VALUES (?, ?, ?, ?)`,
      [value.displayName, value.chatId, value.messageThreadId, value.description]);
      return result.insertId;
      });
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw new AppError('ปลายทางกลุ่มและ Topic นี้มีอยู่แล้ว', 409);
      throw error;
    }
  }

  async function disableDestination(id) {
    const numericId = Number(id);
    if (!Number.isSafeInteger(numericId) || numericId < 1) throw new AppError('ไม่พบปลายทาง', 404);
    const [result] = await query(`UPDATE central_telegram_destinations SET is_enabled = 0,
      destination_version = destination_version + 1, updated_at = NOW() WHERE id = ?`, [numericId]);
    if (!result.affectedRows) throw new AppError('ไม่พบปลายทาง', 404);
    return { id: numericId, isEnabled: false };
  }

  async function listRoutes() {
    const [rows] = await query(`SELECT s.event_type AS eventType, s.is_enabled AS routeEnabled, r.destination_id AS destinationId,
      d.display_name AS destinationName, d.is_enabled AS destinationEnabled
      FROM central_telegram_event_route_settings s LEFT JOIN central_telegram_event_routes r ON r.event_type = s.event_type
      LEFT JOIN central_telegram_destinations d ON d.id = r.destination_id
      ORDER BY s.event_type, d.display_name`);
    const byEvent = Object.fromEntries(EVENT_TYPES.map((eventType) => [eventType, { eventType, enabled: false, destinationIds: [] }]));
    for (const row of rows) {
      if (!byEvent[row.eventType]) continue;
      byEvent[row.eventType].enabled = Boolean(row.routeEnabled);
      if (row.destinationId != null) byEvent[row.eventType].destinationIds.push(Number(row.destinationId));
    }
    return Object.values(byEvent);
  }

  async function saveRoute(eventType, { destinationIds = [], enabled = true } = {}) {
    if (!EVENT_TYPES.includes(eventType)) throw new AppError('ประเภทเหตุการณ์ไม่รองรับ', 400);
    if (!Array.isArray(destinationIds) || destinationIds.some((id) => !Number.isSafeInteger(Number(id)) || Number(id) < 1)
      || new Set(destinationIds.map(Number)).size !== destinationIds.length) throw new AppError('รายการปลายทางไม่ถูกต้องหรือซ้ำกัน', 400);
    return withTx(async (conn) => {
      const ids = destinationIds.map(Number);
      if (ids.length) {
        const [destinations] = await conn.execute(`SELECT id FROM central_telegram_destinations WHERE id IN (${ids.map(() => '?').join(',')}) AND is_enabled = 1 FOR UPDATE`, ids);
        if (destinations.length !== ids.length) throw new AppError('เลือกได้เฉพาะปลายทางที่เปิดใช้งาน', 400);
      }
      await conn.execute(`INSERT INTO central_telegram_event_route_settings (event_type, is_enabled) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE is_enabled = VALUES(is_enabled)`, [eventType, enabled === false ? 0 : 1]);
      await conn.execute('DELETE FROM central_telegram_event_routes WHERE event_type = ?', [eventType]);
      for (const destinationId of ids) {
        await conn.execute(`INSERT INTO central_telegram_event_routes (event_type, destination_id, is_enabled)
          VALUES (?, ?, ?)`, [eventType, destinationId, enabled === false ? 0 : 1]);
      }
      return { eventType, enabled: enabled !== false, destinationIds: ids };
    });
  }

  async function enqueueEvent(conn, { eventId, eventType, payload = {} }) {
    if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 150 || !EVENT_TYPES.includes(eventType)) {
      throw new AppError('ข้อมูลเหตุการณ์ไม่ถูกต้อง', 400);
    }
    const safePayload = {};
    for (const key of ['projectName', 'taskTitle', 'actorName', 'status', 'reason', 'appUrl']) {
      if (typeof payload[key] === 'string') safePayload[key] = payload[key].slice(0, 500);
    }
    const [routes] = await conn.execute(`SELECT d.id, d.display_name, d.chat_id, d.message_thread_id,
        d.destination_version, b.bot_version, b.connection_status AS bot_status
      FROM central_telegram_event_route_settings s
      JOIN central_telegram_event_routes r ON r.event_type = s.event_type AND r.is_enabled = 1
      JOIN central_telegram_destinations d ON d.id = r.destination_id AND d.is_enabled = 1
      LEFT JOIN central_telegram_bot_config b ON b.singleton_id = 1
      WHERE s.event_type = ? AND s.is_enabled = 1 ORDER BY d.id`, [eventType]);
    if (!routes.length || routes.every((route) => route.bot_status !== 'connected')) {
      const reason = routes.length ? 'CENTRAL_BOT_UNAVAILABLE' : 'NO_ENABLED_ROUTE';
      await conn.execute(`INSERT INTO central_telegram_unrouted_events (event_id, event_type, reason)
        VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE reason = VALUES(reason)`, [eventId, eventType, reason]);
      return { enqueued: 0, unrouted: true, reason };
    }
    if (routes.some((route) => route.bot_status !== 'connected')) throw new AppError('Central Bot configuration is inconsistent', 503);
    for (const destination of routes) {
      await conn.execute(`INSERT INTO central_telegram_deliveries
        (event_id, event_type, destination_id, destination_name_snapshot, chat_id_snapshot,
        message_thread_id_snapshot, destination_version_snapshot, bot_version_snapshot, payload)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE event_id = VALUES(event_id)`,
      [eventId, eventType, destination.id, destination.display_name, destination.chat_id,
        destination.message_thread_id, destination.destination_version, destination.bot_version, JSON.stringify(safePayload)]);
    }
    return { enqueued: routes.length, unrouted: false };
  }

  async function listDeliveries({ limit = 50, offset = 0 } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const [rows] = await query(`SELECT id, event_id AS eventId, event_type AS eventType,
      destination_name_snapshot AS destinationName, status, attempt_count AS attemptCount,
      last_error_category AS lastErrorCategory, last_error_message AS lastErrorMessage,
      created_at AS createdAt, delivered_at AS deliveredAt FROM central_telegram_deliveries
      ORDER BY id DESC LIMIT ? OFFSET ?`, [safeLimit, safeOffset]);
    const [[count]] = await query('SELECT COUNT(*) AS total FROM central_telegram_deliveries');
    return { items: rows, total: Number(count.total), limit: safeLimit, offset: safeOffset };
  }

  async function getDelivery(id) {
    const [rows] = await query(`SELECT id, event_id AS eventId, event_type AS eventType,
      destination_name_snapshot AS destinationName, status, attempt_count AS attemptCount,
      last_error_category AS lastErrorCategory, last_error_message AS lastErrorMessage,
      created_at AS createdAt, updated_at AS updatedAt, delivered_at AS deliveredAt
      FROM central_telegram_deliveries WHERE id = ?`, [id]);
    if (!rows[0]) throw new AppError('ไม่พบประวัติการส่ง', 404);
    return rows[0];
  }

  return { listDestinations, saveDestination, disableDestination, listRoutes, saveRoute, enqueueEvent, listDeliveries, getDelivery, now };
}

module.exports = { createCentralTelegramRoutingService, validateDestination, EVENT_TYPES, MAX_TEXT };
