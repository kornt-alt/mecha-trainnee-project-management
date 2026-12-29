// frontend/src/utils/projectStatus.js — สถานะโปรเจกต์อัตโนมัติ: วางแผน ↔ กำลังดำเนินการ ตามงาน
// มีงานที่ไม่ใช่ "ยังไม่เริ่ม" = กำลังดำเนินการ · พักไว้ / ยกเลิก / เสร็จแล้ว ไม่แตะ (ผู้ใช้เลือกเอง / มาจากการขอปิด)
// ⚠️ กฎเดียวกับ backend/services/projectRules.js autoProjectStatus — แก้ต้องแก้คู่

export const AUTO_PROJECT_STATUSES = ['planning', 'in_progress'];

// คืนสถานะใหม่ หรือ null = ไม่ต้องเปลี่ยน
export const autoProjectStatus = (current, taskStatuses) => {
  if (!AUTO_PROJECT_STATUSES.includes(current)) return null;
  const next = (taskStatuses || []).some((s) => s !== 'not_started') ? 'in_progress' : 'planning';
  return next === current ? null : next;
};

// สถานะที่ระบบตัดสินจากงานตอนนี้ (ใช้แสดง "อัตโนมัติ (ตอนนี้: …)" ในฟอร์มโปรเจกต์)
export const computedProjectStatus = (taskStatuses) => autoProjectStatus('planning', taskStatuses) || 'planning';
