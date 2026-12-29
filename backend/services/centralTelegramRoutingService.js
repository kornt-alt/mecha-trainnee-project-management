// Manages Central Bot topic destinations, routing, transactional outbox jobs and delivery history.
'use strict';

const defaultPool = require('../db/pool');
const { AppError } = require('../middleware/errorHandler');
const { decryptCentralTelegramToken: defaultDecryptToken } = require('../utils/telegramTokenCrypto');
const { sendMessage: defaultSendMessage } = require('./telegramApiClient');

const EVENT_TYPES = Object.freeze([
  'PROJECT_CREATED', 'TASK_ASSIGNED', 'TASK_SUBMITTED_FOR_REVIEW', 'TASK_APPROVED',
  'TASK_REVISION_REQUESTED', 'TASK_REASSIGNED',
]);
const EVENT_METADATA = Object.freeze({
  PROJECT_CREATED: { category: 'PROJECT', categoryLabel: 'โปรเจกต์', label: 'สร้างโปรเจกต์', description: 'เมื่อมีคนสร้างโปรเจกต์', producerStatus: 'implemented' },
  TASK_ASSIGNED: { category: 'TASK_ASSIGNMENT', categoryLabel: 'มอบหมายงาน', label: 'สร้างและมอบหมายงาน', description: 'เมื่อสร้างงานใหม่และมอบหมายผู้รับผิดชอบ', producerStatus: 'implemented' },
  TASK_REASSIGNED: { category: 'TASK_ASSIGNMENT', categoryLabel: 'มอบหมายงาน', label: 'มอบหมายงานใหม่', description: 'เมื่อโอนงานให้ผู้รับผิดชอบคนใหม่', producerStatus: 'implemented' },
  TASK_SUBMITTED_FOR_REVIEW: { category: 'TASK_REVIEW', categoryLabel: 'ตรวจงาน', label: 'ส่งงานให้ตรวจ', description: 'เมื่อส่งงานให้ผู้ตรวจ', producerStatus: 'implemented' },
  TASK_APPROVED: { category: 'TASK_REVIEW', categoryLabel: 'ตรวจงาน', label: 'อนุมัติงาน', description: 'เมื่องานผ่านการตรวจ', producerStatus: 'implemented' },
  TASK_REVISION_REQUESTED: { category: 'TASK_REVIEW', categoryLabel: 'ตรวจงาน', label: 'ขอแก้ไขงาน', description: 'เมื่อผู้ตรวจส่งงานกลับให้แก้ไข', producerStatus: 'implemented' },
});
const DESTINATION_SELECT = `SELECT id, display_name AS displayName, chat_id AS chatId,
  message_thread_id AS messageThreadId, description, is_enabled AS isEnabled,
  destination_version AS version, created_at AS createdAt, updated_at AS updatedAt
  FROM central_telegram_destinations`;
const MAX_TEXT = 4000;
const TEST_MESSAGE = 'MECHA Central Bot connection test';
const TEST_SEND_COOLDOWN_MS = 60000;

function validateProducerEventType(eventType) {
  if (!EVENT_TYPES.includes(eventType)) throw new AppError('ประเภทเหตุการณ์ไม่รองรับ', 400);
  if (EVENT_METADATA[eventType].producerStatus === 'no_producer') {
    throw new AppError('เหตุการณ์นี้ยังไม่มีตัวสร้างเหตุการณ์', 400);
  }
}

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
  const nowMs = deps.nowMs || Date.now;
  const decryptToken = deps.decryptCentralTelegramToken || defaultDecryptToken;
  const sendMessage = deps.sendMessage || defaultSendMessage;
  const testSendTimes = deps.testSendTimes || new Map();

  async function listDestinations() {
    const [rows] = await query(`${DESTINATION_SELECT} ORDER BY display_name, id`);
    return rows.map((row) => ({ ...row, isEnabled: Boolean(Number(row.isEnabled)) })); // TINYINT → boolean (0 ใน JSX จะพิมพ์เลข 0)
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

  async function sendTestMessage(destinationId, actorId) {
    const id = Number(destinationId);
    if (!Number.isSafeInteger(id) || id < 1) throw new AppError('ไม่พบปลายทาง', 404);
    if (typeof actorId !== 'string' || !actorId.trim()) throw new AppError('กรุณาเข้าสู่ระบบก่อน', 401);
    const [destinationResult, botResult] = await Promise.all([
      query('SELECT id, display_name, chat_id, message_thread_id, is_enabled FROM central_telegram_destinations WHERE id = ?', [id]),
      query('SELECT connection_status, token_ciphertext, token_iv, token_tag FROM central_telegram_bot_config WHERE singleton_id = 1'),
    ]);
    const destination = destinationResult[0][0];
    const bot = botResult[0][0];
    if (!destination) throw new AppError('ไม่พบปลายทาง', 404);
    if (Number(destination.is_enabled) !== 1) throw new AppError('เปิดใช้งานปลายทางก่อนส่งข้อความทดสอบ', 409);
    if (!bot || bot.connection_status !== 'connected') throw new AppError('กรุณาเชื่อมต่อ Central Bot ก่อนส่งข้อความทดสอบ', 409);
    const timestamp = nowMs();
    for (const [key, lastSentAt] of testSendTimes) if (timestamp - lastSentAt >= TEST_SEND_COOLDOWN_MS) testSendTimes.delete(key);
    const cooldownKey = `${actorId.trim()}:${id}`;
    const lastSentAt = testSendTimes.get(cooldownKey);
    if (lastSentAt !== undefined && timestamp - lastSentAt < TEST_SEND_COOLDOWN_MS) {
      const seconds = Math.ceil((TEST_SEND_COOLDOWN_MS - (timestamp - lastSentAt)) / 1000);
      throw new AppError(`โปรดรออีก ${seconds} วินาทีก่อนส่งข้อความทดสอบซ้ำ`, 429);
    }
    let token;
    try { token = decryptToken({ ciphertext: bot.token_ciphertext, iv: bot.token_iv, tag: bot.token_tag }); }
    catch { throw new AppError('อ่านการตั้งค่า Central Bot ไม่สำเร็จ กรุณาเชื่อมต่อ Bot ใหม่', 503); }
    testSendTimes.set(cooldownKey, timestamp);
    let result;
    try { result = await sendMessage(token, { chatId: String(destination.chat_id), messageThreadId: String(destination.message_thread_id), parseMode: 'HTML', text: TEST_MESSAGE }); }
    catch { throw new AppError('เรียก Telegram API ไม่สำเร็จ โปรดตรวจสอบ Bot และปลายทางก่อนลองอีกครั้ง', 502); }
    if (result?.ok !== true) {
      if (result?.code === 'BOT_UNAUTHORIZED') throw new AppError('Central Bot Token ไม่ถูกต้องหรือหมดอายุ กรุณาเชื่อมต่อใหม่', 502);
      if (result?.code === 'BOT_BLOCKED_OR_FORBIDDEN') throw new AppError('Bot ถูกนำออกจากกลุ่มหรือไม่มีสิทธิ์ส่งข้อความใน Topic นี้', 502);
      if (result?.code === 'INVALID_REQUEST') throw new AppError('Telegram ปฏิเสธ Chat ID หรือ Topic Thread ID โปรดตรวจสอบปลายทาง', 422);
      if (result?.code === 'RATE_LIMITED') throw new AppError('Telegram จำกัดการส่งชั่วคราว โปรดรอสักครู่ก่อนลองใหม่', 429);
      if (result?.ambiguous) throw new AppError('Telegram ไม่ยืนยันผลการส่ง โปรดตรวจสอบ Topic ก่อนลองใหม่เพื่อหลีกเลี่ยงข้อความซ้ำ', 502);
      throw new AppError('ส่งข้อความทดสอบผ่าน Telegram ไม่สำเร็จ โปรดตรวจสอบ Bot และสิทธิ์ของ Topic', 502);
    }
    if (typeof result.messageId !== 'string' || !result.messageId) throw new AppError('Telegram ไม่ได้ยืนยันหมายเลขข้อความที่ส่ง', 502);
    return { sent: true, messageId: result.messageId, destination: { id, name: destination.display_name } };
  }
  async function listRoutes() {
    const [rows] = await query(`SELECT s.event_type AS eventType, s.is_enabled AS routeEnabled, r.destination_id AS destinationId,
      d.display_name AS destinationName, d.message_thread_id AS messageThreadId, d.is_enabled AS destinationEnabled
      FROM central_telegram_event_route_settings s LEFT JOIN central_telegram_event_routes r ON r.event_type = s.event_type
      LEFT JOIN central_telegram_destinations d ON d.id = r.destination_id
      ORDER BY s.event_type, d.display_name`);
    const byEvent = Object.fromEntries(EVENT_TYPES.map((eventType) => [eventType, { eventType, ...EVENT_METADATA[eventType], enabled: false, destinationIds: [], destinations: [] }]));
    for (const row of rows) {
      if (!byEvent[row.eventType]) continue;
      byEvent[row.eventType].enabled = Boolean(row.routeEnabled);
      if (row.destinationId != null) {
        byEvent[row.eventType].destinationIds.push(Number(row.destinationId));
        if (row.destinationName != null) byEvent[row.eventType].destinations.push({
          id: Number(row.destinationId),
          destination_name: row.destinationName,
          message_thread_id: row.messageThreadId,
        });
      }
    }
    return Object.values(byEvent);
  }

  async function saveRoute(eventType, options = {}) {
    validateProducerEventType(eventType);
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new AppError('ข้อมูลเส้นทางไม่ถูกต้อง', 400);
    const { destinationIds = [], enabled = true } = options;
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

  async function enqueueEvent(conn, event = {}) {
    validateProducerEventType(event?.eventType);
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new AppError('ข้อมูลเหตุการณ์ไม่ถูกต้อง', 400);
    const { eventId, eventType, payload = {} } = event;
    if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 150) {
      throw new AppError('ข้อมูลเหตุการณ์ไม่ถูกต้อง', 400);
    }
    const safePayload = {};
    for (const key of ['projectName', 'taskTitle', 'actorName', 'assigneeName', 'dueDate', 'status', 'reason', 'appUrl']) {
      if (typeof payload[key] === 'string') safePayload[key] = payload[key].slice(0, 500);
    }
    if (payload.actor && typeof payload.actor === 'object' && !Array.isArray(payload.actor)) {
      const actor = payload.actor;
      safePayload.actor = {
        displayName: typeof actor.displayName === 'string' && actor.displayName.trim() ? actor.displayName.trim().slice(0, 100) : 'ไม่ระบุชื่อ',
        userId: typeof actor.userId === 'string' && actor.userId.trim() ? actor.userId.trim().slice(0, 20) : null,
        role: ['ADMIN', 'MANAGEMENT', 'USER'].includes(actor.role) ? actor.role : null,
      };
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

  return { listDestinations, saveDestination, disableDestination, sendTestMessage, listRoutes, saveRoute, enqueueEvent, listDeliveries, getDelivery, now };
}

module.exports = { createCentralTelegramRoutingService, validateDestination, EVENT_TYPES, EVENT_METADATA, MAX_TEXT, TEST_MESSAGE, TEST_SEND_COOLDOWN_MS };
