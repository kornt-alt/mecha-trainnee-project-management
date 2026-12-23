// Admin-only API for Central Telegram destinations, routes, discovery, and delivery history.
'use strict';

const express = require('express');
const { requireAdmin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');
const { AppError } = require('../middleware/errorHandler');
const { createCentralTelegramRoutingService } = require('../services/centralTelegramRoutingService');
const pool = require('../db/pool');
const centralCrypto = require('../utils/telegramTokenCrypto');
const telegram = require('../services/telegramApiClient');
const { createCentralTelegramReconciliationService } = require('../services/centralTelegramReconciliationService');

function createCentralTelegramRoutingRouter(deps = {}) {
  const router = express.Router();
  const service = deps.service || createCentralTelegramRoutingService();
  const reconciliation = deps.reconciliationService || createCentralTelegramReconciliationService();
  const admin = deps.requireAdmin || requireAdmin;
  const query = deps.query || pool.query;
  const getUpdates = deps.getUpdates || telegram.getUpdates;
  const decrypt = deps.decryptCentralTelegramToken || centralCrypto.decryptCentralTelegramToken;

  router.get('/central-destinations', admin, wrap(async (_req, res) => res.json({ items: await service.listDestinations() })));
  router.post('/central-destinations', admin, wrap(async (req, res) => res.status(201).json({ id: await service.saveDestination(req.body) })));
  router.put('/central-destinations/:id', admin, wrap(async (req, res) => res.json({ id: await service.saveDestination(req.body, req.params.id) })));
  router.delete('/central-destinations/:id', admin, wrap(async (req, res) => res.json(await service.disableDestination(req.params.id))));
  router.post('/central-destinations/:id/test-message', admin, wrap(async (req, res) => res.json(await service.sendTestMessage(req.params.id, req.user.userid))));
  router.get('/central-routes', admin, wrap(async (_req, res) => res.json({ items: await service.listRoutes() })));
  router.put('/central-routes/:eventType', admin, wrap(async (req, res) => res.json(await service.saveRoute(req.params.eventType, req.body))));
  router.get('/central-deliveries', admin, wrap(async (req, res) => res.json(await service.listDeliveries(req.query))));
  router.get('/central-deliveries/ambiguous', admin, wrap(async (req, res) => res.json(await reconciliation.listAmbiguous(req.query))));
  router.post('/central-deliveries/:id/reconcile', admin, wrap(async (req, res) => {
    const result = await reconciliation.reconcile(req.params.id, req.body, req.user, req.correlationId);
    res.status(201).json(result);
  }));
  router.get('/central-deliveries/:id/reconciliation', admin, wrap(async (req, res) => res.json(await reconciliation.getDetails(req.params.id))));
  router.get('/central-deliveries/:id', admin, wrap(async (req, res) => res.json(await service.getDelivery(req.params.id))));

  router.post('/central-destinations/discover', admin, wrap(async (_req, res) => {
    const [rows] = await query(`SELECT token_ciphertext, token_iv, token_tag, connection_status
      FROM central_telegram_bot_config WHERE singleton_id = 1`);
    if (!rows[0] || rows[0].connection_status !== 'connected') throw new AppError('กรุณาเชื่อมต่อ Central Bot ก่อน', 409);
    const token = decrypt({ ciphertext: rows[0].token_ciphertext, iv: rows[0].token_iv, tag: rows[0].token_tag });
    const result = await getUpdates(token, { timeout: 0, limit: 100 });
    if (!result.ok) throw new AppError(result.code === 'POLLING_CONFLICT'
      ? 'Telegram Bot กำลังใช้ webhook หรือมีโปรเซส polling อื่นอยู่' : 'อ่านรายการอัปเดตจาก Telegram ไม่สำเร็จ', 502);
    const discoveries = new Map();
    for (const update of result.updates) {
      const message = update.message || update.edited_message || update.channel_post || update.edited_channel_post;
      const chat = message?.chat;
      if (!chat || !['group', 'supergroup'].includes(chat.type)) continue;
      const threadId = message.message_thread_id ?? null;
      const key = `${chat.id}:${threadId ?? 'group'}`;
      discoveries.set(key, {
        chatId: String(chat.id), chatTitle: typeof chat.title === 'string' ? chat.title.slice(0, 200) : '',
        messageThreadId: threadId === null ? null : String(threadId),
        topicName: typeof message.forum_topic_created?.name === 'string' ? message.forum_topic_created.name.slice(0, 200) : null,
        requiresTopic: threadId !== null,
      });
    }
    res.json({ items: [...discoveries.values()], note: 'Telegram Bot API เปิดเผยเฉพาะกลุ่ม/หัวข้อที่มีข้อความล่าสุดส่งถึง Bot และไม่สามารถแจกแจงทุก Topic ได้' });
  }));

  return router;
}

module.exports = { createCentralTelegramRoutingRouter };
