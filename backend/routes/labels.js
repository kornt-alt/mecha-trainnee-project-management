// backend/routes/labels.js — ป้ายงาน: อ่าน (ทุกคน) / สร้าง แก้ ลบ (ผู้ใช้ที่ login)
//
// mount ที่ `${API}/labels` (ก่อน routes/reference.js) · ลบป้าย = ถอดออกจากทุกงาน (task_labels ON DELETE CASCADE)
'use strict';

const express = require('express');
const reference = require('../db/reference');
const { query } = require('../db/pool');
const { labelView } = require('../services/views');
const { requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();
const COLOR = /^#[0-9a-fA-F]{6}$/;

const parse = (b, { isCreate }) => {
  const out = {};
  if (isCreate || b.name !== undefined) {
    const name = String(b.name ?? '').trim();
    if (!name) throw new AppError('กรุณาระบุชื่อป้าย', 400);
    out.name = name.slice(0, 100);
  }
  if (b.color !== undefined || isCreate) {
    const color = b.color || '#2F5BD0';
    if (!COLOR.test(color)) throw new AppError('สีต้องเป็นรูปแบบ #RRGGBB', 400);
    out.color = color;
  }
  return out;
};

const findLabel = async (id) => {
  const [rows] = await query('SELECT id, name, color FROM labels WHERE id = ?', [Number(id) || 0]);
  return rows[0] ?? null;
};

router.get('/', wrap(async (req, res) => {
  res.json((await reference.listLabels()).map(labelView));
}));

router.use(requireLogin);

const requireLabelAdmin = (req, _res, next) => {
  if (!['ADMIN', 'MANAGEMENT'].includes(req.user.role)) {
    next(new AppError('เฉพาะ ADMIN หรือ MANAGEMENT เท่านั้นที่แก้ไขหรือลบป้ายได้', 403));
    return;
  }
  next();
};

router.post('/', wrap(async (req, res) => {
  const f = parse(req.body || {}, { isCreate: true });
  const [result] = await query('INSERT INTO labels (name, color) VALUES (?, ?)', [f.name, f.color]);
  res.status(201).json(labelView(await findLabel(result.insertId)));
}));

router.patch('/:id', requireLabelAdmin, wrap(async (req, res) => {
  const current = await findLabel(req.params.id);
  if (!current) throw new AppError('ไม่พบป้าย', 404);
  const f = parse(req.body || {}, { isCreate: false });
  const keys = Object.keys(f);
  if (keys.length) await query(`UPDATE labels SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(f), current.id]);
  res.json(labelView(await findLabel(current.id)));
}));

router.delete('/:id', requireLabelAdmin, wrap(async (req, res) => {
  const current = await findLabel(req.params.id);
  if (!current) throw new AppError('ไม่พบป้าย', 404);
  await query('DELETE FROM labels WHERE id = ?', [current.id]);
  res.json({ ok: true });
}));

module.exports = router;
