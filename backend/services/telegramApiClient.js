// backend/services/telegramApiClient.js — Minimal, hardened Telegram Bot API client (getMe only in Phase B3.2)
//
// Fixed host: https://api.telegram.org (never accepts user-provided URLs).
// Never logs URLs containing Bot Tokens or token-bearing error details.
'use strict';

const { AppError } = require('../middleware/errorHandler');

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 65536;
const MAX_RETRY_AFTER_SEC = 300;
const MIN_RETRY_AFTER_SEC = 1;

function boundedRetryAfter(value, fallback = null) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(MIN_RETRY_AFTER_SEC, Math.min(MAX_RETRY_AFTER_SEC, Math.ceil(value)));
}

function validateTokenFormat(token) {
  if (typeof token !== 'string') {
    throw new AppError('กรุณาระบุ Telegram Bot Token', 400);
  }
  const trimmed = token.trim();
  if (trimmed.length < 20 || trimmed.length > 128 || /\s/.test(trimmed)) {
    throw new AppError('รูปแบบ Telegram Bot Token ไม่ถูกต้อง', 400);
  }
  return trimmed;
}

/**
 * Validate a Telegram Bot Token by calling Telegram's getMe endpoint.
 * Returns { botId, botUsername } on success.
 */
async function getMe(rawToken, options = {}) {
  const token = validateTokenFormat(rawToken);
  const fetchImpl = options.fetchImpl || global.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  if (typeof fetchImpl !== 'function') {
    throw new AppError('HTTP client ไม่พร้อมใช้งาน', 500);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  let bodyResult;
  try {
    res = await fetchImpl(`${TELEGRAM_API_BASE}/bot${token}/getMe`, {
      method: 'GET',
      signal: controller.signal,
    });
    bodyResult = await readBoundedResponseText(res, maxBytes);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new AppError('การเชื่อมต่อ Telegram API หมดเวลา', 504);
    }
    throw new AppError('ไม่สามารถเชื่อมต่อ Telegram API ได้', 502);
  } finally {
    clearTimeout(timer);
  }

  if (bodyResult.oversized) {
    throw new AppError('ข้อมูลตอบกลับจาก Telegram API มีขนาดใหญ่เกินกำหนด', 502);
  }
  if (bodyResult.bodyMissing || bodyResult.streamError) {
    throw new AppError('ข้อมูลตอบกลับจาก Telegram API ไม่ถูกต้อง', 502);
  }

  let data;
  try {
    data = JSON.parse(bodyResult.text);
  } catch {
    throw new AppError('ข้อมูลตอบกลับจาก Telegram API ไม่ถูกต้อง', 502);
  }

  if (res.status === 401 || res.status === 404 || (res.status === 400 && !data?.ok)) {
    throw new AppError('Telegram Bot Token ไม่ถูกต้องหรือถูกยกเลิกแล้ว', 400);
  }

  if (!res.ok || !data || data.ok !== true || !data.result) {
    throw new AppError('Telegram API ตอบกลับผิดพลาด', 502);
  }

  const { id, is_bot: isBot, username, first_name: firstName } = data.result;
  if (id === undefined || id === null || isBot !== true || typeof username !== 'string' || !username.trim()) {
    throw new AppError('ข้อมูล Bot จาก Telegram API ไม่สมบูรณ์', 502);
  }

  return {
    botId: String(id),
    botUsername: username.trim(),
    displayName: typeof firstName === 'string' && firstName.trim() ? firstName.trim() : null,
  };
}

/**
 * Read response body up to maxBytes (UTF-8 byte count), cancelling stream immediately on overflow.
 */
async function readBoundedResponseText(res, maxBytes) {
  if (!res || !res.body) return { ok: false, bodyMissing: true };

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const byteLen = value.byteLength;
        if (totalBytes + byteLen > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, oversized: true };
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, byteLen));
        totalBytes += byteLen;
      }
      return { ok: true, text: Buffer.concat(chunks, totalBytes).toString('utf8') };
    } catch (err) {
      await reader.cancel().catch(() => {});
      return { ok: false, streamError: err };
    }
  }

  if (typeof res.body === 'string') {
    if (Buffer.byteLength(res.body, 'utf8') > maxBytes) return { ok: false, oversized: true };
    return { ok: true, text: res.body };
  }
  if (Buffer.isBuffer(res.body)) {
    if (res.body.byteLength > maxBytes) return { ok: false, oversized: true };
    return { ok: true, text: res.body.toString('utf8') };
  }
  if (ArrayBuffer.isView(res.body)) {
    if (res.body.byteLength > maxBytes) return { ok: false, oversized: true };
    return { ok: true, text: Buffer.from(res.body.buffer, res.body.byteOffset, res.body.byteLength).toString('utf8') };
  }
  if (res.body instanceof ArrayBuffer) {
    if (res.body.byteLength > maxBytes) return { ok: false, oversized: true };
    return { ok: true, text: Buffer.from(res.body).toString('utf8') };
  }

  if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let totalBytes = 0;
    const iterator = res.body[Symbol.asyncIterator]();
    try {
      while (true) {
        const { done, value } = await iterator.next();
        if (done) break;
        if (!value) continue;
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        if (totalBytes + chunk.byteLength > maxBytes) {
          if (typeof iterator.return === 'function') await Promise.resolve(iterator.return()).catch(() => {});
          return { ok: false, oversized: true };
        }
        chunks.push(chunk);
        totalBytes += chunk.byteLength;
      }
      return { ok: true, text: Buffer.concat(chunks, totalBytes).toString('utf8') };
    } catch (err) {
      if (typeof iterator.return === 'function') await Promise.resolve(iterator.return()).catch(() => {});
      return { ok: false, streamError: err };
    }
  }

  return { ok: false, bodyMissing: true };
}

/**
 * Send a plain-text message via Telegram sendMessage.
 * Returns a definitive delivery outcome without exposing raw Telegram response data.
 */
function sendMessageFailure(outcome, code, extra = {}) {
  return {
    ok: false,
    outcome,
    code,
    permanent: outcome === 'permanent_failure',
    ambiguous: outcome === 'ambiguous',
    retryAfter: null,
    ...extra,
  };
}

async function sendMessage(rawToken, { chatId, messageThreadId, parseMode, text, fetchImpl, timeoutMs, maxBytes } = {}) {
  let token;
  try { token = validateTokenFormat(rawToken); }
  catch { return sendMessageFailure('permanent_failure', 'INVALID_BOT_TOKEN'); }
  if (typeof chatId !== 'string' || !/^-?\d{1,32}$/.test(chatId.trim())) {
    return sendMessageFailure('permanent_failure', 'INVALID_CHAT_ID');
  }
  if (typeof text !== 'string' || text.trim().length === 0 || text.length > 4096) {
    return sendMessageFailure('permanent_failure', 'INVALID_MESSAGE_TEXT');
  }

  const client = fetchImpl === undefined ? global.fetch : fetchImpl;
  if (typeof client !== 'function') {
    return { ...sendMessageFailure('retryable_failure', 'HTTP_CLIENT_UNAVAILABLE'), permanent: false, ambiguous: false };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? DEFAULT_TIMEOUT_MS);

  let res;
  let bodyResult;
  try {
    res = await client(`${TELEGRAM_API_BASE}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId.trim(),
        text,
        ...(messageThreadId === undefined ? {} : { message_thread_id: Number(messageThreadId) }),
        ...(parseMode ? { parse_mode: parseMode } : {}),
      }),
      signal: controller.signal,
    });
    bodyResult = await readBoundedResponseText(res, maxBytes ?? DEFAULT_MAX_BYTES);
  } catch (error) {
    return sendMessageFailure('ambiguous', error?.name === 'AbortError' ? 'AMBIGUOUS_TIMEOUT' : 'AMBIGUOUS_NETWORK');
  } finally {
    clearTimeout(timer);
  }

  const httpStatus = Number.isInteger(res?.status) && res.status >= 100 && res.status <= 599 ? res.status : null;
  if (bodyResult.oversized) return sendMessageFailure('ambiguous', 'RESPONSE_TOO_LARGE', { httpStatus });
  if (bodyResult.bodyMissing) return sendMessageFailure('ambiguous', 'RESPONSE_BODY_MISSING', { httpStatus });
  if (bodyResult.streamError) return sendMessageFailure('ambiguous', 'RESPONSE_STREAM_FAILURE', { httpStatus });

  let data;
  try { data = JSON.parse(bodyResult.text); }
  catch { return sendMessageFailure('ambiguous', 'MALFORMED_RESPONSE', { httpStatus }); }

  if (httpStatus === 429) {
    if (data?.ok !== false || Number(data.error_code) !== 429
      || typeof data?.parameters?.retry_after !== 'number' || !Number.isFinite(data.parameters.retry_after)
      || data.parameters.retry_after <= 0) {
      return sendMessageFailure('ambiguous', 'MALFORMED_RATE_LIMIT_RESPONSE', { httpStatus });
    }
    return sendMessageFailure('retryable_failure', 'RATE_LIMITED', {
      retryAfter: boundedRetryAfter(data?.parameters?.retry_after, 30), httpStatus,
    });
  }
  if (httpStatus !== null && httpStatus >= 500) {
    return sendMessageFailure('ambiguous', 'AMBIGUOUS_SERVER_RESPONSE', { httpStatus });
  }

  if (data?.ok === false && httpStatus !== null && Number(data.error_code) === httpStatus) {
    const code = httpStatus === 400 ? 'INVALID_REQUEST'
      : httpStatus === 401 ? 'BOT_UNAUTHORIZED'
        : httpStatus === 403 ? 'BOT_BLOCKED_OR_FORBIDDEN'
          : httpStatus === 404 ? 'INVALID_DESTINATION' : 'TELEGRAM_REJECTED';
    return sendMessageFailure('permanent_failure', code, { httpStatus });
  }

  const messageId = data?.result?.message_id;
  const validMessageId = (Number.isSafeInteger(messageId) && messageId > 0)
    || (typeof messageId === 'string' && /^[1-9]\d*$/.test(messageId));
  if (res.ok === true && data?.ok === true && validMessageId) {
    return { ok: true, outcome: 'sent', messageId: String(messageId), httpStatus };
  }

  return sendMessageFailure('ambiguous', 'MALFORMED_RESPONSE', { httpStatus });
}

/**
 * Fetch pending updates for a Bot via Telegram getUpdates (long polling).
 * Returns { ok: true, updates } or { ok: false, code, permanent, retryAfter }.
 */
async function getUpdates(rawToken, { offset, timeout = 20, limit = 50, fetchImpl, timeoutMs = 25000, maxBytes = DEFAULT_MAX_BYTES } = {}) {
  const token = validateTokenFormat(rawToken);
  const client = fetchImpl || global.fetch;
  if (typeof client !== 'function') {
    return { ok: false, code: 'HTTP_CLIENT_UNAVAILABLE', permanent: false, retryAfter: null };
  }

  const params = new URLSearchParams();
  if (offset !== undefined && offset !== null) {
    const numOffset = Number(offset);
    if (!Number.isSafeInteger(numOffset) || numOffset < 0) {
      return { ok: false, code: 'INVALID_OFFSET', permanent: true, retryAfter: null };
    }
    params.set('offset', String(numOffset));
  }
  const safeTimeout = Math.max(0, Math.min(50, Math.trunc(Number(timeout) || 0)));
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 50)));
  params.set('timeout', String(safeTimeout));
  params.set('limit', String(safeLimit));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  let bodyResult;
  try {
    res = await client(`${TELEGRAM_API_BASE}/bot${token}/getUpdates?${params.toString()}`, {
      method: 'GET',
      signal: controller.signal,
    });
    bodyResult = await readBoundedResponseText(res, maxBytes);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, code: 'POLL_TIMEOUT', permanent: false, retryAfter: null };
    }
    return { ok: false, code: 'TRANSIENT_NETWORK', permanent: false, retryAfter: null };
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 409) {
    return { ok: false, code: 'POLLING_CONFLICT', permanent: false, retryAfter: null };
  }
  if (res.status === 401 || res.status === 404) {
    return { ok: false, code: 'BOT_UNAUTHORIZED', permanent: true, retryAfter: null };
  }
  if (res.status === 400) {
    return { ok: false, code: 'INVALID_REQUEST', permanent: true, retryAfter: null };
  }
  if (res.status >= 500) {
    return { ok: false, code: 'TRANSIENT_SERVER', permanent: false, retryAfter: null };
  }
  if (res.status === 429 && (bodyResult.oversized || bodyResult.bodyMissing || bodyResult.streamError)) {
    return { ok: false, code: 'RATE_LIMITED', permanent: false, retryAfter: null };
  }
  if (bodyResult.oversized) {
    return { ok: false, code: 'RESPONSE_TOO_LARGE', permanent: false, retryAfter: null };
  }
  if (bodyResult.bodyMissing) {
    return { ok: false, code: 'RESPONSE_BODY_MISSING', permanent: false, retryAfter: null };
  }
  if (bodyResult.streamError) {
    return { ok: false, code: 'TRANSIENT_NETWORK', permanent: false, retryAfter: null };
  }

  let data = null;
  try {
    data = JSON.parse(bodyResult.text);
  } catch {
    return { ok: false, code: 'MALFORMED_RESPONSE', permanent: false, retryAfter: null };
  }

  if (res.status === 429) {
    const retryAfter = data?.parameters?.retry_after;
    return {
      ok: false,
      code: 'RATE_LIMITED',
      permanent: false,
      retryAfter: boundedRetryAfter(retryAfter),
    };
  }
  if (!res.ok || !data || data.ok !== true || !Array.isArray(data.result)) {
    return { ok: false, code: 'TELEGRAM_API_ERROR', permanent: false, retryAfter: null };
  }

  return {
    ok: true,
    updates: data.result,
  };
}

module.exports = {
  getMe,
  getUpdates,
  sendMessage,
  validateTokenFormat,
  TELEGRAM_API_BASE,
  DEFAULT_TIMEOUT_MS,
};
