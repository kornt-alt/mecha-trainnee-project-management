// backend/services/telegramDeliveryWorker.js — Durable outbox worker for Multi-Bot Telegram delivery
//
// Does NOT auto-start on import. Call start() / stop() explicitly.
// Never holds a DB transaction open during Telegram HTTP calls.
'use strict';

const crypto = require('crypto');
const os = require('os');
const defaultPool = require('../db/pool');
const defaultApiClient = require('./telegramApiClient');
const defaultCrypto = require('../utils/telegramTokenCrypto');

const BACKOFF_SECONDS = [30, 120, 300];
const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_CONCURRENCY = 3;
const DEFAULT_LEASE_SECONDS = 60;
const MAX_LEASE_SECONDS = 300;
const MAX_CLAIM_LEASE_SECONDS = MAX_LEASE_SECONDS - 60;
const DISPATCH_SAFETY_MARGIN_SECONDS = 5;

const EVENT_TEXT = {
  TASK_ASSIGNED: 'คุณได้รับมอบหมายงานใหม่', TASK_SUBMITTED_FOR_REVIEW: 'มีงานรอคุณตรวจ', TASK_APPROVED: 'งานของคุณผ่านการตรวจแล้ว',
  TASK_REVISION_REQUESTED: 'งานของคุณถูกส่งกลับให้แก้ไข', TASK_REASSIGNED: 'มีการเปลี่ยนผู้รับผิดชอบงาน',
};

function formatPlainTextMessage(delivery) {
  let payload = {};
  try {
    payload = typeof delivery.payload === 'string' ? JSON.parse(delivery.payload) : (delivery.payload || {});
  } catch {
    payload = {};
  }
  const title = payload.taskTitle ? `: ${payload.taskTitle}` : '';
  return `[MECHA] ${EVENT_TEXT[delivery.event_type] || 'แจ้งเตือน'}${title}`;
}

function createTelegramDeliveryWorker(deps = {}) {
  const query = deps.query || defaultPool.query;
  const execute = deps.execute || defaultPool.execute;
  const sendMessage = deps.sendMessage || defaultApiClient.sendMessage;
  const decryptTelegramToken = deps.decryptTelegramToken || defaultCrypto.decryptTelegramToken;
  const workerId = deps.workerId || `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const concurrency = deps.concurrency ?? DEFAULT_CONCURRENCY;
  const leaseSeconds = Math.max(1, Math.min(MAX_CLAIM_LEASE_SECONDS, Math.ceil(Number(deps.leaseSeconds ?? DEFAULT_LEASE_SECONDS) || DEFAULT_LEASE_SECONDS)));
  const sendTimeoutMs = defaultApiClient.DEFAULT_TIMEOUT_MS;
  // Keep 8s HTTP timeout + 5s scheduling/DB margin, with every lease bounded to 300s.
  const dispatchLeaseSeconds = Math.min(
    MAX_LEASE_SECONDS,
    leaseSeconds + Math.ceil(sendTimeoutMs / 1000) + DISPATCH_SAFETY_MARGIN_SECONDS
  );
  const pollIntervalMs = deps.pollIntervalMs ?? 15000;

  let timer = null;
  let running = false;
  let stopping = false;
  let inFlightPromise = null;
  let stopPromise = null;
  const activeOperations = new Set();
  const onError = typeof deps.onError === 'function' ? deps.onError : () => {};

  function reportError(error, phase) {
    try { onError(error, phase); } catch { /* Error reporting must not create an unhandled worker rejection. */ }
  }

  async function claimBatch() {
    if (stopping) return [];
    // Transition expired attempted deliveries that have already reached max_attempts
    await execute(
      `UPDATE telegram_deliveries
       SET status = 'failed',
           locked_by = NULL,
           locked_at = NULL,
           lease_expires_at = NULL,
           last_error_code = COALESCE(last_error_code, 'MAX_ATTEMPTS_EXHAUSTED'),
           last_error_message = COALESCE(last_error_message, 'Maximum delivery attempts exhausted'),
           updated_at = NOW()
       WHERE status = 'attempted'
         AND lease_expires_at < NOW()
         AND attempt_count >= max_attempts`
    );

    if (stopping) return [];
    const [candidates] = await query(
      `SELECT id
       FROM telegram_deliveries
       WHERE is_permanent = 0
         AND attempt_count < max_attempts
         AND (
           status IN ('event_created', 'retried')
           OR (status = 'attempted' AND lease_expires_at < NOW())
         )
         AND (next_retry_at IS NULL OR next_retry_at <= NOW())
       ORDER BY created_at ASC, id ASC
       LIMIT ?`,
      [batchSize]
    );

    const claimed = [];
    for (const row of candidates) {
      if (stopping) break;
      const [res] = await execute(
        `UPDATE telegram_deliveries
         SET status = 'attempted',
             locked_by = ?,
             locked_at = NOW(),
             lease_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
             attempt_count = attempt_count + 1,
             updated_at = NOW()
         WHERE id = ?
           AND is_permanent = 0
           AND attempt_count < max_attempts
           AND (
             status IN ('event_created', 'retried')
             OR (status = 'attempted' AND lease_expires_at < NOW())
           )
           AND (next_retry_at IS NULL OR next_retry_at <= NOW())`,
        [workerId, leaseSeconds, row.id]
      );
      if (res.affectedRows === 1) {
        const [rows] = await query(`SELECT * FROM telegram_deliveries WHERE id = ?`, [row.id]);
        if (rows[0]) claimed.push(rows[0]);
      }
    }
    return claimed;
  }

  async function finalizeFailure(delivery, { code, message, permanent, retryDelaySeconds }) {
    const isFinal = permanent || delivery.attempt_count >= delivery.max_attempts || retryDelaySeconds == null;
    const nextStatus = isFinal ? 'failed' : 'retried';
    const nextRetryExpr = isFinal ? 'NULL' : `DATE_ADD(NOW(), INTERVAL ${Number(retryDelaySeconds)} SECOND)`;

    const [res] = await execute(
      `UPDATE telegram_deliveries
       SET status = ?,
           is_permanent = ?,
           next_retry_at = ${nextRetryExpr},
           locked_by = NULL,
           locked_at = NULL,
           lease_expires_at = NULL,
           last_error_code = ?,
           last_error_message = ?,
           updated_at = NOW()
       WHERE id = ?
         AND locked_by = ?
         AND status = 'attempted'
         AND bot_version_snapshot = ?
         AND lease_expires_at > NOW()`,
      [nextStatus, permanent ? 1 : 0, code, message, delivery.id, workerId, delivery.bot_version_snapshot]
    );
    return res.affectedRows === 1;
  }

  async function authorizeDispatch(delivery, telegramChatId) {
    // This conditional multi-table UPDATE locks and validates the exact delivery, Bot, and Link rows.
    // It renews only a still-valid lease; statement locks are released before external HTTP begins.
    const [res] = await execute(
      `UPDATE telegram_deliveries AS d
       INNER JOIN telegram_bots AS b ON b.id = d.telegram_bot_id
       INNER JOIN telegram_links AS l ON l.userid = d.recipient_userid
       SET d.lease_expires_at = GREATEST(
             d.lease_expires_at,
             DATE_ADD(NOW(), INTERVAL ? SECOND)
           ),
           d.updated_at = NOW()
       WHERE d.id = ?
         AND d.locked_by = ?
         AND d.status = 'attempted'
         AND d.bot_version_snapshot = ?
         AND d.lease_expires_at > NOW()
         AND b.id = ?
         AND b.status = 'active'
         AND b.bot_version = d.bot_version_snapshot
         AND l.userid = ?
         AND l.status = 'connected'
         AND l.telegram_chat_id = ?`,
      [
        dispatchLeaseSeconds,
        delivery.id,
        workerId,
        delivery.bot_version_snapshot,
        delivery.telegram_bot_id,
        delivery.recipient_userid,
        telegramChatId,
      ]
    );
    return res.affectedRows === 1;
  }

  async function processOne(delivery) {
    // Re-verify bot status, version fence, and active link before decrypting/sending
    const [botRows] = await query(
      `SELECT id, bot_version, status, token_ciphertext, token_iv, token_tag
       FROM telegram_bots
       WHERE id = ?`,
      [delivery.telegram_bot_id]
    );
    const bot = botRows[0];
    if (!bot || bot.status !== 'active') {
      await finalizeFailure(delivery, {
        code: 'BOT_REVOKED',
        message: 'Bot is not active',
        permanent: true,
        retryDelaySeconds: null,
      });
      return;
    }
    if (Number(bot.bot_version) !== Number(delivery.bot_version_snapshot)) {
      await finalizeFailure(delivery, {
        code: 'BOT_VERSION_MISMATCH',
        message: 'Bot version changed',
        permanent: true,
        retryDelaySeconds: null,
      });
      return;
    }

    const [linkRows] = await query(
      `SELECT status, telegram_chat_id
       FROM telegram_links
       WHERE userid = ?`,
      [delivery.recipient_userid]
    );
    const link = linkRows[0];
    if (!link || link.status !== 'connected' || !link.telegram_chat_id) {
      await finalizeFailure(delivery, {
        code: 'TELEGRAM_NOT_LINKED',
        message: 'Telegram account disconnected',
        permanent: true,
        retryDelaySeconds: null,
      });
      return;
    }

    const token = decryptTelegramToken({
      ciphertext: bot.token_ciphertext,
      iv: bot.token_iv,
      tag: bot.token_tag,
    });

    const text = formatPlainTextMessage(delivery);
    const telegramChatId = String(link.telegram_chat_id);
    if (!await authorizeDispatch(delivery, telegramChatId)) return;

    // Revocation or lease loss after authorization cannot cancel an already-started Telegram request.
    const result = await sendMessage(token, {
      chatId: telegramChatId,
      text,
    });

    if (result.ok) {
      const [res] = await execute(
        `UPDATE telegram_deliveries
         SET status = 'succeeded',
             telegram_message_id = ?,
             delivered_at = NOW(),
             locked_by = NULL,
             locked_at = NULL,
             lease_expires_at = NULL,
             last_error_code = NULL,
             last_error_message = NULL,
             updated_at = NOW()
         WHERE id = ?
           AND locked_by = ?
           AND status = 'attempted'
           AND bot_version_snapshot = ?
           AND lease_expires_at > NOW()`,
        [result.messageId, delivery.id, workerId, delivery.bot_version_snapshot]
      );
      return res.affectedRows === 1;
    }

    if (result.ambiguous) {
      await finalizeFailure(delivery, {
        code: result.code,
        message: 'Ambiguous network timeout; manual review required',
        permanent: false,
        retryDelaySeconds: null,
      });
      return;
    }

    if (result.permanent) {
      await finalizeFailure(delivery, {
        code: result.code,
        message: 'Permanent delivery failure',
        permanent: true,
        retryDelaySeconds: null,
      });
      return;
    }

    const backoffIdx = Math.min(Math.max(delivery.attempt_count - 1, 0), BACKOFF_SECONDS.length - 1);
    const delay = result.retryAfter ? result.retryAfter + 1 : BACKOFF_SECONDS[backoffIdx];

    await finalizeFailure(delivery, {
      code: result.code,
      message: 'Transient delivery failure',
      permanent: false,
      retryDelaySeconds: delay,
    });
  }

  function trackProcessOne(delivery) {
    if (stopping) return Promise.resolve(false);
    const operation = Promise.resolve().then(() => processOne(delivery));
    activeOperations.add(operation);
    operation.then(
      () => activeOperations.delete(operation),
      () => activeOperations.delete(operation)
    );
    return operation;
  }

  function processBatch() {
    if (stopping || inFlightPromise) return Promise.resolve(0);
    let currentRun;
    currentRun = (async () => {
      const claimed = await claimBatch();
      const failures = [];
      for (let i = 0; i < claimed.length; i += concurrency) {
        if (stopping) break;
        const slice = claimed.slice(i, i + concurrency);
        const results = await Promise.allSettled(slice.map(trackProcessOne));
        for (const result of results) {
          if (result.status === 'rejected') failures.push(result.reason);
        }
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, 'One or more Telegram deliveries failed');
      }
      return claimed.length;
    })();
    const trackedRun = currentRun.finally(() => {
      if (inFlightPromise === trackedRun) inFlightPromise = null;
    });
    inFlightPromise = trackedRun;
    return trackedRun;
  }

  function start() {
    if (stopping) return false;
    if (running) return true;
    stopPromise = null;
    running = true;
    timer = setInterval(() => {
      processBatch().catch((error) => reportError(error, 'delivery_tick'));
    }, pollIntervalMs);
    return true;
  }

  function stop() {
    if (stopPromise) return stopPromise;
    stopping = true;
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    stopPromise = (async () => {
      if (inFlightPromise) await inFlightPromise.catch(() => {});
      await Promise.allSettled([...activeOperations]);
      stopping = false;
    })();
    return stopPromise;
  }

  return {
    workerId,
    claimBatch,
    processOne: trackProcessOne,
    processBatch,
    start,
    stop,
  };
}

module.exports = {
  createTelegramDeliveryWorker,
  formatPlainTextMessage,
  BACKOFF_SECONDS,
  MAX_LEASE_SECONDS,
};
