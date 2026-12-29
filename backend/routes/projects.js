// backend/routes/projects.js — โปรเจกต์ + ข้อมูลใน workspace (อ่าน / เขียน)
//
// mount ที่ `${API}/projects` · guest อ่านได้เฉพาะ public (optionalLogin + services/visibility.js) · เส้นเขียนต้อง login
// กฎ: services/projectRules.js (ข้อมูล + ปิดโปรเจกต์) · services/permissions.js (ใครทำอะไรได้) · services/taskRules.js (สร้างงาน)
// มองไม่เห็น = 404 · เห็นแต่ไม่มีสิทธิ์ = 403 · สถานะไม่ถูกต้อง = 409 · ทุกเส้นเขียนตอบโปรเจกต์ / entity ตัวเต็มหลังแก้
'use strict';

const express = require('express');
const projects = require('../db/projects');
const tasks = require('../db/tasks');
const attachmentsDb = require('../db/attachments');
const workspace = require('../db/workspace');
const activity = require('../db/activity');
const telegram = require('../services/telegramEvents');
const { withTx, query } = require('../db/pool');
const { STATUSES, view } = require('../services/projects');
const taskService = require('../services/tasks');
const taskRules = require('../services/taskRules');
const { readTask, contextFor, commit, syncProjectStatus } = require('../services/taskFlow');
const { parseProjectBody, closureTransition, reopenClosure, isValidDate, uniq, AUTO_STATUSES, autoProjectStatus } = require('../services/projectRules');
const { assertManage, assertRealOwner, assertRealLead, memberSet, same } = require('../services/permissions');
const { deliverableView, activityView } = require('../services/views');
const { parseJson, splitList, toJson } = require('../utils/json');
const { optionalLogin, requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();
router.use(optionalLogin);

const NOT_FOUND = 'ไม่พบโปรเจกต์';
const DELIVERABLE_STATUSES = ['pending', 'in_progress', 'completed'];

// id ต้องเป็นเลขจำนวนเต็มบวก — กัน /projects/abc ไปถึง SQL
const parseId = (v) => {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(NOT_FOUND, 404);
  return id;
};

// ⚠️ ทุกเส้นลูกต้องผ่านตัวนี้ก่อน — ไม่มีสิทธิ์เห็น = 404 เหมือนไม่มีอยู่ · conn = ใน transaction (ล็อกแถวก่อน)
const mustSee = async (req, conn = null) => {
  const id = parseId(req.params.id);
  if (conn) await projects.lock(conn, id);
  const row = await projects.findVisibleById(req.user, id, conn);
  if (!row) throw new AppError(NOT_FOUND, 404);
  return row;
};

const readProject = async (user, id) => view(await projects.findVisibleById(user, id));

// พนักงานทุกคนในรายการต้องมีบัญชีจริง (รวมบัญชีที่ปิดแล้ว — โปรเจกต์เดิมยังอ้างถึงได้)
const assertUsersExist = async (conn, ids) => {
  const list = uniq(ids);
  if (!list.length) return;
  const [[row]] = await conn.query('SELECT COUNT(*) AS n FROM users WHERE userid IN (?)', [list]);
  if (Number(row.n) !== list.length) throw new AppError('ไม่พบพนักงานบางคนที่เลือก', 400);
};
const assertSectionsExist = async (conn, ids) => {
  if (!ids.length) return;
  const [[row]] = await conn.query('SELECT COUNT(*) AS n FROM departments WHERE id IN (?)', [ids]);
  if (Number(row.n) !== ids.length) throw new AppError('ไม่พบ Section ที่เลือก', 400);
};

// ── อ่าน ──────────────────────────────────────────────────────────────────

// GET /projects?status=in_progress
router.get('/', wrap(async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  if (status && !STATUSES.includes(status)) throw new AppError('สถานะไม่ถูกต้อง', 400);
  res.json((await projects.listVisible(req.user, { status })).map(view));
}));

router.get('/:id', wrap(async (req, res) => {
  res.json(view(await mustSee(req)));
}));

router.get('/:id/tasks', wrap(async (req, res) => {
  const project = await mustSee(req);
  const rows = await tasks.listByProject(project.id);
  const checklist = taskService.groupChecklist(await tasks.listChecklistByTaskIds(rows.map((t) => t.id)));
  res.json(rows.map((t) => taskService.view(t, checklist)));
}));

router.get('/:id/deliverables', wrap(async (req, res) => {
  const project = await mustSee(req);
  res.json((await workspace.listDeliverables(project.id)).map(deliverableView));
}));

router.get('/:id/activities', wrap(async (req, res) => {
  const project = await mustSee(req);
  res.json((await workspace.listActivities(project.id)).map(activityView));
}));

router.get('/:id/costs', wrap(async (req, res) => {
  const project = await mustSee(req);
  res.json(await projects.listCosts(req.user, project.id));
}));

// ── เขียนโปรเจกต์ ─────────────────────────────────────────────────────────

// POST /projects — ผู้ใช้ที่ login ทุกคนสร้างได้ (เหมือนหน้าเว็บ) · ไม่ระบุ Owner = ผู้สร้าง · ผู้สร้างเป็นสมาชิกเสมอ
router.post('/', requireLogin, wrap(async (req, res) => {
  const actor = req.user.userid;
  const { fields, memberIds, sectionIds } = parseProjectBody(req.body, { isCreate: true });
  fields.manager_id = fields.manager_id || actor;
  fields.created_by = actor;
  const members = uniq([...memberIds, fields.manager_id, actor]);
  if (fields.team_lead_id && !members.includes(fields.team_lead_id)) members.push(fields.team_lead_id);
  const id = await withTx(async (conn) => {
    await assertUsersExist(conn, [...members, fields.manager_id, fields.team_lead_id].filter(Boolean));
    await assertSectionsExist(conn, sectionIds);
    const newId = await projects.insert(conn, fields);
    await projects.replaceMembers(conn, newId, members);
    await projects.replaceSections(conn, newId, sectionIds);
    await activity.record(conn, { projectId: newId, actorId: actor, type: 'project_created', description: `สร้างโปรเจกต์ “${fields.name}”` });
    await telegram.projectCreated(conn, req.user, { projectId: newId, name: fields.name });
    return newId;
  });
  res.status(201).json(await readProject(req.user, id));
}));

// PATCH /projects/:id — O / L / ADMIN / MANAGEMENT ในขอบเขต · ไม่ reset การขอปิด (แก้ข้อมูลโปรเจกต์ไม่กระทบงาน)
router.patch('/:id', requireLogin, wrap(async (req, res) => {
  const id = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    assertManage(row);
    const { fields, memberIds, sectionIds } = parseProjectBody(req.body, { current: row });
    const closure = parseJson(row.closure, null);
    if (closure?.status === 'closed' && fields.status && fields.status !== 'done') throw new AppError('โปรเจกต์ปิดแล้วเปลี่ยนสถานะไม่ได้', 409);
    // เลือก "อัตโนมัติ" (ส่ง planning / in_progress) → คำนวณจากงานจริงใน DB ไม่เชื่อค่าจากหน้าเว็บ
    if (AUTO_STATUSES.includes(fields.status)) fields.status = autoProjectStatus('planning', await tasks.statusesByProject(conn, row.id)) || 'planning';
    const managerId = fields.manager_id !== undefined ? fields.manager_id : row.manager_id;
    const leadId = fields.team_lead_id !== undefined ? fields.team_lead_id : row.team_lead_id;
    let members = memberIds;
    if (members) members = uniq([...members, managerId, leadId].filter(Boolean));
    await assertUsersExist(conn, [...(members || []), managerId, leadId].filter(Boolean));
    if (sectionIds) await assertSectionsExist(conn, sectionIds);
    await projects.update(conn, row.id, fields);
    if (members) await projects.replaceMembers(conn, row.id, members);
    if (sectionIds) await projects.replaceSections(conn, row.id, sectionIds);
    const statusChanged = fields.status && fields.status !== row.status;
    const name = fields.name || row.name;
    await activity.record(conn, {
      projectId: row.id, actorId: req.user.userid, type: statusChanged ? 'project_status_changed' : 'project_updated',
      description: statusChanged ? `เปลี่ยนสถานะโปรเจกต์ “${name}” เป็น ${fields.status}` : `แก้ไขข้อมูลโปรเจกต์ “${name}”`,
    });
    return row.id;
  });
  res.json(await readProject(req.user, id));
}));

// DELETE /projects/:id — ADMIN / Owner · ยังมีงานหรือสิ่งส่งมอบ = 409 (Policy B ในหน้า Projects)
router.delete('/:id', requireLogin, wrap(async (req, res) => {
  await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    if (req.user.role !== 'ADMIN' && !same(row.manager_id, req.user.userid)) throw new AppError('เฉพาะ Project Owner หรือผู้ดูแลระบบที่ลบโปรเจกต์ได้', 403);
    const children = await projects.countChildren(conn, row.id);
    if (children.tasks || children.deliverables) {
      throw new AppError(`ลบไม่ได้ — โปรเจกต์ยังมีงาน ${children.tasks} รายการ และสิ่งที่ส่งมอบ ${children.deliverables} รายการ`, 409);
    }
    await projects.remove(conn, row.id);
  });
  res.json({ ok: true });
}));

// POST /projects/:id/closure/{submit|approve|return} — submit = Owner ตัวจริง · approve / return = Team Lead ตัวจริง
for (const action of ['submit', 'approve', 'return']) {
  router.post(`/:id/closure/${action}`, requireLogin, wrap(async (req, res) => {
    const id = await withTx(async (conn) => {
      const row = await mustSee(req, conn);
      if (action === 'submit') assertRealOwner(row, req.user); else assertRealLead(row, req.user);
      const step = closureTransition(action, {
        row, closure: parseJson(row.closure, null), facts: await projects.closureFacts(conn, row.id), actorId: req.user.userid,
        reason: req.body?.reason, now: new Date().toISOString(), projectName: row.name,
      });
      await projects.update(conn, row.id, { closure: toJson(step.closure), ...(step.status ? { status: step.status } : {}) });
      await activity.record(conn, { projectId: row.id, actorId: req.user.userid, ...step.activity });
      return row.id;
    });
    res.json(await readProject(req.user, id));
  }));
}

// ── สมาชิก / Team Lead ─────────────────────────────────────────────────────

// POST /projects/:id/members { employeeId, reason? } — เหตุผลไม่บังคับ (UX-06)
router.post('/:id/members', requireLogin, wrap(async (req, res) => {
  const employeeId = String(req.body?.employeeId ?? '').trim();
  const reason = String(req.body?.reason ?? '').trim();
  const id = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    assertManage(row);
    await assertUsersExist(conn, [employeeId]);
    if (memberSet(row).has(employeeId)) throw new AppError('พนักงานคนนี้อยู่ในโปรเจกต์แล้ว', 409);
    await projects.replaceMembers(conn, row.id, [...splitList(row.member_ids), employeeId]);
    const name = await activity.nameOf(conn, employeeId);
    await activity.record(conn, {
      projectId: row.id, actorId: req.user.userid, type: 'member_added', description: `เพิ่ม ${name} เป็นสมาชิกโปรเจกต์`,
      ...(reason ? { reason } : {}),
    });
    return row.id;
  });
  res.status(201).json(await readProject(req.user, id));
}));

// PUT /projects/:id/team-lead { employeeId (ว่าง = นำออก), reason } — ผู้ถูกตั้งถูกเพิ่มเป็นสมาชิกให้
router.put('/:id/team-lead', requireLogin, wrap(async (req, res) => {
  const employeeId = req.body?.employeeId ? String(req.body.employeeId) : null;
  const reason = String(req.body?.reason ?? '').trim();
  if (!reason) throw new AppError('กรุณาระบุเหตุผล', 400);
  const id = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    assertManage(row);
    if (employeeId) await assertUsersExist(conn, [employeeId]);
    await projects.update(conn, row.id, { team_lead_id: employeeId });
    if (employeeId) await projects.replaceMembers(conn, row.id, uniq([...splitList(row.member_ids), employeeId]));
    const name = employeeId ? await activity.nameOf(conn, employeeId) : '';
    await activity.record(conn, {
      projectId: row.id, actorId: req.user.userid, type: 'team_lead_changed', reason,
      description: employeeId ? `กำหนด Team Leader เป็น ${name}` : 'นำการกำหนด Team Leader ออก',
    });
    return row.id;
  });
  res.json(await readProject(req.user, id));
}));

// DELETE /projects/:id/members/:employeeId { replacementId, reason } — กฎตาม MockDataContext.removeProjectMember
router.delete('/:id/members/:employeeId', requireLogin, wrap(async (req, res) => {
  const employeeId = String(req.params.employeeId);
  const replacementId = req.body?.replacementId ? String(req.body.replacementId) : null;
  const reason = String(req.body?.reason ?? '').trim();
  if (!reason) throw new AppError('ตรวจสอบข้อมูลสมาชิกและระบุเหตุผลก่อนดำเนินการ', 400);
  const id = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    assertManage(row);
    if (same(row.manager_id, employeeId) || same(row.team_lead_id, employeeId)) throw new AppError('ต้องเปลี่ยน Project Owner หรือ Team Leader ก่อนนำบุคคลนี้ออก', 409);
    const memberIds = splitList(row.member_ids);
    if (!memberIds.includes(employeeId)) throw new AppError('ไม่พบสมาชิกในโปรเจกต์นี้', 404);
    const projectTasks = (await tasks.listByProject(row.id)).map((t) => taskService.view(t));
    const involved = (t) => same(t.assigneeId, employeeId) || same(t.reviewerId, employeeId) || t.collaborators.some((c) => same(c, employeeId));
    if (projectTasks.some((t) => t.status === 'pending_review' && involved(t))) throw new AppError('สมาชิกมีงานที่กำลังรอตรวจ ต้องจัดการงานตรวจให้เสร็จก่อนนำออก', 409);
    const outstanding = projectTasks.filter((t) => same(t.assigneeId, employeeId) && t.status !== 'completed');
    if (outstanding.length) {
      const eligible = (memberIds.includes(replacementId) || same(row.manager_id, replacementId) || same(row.team_lead_id, replacementId)) && !same(replacementId, employeeId);
      if (!replacementId || !eligible) throw new AppError('เลือกสมาชิกโปรเจกต์คนอื่นเพื่อรับงานค้างก่อนนำสมาชิกออก', 400);
      if (outstanding.some((t) => same(t.reviewerId, replacementId) && !same(t.reviewerId, t.assigneeId))) {
        throw new AppError('ผู้รับผิดชอบแทนต้องไม่ใช่ผู้ตรวจของงานที่โอน', 400);
      }
    }
    if (projectTasks.some((t) => t.status !== 'completed' && same(t.reviewerId, employeeId) && !same(t.assigneeId, employeeId))) {
      throw new AppError('สมาชิกเป็นผู้ตรวจของงานหนึ่งรายการขึ้นไป กรุณาเปลี่ยนผู้ตรวจแต่ละงานก่อนนำออก', 409);
    }
    const actor = req.user.userid;
    const [leaving, taking, actorName] = await Promise.all([activity.nameOf(conn, employeeId), activity.nameOf(conn, replacementId), activity.nameOf(conn, actor)]);
    const now = new Date().toISOString();
    const reassigned = [];
    for (const t of projectTasks) {
      if (t.status === 'completed') continue;
      const fields = {};
      let collaborators = null;
      if (same(t.assigneeId, employeeId)) {
        reassigned.push(t.id);
        fields.assignee_id = replacementId;
        if (same(t.reviewerId, employeeId)) fields.reviewer_id = replacementId; // งานตรวจเอง → คนรับแทนตรวจเอง
        collaborators = t.collaborators.filter((c) => !same(c, employeeId) && !same(c, replacementId));
        fields.assignment_history = [...t.assignmentHistory, { previousAssigneeId: employeeId, newAssigneeId: replacementId, actorId: actor, reason, timestamp: now }];
        await activity.record(conn, { projectId: row.id, taskId: t.id, actorId: actor, type: 'task_assignee_changed', reason, description: `เปลี่ยนผู้รับผิดชอบของ “${t.title}” จาก ${leaving} เป็น ${taking}` });
        for (const userid of [employeeId, replacementId]) {
          await activity.notify(conn, { userid, title: 'มีการเปลี่ยนผู้รับผิดชอบงาน', message: `งาน “${t.title}” มีการเปลี่ยนผู้รับผิดชอบโดย ${actorName}`, projectId: row.id, taskId: t.id });
        }
      } else if (t.collaborators.some((c) => same(c, employeeId))) {
        collaborators = t.collaborators.filter((c) => !same(c, employeeId));
        await activity.record(conn, { projectId: row.id, taskId: t.id, actorId: actor, type: 'task_collaborator_removed', reason, description: `นำ ${leaving} ออกจากผู้ร่วมงานใน “${t.title}”` });
      }
      if (Object.keys(fields).length) await tasks.update(conn, t.id, fields);
      if (collaborators) await tasks.replaceCollaborators(conn, t.id, collaborators);
    }
    for (const taskId of reassigned) {
      await telegram.taskEvents(conn, req.user, { taskId, events: [{ type: 'task_assignee_changed', reason }], recipients: [employeeId, replacementId] });
    }
    await projects.replaceMembers(conn, row.id, memberIds.filter((m) => m !== employeeId));
    await activity.record(conn, { projectId: row.id, actorId: actor, type: 'member_removed', reason, description: `นำ ${leaving} ออกจากสมาชิกโปรเจกต์` });
    return row.id;
  });
  res.json(await readProject(req.user, id));
}));

// PUT /projects/:id/costs/:month { amount } — O / L / ผู้จัดการในขอบเขต · เดือนเดิมส่งซ้ำ = แทนค่า
router.put('/:id/costs/:month', requireLogin, wrap(async (req, res) => {
  const { month } = req.params;
  const amount = Number(req.body?.amount);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError('เดือนต้องเป็นรูปแบบ YYYY-MM', 400);
  if (!Number.isFinite(amount) || amount < 0) throw new AppError('ยอดใช้จ่ายต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', 400);
  const projectId = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    assertManage(row);
    await projects.upsertCost(conn, row.id, month, amount, req.user.userid);
    await activity.record(conn, { projectId: row.id, actorId: req.user.userid, type: 'project_cost_recorded', description: `บันทึกยอดใช้จ่ายเดือน ${month} = ${amount.toLocaleString('th-TH')} บาท` });
    return row.id;
  });
  res.json({ projectId, month, amount });
}));

// ── สร้างงาน / สิ่งส่งมอบในโปรเจกต์ ──────────────────────────────────────

// POST /projects/:id/tasks — กฎใน services/taskRules.create · โปรเจกต์ done = เปิดใหม่อัตโนมัติ (in_progress + closure draft)
router.post('/:id/tasks', requireLogin, wrap(async (req, res) => {
  const taskId = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    const ctx = contextFor(req.user, row);
    const out = taskRules.create(ctx, req.body);
    if (!(await tasks.labelsExist(conn, out.labelIds))) throw new AppError('ไม่พบป้ายที่เลือก', 400);
    const newId = await tasks.insert(conn, out.fields);
    await attachmentsDb.linkToTask(conn, newId, req.user.userid, out.fields.attachments); // ไฟล์ที่อัปโหลดไว้ก่อนสร้างงาน
    await commit(conn, req.user, { taskId: newId, projectId: row.id, title: out.fields.title }, {
      collaborators: out.collaborators, labelIds: out.labelIds,
      checklistOps: { inserts: out.checklist, updates: [], deletes: [] }, events: out.events, notifications: out.notifications,
    });
    // โปรเจกต์ปิดแล้วแต่มีงานใหม่ (อัปเดต / แก้ไขหลังส่งมอบ) → เปิดใหม่เป็นกำลังดำเนินการ แล้วขอปิดใหม่ตามขั้นตอนเดิม
    if (row.status === 'done') {
      const actor = req.user.userid;
      const closure = reopenClosure(parseJson(row.closure, null), { actorId: actor, now: new Date().toISOString() });
      await projects.update(conn, row.id, { status: 'in_progress', closure: toJson(closure) });
      await activity.record(conn, {
        projectId: row.id, taskId: newId, actorId: actor, type: 'project_reopened',
        description: `เปิดโปรเจกต์ “${row.name}” ใหม่ (กลับเป็นกำลังดำเนินการ) เพราะเพิ่มงาน “${out.fields.title}”`,
      });
      const actorName = await activity.nameOf(conn, actor);
      for (const userid of uniq([row.manager_id, row.team_lead_id].filter(Boolean)).filter((id) => !same(id, actor))) {
        await activity.notify(conn, { userid, title: 'โปรเจกต์ถูกเปิดใหม่', message: `“${row.name}” มีงานใหม่ “${out.fields.title}” · โดย ${actorName}`, projectId: row.id, taskId: newId });
      }
    }
    await syncProjectStatus(conn, row.id, req.user.userid);
    return newId;
  });
  res.status(201).json(await readTask(taskId));
}));

// สิ่งส่งมอบ: สมาชิกโปรเจกต์ หรือผู้จัดการในขอบเขต · relatedTaskId ต้องเป็นงานในโปรเจกต์เดียวกัน
const parseDeliverable = async (conn, projectId, b, { isCreate, current = null }) => {
  const fields = {};
  const take = (k) => isCreate || Object.prototype.hasOwnProperty.call(b, k);
  if (take('title')) {
    const title = String(b.title ?? '').trim();
    if (!title) throw new AppError('กรุณาระบุชื่อสิ่งที่ส่งมอบ', 400);
    fields.title = title.slice(0, 200);
  }
  if (take('description')) fields.description = String(b.description ?? '').trim() || null;
  if (take('status')) {
    const status = b.status || 'pending';
    if (!DELIVERABLE_STATUSES.includes(status)) throw new AppError('สถานะสิ่งที่ส่งมอบไม่ถูกต้อง', 400);
    fields.status = status;
  }
  if (take('dueDate')) {
    if (b.dueDate && !isValidDate(b.dueDate)) throw new AppError('รูปแบบวันที่ไม่ถูกต้อง', 400);
    fields.due_date = b.dueDate || null;
  }
  if (take('responsibleId')) {
    if (b.responsibleId) await assertUsersExist(conn, [b.responsibleId]);
    fields.responsible_id = b.responsibleId ? String(b.responsibleId) : null;
  }
  if (take('relatedTaskId')) {
    if (b.relatedTaskId) {
      const [[t]] = await conn.query('SELECT project_id FROM tasks WHERE id = ?', [Number(b.relatedTaskId)]);
      if (!t || Number(t.project_id) !== Number(projectId)) throw new AppError('งานที่อ้างถึงต้องอยู่ในโปรเจกต์เดียวกัน', 400);
    }
    fields.related_task_id = b.relatedTaskId ? Number(b.relatedTaskId) : null;
  }
  if (take('attachments')) fields.attachments = toJson(Array.isArray(b.attachments) ? b.attachments : []);
  return { fields, current };
};
const assertDeliverableWriter = (row, user) => {
  if (!Number(row.can_manage) && !memberSet(row).has(String(user.userid))) throw new AppError('เฉพาะสมาชิกโปรเจกต์เท่านั้น', 403);
};

router.post('/:id/deliverables', requireLogin, wrap(async (req, res) => {
  const deliverableId = await withTx(async (conn) => {
    const row = await mustSee(req, conn);
    assertDeliverableWriter(row, req.user);
    const { fields } = await parseDeliverable(conn, row.id, req.body || {}, { isCreate: true });
    const keys = Object.keys(fields);
    const [result] = await conn.query(
      `INSERT INTO deliverables (project_id, ${keys.join(', ')}, created_at) VALUES (?, ${keys.map(() => '?').join(', ')}, NOW())`,
      [row.id, ...Object.values(fields)]
    );
    await activity.record(conn, { projectId: row.id, deliverableId: result.insertId, actorId: req.user.userid, type: 'deliverable_created', description: `เพิ่มสิ่งที่ส่งมอบ “${fields.title}”` });
    await activity.resetClosureIfPending(conn, row.id, req.user.userid);
    return result.insertId;
  });
  const [rows] = await query(`SELECT id, project_id, title, description, related_task_id, responsible_id,
    DATE_FORMAT(due_date, '%Y-%m-%d') AS due_date, status, attachments, created_at, updated_at FROM deliverables WHERE id = ?`, [deliverableId]);
  res.status(201).json(deliverableView(rows[0]));
}));

module.exports = router;
module.exports.helpers = { parseDeliverable, assertDeliverableWriter, assertUsersExist };
