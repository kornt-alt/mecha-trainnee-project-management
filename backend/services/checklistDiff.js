// backend/services/checklistDiff.js — เทียบเช็กลิสต์เดิมกับรายการที่ส่งมา → คำสั่ง insert / update / delete (pure)
//
// กฎตาม MockDataContext.updateTask:
//   - แก้ / ติ๊ก / ลบรายการได้เฉพาะเจ้าของรายการ (ownerId หรือ createdBy) หรือ Project Owner (รวม ADMIN / MANAGEMENT ในขอบเขต)
//   - รายการใหม่ (ไม่มี id ที่มีอยู่จริง) ผู้กระทำเป็น createdBy เสมอ · ทุกรายการต้องมีชื่อ
//   - เจ้าของรายการ (ownerId) ที่ตั้งใหม่ต้องอยู่ใน allowedOwners (สมาชิกโปรเจกต์) · เปลี่ยนเจ้าของแล้วสิทธิ์แก้ย้ายไปคนใหม่
//   - dueDate = กำหนดเสร็จของรายการ (YYYY-MM-DD หรือว่าง) → ไทม์ไลน์ · ไม่เกี่ยวกับกำหนดส่งของงาน
// before = checklist ของ services/tasks.js view · items = array ที่หน้าเว็บส่งมา (shape เดียวกัน; id ชั่วคราวได้)
'use strict';

const { AppError } = require('../middleware/errorHandler');
const { isValidDate } = require('./projectRules');

const same = (a, b) => a != null && b != null && String(a) === String(b);

// ว่าง = null · ผิดรูป = 400
const parseDueDate = (value) => {
  if (value === undefined || value === null || value === '') return null;
  if (!isValidDate(value)) throw new AppError('กำหนดเสร็จของรายการเช็กลิสต์ไม่ถูกต้อง', 400);
  return String(value);
};

// allowedOwners = Set ของ userid ที่เป็นเจ้าของรายการได้ (ไม่ส่ง = ไม่ตรวจ ใช้ในเทสเก่า)
const diffChecklist = (before, items, { actor, isOwner, allowedOwners = null }) => {
  if (!Array.isArray(items)) throw new AppError('เช็กลิสต์ต้องเป็นรายการ', 400);
  const byId = new Map((before || []).map((item) => [String(item.id), item]));
  const keep = new Set();
  const ops = { inserts: [], updates: [], deletes: [] };
  const canEdit = (item) => isOwner || same(item.ownerId || item.createdBy, actor);
  const checkOwner = (ownerId) => {
    // ผู้กระทำเป็นเจ้าของเองได้เสมอ (ADMIN / Management ในขอบเขตที่ไม่ได้เป็นสมาชิก — กฎเดิม)
    if (allowedOwners && ownerId && !same(ownerId, actor) && !allowedOwners.has(String(ownerId))) throw new AppError('เจ้าของรายการต้องเป็นสมาชิกโปรเจกต์', 400);
  };

  for (const raw of items) {
    const title = String(raw?.title ?? '').trim();
    if (!title) throw new AppError('รายการเช็กลิสต์ต้องมีชื่อ', 400);
    if (title.length > 300) throw new AppError('ชื่อรายการเช็กลิสต์ยาวเกิน 300 ตัวอักษร', 400);
    const existing = raw?.id != null ? byId.get(String(raw.id)) : null;
    if (!existing) {
      const ownerId = raw.ownerId ? String(raw.ownerId) : actor;
      checkOwner(ownerId);
      ops.inserts.push({ tempId: raw?.id ?? null, title, completed: !!raw.completed, createdBy: actor, ownerId, dueDate: parseDueDate(raw.dueDate) });
      continue;
    }
    keep.add(String(existing.id));
    const change = { id: existing.id };
    if (title !== existing.title) change.title = title;
    if (!!raw.completed !== !!existing.completed) change.completed = !!raw.completed;
    if (raw.ownerId !== undefined && !same(raw.ownerId, existing.ownerId)) {
      checkOwner(raw.ownerId);
      change.ownerId = raw.ownerId ? String(raw.ownerId) : null;
    }
    if (raw.dueDate !== undefined) {
      const dueDate = parseDueDate(raw.dueDate);
      if (dueDate !== (existing.dueDate ?? null)) change.dueDate = dueDate;
    }
    if (Object.keys(change).length > 1) {
      if (!canEdit(existing)) throw new AppError('แก้ไขได้เฉพาะรายการของตัวเอง', 403);
      ops.updates.push(change);
    }
  }
  for (const item of before || []) {
    if (keep.has(String(item.id))) continue;
    if (!canEdit(item)) throw new AppError('ลบได้เฉพาะรายการของตัวเอง', 403);
    ops.deletes.push(item.id);
  }
  return ops;
};

// เช็กลิสต์หลังใช้คำสั่ง (ไว้คำนวณสถานะอัตโนมัติ) — id ของรายการใหม่ยังไม่มี ใช้แค่ completed
const applyOps = (before, ops) => {
  const deleted = new Set(ops.deletes.map(String));
  const updates = new Map(ops.updates.map((u) => [String(u.id), u]));
  return [
    ...(before || []).filter((item) => !deleted.has(String(item.id))).map((item) => ({ ...item, ...(updates.get(String(item.id)) || {}) })),
    ...ops.inserts.map((item) => ({ ...item, id: null })),
  ];
};

module.exports = { diffChecklist, applyOps };
