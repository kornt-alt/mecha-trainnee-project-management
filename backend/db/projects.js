// backend/db/projects.js — SQL ของโปรเจกต์ (+ สมาชิก + Section + metrics + ยอดใช้จ่าย) อยู่ที่นี่ที่เดียว
//
// ทุก query อ่านรับ user แล้วกรองด้วย services/visibility.js — ห้ามเขียน SELECT projects ที่ไม่ผ่าน visibleWhere
// can_manage = ผู้ใช้คนนี้จัดการโปรเจกต์ได้ไหม (manageWhere) — routes ใช้ตัดสิทธิ์เขียน ไม่ส่งออกไปหน้าเว็บ
// metrics (total / completed / avg progress) คำนวณจาก tasks ตอนอ่าน ไม่เก็บซ้ำในตาราง — สูตรอยู่ใน services/projects.js
// ฟังก์ชันที่รับ conn = ใช้ใน withTx (db/pool.js)
'use strict';

const { query } = require('./pool');
const { visibleWhere, manageWhere } = require('../services/visibility');

// DATE_FORMAT ให้ได้ 'YYYY-MM-DD' ตรง ๆ — ถ้าปล่อยเป็น DATE, mysql2 แปลงเป็น Date แล้วโดน timezone เลื่อนวัน
const select = (user) => {
  const manage = manageWhere(user, 'p');
  return {
    sql: `SELECT p.id, p.name, p.description, p.category, p.status, p.priority, p.visibility,
    p.department_id, p.manager_id, m.name AS manager_name, p.team_lead_id,
    DATE_FORMAT(p.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(p.due_date, '%Y-%m-%d') AS due_date,
    p.planned_budget, p.requires_deliverables, p.deliverable_description, p.closure,
    p.created_by, p.created_at, p.updated_at,
    (SELECT GROUP_CONCAT(pm.userid ORDER BY pm.sort, pm.userid SEPARATOR ',') FROM project_members pm WHERE pm.project_id = p.id) AS member_ids,
    (SELECT GROUP_CONCAT(ps.department_id ORDER BY ps.department_id SEPARATOR ',') FROM project_sections ps WHERE ps.project_id = p.id) AS section_ids,
    (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS total_tasks,
    (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'completed') AS completed_tasks,
    (SELECT AVG(t.progress) FROM tasks t WHERE t.project_id = p.id) AS avg_progress,
    (${manage.sql}) AS can_manage
  FROM projects p LEFT JOIN users m ON m.userid = p.manager_id`,
    params: manage.params,
  };
};

// status = null → ทุกสถานะ (routes ตรวจค่ามาแล้ว)
const listVisible = async (user, { status = null } = {}) => {
  const head = select(user);
  const vis = visibleWhere(user, 'p');
  const params = [...head.params, ...vis.params];
  let where = vis.sql;
  if (status) { where += ' AND p.status = ?'; params.push(status); }
  const [rows] = await query(`${head.sql} WHERE ${where} ORDER BY p.id`, params);
  return rows;
};

// null = ไม่มี หรือ user ไม่มีสิทธิ์เห็น (routes ตอบ 404 เหมือนกัน) · conn = อ่านใน transaction (เห็นค่าที่เพิ่งเขียน)
const findVisibleById = async (user, id, conn = null) => {
  const head = select(user);
  const vis = visibleWhere(user, 'p');
  const run = conn ? conn.query.bind(conn) : query;
  const [rows] = await run(`${head.sql} WHERE p.id = ? AND ${vis.sql}`, [...head.params, Number(id), ...vis.params]);
  return rows[0] ?? null;
};

// ล็อกแถวโปรเจกต์ใน transaction กันสองคนแก้พร้อมกัน (เช่น ส่งขอปิด + เพิ่มงาน)
const lock = async (conn, id) => {
  await conn.query('SELECT id FROM projects WHERE id = ? FOR UPDATE', [Number(id)]);
};

// ⚠️ ชื่อคอลัมน์ใน fields ต่อเข้า SQL ตรง ๆ — services/projectRules.js กรองเป็น whitelist มาแล้ว
const insert = async (conn, fields) => {
  const keys = Object.keys(fields);
  const [res] = await conn.query(
    `INSERT INTO projects (${keys.join(', ')}, created_at) VALUES (${keys.map(() => '?').join(', ')}, NOW())`,
    Object.values(fields)
  );
  return res.insertId;
};

const update = async (conn, id, fields) => {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  await conn.query(`UPDATE projects SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...Object.values(fields), Number(id)]);
};

const replaceMembers = async (conn, id, memberIds) => {
  await conn.query('DELETE FROM project_members WHERE project_id = ?', [Number(id)]);
  for (const [i, userid] of memberIds.entries()) {
    await conn.query('INSERT INTO project_members (project_id, userid, sort) VALUES (?, ?, ?)', [Number(id), userid, i]);
  }
};

const replaceSections = async (conn, id, sectionIds) => {
  await conn.query('DELETE FROM project_sections WHERE project_id = ?', [Number(id)]);
  for (const sectionId of sectionIds) {
    await conn.query('INSERT INTO project_sections (project_id, department_id) VALUES (?, ?)', [Number(id), sectionId]);
  }
};

const countChildren = async (conn, id) => {
  const [[row]] = await conn.query(
    `SELECT (SELECT COUNT(*) FROM tasks WHERE project_id = ?) AS tasks, (SELECT COUNT(*) FROM deliverables WHERE project_id = ?) AS deliverables`,
    [Number(id), Number(id)]
  );
  return { tasks: Number(row.tasks), deliverables: Number(row.deliverables) };
};

const remove = async (conn, id) => {
  await conn.query('DELETE FROM projects WHERE id = ?', [Number(id)]);
};

// สถานะงาน / สิ่งส่งมอบของโปรเจกต์ — ใช้ตรวจขั้นตอนปิดโปรเจกต์
const closureFacts = async (conn, id) => {
  const [tasks] = await conn.query('SELECT status FROM tasks WHERE project_id = ?', [Number(id)]);
  const [deliverables] = await conn.query('SELECT status FROM deliverables WHERE project_id = ?', [Number(id)]);
  return { taskStatuses: tasks.map((t) => t.status), deliverableStatuses: deliverables.map((d) => d.status) };
};

const upsertCost = async (conn, id, month, amount, userid) => {
  await conn.query(
    `INSERT INTO project_costs (project_id, month, amount, updated_by, updated_at) VALUES (?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE amount = VALUES(amount), updated_by = VALUES(updated_by), updated_at = NOW()`,
    [Number(id), month, amount, userid]
  );
};

// projectIds = null → ทุกโปรเจกต์ที่ผู้ใช้เห็น (ใช้ใน GET /costs)
const listCosts = async (user, projectId = null) => {
  const vis = visibleWhere(user, 'p');
  const params = [...vis.params];
  let where = vis.sql;
  if (projectId) { where += ' AND p.id = ?'; params.push(Number(projectId)); }
  const [rows] = await query(
    `SELECT c.project_id, c.month, c.amount FROM project_costs c JOIN projects p ON p.id = c.project_id
     WHERE ${where} ORDER BY c.project_id, c.month`,
    params
  );
  return rows.map((r) => ({ projectId: r.project_id, month: r.month, amount: Number(r.amount) }));
};

module.exports = {
  listVisible, findVisibleById, lock, insert, update, replaceMembers, replaceSections, countChildren, remove,
  closureFacts, upsertCost, listCosts,
};
