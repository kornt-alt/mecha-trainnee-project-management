// backend/db/activity.js — บันทึกประวัติ (activities) + แจ้งเตือนรายคน (notifications) + reset การขอปิดโปรเจกต์
//
// เทียบ MockDataContext: recordActivity / addNotification / notifyTaskPerson / resetClosureReview
// ทุกฟังก์ชันรับ conn — เรียกใน withTx พร้อมการแก้ข้อมูลหลักเสมอ (แก้สำเร็จ = มีประวัติ)
'use strict';

const { toJson, parseJson } = require('../utils/json');

// event = { projectId, taskId?, deliverableId?, actorId, type, description, ...meta } — field เสริมเก็บใน meta
const record = async (conn, event) => {
  const { projectId, taskId, deliverableId, actorId, type, description, ...meta } = event;
  await conn.query(
    `INSERT INTO activities (project_id, task_id, deliverable_id, actor_id, type, description, meta, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
    [Number(projectId), taskId ?? null, deliverableId ?? null, actorId ?? null, type, description ?? null,
      Object.keys(meta).length ? toJson(meta) : null]
  );
};

const notify = async (conn, { userid, title, message, projectId = null, taskId = null }) => {
  if (!userid) return;
  await conn.query(
    'INSERT INTO notifications (userid, title, message, project_id, task_id, created_at) VALUES (?, ?, ?, ?, ?, NOW())',
    [String(userid), title, message ?? null, projectId, taskId]
  );
};

const nameOf = async (conn, userid) => {
  if (!userid) return '';
  const [rows] = await conn.query('SELECT name FROM users WHERE userid = ?', [String(userid)]);
  return rows[0]?.name || String(userid);
};

// งาน / สิ่งส่งมอบเปลี่ยนระหว่างรออนุมัติปิด → กลับเป็น draft (ข้อมูลที่ Team Lead จะอนุมัติไม่ตรงแล้ว)
const resetClosureIfPending = async (conn, projectId, actorId) => {
  const [rows] = await conn.query('SELECT closure FROM projects WHERE id = ?', [Number(projectId)]);
  const closure = parseJson(rows[0]?.closure, null);
  if (!closure || closure.status !== 'pending_approval') return false;
  const next = { ...closure, status: 'draft', ownerReviewedAt: null, deliverablesReviewedAt: null, submittedAt: null, returnReason: null };
  await conn.query('UPDATE projects SET closure = ?, updated_at = NOW() WHERE id = ?', [toJson(next), Number(projectId)]);
  await record(conn, {
    projectId, actorId, type: 'project_closure_review_reset', description: 'ข้อมูลโปรเจกต์เปลี่ยนแปลง จึงต้องตรวจการปิดโปรเจกต์ใหม่',
  });
  return true;
};

module.exports = { record, notify, nameOf, resetClosureIfPending };
