// backend/db/workspace.js — SQL อ่านข้อมูลลูกของโปรเจกต์ที่ไม่ใช่งาน: deliverables, activities
//
// ⚠️ listDeliverables / listActivities ไม่เช็คสิทธิ์ — เรียกหลัง db/projects.findVisibleById() ผ่านแล้วเท่านั้น
//    *Visible = เส้นรวมทุกโปรเจกต์ที่ผู้ใช้เห็น (กรองด้วย visibleWhere เอง)
'use strict';

const { query } = require('./pool');
const { visibleWhere } = require('../services/visibility');

const DELIVERABLE_SELECT = `SELECT d.id, d.project_id, d.title, d.description, d.related_task_id, d.responsible_id,
       DATE_FORMAT(d.due_date, '%Y-%m-%d') AS due_date, d.status, d.attachments, d.created_at, d.updated_at
     FROM deliverables d JOIN projects p ON p.id = d.project_id`;

const listDeliverables = async (projectId) => {
  const [rows] = await query(`${DELIVERABLE_SELECT} WHERE d.project_id = ? ORDER BY d.id`, [Number(projectId)]);
  return rows;
};

const listDeliverablesVisible = async (user) => {
  const vis = visibleWhere(user, 'p');
  const [rows] = await query(`${DELIVERABLE_SELECT} WHERE ${vis.sql} ORDER BY d.project_id, d.id`, vis.params);
  return rows;
};

// conn = ใน transaction (ล็อกแถว) · ไม่เช็คสิทธิ์ — routes เช็คโปรเจกต์ต่อเอง
const findDeliverable = async (id, conn = null) => {
  const run = conn ? conn.query.bind(conn) : query;
  const [rows] = await run(`${DELIVERABLE_SELECT} WHERE d.id = ?${conn ? ' FOR UPDATE' : ''}`, [Number(id)]);
  return rows[0] ?? null;
};

const ACTIVITY_SELECT = `SELECT a.id, a.project_id, p.name AS project_name, a.task_id, a.deliverable_id, a.actor_id, a.type,
       a.description, a.meta, a.created_at
     FROM activities a JOIN projects p ON p.id = a.project_id`;

// ใหม่ → เก่า (เหมือน activity ใน MockDataContext ที่ prepend เสมอ)
const listActivities = async (projectId) => {
  const [rows] = await query(`${ACTIVITY_SELECT} WHERE a.project_id = ? ORDER BY a.created_at DESC, a.id DESC`, [Number(projectId)]);
  return rows;
};

const listActivitiesVisible = async (user, limit = 300) => {
  const vis = visibleWhere(user, 'p');
  const [rows] = await query(
    `${ACTIVITY_SELECT} WHERE ${vis.sql} ORDER BY a.created_at DESC, a.id DESC LIMIT ?`,
    [...vis.params, Math.min(Math.max(Number(limit) || 300, 1), 2000)]
  );
  return rows;
};

module.exports = { listDeliverables, listDeliverablesVisible, findDeliverable, listActivities, listActivitiesVisible };
