// backend/routes/logs.js — บันทึกการตรวจสอบ (ตาราง logs) สำหรับหน้า /audit-log ของ ADMIN (โหมด api)
//
// mount ที่ `${API}/logs` · GET /logs?q=&action=&before=&limit= → { items, hasMore }
//   q = ค้นใน action / target_id / comment · action = ขึ้นต้นด้วย (เช่น LOGIN, USER_, ORG_) · before = id (โหลดหน้าถัดไป)
// แถวเขียนจาก users.logAction ทุกที่ (login / สมัคร / อนุมัติ / แก้ผู้ใช้ / โครงองค์กร / ล้าง DB) — อ่านอย่างเดียว ไม่มีเส้นลบ
'use strict';

const express = require('express');
const { query } = require('../db/pool');
const { requireAdmin } = require('../middleware/auth');
const { wrap } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAdmin);

const MAX_LIMIT = 200;

router.get('/', wrap(async (req, res) => {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(req.query.limit) || 100));
  const where = [];
  const params = [];
  const q = String(req.query.q ?? '').trim();
  if (q) {
    where.push('(action LIKE ? OR target_id LIKE ? OR comment LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const action = String(req.query.action ?? '').trim();
  if (action) { where.push('action LIKE ?'); params.push(`${action}%`); }
  const before = Number(req.query.before);
  if (before > 0) { where.push('id < ?'); params.push(before); }
  const [rows] = await query(
    `SELECT id, action, target_id, target_type, comment, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
     FROM logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
    [...params, limit + 1]
  );
  res.json({
    items: rows.slice(0, limit).map((r) => ({
      id: r.id, action: r.action, targetId: r.target_id ?? '', targetType: r.target_type, comment: r.comment ?? '', createdAt: r.created_at,
    })),
    hasMore: rows.length > limit,
  });
}));

module.exports = router;
