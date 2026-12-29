// backend/routes/workspace.js — เส้นรวมข้ามโปรเจกต์ (หน้าเว็บโหลดครั้งเดียวหลัง login / MCP) + แก้ / ลบสิ่งส่งมอบ
//
// mount ที่ `${API}` → GET /deliverables · GET /activities?limit= · GET /costs · PATCH / DELETE /deliverables/:id
// ทุกเส้นอ่านกรองด้วย visibleWhere — ได้ข้อมูลชุดเดียวกับเรียกทีละโปรเจกต์
// สร้างสิ่งส่งมอบอยู่ที่ POST /projects/:id/deliverables (routes/projects.js)
'use strict';

const express = require('express');
const workspace = require('../db/workspace');
const projectsDb = require('../db/projects');
const activity = require('../db/activity');
const { withTx } = require('../db/pool');
const { deliverableView, activityView } = require('../services/views');
const { helpers } = require('./projects');
const { optionalLogin, requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();

router.get('/deliverables', optionalLogin, wrap(async (req, res) => {
  res.json((await workspace.listDeliverablesVisible(req.user)).map(deliverableView));
}));

router.get('/activities', optionalLogin, wrap(async (req, res) => {
  res.json((await workspace.listActivitiesVisible(req.user, req.query.limit)).map(activityView));
}));

router.get('/costs', optionalLogin, wrap(async (req, res) => {
  res.json(await projectsDb.listCosts(req.user));
}));

const NOT_FOUND = 'ไม่พบสิ่งที่ส่งมอบ';

// ล็อกสิ่งส่งมอบ + เช็กว่าเห็นโปรเจกต์ + เป็นสมาชิก / ผู้จัดการ
const loadDeliverable = async (conn, req) => {
  const row = await workspace.findDeliverable(Number(req.params.id) || 0, conn);
  if (!row) throw new AppError(NOT_FOUND, 404);
  const project = await projectsDb.findVisibleById(req.user, row.project_id, conn);
  if (!project) throw new AppError(NOT_FOUND, 404);
  helpers.assertDeliverableWriter(project, req.user);
  return { row, project };
};

// PATCH /deliverables/:id — แก้ field ที่ส่งมา · เปลี่ยนแล้ว reset การขอปิดโปรเจกต์
router.patch('/deliverables/:id', requireLogin, wrap(async (req, res) => {
  const id = await withTx(async (conn) => {
    const { row, project } = await loadDeliverable(conn, req);
    const { fields } = await helpers.parseDeliverable(conn, project.id, req.body || {}, { isCreate: false });
    const keys = Object.keys(fields);
    if (keys.length) {
      await conn.query(`UPDATE deliverables SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...Object.values(fields), row.id]);
    }
    const title = fields.title || row.title;
    const statusOnly = keys.length === 1 && keys[0] === 'status';
    await activity.record(conn, {
      projectId: project.id, deliverableId: row.id, actorId: req.user.userid,
      type: statusOnly ? 'deliverable_status_changed' : 'deliverable_updated',
      description: statusOnly ? `เปลี่ยนสถานะสิ่งที่ส่งมอบ “${title}” เป็น ${fields.status}` : `แก้ไขสิ่งที่ส่งมอบ “${title}”`,
    });
    await activity.resetClosureIfPending(conn, project.id, req.user.userid);
    return row.id;
  });
  res.json(deliverableView(await workspace.findDeliverable(id)));
}));

router.delete('/deliverables/:id', requireLogin, wrap(async (req, res) => {
  await withTx(async (conn) => {
    const { row, project } = await loadDeliverable(conn, req);
    await conn.query('DELETE FROM deliverables WHERE id = ?', [row.id]);
    await activity.record(conn, { projectId: project.id, actorId: req.user.userid, type: 'deliverable_deleted', description: `ลบสิ่งที่ส่งมอบ “${row.title}”` });
    await activity.resetClosureIfPending(conn, project.id, req.user.userid);
  });
  res.json({ ok: true });
}));

module.exports = router;
