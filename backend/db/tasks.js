// backend/db/tasks.js — SQL ของงาน (+ collaborators + labels + checklist + ความคิดเห็น)
//
// ⚠️ ฟังก์ชันอ่านรายโปรเจกต์ / รายงานไม่เช็คสิทธิ์ — เรียกหลัง db/projects.findVisibleById() ผ่านแล้วเท่านั้น
//    ยกเว้น listVisible / listCommentsVisible ที่กรองด้วย visibleWhere เอง (เส้นรวม GET /tasks, MCP)
// ฟังก์ชันที่รับ conn = ใช้ใน withTx
'use strict';

const { query } = require('./pool');
const { toJson } = require('../utils/json');
const { visibleWhere } = require('../services/visibility');

const SELECT = `SELECT t.id, t.project_id, p.name AS project_name, t.title, t.description, t.category, t.status, t.priority, t.size,
       t.assignee_id, t.reviewer_id,
       DATE_FORMAT(t.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(t.due_date, '%Y-%m-%d') AS due_date,
       t.progress, t.estimated_hours, t.planned_allocations, t.assignment_history, t.review_history, t.status_history, t.attachments,
       t.review_submitted_by, t.review_submitted_at, t.review_last_reason, t.blocked_reason, t.blocked_by, t.blocked_at,
       t.created_by, t.created_at, t.updated_at,
       (SELECT GROUP_CONCAT(tc.userid ORDER BY tc.sort, tc.userid SEPARATOR ',') FROM task_collaborators tc WHERE tc.task_id = t.id) AS collaborator_ids,
       (SELECT GROUP_CONCAT(tl.label_id ORDER BY tl.label_id SEPARATOR ',') FROM task_labels tl WHERE tl.task_id = t.id) AS label_ids
     FROM tasks t JOIN projects p ON p.id = t.project_id`;

const listByProject = async (projectId) => {
  const [rows] = await query(`${SELECT} WHERE t.project_id = ? ORDER BY t.id`, [Number(projectId)]);
  return rows;
};

// เส้นรวม GET /tasks — filter: projectId, assigneeId, status, overdue (dueDate < วันนี้ และยังไม่เสร็จ)
const listVisible = async (user, { projectId, assigneeId, status, overdue } = {}) => {
  const vis = visibleWhere(user, 'p');
  const params = [...vis.params];
  let where = vis.sql;
  if (projectId) { where += ' AND t.project_id = ?'; params.push(Number(projectId)); }
  if (assigneeId) { where += ' AND t.assignee_id = ?'; params.push(String(assigneeId)); }
  if (status) { where += ' AND t.status = ?'; params.push(String(status)); }
  if (overdue) where += " AND t.due_date < CURDATE() AND t.status <> 'completed'";
  const [rows] = await query(`${SELECT} WHERE ${where} ORDER BY t.project_id, t.id`, params);
  return rows;
};

// conn = อ่านใน transaction + ล็อกแถว (FOR UPDATE) กันสองคนเปลี่ยนสถานะพร้อมกัน
const findById = async (id, conn = null) => {
  const run = conn ? conn.query.bind(conn) : query;
  const [rows] = await run(`${SELECT} WHERE t.id = ?${conn ? ' FOR UPDATE' : ''}`, [Number(id)]);
  return rows[0] ?? null;
};

// checklist ของหลายงานในครั้งเดียว — คืนแถวดิบ ให้ services/tasks.js จับกลุ่มตาม task_id
const listChecklistByTaskIds = async (taskIds, conn = null) => {
  if (!taskIds.length) return [];
  const run = conn ? conn.query.bind(conn) : query;
  const [rows] = await run(
    `SELECT id, task_id, title, completed, completed_by, completed_at, created_by, owner_id, DATE_FORMAT(due_date, '%Y-%m-%d') AS due_date FROM task_checklist_items
     WHERE task_id IN (?) ORDER BY task_id, sort, id`,
    [taskIds.map(Number)]
  );
  return rows;
};

// คอลัมน์ JSON รับ array / object แล้ว stringify ให้ที่นี่ — ⚠️ key ต่อเข้า SQL ตรง ๆ (services/taskRules.js กรองมาแล้ว)
const JSON_COLUMNS = new Set(['planned_allocations', 'assignment_history', 'review_history', 'status_history', 'attachments']);
const encode = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, JSON_COLUMNS.has(k) ? toJson(v) : v]));

const insert = async (conn, fields) => {
  const row = encode(fields);
  const keys = Object.keys(row);
  const [res] = await conn.query(
    `INSERT INTO tasks (${keys.join(', ')}, created_at) VALUES (${keys.map(() => '?').join(', ')}, NOW())`, Object.values(row)
  );
  return res.insertId;
};

const update = async (conn, id, fields) => {
  const row = encode(fields);
  const keys = Object.keys(row);
  if (!keys.length) return;
  await conn.query(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...Object.values(row), Number(id)]);
};

const remove = async (conn, id) => {
  await conn.query('DELETE FROM tasks WHERE id = ?', [Number(id)]);
};

const replaceCollaborators = async (conn, id, userids) => {
  await conn.query('DELETE FROM task_collaborators WHERE task_id = ?', [Number(id)]);
  for (const [i, userid] of userids.entries()) {
    await conn.query('INSERT INTO task_collaborators (task_id, userid, sort) VALUES (?, ?, ?)', [Number(id), userid, i]);
  }
};

const replaceLabels = async (conn, id, labelIds) => {
  await conn.query('DELETE FROM task_labels WHERE task_id = ?', [Number(id)]);
  for (const labelId of labelIds) await conn.query('INSERT INTO task_labels (task_id, label_id) VALUES (?, ?)', [Number(id), Number(labelId)]);
};

const labelsExist = async (conn, labelIds) => {
  if (!labelIds.length) return true;
  const [[row]] = await conn.query('SELECT COUNT(*) AS n FROM labels WHERE id IN (?)', [labelIds.map(Number)]);
  return Number(row.n) === new Set(labelIds.map(Number)).size;
};

// ops จาก services/checklistDiff.js: { inserts:[{title, ownerId, createdBy, completed, dueDate}], updates:[{id, title?, completed?, ownerId?, dueDate?}], deletes:[id] }
const applyChecklist = async (conn, taskId, ops, actorId) => {
  for (const id of ops.deletes) await conn.query('DELETE FROM task_checklist_items WHERE id = ? AND task_id = ?', [Number(id), Number(taskId)]);
  for (const u of ops.updates) {
    const sets = [];
    const params = [];
    if (u.title !== undefined) { sets.push('title = ?'); params.push(u.title); }
    if (u.ownerId !== undefined) { sets.push('owner_id = ?'); params.push(u.ownerId); }
    if (u.dueDate !== undefined) { sets.push('due_date = ?'); params.push(u.dueDate); }
    if (u.completed !== undefined) {
      sets.push('completed = ?', 'completed_by = ?', 'completed_at = ?');
      params.push(u.completed ? 1 : 0, u.completed ? actorId : null, u.completed ? new Date() : null);
    }
    if (sets.length) await conn.query(`UPDATE task_checklist_items SET ${sets.join(', ')} WHERE id = ? AND task_id = ?`, [...params, Number(u.id), Number(taskId)]);
  }
  const inserted = [];
  for (const item of ops.inserts) {
    const [res] = await conn.query(
      `INSERT INTO task_checklist_items (task_id, title, completed, completed_by, completed_at, created_by, owner_id, due_date, sort)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(MAX(sort), -1) + 1 FROM task_checklist_items WHERE task_id = ?`,
      [Number(taskId), item.title, item.completed ? 1 : 0, item.completed ? actorId : null, item.completed ? new Date() : null,
        item.createdBy, item.ownerId || item.createdBy, item.dueDate || null, Number(taskId)]
    );
    inserted.push({ tempId: item.tempId ?? null, id: res.insertId });
  }
  return inserted;
};

// ── ความคิดเห็น ──
const COMMENT_SELECT = `SELECT c.id, c.task_id, t.project_id, c.actor_id, c.text, c.source, c.created_at
  FROM task_comments c JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = t.project_id`;

const listComments = async (taskId) => {
  const [rows] = await query(`${COMMENT_SELECT} WHERE c.task_id = ? ORDER BY c.created_at, c.id`, [Number(taskId)]);
  return rows;
};

const listCommentsVisible = async (user) => {
  const vis = visibleWhere(user, 'p');
  const [rows] = await query(`${COMMENT_SELECT} WHERE ${vis.sql} ORDER BY c.task_id, c.created_at, c.id`, vis.params);
  return rows;
};

const insertComment = async (conn, { taskId, actorId, text, source = 'user' }) => {
  const [res] = await conn.query(
    'INSERT INTO task_comments (task_id, actor_id, text, source, created_at) VALUES (?, ?, ?, ?, NOW())',
    [Number(taskId), actorId ?? null, text, source]
  );
  const [rows] = await conn.query(`${COMMENT_SELECT} WHERE c.id = ?`, [res.insertId]);
  return rows[0];
};

// สถานะของทุกงานในโปรเจกต์ (services/taskFlow.js syncProjectStatus)
const statusesByProject = async (conn, projectId) => {
  const [rows] = await conn.query('SELECT status FROM tasks WHERE project_id = ?', [Number(projectId)]);
  return rows.map((r) => r.status);
};

module.exports = {
  statusesByProject, listByProject, listVisible, findById, listChecklistByTaskIds, insert, update, remove, replaceCollaborators, replaceLabels,
  labelsExist, applyChecklist, listComments, listCommentsVisible, insertComment,
};
