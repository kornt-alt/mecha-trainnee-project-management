// backend/services/visibility.js — ใครเห็น / จัดการโปรเจกต์ไหน (ที่เดียวในระบบ) · กฎเดียวกับ frontend/src/utils/access.js
//
//   guest (ไม่ login)  → เฉพาะ visibility = 'public'
//   USER              → public + private ที่ตัวเองเป็น Project Owner (manager_id) / Team Lead / สมาชิก
//   MANAGEMENT        → แบบ USER + โปรเจกต์ใน "ขอบเขต" (S = Section ที่ติ๊ก ∪ ทุก Section ของ Division ที่ติ๊ก):
//                         (ก) project_sections อยู่ใน S  หรือ  (ข) Owner / Lead / สมาชิกคนใดสังกัด Section ใน S
//                         สังกัด = Section หลัก ∪ user_sections ∪ Section ของทีมที่อยู่
//                       ในขอบเขต = จัดการได้เท่า Owner (manageWhere) ยกเว้นขั้นตอนปิดโปรเจกต์ (services/permissions.js)
//   ADMIN             → ทั้งหมด และจัดการได้ทุกโปรเจกต์
//
// ⚠️ ทุก query ที่อ่านข้อมูลผูกกับโปรเจกต์ (tasks, deliverables, activities …) ต้องผ่านเงื่อนไขนี้
// ⚠️ โปรเจกต์ที่มองไม่เห็นตอบ 404 เหมือนไม่มีอยู่ (ไม่ใช่ 403) — ไม่บอกว่ามีโปรเจกต์ private id นี้
// ⚠️ params มี array (IN (?)) → ต้องใช้ query() ไม่ใช่ execute()
// user.scopeSectionIds เติมโดย middleware/auth.js ตอน resolve ผู้ใช้ MANAGEMENT
'use strict';

const isAdmin = (user) => user?.role === 'ADMIN';

// ผู้ใช้ที่สังกัด Section ใน S (subquery ไม่ผูกแถว — MariaDB 10.3 ไม่มี LATERAL) · ใช้ S 3 ครั้ง
const AFFILIATED = `SELECT u.userid FROM users u WHERE u.department_id IN (?)
  UNION SELECT us.userid FROM user_sections us WHERE us.department_id IN (?)
  UNION SELECT tm.userid FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.section_id IN (?)`;

// เงื่อนไข "อยู่ในขอบเขต Management" — null = ไม่มีขอบเขต (IN () เขียนไม่ได้ จึงตัดทิ้ง)
const scopeWhere = (user, a) => {
  const S = user?.role === 'MANAGEMENT' ? (user.scopeSectionIds || []) : [];
  if (!S.length) return null;
  return {
    sql: `(EXISTS (SELECT 1 FROM project_sections ps WHERE ps.project_id = ${a}.id AND ps.department_id IN (?))
      OR ${a}.manager_id IN (${AFFILIATED}) OR ${a}.team_lead_id IN (${AFFILIATED})
      OR EXISTS (SELECT 1 FROM project_members sm WHERE sm.project_id = ${a}.id AND sm.userid IN (${AFFILIATED})))`,
    params: Array(10).fill(S),
  };
};

// visibleWhere(user, alias) → { sql, params } ใช้ต่อหลัง WHERE (alias = ชื่อเล่นของตาราง projects ใน query)
const visibleWhere = (user, a = 'p') => {
  if (isAdmin(user)) return { sql: '1 = 1', params: [] };
  if (!user) return { sql: `${a}.visibility = 'public'`, params: [] };
  const base = {
    sql: `(${a}.visibility = 'public' OR ${a}.manager_id = ? OR ${a}.team_lead_id = ?
      OR EXISTS (SELECT 1 FROM project_members vm WHERE vm.project_id = ${a}.id AND vm.userid = ?))`,
    params: [user.userid, user.userid, user.userid],
  };
  const scope = scopeWhere(user, a);
  return scope ? { sql: `(${base.sql} OR ${scope.sql})`, params: [...base.params, ...scope.params] } : base;
};

// จัดการได้ (แก้ไข / สมาชิก / สร้างงาน / อนุมัติแทน) = ADMIN / Owner / Lead / MANAGEMENT ในขอบเขต
const manageWhere = (user, a = 'p') => {
  if (isAdmin(user)) return { sql: '1 = 1', params: [] };
  if (!user) return { sql: '1 = 0', params: [] };
  const base = { sql: `(${a}.manager_id = ? OR ${a}.team_lead_id = ?)`, params: [user.userid, user.userid] };
  const scope = scopeWhere(user, a);
  return scope ? { sql: `(${base.sql} OR ${scope.sql})`, params: [...base.params, ...scope.params] } : base;
};

module.exports = { isAdmin, visibleWhere, manageWhere, scopeWhere };
