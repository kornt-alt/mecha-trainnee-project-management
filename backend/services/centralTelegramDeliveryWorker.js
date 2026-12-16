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
    TASK_ASSIGNED: 'มอบหมายงาน', TASK_REASSIGNED: 'มอบหมายงานใหม่',
    TASK_SUBMITTED_FOR_REVIEW: 'ส่งงานให้ตรวจ', TASK_APPROVED: 'อนุมัติงาน',
    TASK_REVISION_REQUESTED: 'ขอให้แก้ไขงาน',
  };
  const lines = [`<b>MECHA · ${escapeHtml(labels[delivery.event_type] || delivery.event_type)}</b>`];
  const candidates = [
    ['งาน', payload.taskTitle], ['โครงการ', payload.projectName], ['โดย', payload.actorName],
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

  async function claim() {
    await execute(`UPDATE central_telegram_deliveries SET status = 'failed', lease_owner = NULL,
      lease_expires_at = NULL, last_error_category = COALESCE(last_error_category, 'MAX_ATTEMPTS'),
      last_error_message = COALESCE(last_error_message, 'Maximum attempts exhausted'), updated_at = NOW()
      WHERE status = 'processing' AND lease_expires_at < NOW() AND attempt_count >= max_attempts`);
    const [ids] = await query(`SELECT id FROM central_telegram_deliveries WHERE
      (status IN ('pending','retry_scheduled') OR (status = 'processing' AND lease_expires_at < NOW()))
      AND attempt_count < max_attempts AND (next_retry_at IS NULL OR next_retry_at <= NOW())
      ORDER BY id LIMIT ?`, [batchSize]);
    const deliveries = [];
    for (const { id } of ids) {
      if (stopping) break;
      const [updated] = await execute(`UPDATE central_telegram_deliveries SET status = 'processing',
        lease_owner = ?, lease_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND),
        attempt_count = attempt_count + 1, updated_at = NOW() WHERE id = ? AND
        (status IN ('pending','retry_scheduled') OR (status = 'processing' AND lease_expires_at < NOW()))
        AND attempt_count < max_attempts AND (next_retry_at IS NULL OR next_retry_at <= NOW())`, [workerId, leaseSeconds, id]);
      if (updated.affectedRows === 1) {
        const [rows] = await query('SELECT * FROM central_telegram_deliveries WHERE id = ?', [id]);
        if (rows[0]) deliveries.push(rows[0]);
      }
    }
    return deliveries;
  }

  async function finish(delivery, state) {
    const [result] = await execute(`UPDATE central_telegram_deliveries SET status = ?,
      next_retry_at = ${state.retrySeconds ? 'DATE_ADD(NOW(), INTERVAL ? SECOND)' : 'NULL'},
      lease_owner = NULL, lease_expires_at = NULL, last_error_category = ?, last_error_message = ?,
      telegram_message_id = ?, delivered_at = ${state.sent ? 'NOW()' : 'NULL'}, updated_at = NOW()
      WHERE id = ? AND status = 'processing' AND lease_owner = ? AND lease_expires_at > NOW()`,
    [state.status, ...(state.retrySeconds ? [state.retrySeconds] : []), state.category || null,
      state.message || null, state.messageId || null, delivery.id, workerId]);
    return result.affectedRows === 1;
  }

  async function process(delivery) {
    const [rows] = await query(`SELECT bot_id, bot_version, connection_status, token_ciphertext, token_iv, token_tag
      FROM central_telegram_bot_config WHERE singleton_id = 1`);
    const bot = rows[0];
    if (!bot || bot.connection_status !== 'connected' || Number(bot.bot_version) !== Number(delivery.bot_version_snapshot)) {
      return finish(delivery, { status: 'failed', category: 'BOT_CONFIGURATION_CHANGED', message: 'Central Bot configuration changed; job was not sent' });
    }
    const token = decryptToken({ ciphertext: bot.token_ciphertext, iv: bot.token_iv, tag: bot.token_tag });
    const result = await sendMessage(token, {
      chatId: String(delivery.chat_id_snapshot),
      messageThreadId: String(delivery.message_thread_id_snapshot),
      parseMode: 'HTML',
      text: formatCentralMessage(delivery),
    });
    if (result.ok) return finish(delivery, { status: 'sent', sent: true, messageId: result.messageId });
    if (result.ambiguous) return finish(delivery, { status: 'failed', category: result.code || 'AMBIGUOUS_SEND', message: 'Delivery outcome is ambiguous; manual review required' });
    if (result.permanent || Number(delivery.attempt_count) >= Number(delivery.max_attempts || MAX_ATTEMPTS)) {
      return finish(delivery, { status: 'failed', category: result.code || 'PERMANENT_ERROR', message: 'Telegram permanently rejected delivery' });
    }
    const backoff = result.retryAfter ? Math.max(1, Math.min(3600, Number(result.retryAfter))) : BACKOFF_SECONDS[Math.min(Number(delivery.attempt_count) - 1, BACKOFF_SECONDS.length - 1)];
    return finish(delivery, { status: 'retry_scheduled', retrySeconds: backoff, category: result.code || 'TRANSIENT_ERROR', message: 'Temporary Telegram delivery failure' });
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
