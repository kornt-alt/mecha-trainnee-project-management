// backend/routes/companyHolidays.js — authenticated shared company holiday API.
'use strict';
const express = require('express');
const holidays = require('../db/companyHolidays');
const { requireLogin, requireAdmin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');
const router = express.Router();
const COLOR = /^#[0-9a-f]{6}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value) => { if (!DATE.test(value)) return false; const date = new Date(`${value}T00:00:00Z`); return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value; };
const fields = (body) => {
  const title = String(body?.title || '').trim();
  const date = String(body?.date || '').trim();
  const description = String(body?.description || '').trim();
  const color = String(body?.color || '').trim().toUpperCase();
  if (!title || title.length > 200 || !validDate(date) || description.length > 2000 || (color && !COLOR.test(color))) throw new AppError('ข้อมูลวันหยุดไม่ถูกต้อง', 400);
  return { title, date, description, color: color || null };
};
const view = (row) => ({ id: row.id, title: row.title, date: row.date instanceof Date ? `${row.date.getFullYear()}-${String(row.date.getMonth() + 1).padStart(2, '0')}-${String(row.date.getDate()).padStart(2, '0')}` : String(row.date).slice(0, 10), description: row.description || '', color: row.color || null, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at });
router.get('/', requireLogin, wrap(async (_req, res) => res.json((await holidays.list()).map(view))));
router.post('/', requireAdmin, wrap(async (req, res) => { const data = fields(req.body); try { res.status(201).json(view(await holidays.create({ ...data, createdBy: req.user.userid }))); } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new AppError('วันหยุดนี้มีอยู่แล้ว', 409); throw e; } }));
router.patch('/:id', requireAdmin, wrap(async (req, res) => { const id = Number(req.params.id); if (!Number.isInteger(id) || id < 1 || !(await holidays.find(id))) throw new AppError('ไม่พบวันหยุด', 404); const data = fields(req.body); try { res.json(view(await holidays.update(id, data))); } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new AppError('วันหยุดนี้มีอยู่แล้ว', 409); throw e; } }));
router.delete('/:id', requireAdmin, wrap(async (req, res) => { const id = Number(req.params.id); if (!Number.isInteger(id) || id < 1 || !(await holidays.find(id))) throw new AppError('ไม่พบวันหยุด', 404); await holidays.remove(id); res.json({ ok: true }); }));
module.exports = router;
