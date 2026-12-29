// backend/routes/notifications.js — แจ้งเตือนรายคนของผู้ใช้ที่ login (ต้อง login ทั้งไฟล์)
//
// mount ที่ `${API}/notifications` · POST /read-all = ทำเครื่องหมายว่าอ่านแล้วทั้งหมด (ของตัวเองเท่านั้น)
'use strict';

const express = require('express');
const notifications = require('../db/notifications');
const { query } = require('../db/pool');
const { notificationView } = require('../services/views');
const { requireLogin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireLogin);

router.get('/', wrap(async (req, res) => {
  res.json((await notifications.listForUser(req.user.userid)).map(notificationView));
}));

router.post('/read-all', wrap(async (req, res) => {
  await query('UPDATE notifications SET is_read = 1 WHERE userid = ? AND is_read = 0', [req.user.userid]);
  res.json({ ok: true });
}));

module.exports = router;
