// backend/routes/tasks.js — อ่านงานรวม + เขียนงาน (แก้ / ลบ / เปลี่ยนสถานะ / เช็กลิสต์ / แจ้งติดปัญหา / ความคิดเห็น)
//
// mount ที่ `${API}/tasks` · สร้างงานอยู่ที่ POST /projects/:id/tasks (routes/projects.js)
// กฎทั้งหมดอยู่ใน services/taskRules.js — ไฟล์นี้แค่ต่อ: withTx → loadContext → rules → commit → อ่านงานตัวเต็มส่งกลับ
// มองไม่เห็นโปรเจกต์ของงาน = 404 · เห็นแต่ไม่มีสิทธิ์ = 403 · สถานะไม่ถูกต้อง = 409
'use strict';

const express = require('express');
const tasks = require('../db/tasks');
const projects = require('../db/projects');
const { withTx } = require('../db/pool');
const rules = require('../services/taskRules');
const { diffChecklist, applyOps } = require('../services/checklistDiff');
const { readTask, loadContext, commit, syncProjectStatus } = require('../services/taskFlow');
const { view, groupChecklist, commentView, TASK_STATUSES } = require('../services/tasks');
const { optionalLogin, requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();

// GET /tasks?projectId=&assigneeId=&status=&overdue=1 — งานทุกโปรเจกต์ที่ผู้ใช้เห็น (หน้าเว็บโหลดครั้งเดียว / MCP)
router.get('/', optionalLogin, wrap(async (req, res) => {
  const q = req.query;
  if (q.status && !TASK_STATUSES.includes(String(q.status))) throw new AppError('สถานะงานไม่ถูกต้อง', 400);
  const rows = await tasks.listVisible(req.user, {
    projectId: q.projectId, assigneeId: q.assigneeId, status: q.status, overdue: q.overdue === '1' || q.overdue === 'true',
  });
  const checklist = groupChecklist(await tasks.listChecklistByTaskIds(rows.map((t) => t.id)));
  res.json(rows.map((t) => view(t, checklist)));
}));

// GET /tasks/comments — ความคิดเห็นของทุกงานที่เห็น (เส้นรวมสำหรับหน้าเว็บ) · ต้องอยู่ก่อน /:id
router.get('/comments', requireLogin, wrap(async (req, res) => {
  res.json((await tasks.listCommentsVisible(req.user)).map(commentView));
}));

router.get('/:id', optionalLogin, wrap(async (req, res) => {
  const task = await readTask(Number(req.params.id) || 0);
  if (!task || !(await projects.findVisibleById(req.user, task.projectId))) throw new AppError('ไม่พบงาน', 404);
  res.json(task);
}));

// ทุกเส้นเขียนต้อง login
router.use(requireLogin);

// ห่อขั้นตอนมาตรฐาน: fn(ctx, task, project) คืนผลของ rules (หรือ null = ไม่ต้องเขียน)
const writeTask = (fn, { resetClosure = true } = {}) => wrap(async (req, res) => {
  const { taskId, extra } = await withTx(async (conn) => {
    const { task, project, ctx } = await loadContext(conn, req.user, req.params.id);
    const out = await fn(ctx, task, project, req.body || {});
    let inserted = [];
    if (out) {
      inserted = await commit(conn, req.user, { taskId: task.id, projectId: project.id, title: task.title }, out, { resetClosure });
      await syncProjectStatus(conn, project.id, req.user.userid);
    }
    return { taskId: task.id, extra: { inserted } };
  });
  const task = await readTask(taskId);
  res.json(extra.inserted.length ? { ...task, insertedChecklist: extra.inserted } : task);
});

// PATCH /tasks/:id — แก้รายละเอียด (ฟอร์มแก้ไขงาน) · ส่ง checklist มาด้วยได้ (เทียบทั้งชุด)
router.patch('/:id', writeTask((ctx, task, project, body) => {
  const out = rules.patchDetails(ctx, body);
  if (Array.isArray(body.checklist)) {
    out.checklistOps = diffChecklist(task.checklist, body.checklist, { actor: ctx.actor, isOwner: rules.isOwner(ctx), allowedOwners: ctx.members });
  }
  return out;
}));

// action เปลี่ยนสถานะ — body: { reason?, assigneeId? }
for (const action of ['start', 'reopen', 'submit', 'approve', 'request-changes', 'withdraw', 'reassign', 'complete']) {
  router.post(`/:id/${action}`, writeTask((ctx, task, project, body) => rules.applyAction(action, ctx, body)));
}
// เปิดงานที่เสร็จแล้วใหม่ (O / L + เหตุผล) — โปรเจกต์ที่ปิด / ยกเลิกแล้วห้าม
router.post('/:id/reopen-completed', writeTask((ctx, task, project, body) => {
  if (['done', 'cancelled'].includes(project.status)) throw new AppError('โปรเจกต์ปิดแล้ว เปิดงานใหม่ไม่ได้', 409);
  return rules.applyAction('reopen-completed', ctx, body);
}));
// แจ้งติดปัญหา — ไม่ reset การขอปิดโปรเจกต์ (ไม่ได้เปลี่ยนงาน / สิ่งส่งมอบ)
router.post('/:id/block', writeTask((ctx, task, project, body) => rules.applyAction('block', ctx, body), { resetClosure: false }));
router.delete('/:id/block', writeTask((ctx) => rules.applyAction('unblock', ctx), { resetClosure: false }));

// ── เช็กลิสต์ ── PUT = ส่งทั้งชุด (หน้าเว็บใช้) · POST / PATCH / DELETE = ทีละรายการตาม docs/api-contract.md
const checklistWrite = (buildItems) => writeTask((ctx, task, project, body) => {
  if (!rules.isParticipant(ctx)) throw new AppError('คุณไม่มีสิทธิ์แก้เช็กลิสต์ของงานนี้', 403);
  if (task.status === 'completed') throw new AppError('งานที่เสร็จแล้วแก้เช็กลิสต์ไม่ได้', 409);
  if (task.status === 'pending_review') throw new AppError('งานที่รอตรวจแก้เช็กลิสต์ไม่ได้', 409);
  const items = buildItems(task.checklist, body);
  const ops = diffChecklist(task.checklist, items, { actor: ctx.actor, isOwner: rules.isOwner(ctx), allowedOwners: ctx.members });
  const effect = rules.checklistStatusEffect(ctx, task.checklist, applyOps(task.checklist, ops));
  for (const op of ops.inserts) effect.events.push({ type: 'checklist_created', description: `เพิ่มรายการตรวจสอบ “${op.title}” ใน “${task.title}”` });
  for (const op of ops.updates) {
    const label = op.completed === undefined ? 'แก้ไขรายการตรวจสอบ' : (op.completed ? 'ติ๊กรายการตรวจสอบ' : 'ยกเลิกติ๊กรายการตรวจสอบ');
    effect.events.push({ type: 'checklist_updated', description: `${label} ใน “${task.title}”` });
  }
  for (let i = 0; i < ops.deletes.length; i += 1) effect.events.push({ type: 'checklist_deleted', description: `ลบรายการตรวจสอบใน “${task.title}”` });
  effect.checklistOps = ops;
  return effect;
});

router.put('/:id/checklist', checklistWrite((before, body) => body.items));
router.post('/:id/checklist', checklistWrite((before, body) => [...before, { title: body.title, ownerId: body.ownerId, dueDate: body.dueDate, completed: false }]));
router.patch('/:id/checklist/:itemId', wrap(async (req, res, next) => {
  const handler = checklistWrite((before, body) => {
    if (!before.some((item) => String(item.id) === String(req.params.itemId))) throw new AppError('ไม่พบรายการตรวจสอบ', 404);
    return before.map((item) => (String(item.id) === String(req.params.itemId)
      ? { ...item, ...(body.title !== undefined ? { title: body.title } : {}), ...(body.completed !== undefined ? { completed: !!body.completed } : {}), ...(body.ownerId !== undefined ? { ownerId: body.ownerId } : {}), ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}) }
      : item));
  });
  return handler(req, res, next);
}));
router.delete('/:id/checklist/:itemId', wrap(async (req, res, next) => {
  const handler = checklistWrite((before) => {
    if (!before.some((item) => String(item.id) === String(req.params.itemId))) throw new AppError('ไม่พบรายการตรวจสอบ', 404);
    return before.filter((item) => String(item.id) !== String(req.params.itemId));
  });
  return handler(req, res, next);
}));

// DELETE /tasks/:id — O / L / ผู้จัดการในขอบเขต / คนสร้างงาน · งานรอตรวจลบไม่ได้
router.delete('/:id', wrap(async (req, res) => {
  await withTx(async (conn) => {
    const { task, project, ctx } = await loadContext(conn, req.user, req.params.id);
    rules.assertDelete(ctx);
    await commit(conn, req.user, { taskId: null, projectId: project.id, title: task.title },
      { events: [{ type: 'task_deleted', description: `ลบงาน “${task.title}”`, deletedTaskId: task.id }] });
    await tasks.remove(conn, task.id);
    await syncProjectStatus(conn, project.id, req.user.userid);
  });
  res.json({ ok: true });
}));

// ── ความคิดเห็น ── ทุกคนที่เห็นโปรเจกต์ (ต้อง login) อ่าน / เขียนได้
router.get('/:id/comments', wrap(async (req, res) => {
  await withTx((conn) => loadContext(conn, req.user, req.params.id));
  res.json((await tasks.listComments(req.params.id)).map(commentView));
}));

router.post('/:id/comments', wrap(async (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  if (!text) throw new AppError('กรุณาพิมพ์ความคิดเห็น', 400);
  if (text.length > 5000) throw new AppError('ความคิดเห็นยาวเกิน 5,000 ตัวอักษร', 400);
  const row = await withTx(async (conn) => {
    const { task } = await loadContext(conn, req.user, req.params.id);
    return tasks.insertComment(conn, { taskId: task.id, actorId: req.user.userid, text });
  });
  res.status(201).json(commentView(row));
}));

module.exports = router;
