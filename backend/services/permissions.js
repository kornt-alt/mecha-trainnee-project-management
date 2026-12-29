// backend/services/permissions.js — สิทธิ์ของผู้ใช้ต่อโปรเจกต์ (pure — รับแถวจาก db/projects.js ที่มี can_manage แล้ว)
//
// ตัวย่อตาม docs/api-contract.md: O = Project Owner (manager_id) · L = Team Lead · M = สมาชิก (O/L/project_members)
// "O" ในกฎงาน = Owner ตัวจริง หรือ ADMIN / MANAGEMENT ในขอบเขต (ownsByScope) — เหมือน isProjectOwner ใน MockDataContext
// ขั้นตอนปิดโปรเจกต์ใช้ Owner / Lead ตัวจริงเท่านั้น (assertRealOwner / assertRealLead)
// สถานะ: มองไม่เห็น = 404 (routes) · เห็นแต่ไม่มีสิทธิ์ = 403 · สถานะไม่ถูกต้อง = 409
'use strict';

const { AppError } = require('../middleware/errorHandler');
const { splitList } = require('../utils/json');

const NO_MANAGE = 'คุณไม่มีสิทธิ์จัดการโปรเจกต์นี้';

const same = (a, b) => a != null && b != null && String(a) === String(b);

// สมาชิกทั้งหมด = Owner + Lead + project_members (ไม่ซ้ำ)
const memberSet = (row) => new Set([row.manager_id, row.team_lead_id, ...splitList(row.member_ids)].filter(Boolean).map(String));

const roleIn = (row, user) => {
  const userid = user?.userid;
  return {
    isOwner: same(row.manager_id, userid),
    isLead: same(row.team_lead_id, userid),
    isMember: !!userid && memberSet(row).has(String(userid)),
    canManage: !!Number(row.can_manage),
    // ADMIN / MANAGEMENT ในขอบเขตได้สิทธิ์เท่า Owner
    ownsByScope: ['ADMIN', 'MANAGEMENT'].includes(user?.role) && !!Number(row.can_manage),
  };
};

const assertManage = (row) => {
  if (!Number(row.can_manage)) throw new AppError(NO_MANAGE, 403);
};

const assertRealOwner = (row, user) => {
  if (!same(row.manager_id, user?.userid)) throw new AppError('เฉพาะ Project Owner เท่านั้นที่ส่งขอปิดโปรเจกต์ได้', 403);
};

const assertRealLead = (row, user) => {
  if (!same(row.team_lead_id, user?.userid)) throw new AppError('เฉพาะ Team Leader ของโปรเจกต์เท่านั้น', 403);
};

module.exports = { NO_MANAGE, same, memberSet, roleIn, assertManage, assertRealOwner, assertRealLead };
