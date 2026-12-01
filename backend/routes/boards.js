// backend/routes/boards.js — บอร์ด Post-it ที่เก็บใน DB (โหมด api ของหน้า /boards)
//
// mount ที่ `${API}/boards` · login ทุกเส้น · กฎสิทธิ์ใน services/boardRules.js
// GET    /boards        หัวบอร์ดที่เห็น (ไม่มีเนื้อหา) — หน้ารวม
// GET    /boards/:id    บอร์ดเต็ม
// POST   /boards        { id, title, visibility, projectId, collaborators, items, groups, connectors, comments, viewport } → 201 บอร์ด (ผู้สร้าง = เจ้าของ)
// PUT    /boards/:id    { ...บอร์ด, version } — version ไม่ตรง = 409 (มีคนแก้ก่อน หน้าเว็บโหลดใหม่) · คืนบอร์ดพร้อม version ใหม่
// DELETE /boards/:id    เจ้าของเท่านั้น
// มองไม่เห็น = 404 · เห็นแต่แก้ไม่ได้ = 403
// ⚠️ รูปในบอร์ดเป็น data URL ในเนื้อหา → router นี้ parse JSON เองที่ 15MB (index.js ข้าม parser 2MB ของทั้งแอปให้)
'use strict';

const express = require('express');
const boards = require('../db/boards');
const { query } = require('../db/pool');
const rules = require('../services/boardRules');
const { requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();
router.use(express.json({ limit: '15mb' }));
router.use(requireLogin);

const NOT_FOUND = 'ไม่พบบอร์ด';
const ID_PATTERN = /^[A-Za-z0-9_-]{1,60}$/;

const load = async (id) => {
  if (!ID_PATTERN.test(String(id))) throw new AppError(NOT_FOUND, 404);
  const row = await boards.findById(id);
  return row ? boards.parseRow(row) : null;
};

// คนที่เชิญต้องมีบัญชีที่เปิดอยู่ · โปรเจกต์ต้องมีจริง (ไม่ผูกก็ได้)
const checkRefs = async (collaborators, projectId) => {
  const ids = collaborators.map((c) => c.userId);
  if (ids.length) {
    const [rows] = await query('SELECT userid FROM users WHERE LOWER(userid) IN (?) AND is_active = 1', [ids]);
    if (rows.length !== ids.length) throw new AppError('มีผู้ใช้ที่เชิญไม่อยู่ในระบบ หรือบัญชีถูกปิด', 400);
  }
  if (projectId) {
    const [rows] = await query('SELECT id FROM projects WHERE id = ?', [projectId]);
    if (!rows.length) throw new AppError('ไม่พบโปรเจกต์ที่เลือก', 400);
  }
};
const projectIdOf = (value) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

router.get('/', wrap(async (req, res) => {
  const rows = (await boards.listHeads()).map(boards.parseRow).filter((row) => rules.canSee(row, req.user));
  res.json(rows.map((row) => rules.view(row, req.user)));
}));

router.get('/:id', wrap(async (req, res) => {
  const row = await load(req.params.id);
  if (!row || !rules.canSee(row, req.user)) throw new AppError(NOT_FOUND, 404);
  res.json(rules.view(row, req.user));
}));

router.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const id = String(b.id ?? '');
  if (!ID_PATTERN.test(id)) throw new AppError('รหัสบอร์ดไม่ถูกต้อง', 400);
  if (await boards.findById(id)) throw new AppError('มีบอร์ดรหัสนี้แล้ว', 409);
  const collaborators = rules.cleanCollaborators(b.collaborators, req.user.userid);
  const projectId = projectIdOf(b.projectId);
  await checkRefs(collaborators, projectId);
  await boards.insert({
    id, title: rules.cleanTitle(b.title), visibility: b.visibility === 'public' ? 'public' : 'private',
    projectId, ownerId: req.user.userid, collaborators, data: rules.cleanData(b),
  });
  res.status(201).json(rules.view(await load(id), req.user));
}));

router.put('/:id', wrap(async (req, res) => {
  const row = await load(req.params.id);
  if (!row || !rules.canSee(row, req.user)) throw new AppError(NOT_FOUND, 404);
  if (!rules.canEdit(row, req.user)) throw new AppError('คุณดูบอร์ดนี้ได้อย่างเดียว — ขอสิทธิ์แก้ไขจากเจ้าของบอร์ด', 403);
  const b = req.body || {};
  if (Number(b.version) !== Number(row.version)) throw new AppError('มีคนแก้บอร์ดนี้ก่อนหน้า — โหลดฉบับล่าสุดแล้วแก้อีกครั้ง', 409);

  const owner = rules.isOwner(row, req.user);
  // ไม่ใช่เจ้าของ: เปลี่ยนได้แค่ชื่อ + เนื้อหา · การมองเห็น / คนที่เชิญ / โปรเจกต์ คงค่าเดิม
  const collaborators = owner ? rules.cleanCollaborators(b.collaborators, row.owner_id) : row.collaborators;
  const projectId = owner ? projectIdOf(b.projectId) : row.project_id;
  if (owner) await checkRefs(collaborators, projectId);
  const changed = await boards.update(row.id, row.version, {
    title: rules.cleanTitle(b.title), visibility: owner ? (b.visibility === 'public' ? 'public' : 'private') : row.visibility,
    projectId, collaborators, data: rules.cleanData(b),
  });
  if (!changed) throw new AppError('มีคนแก้บอร์ดนี้ก่อนหน้า — โหลดฉบับล่าสุดแล้วแก้อีกครั้ง', 409);
  res.json(rules.view(await load(row.id), req.user));
}));

router.delete('/:id', wrap(async (req, res) => {
  const row = await load(req.params.id);
  if (!row || !rules.canSee(row, req.user)) throw new AppError(NOT_FOUND, 404);
  if (!rules.isOwner(row, req.user)) throw new AppError('ลบได้เฉพาะเจ้าของบอร์ด', 403);
  await boards.remove(row.id);
  res.json({ ok: true });
}));

module.exports = router;
