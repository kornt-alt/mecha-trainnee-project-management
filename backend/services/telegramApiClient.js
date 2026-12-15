// backend/services/telegramApiClient.js — Minimal, hardened Telegram Bot API client (getMe only in Phase B3.2)
//
// Fixed host: https://api.telegram.org (never accepts user-provided URLs).
// Never logs URLs containing Bot Tokens or token-bearing error details.
'use strict';

const { AppError } = require('../middleware/errorHandler');

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 65536;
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

module.exports = { getMe, validateTokenFormat };
