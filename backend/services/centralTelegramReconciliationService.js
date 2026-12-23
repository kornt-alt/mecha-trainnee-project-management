// Admin reconciliation for quarantined Central Telegram deliveries.
'use strict';

const pool = require('../db/pool');
const { AppError } = require('../middleware/errorHandler');

const MAX_REASON_LENGTH = 1000;
const MAX_BIGINT_UNSIGNED = '18446744073709551615';
const DECISIONS = new Set(['confirmed_delivered', 'delivery_not_found', 'manual_retry_authorized']);

function parseId(value, label = 'รายการ') {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) throw new AppError(`${label}ไม่ถูกต้อง`, 400);
    value = String(value);
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new AppError(`${label}ไม่ถูกต้อง`, 400);
  const id = value.replace(/^0+(?=\d)/, '');
  if (id === '0' || id.length > MAX_BIGINT_UNSIGNED.length
    || (id.length === MAX_BIGINT_UNSIGNED.length && id > MAX_BIGINT_UNSIGNED)) {
    throw new AppError(`${label}ไม่ถูกต้อง`, 400);
  }
  return id;
}


function validateReason(reason) {
  if (typeof reason !== 'string' || !reason.trim()) throw new AppError('กรุณาระบุเหตุผลการตัดสินใจ', 400);
  const value = reason.trim();
  if (value.length > MAX_REASON_LENGTH) throw new AppError('เหตุผลการตัดสินใจยาวเกินกำหนด', 400);
  return value;
}

function safeDelivery(row) {
  return {
    id: row.id, eventId: row.event_id, eventType: row.event_type, destinationName: row.destination_name_snapshot,
    chatId: row.chat_id_snapshot, messageThreadId: row.message_thread_id_snapshot, status: row.status,
    attemptCount: row.attempt_count, lastErrorCategory: row.last_error_category,
    createdAt: row.created_at, updatedAt: row.updated_at, deliveredAt: row.delivered_at,
  };
}

function safeAttempt(row) {
  return {
    id: row.id, attemptNumber: row.attempt_number, workerId: row.worker_id, claimedAt: row.claimed_at,
    leaseExpiresAt: row.lease_expires_at, requestStartedAt: row.request_started_at, completedAt: row.completed_at,
    outcome: row.outcome, httpStatus: row.http_status, telegramErrorCode: row.telegram_error_code,
    telegramMessageId: row.telegram_message_id, retryDecision: row.retry_decision, retryAfterSeconds: row.retry_after_seconds,
  };
}

function createCentralTelegramReconciliationService(deps = {}) {
  const query = deps.query || pool.query;
  const withTx = deps.withTx || pool.withTx;

  async function listAmbiguous({ limit = 50, offset = 0 } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const [rows] = await query(`SELECT CAST(id AS CHAR) AS id, event_id, event_type, destination_name_snapshot, chat_id_snapshot,
      message_thread_id_snapshot, status, attempt_count, last_error_category, created_at, updated_at, delivered_at
      FROM central_telegram_deliveries WHERE status = 'ambiguous' ORDER BY id DESC LIMIT ? OFFSET ?`, [safeLimit, safeOffset]);
    const [[count]] = await query("SELECT COUNT(*) AS total FROM central_telegram_deliveries WHERE status = 'ambiguous'");
    return { items: rows.map(safeDelivery), total: Number(count.total), limit: safeLimit, offset: safeOffset };
  }

  async function getDetails(id) {
    const deliveryId = parseId(id, 'Delivery ID ');
    const [deliveries] = await query(`SELECT CAST(id AS CHAR) AS id, event_id, event_type, destination_name_snapshot, chat_id_snapshot,
      message_thread_id_snapshot, status, attempt_count, last_error_category, created_at, updated_at, delivered_at
      FROM central_telegram_deliveries WHERE id = ?`, [deliveryId]);
    if (!deliveries[0]) throw new AppError('ไม่พบประวัติการส่ง', 404);
    const [attempts] = await query(`SELECT CAST(id AS CHAR) AS id, attempt_number, worker_id, claimed_at, lease_expires_at,
      request_started_at, completed_at, outcome, http_status, telegram_error_code, telegram_message_id,
      retry_decision, retry_after_seconds FROM central_telegram_delivery_attempts
      WHERE delivery_id = ? ORDER BY attempt_number`, [deliveryId]);
    const [decisions] = await query(`SELECT CAST(id AS CHAR) AS id, CAST(attempt_id AS CHAR) AS attempt_id, admin_user_id, decision_type, reason,
      duplicate_risk_acknowledged, decision_at, resulting_state, correlation_id
      FROM central_telegram_reconciliations WHERE delivery_id = ? ORDER BY id`, [deliveryId]);
    return { delivery: safeDelivery(deliveries[0]), attempts: attempts.map(safeAttempt), reconciliation: decisions.map((row) => ({
      id: row.id, attemptId: row.attempt_id, adminUserId: row.admin_user_id, decisionType: row.decision_type,
      reason: row.reason, duplicateRiskAcknowledged: Boolean(row.duplicate_risk_acknowledged), decisionAt: row.decision_at,
      resultingState: row.resulting_state, correlationId: row.correlation_id,
    })) };
  }

  async function reconcile(id, input, actor, correlationId = null) {
    const deliveryId = parseId(id, 'Delivery ID ');
    if (!actor?.userid || actor.role !== 'ADMIN') throw new AppError('ต้องเป็น ADMIN', 403);
    const decisionType = input?.decisionType;
    if (!DECISIONS.has(decisionType)) throw new AppError('ประเภทการตัดสินใจไม่ถูกต้อง', 400);
    const reason = validateReason(input?.reason);
    if (decisionType === 'manual_retry_authorized' && input?.confirmDuplicateRisk !== true) {
      throw new AppError('กรุณายืนยันความเสี่ยงข้อความซ้ำก่อนอนุมัติ Retry', 400);
    }
    const attemptId = parseId(input?.attemptId, 'Attempt ID ');
    try {
      return await withTx(async (conn) => {
        const [rows] = await conn.execute(`SELECT CAST(id AS CHAR) AS id, status, attempt_count FROM central_telegram_deliveries
          WHERE id = ? FOR UPDATE`, [deliveryId]);
        const delivery = rows[0];
        if (!delivery) throw new AppError('ไม่พบประวัติการส่ง', 404);
        if (delivery.status !== 'ambiguous') throw new AppError('Delivery นี้ไม่อยู่ในสถานะรอตรวจสอบ', 409);
        const [latest] = await conn.execute(`SELECT CAST(id AS CHAR) AS id, outcome FROM central_telegram_delivery_attempts
          WHERE delivery_id = ? ORDER BY attempt_number DESC LIMIT 1 FOR UPDATE`, [deliveryId]);
        if (!latest[0] || parseId(latest[0].id, 'Attempt ID ') !== attemptId) throw new AppError('Attempt ID ไม่ตรงกับ Attempt ล่าสุด', 409);
        if (latest[0].outcome !== 'ambiguous') throw new AppError('Attempt ล่าสุดไม่อยู่ในสถานะ ambiguous', 409);
        await conn.execute(`INSERT INTO central_telegram_reconciliations
          (delivery_id, attempt_id, admin_user_id, decision_type, reason, duplicate_risk_acknowledged, correlation_id, resulting_state)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [deliveryId, attemptId, actor.userid, decisionType, reason, decisionType === 'manual_retry_authorized' ? 1 : 0,
          typeof correlationId === 'string' && correlationId.length <= 128 ? correlationId : null,
          decisionType === 'confirmed_delivered' ? 'confirmed' : decisionType === 'manual_retry_authorized' ? 'retry_authorized' : 'ambiguous']);
        const [insertedIdRows] = await conn.execute('SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id');
        const nextStatus = decisionType === 'confirmed_delivered' ? 'confirmed' : decisionType === 'manual_retry_authorized' ? 'retry_authorized' : 'ambiguous';
        const [updated] = await conn.execute(`UPDATE central_telegram_deliveries SET status = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = NOW()
          WHERE id = ? AND status = 'ambiguous'`, [nextStatus, deliveryId]);
        if (updated.affectedRows !== 1) throw new AppError('สถานะ Delivery เปลี่ยนระหว่างบันทึกผลตรวจสอบ', 409);
        return { id: parseId(insertedIdRows[0]?.id, 'Reconciliation ID '), deliveryId, attemptId, decisionType, resultingState: nextStatus };
      });
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw new AppError('การตัดสินใจนี้ถูกบันทึกไปแล้ว', 409);
      throw error;
    }
  }

  return { listAmbiguous, getDetails, reconcile };
}

module.exports = { createCentralTelegramReconciliationService, MAX_REASON_LENGTH, MAX_BIGINT_UNSIGNED, parseId, validateReason };
