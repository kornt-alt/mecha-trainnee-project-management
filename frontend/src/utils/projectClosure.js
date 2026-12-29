// frontend/src/utils/projectClosure.js — กฎ pure ของการปิด / เปิดโปรเจกต์ใหม่
// ⚠️ ต้องตรงกับ backend/services/projectRules.js reopenClosure

// เพิ่มงานในโปรเจกต์ที่ปิดแล้ว → closure กลับเป็น draft (ขอปิดใหม่ตามขั้นตอนเดิม) · เก็บว่าเคยปิดเมื่อไหร่ / ใคร
export const reopenClosure = (closure, { actorId, now }) => ({
  status: 'draft',
  reopenedAt: now,
  reopenedBy: actorId,
  lastClosedAt: closure?.closedAt ?? null,
  lastClosedBy: closure?.closedBy ?? null,
});
