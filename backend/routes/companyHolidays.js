// backend/routes/companyHolidays.js — วันหยุดบริษัทที่ ADMIN เพิ่มเอง (ปฏิทินบน Header)
//
// mount ที่ `${API}/company-holidays` · อ่าน = ทุกคนที่ login · เขียน = ADMIN
// GET / · POST / { title, date, description?, color? } → 201 · PATCH /:id (ส่งครบทุก field) · DELETE /:id
// วันเดียวกันชื่อซ้ำ = 409
'use strict';

const express = require('express');
const holidays = require('../db/companyHolidays');
const { isValidDate } = require('../services/projectRules');
const { requireLogin, requireAdmin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();
const COLOR = /^#[0-9A-F]{6}$/;
const text = (value) => String(value ?? '').trim();

const parse = (body) => {
  const title = text(body?.title);
  const date = text(body?.date);
  const description = text(body?.description);
  const color = text(body?.color).toUpperCase();
  if (!title || title.length > 200) throw new AppError('ชื่อวันหยุดต้องมี และยาวไม่เกิน 200 ตัวอักษร', 400);
  if (!isValidDate(date)) throw new AppError('วันที่วันหยุดไม่ถูกต้อง', 400);
  if (description.length > 2000) throw new AppError('รายละเอียดยาวเกิน 2,000 ตัวอักษร', 400);
  if (color && !COLOR.test(color)) throw new AppError('สีวันหยุดไม่ถูกต้อง', 400);
  return { title, date, description, color: color || null };
};

const view = (row) => ({
  id: row.id, title: row.title, date: row.date, description: row.description || '', color: row.color || null,
  createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
});

const mustFind = async (value) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1 || !(await holidays.find(id))) throw new AppError('ไม่พบวันหยุด', 404);
  return id;
};

const guardDuplicate = async (write) => {
  try { return await write(); } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError('วันหยุดนี้มีอยู่แล้ว', 409);
    throw err;
  }
};

router.get('/', requireLogin, wrap(async (_req, res) => res.json((await holidays.list()).map(view))));

router.post('/', requireAdmin, wrap(async (req, res) => {
  const data = parse(req.body);
  res.status(201).json(view(await guardDuplicate(() => holidays.create({ ...data, createdBy: req.user.userid }))));
}));

router.patch('/:id', requireAdmin, wrap(async (req, res) => {
  const id = await mustFind(req.params.id);
  const data = parse(req.body);
  res.json(view(await guardDuplicate(() => holidays.update(id, data))));
}));

router.delete('/:id', requireAdmin, wrap(async (req, res) => {
  await holidays.remove(await mustFind(req.params.id));
  res.json({ ok: true });
}));

module.exports = router;
