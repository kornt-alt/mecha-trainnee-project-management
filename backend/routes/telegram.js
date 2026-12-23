// backend/routes/telegram.js — Per-employee Multi-Bot management endpoints
//
// All endpoints require authentication (requireLogin) and derive ownership
// exclusively from req.user.userid.
// POST /bot and PUT /bot are intentionally unified: both validate via Telegram getMe,
// encrypt the token, and atomically register or replace the employee's Bot.
'use strict';

const express = require('express');
const { requireLogin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');
const { createTelegramBotService } = require('../services/telegramBotService');
const { createTelegramLinkService } = require('../services/telegramLinkService');
const { createTelegramPreferencesService } = require('../services/telegramPreferencesService');
const { createTelegramDeliveryService } = require('../services/telegramDeliveryService');
const { createTelegramTestMessageService } = require('../services/telegramTestMessageService');

function createTelegramRouter(deps = {}) {
  const router = express.Router();
  const botService = deps.botService || createTelegramBotService();
  const linkService = deps.linkService || createTelegramLinkService();
  const preferencesService = deps.preferencesService || createTelegramPreferencesService();
  const deliveryService = deps.deliveryService || createTelegramDeliveryService();
  const testMessageService = deps.testMessageService || createTelegramTestMessageService();
  const loginRequired = deps.requireLogin || requireLogin;

  router.get('/bot', requireLogin, wrap(async (req, res) => {
    const result = await botService.getMyBot(req.user.userid);
    res.json(result);
  }));

  router.post('/bot', requireLogin, wrap(async (req, res) => {
    const result = await botService.registerOrReplaceBot(req.user.userid, req.body?.token);
    res.status(200).json(result);
  }));

  router.put('/bot', requireLogin, wrap(async (req, res) => {
    const result = await botService.registerOrReplaceBot(req.user.userid, req.body?.token);
    res.status(200).json(result);
  }));

  router.delete('/bot', requireLogin, wrap(async (req, res) => {
    const result = await botService.revokeMyBot(req.user.userid);
    res.status(200).json(result);
  }));

  router.get('/link', requireLogin, wrap(async (req, res) => {
    const result = await linkService.getLinkStatus(req.user.userid);
    res.json(result);
  }));

  router.post('/link', requireLogin, wrap(async (req, res) => {
    const result = await linkService.startLinking(req.user.userid);
    res.status(200).json(result);
  }));

  router.delete('/link', requireLogin, wrap(async (req, res) => {
    const result = await linkService.disconnectLink(req.user.userid);
    res.status(200).json(result);
  }));

  router.get('/preferences', requireLogin, wrap(async (req, res) => {
    const result = await preferencesService.getPreferences(req.user.userid);
    res.json(result);
  }));

  router.put('/preferences', requireLogin, wrap(async (req, res) => {
    const result = await preferencesService.updatePreferences(req.user.userid, req.body);
    res.status(200).json(result);
  }));

  router.post('/test-message', loginRequired, wrap(async (req, res) => {
    const result = await testMessageService.sendTestMessage(req.user.userid);
    res.status(200).json(result);
  }));

  router.get('/deliveries', requireLogin, wrap(async (req, res) => {
    const result = await deliveryService.getDeliveryHistory(req.user.userid, {
      page: req.query.page,
      limit: req.query.limit,
    });
    res.json(result);
  }));

  return router;
}

const router = createTelegramRouter();
router.createTelegramRouter = createTelegramRouter;

module.exports = router;
