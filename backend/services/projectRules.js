// backend/services/projectRules.js — กฎของโปรเจกต์ (pure ไม่แตะ DB): ตรวจ body สร้าง / แก้ + ขั้นตอนปิดโปรเจกต์
//
// ลอกจาก frontend/src/context/MockDataContext.js (setProjects / updateProject) + ฟอร์มใน components/Projects.js
// ⚠️ แก้กฎที่นี่ต้องแก้ฝั่ง mock ด้วย ไม่งั้นหน้าเว็บ (optimistic) กับ server ตัดสินไม่ตรงกัน → ผู้ใช้เห็น error แล้วข้อมูลเด้งกลับ
'use strict';

const { AppError } = require('../middleware/errorHandler');
const { STATUSES, VISIBILITIES } = require('./projects');

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isValidDate = (v) => {
  if (!DATE.test(String(v || ''))) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const uniq = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter(Boolean))];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// body → { fields (คอลัมน์ projects), memberIds?, sectionIds? } · isCreate = ตรวจช่องบังคับ
// current = แถวเดิม (แก้ไข) ใช้ตรวจช่วงวันที่ร่วมกับค่าที่ไม่ได้ส่งมา
const parseProjectBody = (body, { isCreate = false, current = null } = {}) => {
  const b = body || {};
  const fields = {};
  const take = (key) => isCreate || has(b, key);

  if (take('name')) {
    const name = String(b.name ?? '').trim();
    if (!name) throw new AppError('กรุณาระบุชื่อโปรเจกต์', 400);
    if (name.length > 200) throw new AppError('ชื่อโปรเจกต์ต้องไม่เกิน 200 ตัวอักษร', 400);
    fields.name = name;
  }
  if (take('description')) {
    const description = String(b.description ?? '').trim();
    if (description.length > 5000) throw new AppError('รายละเอียดต้องไม่เกิน 5,000 ตัวอักษร', 400);
    fields.description = description || null;
  }
  if (take('category')) fields.category = String(b.category ?? '').trim() || null;
  if (take('priority')) fields.priority = b.priority ? String(b.priority) : null;
  if (take('visibility')) {
    const visibility = b.visibility || 'private';
    if (!VISIBILITIES.includes(visibility)) throw new AppError('การมองเห็นต้องเป็น public หรือ private', 400);
    fields.visibility = visibility;
  }
  if (has(b, 'status')) {
    if (!STATUSES.includes(b.status)) throw new AppError('สถานะไม่ถูกต้อง', 400);
    // ปิดโปรเจกต์ได้ทางเดียวคือ Team Lead อนุมัติการปิด (POST /closure/approve)
    if (b.status === 'done' && current?.status !== 'done') throw new AppError('ปิดโปรเจกต์ต้องผ่านขั้นตอนขออนุมัติปิด', 409);
    fields.status = b.status;
  } else if (isCreate) {
    fields.status = 'planning';
  }
  for (const [key, column] of [['startDate', 'start_date'], ['dueDate', 'due_date']]) {
    if (!take(key)) continue;
    const value = b[key] ? String(b[key]) : null;
    if (value && !isValidDate(value)) throw new AppError('รูปแบบวันที่ไม่ถูกต้อง', 400);
    fields[column] = value;
  }
  const start = has(fields, 'start_date') ? fields.start_date : current?.start_date;
  const due = has(fields, 'due_date') ? fields.due_date : current?.due_date;
  if (start && due && start > due) throw new AppError('วันที่เริ่มต้นต้องไม่มากกว่ากำหนดส่ง', 400);
  if (take('plannedBudget')) {
    const text = String(b.plannedBudget ?? '').trim();
    if (text && !(Number(text) >= 0)) throw new AppError('งบประมาณต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', 400);
    fields.planned_budget = text ? Number(text) : null;
  }
  if (take('requiresDeliverables')) fields.requires_deliverables = b.requiresDeliverables ? 1 : 0;
  if (take('deliverableDescription')) fields.deliverable_description = String(b.deliverableDescription ?? '').trim() || null;
  if (take('departmentId')) fields.department_id = b.departmentId ? String(b.departmentId) : null;
  if (take('managerId')) fields.manager_id = b.managerId ? String(b.managerId) : null;
  if (take('teamLeadId')) fields.team_lead_id = b.teamLeadId ? String(b.teamLeadId) : null;

  return {
    fields,
    memberIds: has(b, 'teamMemberIds') ? uniq(b.teamMemberIds) : (isCreate ? [] : undefined),
    sectionIds: has(b, 'sectionIds') ? uniq(b.sectionIds) : (isCreate ? [] : undefined),
  };
};

// facts = { taskStatuses[], deliverableStatuses[] } จาก db/projects.closureFacts
const closureReady = (row, facts) => {
  const tasksDone = facts.taskStatuses.length > 0 && facts.taskStatuses.every((s) => s === 'completed');
  const deliverablesRequired = !!Number(row.requires_deliverables) || facts.deliverableStatuses.length > 0;
  const deliverablesDone = !deliverablesRequired
    || (facts.deliverableStatuses.length > 0 && facts.deliverableStatuses.every((s) => s === 'completed'));
  return { tasksDone, deliverablesRequired, deliverablesDone };
};

// action = submit | approve | return → { closure ใหม่, status? , activity }
// ⚠️ ตรวจผู้กระทำ (Owner / Lead ตัวจริง) ที่ routes ก่อนเรียก — ฟังก์ชันนี้ตรวจสถานะ + เงื่อนไขข้อมูล
const closureTransition = (action, { row, closure, facts, actorId, reason, now, projectName }) => {
  const current = closure || { status: 'draft' };
  const ready = closureReady(row, facts);
  if (current.status === 'closed') throw new AppError('โปรเจกต์ปิดแล้ว', 409);
  if (action === 'submit') {
    if (current.status === 'pending_approval') throw new AppError('ส่งขออนุมัติปิดไปแล้ว รอ Team Lead', 409);
    if (!row.team_lead_id) throw new AppError('ต้องกำหนด Team Leader ก่อนส่งขอปิดโปรเจกต์', 409);
    if (!ready.tasksDone) throw new AppError('ทุกงานต้องเสร็จก่อนส่งขอปิดโปรเจกต์', 409);
    if (!ready.deliverablesDone) throw new AppError('สิ่งที่ส่งมอบต้องเสร็จครบก่อนส่งขอปิดโปรเจกต์', 409);
    return {
      closure: {
        ...current, status: 'pending_approval', ownerReviewedAt: now, ownerReviewedBy: actorId,
        deliverablesReviewedAt: ready.deliverablesRequired ? now : null, submittedAt: now, submittedBy: actorId, returnReason: null,
      },
      activity: { type: 'project_closure_submitted', description: `ส่งโปรเจกต์ “${projectName}” ให้ Team Lead อนุมัติปิด` },
    };
  }
  if (current.status !== 'pending_approval') throw new AppError('โปรเจกต์ยังไม่ได้ส่งขออนุมัติปิด', 409);
  if (action === 'approve') {
    if (!ready.tasksDone || !ready.deliverablesDone) throw new AppError('งานหรือสิ่งที่ส่งมอบยังไม่ครบ', 409);
    return {
      closure: { ...current, status: 'closed', approvedAt: now, approvedBy: actorId, closedAt: now, closedBy: actorId },
      status: 'done',
      activity: { type: 'project_closure_approved', description: `Team Lead อนุมัติและปิดโปรเจกต์ “${projectName}”` },
    };
  }
  if (action === 'return') {
    const text = String(reason || '').trim();
    if (!text) throw new AppError('กรุณาระบุเหตุผลที่ส่งกลับ', 400);
    return {
      closure: { ...current, status: 'returned', returnedAt: now, returnedBy: actorId, returnReason: text, ownerReviewedAt: null, deliverablesReviewedAt: null },
      activity: { type: 'project_closure_returned', description: `ส่งโปรเจกต์ “${projectName}” กลับให้แก้ไข`, reason: text },
    };
  }
  throw new AppError('ไม่รู้จักขั้นตอนปิดโปรเจกต์นี้', 400);
};

// เพิ่มงานในโปรเจกต์ที่ปิดแล้ว → เปิดใหม่ (closure กลับเป็น draft ต้องขอปิดใหม่ตามขั้นตอนเดิม)
// เก็บแค่ว่าเคยปิดเมื่อไหร่ / ใคร ไว้ดูย้อนหลัง · ⚠️ กฎเดียวกับ frontend/src/utils/projectClosure.js reopenClosure
const reopenClosure = (closure, { actorId, now }) => ({
  status: 'draft',
  reopenedAt: now,
  reopenedBy: actorId,
  lastClosedAt: closure?.closedAt ?? null,
  lastClosedBy: closure?.closedBy ?? null,
});

// สถานะอัตโนมัติ: วางแผน ↔ กำลังดำเนินการ ตามงาน (มีงานที่ไม่ใช่ "ยังไม่เริ่ม" = กำลังดำเนินการ)
// พักไว้ / ยกเลิก / เสร็จแล้ว ไม่แตะ · คืน null = ไม่ต้องเปลี่ยน
// ⚠️ กฎเดียวกับ frontend/src/utils/projectStatus.js autoProjectStatus
const AUTO_STATUSES = ['planning', 'in_progress'];
const autoProjectStatus = (current, taskStatuses) => {
  if (!AUTO_STATUSES.includes(current)) return null;
  const next = (taskStatuses || []).some((s) => s !== 'not_started') ? 'in_progress' : 'planning';
  return next === current ? null : next;
};
const PROJECT_STATUS_LABELS = { planning: 'วางแผน', in_progress: 'กำลังทำ', on_hold: 'พักไว้', done: 'เสร็จแล้ว', cancelled: 'ยกเลิก' };

module.exports = { isValidDate, uniq, parseProjectBody, closureReady, closureTransition, reopenClosure, AUTO_STATUSES, autoProjectStatus, PROJECT_STATUS_LABELS };
