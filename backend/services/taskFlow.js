// backend/services/taskFlow.js — ลำดับมาตรฐานของการเขียนงานใน transaction (ใช้ทั้ง routes/tasks.js และ routes/projects.js)
//
//   loadContext: ล็อกงาน → เช็กว่าผู้ใช้เห็นโปรเจกต์ (ไม่เห็น = 404) → สร้าง ctx ให้ services/taskRules.js
//   commit:      เขียนคอลัมน์ → ผู้ร่วมงาน / ป้าย / เช็กลิสต์ → activity → แจ้งเตือน (เว็บ + คิว Telegram) → reset การขอปิดโปรเจกต์
//   syncProjectStatus: หลังงานเปลี่ยน → สถานะโปรเจกต์ วางแผน ↔ กำลังดำเนินการ ตามงาน (projectRules.autoProjectStatus)
//   readTask:    อ่านงานตัวเต็ม (shape เดียวกับ GET) ส่งกลับให้หน้าเว็บแทนใน state ได้ทันที
'use strict';

const tasks = require('../db/tasks');
const projects = require('../db/projects');
const activity = require('../db/activity');
const attachmentsDb = require('../db/attachments');
const telegram = require('./telegramEvents');
const { AppError } = require('../middleware/errorHandler');
const { roleIn, memberSet } = require('./permissions');
const { view, groupChecklist } = require('./tasks');
const { autoProjectStatus, PROJECT_STATUS_LABELS } = require('./projectRules');

const NOT_FOUND = 'ไม่พบงาน';

// เรียกหลัง commit แล้ว (อ่านผ่าน pool)
const readTask = async (id) => {
  const row = await tasks.findById(id);
  if (!row) return null;
  return view(row, groupChecklist(await tasks.listChecklistByTaskIds([row.id])));
};

// คืน { task (view), project (แถว + can_manage), ctx } — ⚠️ เรียกใน withTx เท่านั้น (ล็อกแถวงาน)
const loadContext = async (conn, user, taskId) => {
  const id = Number(taskId);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(NOT_FOUND, 404);
  const row = await tasks.findById(id, conn);
  if (!row) throw new AppError(NOT_FOUND, 404);
  const project = await projects.findVisibleById(user, row.project_id, conn);
  if (!project) throw new AppError(NOT_FOUND, 404);
  const task = view(row, groupChecklist(await tasks.listChecklistByTaskIds([row.id], conn)));
  return { task, project, ctx: contextFor(user, project, task) };
};

const contextFor = (user, project, task = null) => ({
  task, actor: user.userid, role: roleIn(project, user), members: memberSet(project),
  canManage: !!Number(project.can_manage), projectId: project.id, now: new Date().toISOString(),
});

// out = ผลจาก taskRules (fields / collaborators / labelIds / checklistOps / events / notifications)
const commit = async (conn, user, { taskId, projectId, title }, out, { resetClosure = true } = {}) => {
  if (out.fields && Object.keys(out.fields).length) await tasks.update(conn, taskId, out.fields);
  // ไฟล์แนบที่เพิ่งอัปโหลด (attachments[].fileId) → ผูกกับงานนี้ ให้คนที่เห็นโปรเจกต์ดาวน์โหลดได้ (routes/attachments.js)
  if (Array.isArray(out.fields?.attachments)) await attachmentsDb.linkToTask(conn, taskId, user.userid, out.fields.attachments);
  if (out.collaborators) await tasks.replaceCollaborators(conn, taskId, out.collaborators);
  if (out.labelIds) {
    if (!(await tasks.labelsExist(conn, out.labelIds))) throw new AppError('ไม่พบป้ายที่เลือก', 400);
    await tasks.replaceLabels(conn, taskId, out.labelIds);
  }
  let inserted = [];
  if (out.checklistOps) inserted = await tasks.applyChecklist(conn, taskId, out.checklistOps, user.userid);
  for (const event of out.events || []) {
    await activity.record(conn, { projectId, taskId, actorId: user.userid, ...event });
  }
  const recipients = [];
  if ((out.notifications || []).length) {
    const actorName = await activity.nameOf(conn, user.userid);
    for (const n of out.notifications) {
      // ไม่แจ้งตัวผู้กระทำเอง (เหมือน notifyTaskPerson) ยกเว้นแจ้งเปลี่ยนผู้รับผิดชอบที่แจ้งทั้งสองฝั่งเสมอ
      if (!n.userid || (!n.force && String(n.userid) === String(user.userid))) continue;
      await activity.notify(conn, { userid: n.userid, title: n.title, message: `“${title}” · โดย ${actorName}`, projectId, taskId });
      recipients.push(String(n.userid));
    }
  }
  await telegram.taskEvents(conn, user, { taskId, events: out.events, recipients });
  if (resetClosure) await activity.resetClosureIfPending(conn, projectId, user.userid);
  return inserted;
};

// เรียกใน withTx หลังเขียนงาน (สร้าง / เปลี่ยนสถานะ / ลบ) — ไม่ต้องให้ใครเปลี่ยนสถานะโปรเจกต์เอง
const syncProjectStatus = async (conn, projectId, actorId) => {
  const [[row]] = await conn.query('SELECT id, name, status FROM projects WHERE id = ? FOR UPDATE', [Number(projectId)]);
  if (!row) return null;
  const next = autoProjectStatus(row.status, await tasks.statusesByProject(conn, row.id));
  if (!next) return null;
  await projects.update(conn, row.id, { status: next });
  await activity.record(conn, {
    projectId: row.id, actorId, type: 'project_status_changed',
    description: `สถานะโปรเจกต์ “${row.name}” เปลี่ยนเป็น${PROJECT_STATUS_LABELS[next]}อัตโนมัติ (ตามงาน)`,
  });
  return next;
};

module.exports = { NOT_FOUND, readTask, loadContext, contextFor, commit, syncProjectStatus };
