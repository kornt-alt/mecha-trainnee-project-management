// backend/services/taskRules.js — กฎของงาน (pure ไม่แตะ DB): สร้าง / แก้ / เปลี่ยนสถานะ / เช็กลิสต์ / แจ้งติดปัญหา
//
// ลอกจาก frontend/src/context/MockDataContext.js (createTask / updateTask / deleteTask) + ปุ่มใน TaskDetailModal.js / ProjectBoard.js
// server สร้างผลข้างเคียงเอง (statusHistory / reviewHistory / progress / แจ้งเตือน / activity) — ไม่เชื่อค่าที่หน้าเว็บส่งมา
// ⚠️ แก้กฎที่นี่ต้องแก้ฝั่ง mock ด้วย ไม่งั้นหน้าเว็บ (optimistic) กับ server ตัดสินไม่ตรงกัน
//
// ctx ที่ทุกฟังก์ชันรับ:
//   task   = งานปัจจุบัน (shape ของ services/tasks.js view)
//   actor  = userid ผู้กระทำ
//   role   = services/permissions.roleIn() → { isOwner, isLead, isMember, ownsByScope }
//   members = Set ของสมาชิกโปรเจกต์ (O + L + project_members)
//   now    = ISO timestamp
'use strict';

const { AppError } = require('../middleware/errorHandler');
const { TASK_SIZES } = require('./tasks');
const { isValidDate, uniq } = require('./projectRules');

const STATUS_LABELS = { not_started: 'ยังไม่เริ่ม', in_progress: 'กำลังทำ', pending_review: 'รอตรวจ', completed: 'เสร็จแล้ว' };
const same = (a, b) => a != null && b != null && String(a) === String(b);
const fail = (message, status = 400) => { throw new AppError(message, status); };
const DENY = 'คุณไม่มีสิทธิ์ดำเนินการกับงานนี้';

const isAssignee = (ctx) => same(ctx.actor, ctx.task.assigneeId);
const isCollaborator = (ctx) => (ctx.task.collaborators || []).some((id) => same(id, ctx.actor));
const isOwner = (ctx) => ctx.role.isOwner || ctx.role.ownsByScope; // = isProjectOwner ใน mock
const isLead = (ctx) => ctx.role.isLead;
const ownerOrLead = (ctx) => isOwner(ctx) || isLead(ctx);

// ผลลัพธ์ = { fields (คอลัมน์ tasks), events: [activity], notifications: [{ userid, title }] }
const result = () => ({ fields: {}, events: [], notifications: [] });

// เปลี่ยนสถานะ + ต่อท้าย statusHistory + activity เปลี่ยนสถานะ
const moveStatus = (out, ctx, next) => {
  out.fields.status = next;
  out.fields.status_history = [...(ctx.task.statusHistory || []), { status: next, at: ctx.now, by: ctx.actor }];
};

// ── ตรวจค่าที่ใช้ร่วมกันตอนสร้าง / แก้ ──
const checkPeople = (ctx, { assigneeId, reviewerId, collaborators, reviewerChanged = true }) => {
  if (!assigneeId || !ctx.members.has(String(assigneeId))) fail('ผู้รับผิดชอบต้องเป็นสมาชิกโปรเจกต์');
  if (!reviewerId) fail('กรุณาเลือกผู้ตรวจงาน');
  if (reviewerChanged && !ctx.members.has(String(reviewerId))) fail('ผู้ตรวจต้องเป็นสมาชิกโปรเจกต์');
  if ((collaborators || []).some((id) => !ctx.members.has(String(id)) || same(id, assigneeId))) {
    fail('ผู้ร่วมงานต้องเป็นสมาชิกโปรเจกต์ และไม่ใช่ผู้รับผิดชอบหลัก');
  }
};

const checkDates = (startDate, dueDate) => {
  if (!isValidDate(dueDate)) fail('กรุณาระบุกำหนดส่งให้ถูกต้อง');
  if (startDate && !isValidDate(startDate)) fail('รูปแบบวันเริ่มไม่ถูกต้อง');
  if (startDate && dueDate < startDate) fail('วันเริ่มต้องไม่เกินกำหนดส่ง');
};

// ── สร้างงาน ── body → { fields, collaborators, labelIds, checklist: [{ title, ownerId, dueDate }] }
// ctx.task ไม่มี (ใช้ ctx.canManage แทน) — คนสร้างต้องเป็นสมาชิกหรือจัดการโปรเจกต์ได้
const create = (ctx, body) => {
  const b = body || {};
  if (!ctx.members.has(String(ctx.actor)) && !ctx.canManage) fail('เฉพาะสมาชิกโปรเจกต์เท่านั้นที่สร้างงานได้', 403);
  const title = String(b.title ?? '').trim();
  if (!title) fail('กรุณาระบุชื่องาน');
  if (title.length > 200) fail('ชื่องานต้องไม่เกิน 200 ตัวอักษร');
  if ((b.status || 'not_started') !== 'not_started') fail('งานใหม่ต้องเริ่มที่สถานะยังไม่เริ่ม');
  const size = b.size || 'medium';
  if (!TASK_SIZES.includes(size)) fail('ขนาดงานต้องเป็น small / medium / large');
  const collaborators = uniq(b.collaborators).filter((id) => !same(id, b.assigneeId));
  checkPeople(ctx, { assigneeId: b.assigneeId, reviewerId: b.reviewerId, collaborators });
  checkDates(b.startDate || null, b.dueDate);
  const checklist = (Array.isArray(b.checklist) ? b.checklist : []).map((item) => {
    const itemTitle = String(item?.title ?? '').trim();
    if (!itemTitle) fail('รายการเช็กลิสต์ต้องมีชื่อ');
    const ownerId = item.ownerId ? String(item.ownerId) : String(b.assigneeId); // ไม่ระบุ = ผู้รับผิดชอบหลัก
    if (!ctx.members.has(ownerId) && !same(ownerId, ctx.actor)) fail('เจ้าของรายการต้องเป็นสมาชิกโปรเจกต์');
    if (item.dueDate && !isValidDate(item.dueDate)) fail('กำหนดเสร็จของรายการเช็กลิสต์ไม่ถูกต้อง');
    return { title: itemTitle, ownerId, createdBy: ctx.actor, completed: false, dueDate: item.dueDate || null };
  });
  return {
    fields: {
      project_id: ctx.projectId, title, description: String(b.description ?? '').trim() || null,
      category: b.category ? String(b.category) : null, priority: b.priority ? String(b.priority) : null, size,
      status: 'not_started', assignee_id: String(b.assigneeId), reviewer_id: String(b.reviewerId),
      start_date: b.startDate || null, due_date: b.dueDate, progress: 0,
      planned_allocations: [], assignment_history: [], review_history: [],
      status_history: [{ status: 'not_started', at: ctx.now, by: ctx.actor }],
      attachments: Array.isArray(b.attachments) ? b.attachments : [], created_by: ctx.actor,
    },
    collaborators,
    labelIds: uniq(b.labelIds),
    checklist,
    events: [{ type: 'task_created', description: `สร้างงาน “${title}”` }],
    notifications: same(b.assigneeId, ctx.actor) ? [] : [{ userid: String(b.assigneeId), title: 'คุณได้รับมอบหมายงานใหม่' }],
  };
};

// ── แก้รายละเอียดงาน (ฟอร์ม "แก้ไขงาน") ── O / L / ผู้รับผิดชอบ / ผู้ร่วมงาน · ห้ามระหว่างรอตรวจและหลังเสร็จ
// เปลี่ยนผู้รับผิดชอบไม่ได้ทางนี้ (ต้องมีเหตุผล → reassign)
const EDITABLE = ['title', 'description', 'category', 'priority', 'size', 'startDate', 'dueDate', 'reviewerId', 'collaborators', 'labelIds', 'attachments'];
const patchDetails = (ctx, body) => {
  const b = body || {};
  const { task } = ctx;
  if (['pending_review', 'completed'].includes(task.status)) fail('งานที่รอตรวจหรือเสร็จแล้วแก้ไขไม่ได้', 409);
  if (!ownerOrLead(ctx) && !isAssignee(ctx) && !isCollaborator(ctx)) fail(DENY, 403);
  if (b.assigneeId !== undefined && !same(b.assigneeId, task.assigneeId)) fail('เปลี่ยนผู้รับผิดชอบใช้เมนูโอนงาน (ต้องระบุเหตุผล)');
  const next = { ...task };
  for (const key of EDITABLE) if (b[key] !== undefined) next[key] = b[key];
  next.title = String(next.title ?? '').trim();
  if (!next.title) fail('กรุณาระบุชื่องาน');
  if (!TASK_SIZES.includes(next.size || 'medium')) fail('ขนาดงานต้องเป็น small / medium / large');
  next.collaborators = uniq(next.collaborators);
  const reviewerChanged = !same(next.reviewerId, task.reviewerId);
  checkPeople(ctx, { assigneeId: task.assigneeId, reviewerId: next.reviewerId, collaborators: next.collaborators, reviewerChanged });
  checkDates(next.startDate || null, next.dueDate);

  const out = result();
  out.fields = {
    title: next.title, description: String(next.description ?? '').trim() || null,
    category: next.category ? String(next.category) : null, priority: next.priority && next.priority !== 'none' ? String(next.priority) : null,
    size: next.size || 'medium', start_date: next.startDate || null, due_date: next.dueDate, reviewer_id: String(next.reviewerId),
    attachments: Array.isArray(next.attachments) ? next.attachments : [],
  };
  out.collaborators = b.collaborators !== undefined ? next.collaborators : undefined;
  out.labelIds = b.labelIds !== undefined ? uniq(next.labelIds) : undefined;
  if (task.title !== next.title || (task.description ?? '') !== (out.fields.description ?? '') || task.dueDate !== next.dueDate || (task.priority ?? 'none') !== (next.priority ?? 'none')) {
    out.events.push({ type: 'task_updated', description: `แก้ไขรายละเอียดงาน “${next.title}”` });
  }
  const before = new Set((task.collaborators || []).map(String));
  const after = new Set(next.collaborators);
  for (const id of after) if (!before.has(id)) out.events.push({ type: 'task_collaborator_added', description: `เพิ่มผู้ร่วมงานใน “${next.title}”`, collaboratorId: id });
  for (const id of before) if (!after.has(id)) out.events.push({ type: 'task_collaborator_removed', description: `นำผู้ร่วมงานออกจาก “${next.title}”`, collaboratorId: id });
  if (reviewerChanged) out.events.push({ type: 'task_reviewer_changed', description: `เปลี่ยนผู้ตรวจงานของ “${next.title}”`, reviewerId: String(next.reviewerId) });
  return out;
};

// ── action เปลี่ยนสถานะ ── คืน result() · reason ใช้กับ request-changes / withdraw / reassign / block
const ACTIONS = {
  start(ctx) {
    const { task } = ctx;
    if (task.status !== 'not_started') fail('เริ่มได้เฉพาะงานที่ยังไม่เริ่ม', 409);
    const byWorker = isAssignee(ctx) || isCollaborator(ctx);
    if (!byWorker && !ownerOrLead(ctx)) fail('เฉพาะผู้รับผิดชอบหลักหรือผู้ร่วมงานเท่านั้นที่เริ่มงานได้', 403);
    const out = result();
    moveStatus(out, ctx, 'in_progress');
    out.fields.progress = Math.max(1, Number(task.progress) || 0);
    out.events.push({ type: byWorker ? 'task_started' : 'task_started_by_project_lead', description: `เริ่มทำงาน “${task.title}”` });
    return out;
  },
  reopen(ctx) {
    const { task } = ctx;
    if (task.status !== 'in_progress') fail('ย้อนกลับได้เฉพาะงานที่กำลังทำ', 409);
    if (!isAssignee(ctx) && !ownerOrLead(ctx)) fail('ย้ายได้เฉพาะผู้รับผิดชอบหลัก หรือผู้ดูแลโปรเจกต์', 403);
    const out = result();
    moveStatus(out, ctx, 'not_started');
    out.events.push({ type: 'task_reopened', description: `ย้ายงาน “${task.title}” กลับเป็นยังไม่เริ่ม` });
    return out;
  },
  submit(ctx) {
    const { task } = ctx;
    if (task.status !== 'in_progress') fail('ส่งตรวจได้เฉพาะงานที่กำลังทำ', 409);
    if (!task.reviewerId) fail('กรุณากำหนดผู้ตรวจงานก่อนส่งตรวจ');
    const byWorker = isAssignee(ctx) || isCollaborator(ctx);
    if (!byWorker && !ownerOrLead(ctx)) fail('ผู้รับผิดชอบหลักหรือผู้ร่วมงานเท่านั้นที่ส่งงานตรวจได้', 403);
    const out = result();
    moveStatus(out, ctx, 'pending_review');
    Object.assign(out.fields, {
      review_history: [...(task.reviewHistory || []), { action: 'submitted', actorId: ctx.actor, reviewerId: task.reviewerId, timestamp: ctx.now }],
      review_submitted_by: ctx.actor, review_submitted_at: new Date(ctx.now),
      blocked_reason: null, blocked_by: null, blocked_at: null,
    });
    out.events.push({ type: byWorker ? 'task_review_submitted' : 'task_review_submitted_by_project_lead', description: `ส่งงาน “${task.title}” เข้าตรวจ` });
    out.notifications.push({ userid: task.reviewerId, title: 'มีงานรอคุณตรวจ' });
    return out;
  },
  approve(ctx) {
    const { task } = ctx;
    if (task.status !== 'pending_review') fail('อนุมัติได้เฉพาะงานที่รอตรวจ', 409);
    const byReviewer = same(ctx.actor, task.reviewerId);
    if (!byReviewer && !ownerOrLead(ctx)) fail('เฉพาะผู้ตรวจงานที่กำหนดเท่านั้นที่อนุมัติได้', 403);
    const out = result();
    moveStatus(out, ctx, 'completed');
    out.fields.progress = 100;
    out.fields.review_history = [...(task.reviewHistory || []), { action: 'approved', actorId: ctx.actor, reviewerId: task.reviewerId, timestamp: ctx.now }];
    out.events.push({ type: byReviewer ? 'task_review_approved' : 'task_review_approved_by_project_lead', description: `อนุมัติงาน “${task.title}”` });
    out.notifications.push({ userid: task.assigneeId, title: 'งานของคุณผ่านการตรวจแล้ว' });
    return out;
  },
  'request-changes'(ctx, { reason }) {
    const { task } = ctx;
    if (task.status !== 'pending_review') fail('ส่งกลับได้เฉพาะงานที่รอตรวจ', 409);
    if (!same(ctx.actor, task.reviewerId)) fail('เฉพาะผู้ตรวจงานเท่านั้นที่ขอแก้ไขได้', 403);
    const text = String(reason || '').trim();
    if (!text) fail('กรุณาระบุเหตุผล');
    const out = result();
    moveStatus(out, ctx, 'in_progress');
    out.fields.review_history = [...(task.reviewHistory || []), { action: 'changes_requested', actorId: ctx.actor, reviewerId: task.reviewerId, reason: text, timestamp: ctx.now }];
    out.fields.review_last_reason = text;
    out.events.push({ type: 'task_changes_requested', description: `ขอแก้ไขงาน “${task.title}”`, reason: text });
    out.notifications.push({ userid: task.assigneeId, title: 'งานของคุณถูกส่งกลับให้แก้ไข' });
    return out;
  },
  withdraw(ctx, { reason }) {
    const { task } = ctx;
    if (task.status !== 'pending_review') fail('ถอนได้เฉพาะงานที่รอตรวจ', 409);
    if (!same(ctx.actor, task.reviewSubmittedBy) && !ownerOrLead(ctx)) fail('คุณไม่มีสิทธิ์ถอนงานนี้ออกจากการตรวจ', 403);
    const text = String(reason || '').trim();
    if (!text) fail('กรุณาระบุเหตุผล');
    const out = result();
    moveStatus(out, ctx, 'in_progress');
    out.fields.review_history = [...(task.reviewHistory || []), { action: 'withdrawn', actorId: ctx.actor, reviewerId: task.reviewerId, reason: text, timestamp: ctx.now }];
    out.fields.review_last_reason = text;
    out.events.push({ type: 'task_review_withdrawn', description: `ถอนงาน “${task.title}” ออกจากการตรวจ`, reason: text });
    return out;
  },
  // เปิดงานที่เสร็จแล้วใหม่ (กดเสร็จผิด / งานยังไม่ครบ) — O / L เท่านั้น · ต้องมีเหตุผล · โปรเจกต์ปิดแล้วห้าม (เช็คใน routes/tasks.js)
  'reopen-completed'(ctx, { reason }) {
    const { task } = ctx;
    if (task.status !== 'completed') fail('เปิดใหม่ได้เฉพาะงานที่เสร็จแล้ว', 409);
    if (!ownerOrLead(ctx)) fail('เฉพาะ Project Owner หรือ Team Lead ที่เปิดงานที่เสร็จแล้วใหม่ได้', 403);
    const text = String(reason || '').trim().slice(0, 200);
    if (!text) fail('กรุณาระบุเหตุผล');
    const out = result();
    moveStatus(out, ctx, 'in_progress');
    out.fields.progress = Math.max(1, checklistProgress(task.checklist));
    out.fields.review_last_reason = text;
    out.events.push({ type: 'task_reopened_after_completion', description: `เปิดงาน “${task.title}” ใหม่ (กลับเป็นกำลังทำ)`, reason: text });
    if (!isAssignee(ctx)) out.notifications.push({ userid: task.assigneeId, title: 'งานของคุณถูกเปิดใหม่' });
    return out;
  },
  // งานตรวจเอง (reviewer = assignee) จบได้เลยไม่ผ่านรอตรวจ
  complete(ctx) {
    const { task } = ctx;
    if (task.status !== 'in_progress') fail('ทำเสร็จได้เฉพาะงานที่กำลังทำ', 409);
    if (!same(task.reviewerId, task.assigneeId)) fail('งานนี้ต้องส่งให้ผู้ตรวจอนุมัติ', 409);
    if (!isAssignee(ctx) && !ownerOrLead(ctx)) fail('เฉพาะผู้รับผิดชอบงาน (หรือ Owner / Team Lead) ที่กดทำเสร็จได้', 403);
    const out = result();
    moveStatus(out, ctx, 'completed');
    out.fields.progress = 100;
    out.fields.review_history = [...(task.reviewHistory || []),
      { action: 'submitted', actorId: ctx.actor, reviewerId: task.reviewerId, timestamp: ctx.now },
      { action: 'approved', actorId: ctx.actor, reviewerId: task.reviewerId, timestamp: ctx.now }];
    Object.assign(out.fields, { blocked_reason: null, blocked_by: null, blocked_at: null });
    out.events.push({ type: 'task_completed_self_review', description: `ทำงาน “${task.title}” เสร็จ (ตรวจเอง)` });
    return out;
  },
  reassign(ctx, { assigneeId, reason }) {
    const { task } = ctx;
    if (task.status === 'completed') fail('งานที่เสร็จแล้วโอนไม่ได้', 409);
    if (task.status === 'pending_review') fail('งานที่รอตรวจโอนไม่ได้', 409);
    if (!ownerOrLead(ctx)) fail('เฉพาะ Project Owner หรือ Team Lead ที่เปลี่ยนผู้รับผิดชอบได้', 403);
    const text = String(reason || '').trim();
    if (!assigneeId || !text) fail('เลือกผู้รับผิดชอบใหม่และระบุเหตุผล');
    if (same(assigneeId, task.assigneeId) || !ctx.members.has(String(assigneeId))) fail('เลือกสมาชิกโปรเจกต์คนอื่น');
    const out = result();
    const selfReview = same(task.reviewerId, task.assigneeId);
    out.fields.assignee_id = String(assigneeId);
    if (selfReview) out.fields.reviewer_id = String(assigneeId); // งานตรวจเอง → ผู้ตรวจย้ายตามคนใหม่
    out.collaborators = (task.collaborators || []).map(String).filter((id) => !same(id, assigneeId));
    out.fields.assignment_history = [...(task.assignmentHistory || []),
      { previousAssigneeId: task.assigneeId, newAssigneeId: String(assigneeId), actorId: ctx.actor, reason: text, timestamp: ctx.now }];
    out.events.push({ type: 'task_assignee_changed', description: `เปลี่ยนผู้รับผิดชอบหลักของ “${task.title}”`, reason: text, newAssigneeId: String(assigneeId) });
    for (const userid of [task.assigneeId, assigneeId]) out.notifications.push({ userid, title: 'มีการเปลี่ยนผู้รับผิดชอบงาน', force: true });
    return out;
  },
  block(ctx, { reason }) {
    const { task } = ctx;
    if (['pending_review', 'completed'].includes(task.status)) fail('งานที่รอตรวจหรือเสร็จแล้วแจ้งติดปัญหาไม่ได้', 409);
    if (!isAssignee(ctx) && !isCollaborator(ctx) && !ownerOrLead(ctx)) fail('คุณไม่มีสิทธิ์แจ้งปัญหาของงานนี้', 403);
    const text = String(reason || '').trim().slice(0, 200);
    const out = result();
    Object.assign(out.fields, { blocked_reason: text || null, blocked_by: ctx.actor, blocked_at: new Date(ctx.now) });
    out.events.push({ type: 'task_blocked', description: `แจ้งว่างาน “${task.title}” ติดปัญหา${text ? `: ${text}` : ''}`, ...(text ? { reason: text } : {}) });
    return out;
  },
  unblock(ctx) {
    const { task } = ctx;
    if (!task.blocked) fail('งานนี้ไม่ได้แจ้งติดปัญหาไว้', 409);
    if (!isAssignee(ctx) && !isCollaborator(ctx) && !ownerOrLead(ctx)) fail('คุณไม่มีสิทธิ์แก้สถานะปัญหาของงานนี้', 403);
    const out = result();
    Object.assign(out.fields, { blocked_reason: null, blocked_by: null, blocked_at: null });
    out.events.push({ type: 'task_unblocked', description: `แก้ปัญหาของงาน “${task.title}” แล้ว` });
    return out;
  },
};

const applyAction = (name, ctx, body = {}) => {
  const fn = ACTIONS[name];
  if (!fn) fail('ไม่รู้จักการดำเนินการนี้', 404);
  return fn(ctx, body || {});
};

// ── เช็กลิสต์ → สถานะอัตโนมัติ ── ติ๊กข้อแรก: ยังไม่เริ่ม → กำลังทำ · เอาติ๊กออกหมด: กำลังทำ → ยังไม่เริ่ม
const checklistProgress = (items) => {
  const list = items || [];
  if (!list.length) return 0;
  return Math.round((list.filter((i) => i.completed).length / list.length) * 100);
};
const checklistStatusEffect = (ctx, beforeItems, afterItems) => {
  const { task } = ctx;
  const before = checklistProgress(beforeItems);
  const after = checklistProgress(afterItems);
  const out = result();
  if (task.status === 'not_started' && before === 0 && after > 0) {
    moveStatus(out, ctx, 'in_progress');
    out.events.push({ type: 'task_started_from_checklist', description: `เปลี่ยนสถานะงาน “${task.title}” เป็นกำลังทำโดยอัตโนมัติตามเช็กลิสต์` });
  } else if (task.status === 'in_progress' && before > 0 && after === 0) {
    moveStatus(out, ctx, 'not_started');
    out.events.push({ type: 'task_reopened_from_checklist', description: `เปลี่ยนสถานะงาน “${task.title}” เป็นยังไม่เริ่มโดยอัตโนมัติตามเช็กลิสต์` });
  }
  return out;
};

// ผู้มีส่วนร่วมกับงาน — แก้เช็กลิสต์ / คอมเมนต์ได้ (mock: isProjectParticipant)
const isParticipant = (ctx) => ctx.members.has(String(ctx.actor)) || isOwner(ctx) || isAssignee(ctx)
  || same(ctx.actor, ctx.task.reviewerId) || isCollaborator(ctx);

// ลบงาน: O / L / ADMIN / MANAGEMENT ในขอบเขต (canManage) หรือคนสร้างงาน · งานรอตรวจลบไม่ได้
const assertDelete = (ctx) => {
  if (ctx.task.status === 'pending_review') fail('งานที่รอตรวจลบไม่ได้', 409);
  if (!ctx.canManage && !same(ctx.actor, ctx.task.createdBy)) fail('คุณไม่มีสิทธิ์ลบงานนี้', 403);
};

module.exports = {
  STATUS_LABELS, create, patchDetails, applyAction, ACTIONS, checklistProgress, checklistStatusEffect, isParticipant, isOwner, assertDelete,
};
