// backend/routes/org.js — โครงองค์กร Division → Section → ทีม
//
// mount ที่ `${API}/org`
// GET /org → { divisions, sections, teams } (sections = departments + divisionId, teams + sectionId) — guest อ่านได้ (หน้าสมัครใช้)
// เขียน (ADMIN เท่านั้น — หน้า /admin/org): POST /org/:kind · PATCH /org/:kind/:id · DELETE /org/:kind/:id
//   kind = divisions | sections | teams · ทุกเส้นเขียนคืนโครงทั้งก้อนเหมือน GET (หน้าเว็บแทนที่ state ทีเดียว)
//   ลบที่ยังมีของอ้างถึง (Section ข้างใต้ / ทีม / ผู้ใช้ / โปรเจกต์) = 409 บอกจำนวน
'use strict';

const express = require('express');
const org = require('../db/org');
const reference = require('../db/reference');
const orgAdmin = require('../db/orgAdmin');
const users = require('../db/users');
const { withTx } = require('../db/pool');
const { departmentView, teamView } = require('../services/views');
const { requireAdmin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();

const MAX_NAME = 100; // VARCHAR(100)
const MAX_CODE = 20;
const KIND_OF = { divisions: 'division', sections: 'section', teams: 'team' };

const loadOrg = async () => {
  const [divisions, sections, teams] = await Promise.all([org.listDivisions(), reference.listDepartments(), reference.listTeams()]);
  return { divisions, sections: sections.map(departmentView), teams: teams.map(teamView) };
};

router.get('/', wrap(async (req, res) => {
  res.json(await loadOrg());
}));

const kindOf = (param) => {
  const kind = KIND_OF[param];
  if (!kind) throw new AppError('ไม่พบหมวดโครงองค์กร', 404);
  return kind;
};

// ตรวจค่าที่ส่งมา — partial = PATCH (ส่งเฉพาะที่จะแก้) · คืนเฉพาะ field ที่ใช้ได้
const cleanFields = async (conn, kind, body, partial) => {
  const fields = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) throw new AppError('ชื่อห้ามว่าง', 400);
    if (name.length > MAX_NAME) throw new AppError(`ชื่อยาวได้ไม่เกิน ${MAX_NAME} ตัว`, 400);
    fields.name = name;
  }
  if (kind !== 'team' && body.code !== undefined) {
    const code = String(body.code ?? '').trim();
    if (code.length > MAX_CODE) throw new AppError(`รหัสย่อยาวได้ไม่เกิน ${MAX_CODE} ตัว`, 400);
    fields.code = code || null;
  }
  if (kind === 'section' && (!partial || body.divisionId !== undefined)) {
    const divisionId = String(body.divisionId ?? '');
    if (!divisionId || !(await orgAdmin.exists(conn, 'division', divisionId))) throw new AppError('เลือก Division ที่มีอยู่', 400);
    fields.divisionId = divisionId;
  }
  if (kind === 'team' && (!partial || body.sectionId !== undefined)) {
    const sectionId = String(body.sectionId ?? '');
    if (!sectionId || !(await orgAdmin.exists(conn, 'section', sectionId))) throw new AppError('เลือก Section ที่มีอยู่', 400);
    fields.sectionId = sectionId;
  }
  return fields;
};

router.post('/:kind', requireAdmin, wrap(async (req, res) => {
  const kind = kindOf(req.params.kind);
  const id = await withTx(async (conn) => orgAdmin.insert(conn, kind, await cleanFields(conn, kind, req.body || {}, false)));
  await users.logAction('ORG_CREATE', id, kind.toUpperCase(), `by ${req.user.userid}`);
  res.status(201).json({ id, ...(await loadOrg()) });
}));

router.patch('/:kind/:id', requireAdmin, wrap(async (req, res) => {
  const kind = kindOf(req.params.kind);
  const { id } = req.params;
  await withTx(async (conn) => {
    if (!(await orgAdmin.exists(conn, kind, id))) throw new AppError(`ไม่พบ ${orgAdmin.KINDS[kind].label} นี้`, 404);
    await orgAdmin.update(conn, kind, id, await cleanFields(conn, kind, req.body || {}, true));
  });
  await users.logAction('ORG_UPDATE', id, kind.toUpperCase(), `by ${req.user.userid}`);
  res.json({ id, ...(await loadOrg()) });
}));

router.delete('/:kind/:id', requireAdmin, wrap(async (req, res) => {
  const kind = kindOf(req.params.kind);
  const { id } = req.params;
  const { label } = orgAdmin.KINDS[kind];
  await withTx(async (conn) => {
    if (!(await orgAdmin.exists(conn, kind, id))) throw new AppError(`ไม่พบ ${label} นี้`, 404);
    const used = await orgAdmin.usage(conn, kind, id);
    if (used.length) {
      throw new AppError(`ลบ ${label} นี้ไม่ได้ — ยังมี ${used.map((u) => `${u.label} ${u.n}`).join(' · ')} (ย้ายหรือลบออกก่อน)`, 409);
    }
    await orgAdmin.remove(conn, kind, id);
  });
  await users.logAction('ORG_DELETE', id, kind.toUpperCase(), `by ${req.user.userid}`);
  res.json({ id, ...(await loadOrg()) });
}));

module.exports = router;
