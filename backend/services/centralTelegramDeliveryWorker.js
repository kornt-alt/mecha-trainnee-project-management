// Sends Central Bot topic outbox jobs with bounded retries and lease-fenced persistence.
'use strict';

const crypto = require('crypto');
const os = require('os');
const pool = require('../db/pool');
const telegramApi = require('./telegramApiClient');
const cryptoService = require('../utils/telegramTokenCrypto');
const BACKOFF_SECONDS = [30, 120, 300, 900];
const MAX_ATTEMPTS = 5;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function formatCentralMessage(delivery) {
  let payload = {};
  try { payload = typeof delivery.payload === 'string' ? JSON.parse(delivery.payload) : delivery.payload || {}; } catch { payload = {}; }
  const labels = {
    PROJECT_CREATED: 'สร้างโปรเจกต์',
    TASK_ASSIGNED: 'สร้างและมอบหมายงาน', TASK_REASSIGNED: 'มอบหมายงานใหม่',
    TASK_SUBMITTED_FOR_REVIEW: 'ส่งงานให้ตรวจ', TASK_APPROVED: 'อนุมัติงาน',
    TASK_REVISION_REQUESTED: 'ขอให้แก้ไขงาน',
  };
  const actor = payload.actor && typeof payload.actor === 'object' && !Array.isArray(payload.actor)
    ? payload.actor
    : null;
  const actorName = typeof actor?.displayName === 'string' && actor.displayName.trim()
    ? actor.displayName.trim()
    : 'ไม่ระบุผู้ดำเนินการ';
  const actorIdentifier = typeof actor?.userId === 'string' && actor.userId.trim() ? actor.userId.trim() : null;
  const actorSuffix = [actor?.role, actorIdentifier].filter(Boolean).join(' · ');
  const actorLine = `ผู้ดำเนินการ: ${escapeHtml(actorName.slice(0, 250))}${actorSuffix ? ` (${escapeHtml(actorSuffix.slice(0, 100))})` : ''}`;
  const lines = [`<b>MECHA · ${escapeHtml(labels[delivery.event_type] || delivery.event_type)}</b>`, actorLine];
  const candidates = [
    ['โครงการ', payload.projectName], ['งาน', payload.taskTitle],
    ['ผู้รับผิดชอบ', payload.assigneeName], ['วันที่ครบกำหนด', payload.dueDate],
    ['สถานะ', payload.status], ['รายละเอียด', payload.reason],
  ];
  for (const [label, value] of candidates) {
    if (typeof value !== 'string' || !value) continue;
    const escaped = escapeHtml(value.slice(0, 400));
    const nextLine = `${label}: ${escaped}`;
    if ([...lines, nextLine].join('\n').length > 3800) break;
    lines.push(nextLine);
  }
  if (typeof payload.appUrl === 'string' && /^https:\/\//.test(payload.appUrl)) {
    const link = `<a href=\"${escapeHtml(payload.appUrl.slice(0, 500))}\">เปิด MECHA</a>`;
    if ([...lines, link].join('\n').length <= 4000) lines.push(link);
  }
  return lines.join('\n');
}

function createCentralTelegramDeliveryWorker(deps = {}) {
  const query = deps.query || pool.query;
  const execute = deps.execute || pool.execute;
  const withTx = deps.withTx || pool.withTx;
  const sendMessage = deps.sendMessage || telegramApi.sendMessage;
  const decryptToken = deps.decryptCentralTelegramToken || cryptoService.decryptCentralTelegramToken;
  const workerId = deps.workerId || `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;
  const concurrency = Math.max(1, Math.min(10, Number(deps.concurrency) || 2));
  const batchSize = Math.max(concurrency, Math.min(50, Number(deps.batchSize) || 10));
  const pollIntervalMs = Math.max(1000, Math.min(300000, Number(deps.pollIntervalMs) || 15000));
  const leaseSeconds = 90;
  let timer = null;
  let stopping = false;
  let runPromise = null;
  let stopPromise = null;
  const onError = deps.onError || (() => {});

  async function resolveExpiredInFlightClaims() {
    const [expired] = await query(`SELECT d.id FROM central_telegram_deliveries d
      JOIN central_telegram_delivery_attempts a ON a.delivery_id = d.id AND a.claim_token = d.lease_owner
      WHERE d.status = 'processing' AND d.lease_expires_at < NOW()
        AND a.request_started_at IS NOT NULL AND a.completed_at IS NULL
      ORDER BY d.id LIMIT ?`, [batchSize]);
    for (const { id } of expired) {
      await withTx(async (conn) => {
        const [rows] = await conn.execute(`SELECT id, lease_owner FROM central_telegram_deliveries
          WHERE id = ? AND status = 'processing' AND lease_expires_at < NOW() FOR UPDATE`, [id]);
        const claimToken = rows[0]?.lease_owner;
        if (!claimToken) return;
        const [attempt] = await conn.execute(`UPDATE central_telegram_delivery_attempts
          SET outcome = 'ambiguous', completed_at = NOW(), telegram_error_code = 'LEASE_EXPIRED_IN_FLIGHT',
            retry_decision = 'no_retry'
          WHERE delivery_id = ? AND claim_token = ? AND request_started_at IS NOT NULL
            AND completed_at IS NULL AND lease_expires_at < NOW()`, [id, claimToken]);
        if (attempt.affectedRows !== 1) return;
        const [delivery] = await conn.execute(`UPDATE central_telegram_deliveries SET status = 'ambiguous',
          lease_owner = NULL, lease_expires_at = NULL, last_error_category = 'LEASE_EXPIRED_IN_FLIGHT',
          last_error_message = 'Delivery outcome is ambiguous; manual review required', updated_at = NOW()
          WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at < NOW()`, [id, claimToken]);
        if (delivery.affectedRows !== 1) throw Object.assign(new Error('Stale delivery claim'), { code: 'STALE_CLAIM' });
      }).catch((error) => {
        if (error?.code !== 'STALE_CLAIM') throw error;
      });
    }
  }

  async function expireExhaustedClaims() {
    const [expired] = await query(`SELECT d.id FROM central_telegram_deliveries d
      JOIN central_telegram_delivery_attempts a ON a.delivery_id = d.id AND a.claim_token = d.lease_owner
      WHERE d.status = 'processing' AND d.lease_expires_at < NOW() AND d.attempt_count >= d.max_attempts
        AND a.completed_at IS NULL AND a.request_started_at IS NULL
      ORDER BY d.id LIMIT ?`, [batchSize]);
    for (const { id } of expired) {
      await withTx(async (conn) => {
        const [rows] = await conn.execute(`SELECT d.id, d.status, d.lease_owner FROM central_telegram_deliveries d
          WHERE d.id = ? AND d.status = 'processing' AND d.lease_expires_at < NOW()
            AND d.attempt_count >= d.max_attempts FOR UPDATE`, [id]);
        const claimToken = rows[0]?.lease_owner;
        if (!claimToken) return;
        const [attempt] = await conn.execute(`UPDATE central_telegram_delivery_attempts SET outcome = 'lease_expired',
          completed_at = NOW(), retry_decision = 'no_retry'
          WHERE delivery_id = ? AND claim_token = ? AND completed_at IS NULL
            AND request_started_at IS NULL AND lease_expires_at < NOW()`, [id, claimToken]);
        if (attempt.affectedRows !== 1) return;
        const [updated] = await conn.execute(`UPDATE central_telegram_deliveries SET status = 'failed', lease_owner = NULL,
          lease_expires_at = NULL, last_error_category = COALESCE(last_error_category, 'MAX_ATTEMPTS'),
          last_error_message = COALESCE(last_error_message, 'Maximum attempts exhausted'), updated_at = NOW()
          WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at < NOW() AND attempt_count >= max_attempts`, [id, claimToken]);
        if (updated.affectedRows !== 1) throw Object.assign(new Error('Stale delivery claim'), { code: 'STALE_CLAIM' });
      }).catch((error) => {
        if (error?.code !== 'STALE_CLAIM') throw error;
      });
    }
  }

  async function claim() {
    await resolveExpiredInFlightClaims();
    await expireExhaustedClaims();
    const [ids] = await query(`SELECT d.id FROM central_telegram_deliveries d WHERE
      (d.status IN ('pending','retry_scheduled') OR (d.status = 'retry_authorized' AND EXISTS
        (SELECT 1 FROM central_telegram_reconciliations r WHERE r.delivery_id = d.id
          AND r.decision_type = 'manual_retry_authorized' AND r.resulting_state = 'retry_authorized'))
        OR (d.status = 'processing' AND d.lease_expires_at < NOW() AND EXISTS (SELECT 1 FROM central_telegram_delivery_attempts a WHERE a.delivery_id = d.id
          AND a.claim_token = d.lease_owner AND a.completed_at IS NULL AND a.request_started_at IS NULL)))
      AND d.attempt_count < d.max_attempts AND (d.next_retry_at IS NULL OR d.next_retry_at <= NOW())
      ORDER BY d.id LIMIT ?`, [batchSize]);
    const deliveries = [];
    for (const { id } of ids) {
      if (stopping) break;
      const delivery = await withTx(async (conn) => {
        const [rows] = await conn.execute(`SELECT d.id, d.status, d.lease_owner FROM central_telegram_deliveries d
          WHERE d.id = ? AND (d.status IN ('pending','retry_scheduled') OR
            (d.status = 'retry_authorized' AND EXISTS (SELECT 1 FROM central_telegram_reconciliations r
              WHERE r.delivery_id = d.id AND r.decision_type = 'manual_retry_authorized' AND r.resulting_state = 'retry_authorized')) OR
            (d.status = 'processing' AND d.lease_expires_at < NOW() AND EXISTS
              (SELECT 1 FROM central_telegram_delivery_attempts a WHERE a.delivery_id = d.id
                AND a.claim_token = d.lease_owner AND a.completed_at IS NULL AND a.request_started_at IS NULL)))
            AND d.attempt_count < d.max_attempts AND (d.next_retry_at IS NULL OR d.next_retry_at <= NOW())
          FOR UPDATE`, [id]);
        if (!rows[0]) return null;
        const previousClaimToken = rows[0].lease_owner;
        const claimToken = crypto.randomUUID();
        const [updated] = await conn.execute(`UPDATE central_telegram_deliveries SET status = 'processing',
          lease_owner = ?, lease_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
          attempt_count = attempt_count + 1, updated_at = NOW() WHERE id = ? AND
          (status IN ('pending','retry_scheduled') OR (status = 'retry_authorized' AND EXISTS
            (SELECT 1 FROM central_telegram_reconciliations r WHERE r.delivery_id = central_telegram_deliveries.id
              AND r.decision_type = 'manual_retry_authorized' AND r.resulting_state = 'retry_authorized'))
            OR (status = 'processing' AND lease_expires_at < NOW() AND EXISTS
            (SELECT 1 FROM central_telegram_delivery_attempts a WHERE a.delivery_id = central_telegram_deliveries.id
              AND a.claim_token = central_telegram_deliveries.lease_owner AND a.completed_at IS NULL AND a.request_started_at IS NULL)))
          AND attempt_count < max_attempts AND (next_retry_at IS NULL OR next_retry_at <= NOW())`,
        [claimToken, leaseSeconds, id]);
        if (updated.affectedRows !== 1) return null;
        const [claimedRows] = await conn.execute('SELECT * FROM central_telegram_deliveries WHERE id = ?', [id]);
        const row = claimedRows[0];
        if (!row) throw new Error('Claimed delivery disappeared');
        if (previousClaimToken) {
          await conn.execute(`UPDATE central_telegram_delivery_attempts SET outcome = 'lease_expired',
            completed_at = NOW(), retry_decision = 'no_retry'
            WHERE delivery_id = ? AND claim_token = ? AND completed_at IS NULL
              AND request_started_at IS NULL AND lease_expires_at < NOW()`, [id, previousClaimToken]);
        }
        const [inserted] = await conn.execute(`INSERT INTO central_telegram_delivery_attempts
          (delivery_id, attempt_number, claim_token, worker_id, lease_expires_at, outcome)
          VALUES (?, ?, ?, ?, ?, 'not_started')`,
        [id, Number(row.attempt_count), claimToken, workerId, row.lease_expires_at]);
        return { ...row, attempt_id: inserted.insertId, claim_token: claimToken };
      });
      if (delivery) deliveries.push(delivery);
    }
    return deliveries;
  }

  async function markRequestStarted(delivery) {
    return withTx(async (conn) => {
      const [rows] = await conn.execute(`SELECT id FROM central_telegram_deliveries
        WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at > NOW() FOR UPDATE`,
      [delivery.id, delivery.claim_token]);
      if (!rows[0]) return false;
      const [result] = await conn.execute(`UPDATE central_telegram_delivery_attempts
        SET outcome = 'in_flight', request_started_at = NOW()
        WHERE id = ? AND delivery_id = ? AND claim_token = ? AND outcome = 'not_started'
          AND request_started_at IS NULL AND lease_expires_at > NOW()`,
      [delivery.attempt_id, delivery.id, delivery.claim_token]);
      return result.affectedRows === 1;
    });
  }

  async function finish(delivery, state) {
    const outcome = state.outcome || (state.sent ? 'sent' : state.retrySeconds ? 'retry_scheduled' : 'failed');
    const errorCode = typeof state.category === 'string' && /^[A-Z0-9_]{1,64}$/.test(state.category) ? state.category : null;
    try {
      return await withTx(async (conn) => {
        const [ownedRows] = await conn.execute(`SELECT id FROM central_telegram_deliveries
          WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at > NOW() FOR UPDATE`,
        [delivery.id, delivery.claim_token]);
        if (!ownedRows[0]) return false;
        const [attemptResult] = await conn.execute(`UPDATE central_telegram_delivery_attempts
          SET outcome = ?, completed_at = NOW(), telegram_error_code = ?, http_status = ?,
            telegram_message_id = ?, retry_decision = ?, retry_after_seconds = ?
          WHERE id = ? AND delivery_id = ? AND claim_token = ? AND completed_at IS NULL
            AND lease_expires_at > NOW()`,
        [outcome, errorCode, Number.isInteger(state.httpStatus) ? state.httpStatus : null, state.messageId || null,
          state.retrySeconds ? 'retry' : 'no_retry', state.retrySeconds || null, delivery.attempt_id, delivery.id, delivery.claim_token]);
        if (attemptResult.affectedRows !== 1) return false;
        const [result] = await conn.execute(`UPDATE central_telegram_deliveries SET status = ?,
          next_retry_at = ${state.retrySeconds ? 'DATE_ADD(NOW(), INTERVAL ? SECOND)' : 'NULL'},
          lease_owner = NULL, lease_expires_at = NULL, last_error_category = ?, last_error_message = ?,
          telegram_message_id = ?, delivered_at = ${state.sent ? 'NOW()' : 'NULL'}, updated_at = NOW()
          WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at > NOW()`,
        [state.status, ...(state.retrySeconds ? [state.retrySeconds] : []), errorCode,
          state.message || null, state.messageId || null, delivery.id, delivery.claim_token]);
        if (result.affectedRows !== 1) throw Object.assign(new Error('Stale delivery claim'), { code: 'STALE_CLAIM' });
        return true;
      });
    } catch (error) {
      if (error?.code === 'STALE_CLAIM') return false;
      throw error;
    }
  }

  async function process(delivery) {
    const [rows] = await query(`SELECT bot_id, bot_version, connection_status, token_ciphertext, token_iv, token_tag
      FROM central_telegram_bot_config WHERE singleton_id = 1`);
    const bot = rows[0];
    if (!bot || bot.connection_status !== 'connected' || Number(bot.bot_version) !== Number(delivery.bot_version_snapshot)) {
      return finish(delivery, { status: 'failed', outcome: 'failed', category: 'BOT_CONFIGURATION_CHANGED', message: 'Central Bot configuration changed; job was not sent' });
    }
    const token = decryptToken({ ciphertext: bot.token_ciphertext, iv: bot.token_iv, tag: bot.token_tag });
    if (!await markRequestStarted(delivery)) return false;
    const result = await sendMessage(token, {
      chatId: String(delivery.chat_id_snapshot),
      messageThreadId: String(delivery.message_thread_id_snapshot),
      parseMode: 'HTML',
      text: formatCentralMessage(delivery),
    });
    const outcome = result?.outcome || (result?.ok === true ? 'sent'
      : result?.ambiguous ? 'ambiguous' : result?.permanent ? 'permanent_failure' : 'ambiguous');
    const responseMetadata = { httpStatus: result?.httpStatus };
    if (outcome === 'sent' && result.ok === true && result.messageId) {
      return finish(delivery, { status: 'sent', outcome: 'sent', sent: true, messageId: result.messageId, ...responseMetadata });
    }
    if (outcome === 'ambiguous') {
      return finish(delivery, { status: 'ambiguous', outcome: 'ambiguous', category: result.code || 'AMBIGUOUS_SEND', message: 'Delivery outcome is ambiguous; manual review required', ...responseMetadata });
    }
    if (outcome === 'permanent_failure' || Number(delivery.attempt_count) >= Number(delivery.max_attempts || MAX_ATTEMPTS)) {
      return finish(delivery, { status: 'failed', outcome: outcome === 'permanent_failure' ? 'permanent_failure' : 'failed', category: result.code || 'PERMANENT_ERROR', message: 'Telegram permanently rejected delivery', ...responseMetadata });
    }
    if (outcome !== 'retryable_failure') {
      return finish(delivery, { status: 'ambiguous', outcome: 'ambiguous', category: 'UNKNOWN_DELIVERY_OUTCOME', message: 'Delivery outcome is ambiguous; manual review required', ...responseMetadata });
    }
    const backoff = result.retryAfter ? Math.max(1, Math.min(3600, Number(result.retryAfter))) : BACKOFF_SECONDS[Math.min(Number(delivery.attempt_count) - 1, BACKOFF_SECONDS.length - 1)];
    return finish(delivery, { status: 'retry_scheduled', outcome: 'retryable_failure', retrySeconds: backoff, category: result.code || 'TRANSIENT_ERROR', message: 'Temporary Telegram delivery failure', ...responseMetadata });
  }

  async function processBatch() {
    if (stopping || runPromise) return 0;
    const current = (async () => {
      const jobs = await claim();
      for (let index = 0; index < jobs.length && !stopping; index += concurrency) {
        const outcomes = await Promise.allSettled(jobs.slice(index, index + concurrency).map(process));
        outcomes.filter((item) => item.status === 'rejected').forEach((item) => onError(item.reason, 'central_delivery'));
      }
      return jobs.length;
    })();
    runPromise = current.finally(() => { runPromise = null; });
    return runPromise;
  }

  function start() {
    if (timer) return true;
    stopping = false;
    stopPromise = null;
    timer = setInterval(() => processBatch().catch((error) => onError(error, 'central_delivery_tick')), pollIntervalMs);
    return true;
  }

  function stop() {
    if (stopPromise) return stopPromise;
    stopping = true;
    clearInterval(timer);
    timer = null;
    stopPromise = (async () => { if (runPromise) await runPromise.catch(() => {}); return true; })();
    return stopPromise;
  }

  return { workerId, claim, process, processBatch, start, stop };
}

module.exports = { createCentralTelegramDeliveryWorker, escapeHtml, formatCentralMessage, BACKOFF_SECONDS };
