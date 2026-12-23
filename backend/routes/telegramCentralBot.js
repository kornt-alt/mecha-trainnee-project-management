// backend/routes/telegramCentralBot.js — Admin-only Central Bot management API.
'use strict';

const express = require('express');
const { requireAdmin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');
const { createTelegramCentralBotService } = require('../services/telegramCentralBotService');

function createTelegramCentralBotRouter(deps = {}) {
  const router = express.Router();
  const service = deps.service || createTelegramCentralBotService();
  const adminRequired = deps.requireAdmin || requireAdmin;

  router.get('/', adminRequired, wrap(async (_req, res) => {
    res.json(await service.getStatus());
  }));

  const saveBot = wrap(async (req, res) => {
    res.status(200).json(await service.connect(req.body?.token));
  });
  router.post('/', adminRequired, saveBot);
  router.put('/', adminRequired, saveBot);

  router.delete('/', adminRequired, wrap(async (_req, res) => {
    res.status(200).json(await service.disconnect());
  }));

  return router;
}

module.exports = { createTelegramCentralBotRouter };
