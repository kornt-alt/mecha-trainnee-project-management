// backend/services/telegramTestMessageService.js — Sends a test message to the authenticated employee's Telegram link.
'use strict';

const defaultPool = require('../db/pool');
const defaultApiClient = require('./telegramApiClient');
const defaultCrypto = require('../utils/telegramTokenCrypto');
const { AppError } = require('../middleware/errorHandler');

const TEST_MESSAGE = 'MECHA Telegram Test: Your Telegram Bot is connected and can successfully receive messages.';
const COOLDOWN_MS = 60_000;

function createTelegramTestMessageService(deps = {}) {
  const query = deps.query || defaultPool.query;
  const decryptTelegramToken = deps.decryptTelegramToken || defaultCrypto.decryptTelegramToken;
  const sendMessage = deps.sendMessage || defaultApiClient.sendMessage;
  const fetchImpl = deps.fetchImpl;
  const now = deps.now || Date.now;
  const cooldownMs = deps.cooldownMs ?? COOLDOWN_MS;
  const lastSentAt = new Map();

  async function sendTestMessage(userid) {
    if (typeof userid !== 'string' || !userid.trim()) throw new AppError('กรุณาเข้าสู่ระบบก่อน', 401);

    const [botRows] = await query(
      `SELECT id, token_ciphertext, token_iv, token_tag, status
       FROM telegram_bots
       WHERE userid = ?
       LIMIT 1`,
      [userid]
    );
    const bot = botRows[0];
    if (!bot || bot.status !== 'active') {
      throw new AppError('ยังไม่มี Telegram Bot ที่ใช้งานได้ กรุณาเชื่อมต่อ Bot ก่อน', 400);
    }

    const [linkRows] = await query(
      `SELECT telegram_bot_id, status, telegram_chat_id
       FROM telegram_links
       WHERE userid = ?
       LIMIT 1`,
      [userid]
    );
    const link = linkRows[0];
    if (!link || link.status !== 'connected' || !link.telegram_chat_id
      || Number(link.telegram_bot_id) !== Number(bot.id)) {
      throw new AppError('ยังไม่ได้เชื่อมต่อบัญชี Telegram กรุณาเชื่อมต่อก่อน', 400);
    }

    const currentTime = now();
    for (const [userId, sentAt] of lastSentAt) {
      if (currentTime - sentAt >= cooldownMs) lastSentAt.delete(userId);
    }
    const previousSend = lastSentAt.get(userid);
    if (previousSend !== undefined && currentTime - previousSend < cooldownMs) {
      throw new AppError('ส่งข้อความทดสอบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่', 429);
    }

    let token;
    try {
      token = decryptTelegramToken({
        ciphertext: bot.token_ciphertext,
        iv: bot.token_iv,
        tag: bot.token_tag,
      });
    } catch {
      throw new AppError('ไม่สามารถเตรียม Telegram Bot สำหรับส่งข้อความได้', 502);
    }

    lastSentAt.set(userid, currentTime);
    let result;
    try {
      result = await sendMessage(token, { chatId: link.telegram_chat_id, text: TEST_MESSAGE, fetchImpl });
    } catch {
      throw new AppError('Telegram ส่งข้อความทดสอบไม่สำเร็จ กรุณาลองใหม่', 502);
    }

    if (!result?.ok) {
      if (result?.code === 'BOT_BLOCKED_OR_FORBIDDEN') {
        throw new AppError('Bot ส่งข้อความไม่ได้ กรุณาเปิดแชตกับ Bot และกด Start', 502);
      }
      if (result?.code === 'BOT_UNAUTHORIZED') {
        throw new AppError('Telegram Bot Token ไม่ถูกต้องหรือถูกยกเลิกแล้ว กรุณาเชื่อมต่อ Bot ใหม่', 502);
      }
      throw new AppError('Telegram ส่งข้อความทดสอบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่', 502);
    }

    return { sent: true };
  }

  return { sendTestMessage };
}

module.exports = { createTelegramTestMessageService, TEST_MESSAGE, COOLDOWN_MS };
