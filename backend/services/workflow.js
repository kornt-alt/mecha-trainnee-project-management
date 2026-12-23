// Transactional business rules for the minimum project and task workflow.
'use strict';

const pool = require('../db/pool');
const { createTelegramDeliveryService } = require('./telegramDeliveryService');
const { AppError } = require('../middleware/errorHandler');
const { createCentralTelegramRoutingService } = require('./centralTelegramRoutingService');

const telegram = createTelegramDeliveryService();
const text = (value, field, max, required = false) => {
  const result = String(value ?? '').trim();
  if ((required && !result) || result.length > max) throw new AppError('ข้อมูล'+field+'ไม่ถูกต้อง', 400);
  return result || null;
};
const jsonArray = (value) => {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
};

function createWorkflowService(deps = {}) {
  const withTx = deps.withTx || pool.withTx;
  const enqueue = deps.enqueueTelegramDelivery || telegram.enqueueTelegramDelivery;
  const centralRouting = deps.centralRouting || createCentralTelegramRoutingService();
  const now = deps.now || (() => new Date().toISOString());

  async function addActivity(conn, { projectId, taskId = null, actorId, type, description, meta = {} }) {
    await conn.execute('INSERT INTO activities (project_id, task_id, actor_id, type, description, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())', [projectId, taskId, actorId, type, description, JSON.stringify(meta)]);
  }
  async function notify(conn, { userId, title, message, projectId, taskId = null }) {
    if (!userId) return;
    await conn.execute('INSERT INTO notifications (userid, title, message, project_id, task_id, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, NOW())', [userId, title, message, projectId, taskId]);
  }
  async function telegramEvent(conn, { task, recipientUserId, eventType, eventId }) {
    await enqueue({
      eventId, recipientUserId, eventType,
      payload: { taskId: task.id, projectId: task.project_id, taskTitle: task.title },
      connection: conn,
    });
  }

  async function centralEvent(conn, event) {
    return centralRouting.enqueueEvent(conn, event);
  }

  async function actorSnapshot(conn, actorId) {
    if (typeof actorId !== 'string' || !actorId.trim()) {
      return { displayName: 'System', userId: null, role: null };
    }
    const [rows] = await conn.execute('SELECT userid, name, role FROM users WHERE userid = ?', [actorId]);
    const user = rows[0];
    const displayName = typeof user?.name === 'string' && user.name.trim() ? user.name.trim() : 'ไม่ระบุชื่อ';
    const userId = typeof user?.userid === 'string' && user.userid.trim() ? user.userid.trim() : actorId;
    const role = ['ADMIN', 'USER'].includes(user?.role) ? user.role : null;
    return { displayName, userId, role };
  }

  async function createProject({ actorId, body = {} }) {
    const name = text(body.name, 'ชื่อโปรเจกต์', 200, true);
    const description = text(body.description, 'รายละเอียด', 10000);
    const status = ['planning', 'in_progress', 'on_hold', 'done', 'cancelled'].includes(body.status) ? body.status : 'planning';
    return withTx(async (conn) => {
      const [result] = await conn.execute(
        `INSERT INTO projects (name, description, status, visibility, manager_id, created_by, created_at) VALUES (?, ?, ?, 'private', ?, ?, NOW())`,
        [name, description, status, actorId, actorId]
      );
      const projectId = result.insertId;
      await addActivity(conn, { projectId, actorId, type: 'project_created', description: 'สร้างโปรเจกต์ “' + name + '”' });
      await notify(conn, { userId: actorId, title: 'สร้างโปรเจกต์แล้ว', message: 'สร้างโปรเจกต์ “' + name + '”', projectId });
      const actor = await actorSnapshot(conn, actorId);
      await centralEvent(conn, { eventId: 'workflow-project-' + projectId + '-created', eventType: 'PROJECT_CREATED', payload: { projectName: name, actor, actorName: actor.displayName, status } });
      return { id: projectId, name, description: description || '', status };
    });
  }

  async function createTask({ actorId, projectId, body = {} }) {
    const id = Number(projectId);
    if (!Number.isSafeInteger(id) || id < 1) throw new AppError('ไม่พบโปรเจกต์', 404);
    const title = text(body.title, 'ชื่องาน', 200, true);
    const description = text(body.description, 'รายละเอียด', 10000);
    const assigneeId = text(body.assigneeId, 'ผู้รับผิดชอบ', 20, true);
    const dueDate = body.dueDate ? String(body.dueDate) : null;
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) throw new AppError('วันครบกำหนดไม่ถูกต้อง', 400);
    return withTx(async (conn) => {
      const [projectRows] = await conn.execute('SELECT id, name FROM projects WHERE id = ? FOR UPDATE', [id]);
      if (!projectRows[0]) throw new AppError('ไม่พบโปรเจกต์', 404);
      const [users] = await conn.execute(`SELECT userid, name FROM users WHERE userid = ? AND role = 'USER' AND is_active = 1`, [assigneeId]);
      if (!users[0]) throw new AppError('ไม่พบพนักงานที่ใช้งานได้', 400);
      const timestamp = now();
      const assignmentHistory = [{ previousAssigneeId: null, newAssigneeId: assigneeId, actorId, reason: 'มอบหมายเมื่อสร้างงาน', timestamp }];
      const [result] = await conn.execute(
        `INSERT INTO tasks (project_id, title, description, status, priority, assignee_id, reviewer_id, due_date, assignment_history, review_history, created_by, created_at) VALUES (?, ?, ?, 'not_started', ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [id, title, description, body.priority || 'normal', assigneeId, actorId, dueDate, JSON.stringify(assignmentHistory), JSON.stringify([]), actorId]
      );
      const task = { id: result.insertId, project_id: id, title };
      await conn.execute('INSERT IGNORE INTO project_members (project_id, userid, sort) VALUES (?, ?, 0)', [id, assigneeId]);
      await addActivity(conn, { projectId: id, taskId: task.id, actorId, type: 'task_created', description: 'สร้างงาน “' + title + '”' });
      await notify(conn, { userId: assigneeId, title: 'คุณได้รับมอบหมายงานใหม่', message: '“' + title + '” · ' + projectRows[0].name, projectId: id, taskId: task.id });
      const eventId = 'workflow-task-' + task.id + '-assigned';
      await telegramEvent(conn, { task, recipientUserId: assigneeId, eventType: 'TASK_ASSIGNED', eventId });
      const actor = await actorSnapshot(conn, actorId);
      await centralEvent(conn, { eventId, eventType: 'TASK_ASSIGNED', payload: { projectName: projectRows[0].name, taskTitle: title, actor, actorName: actor.displayName, assigneeName: users[0].name || null, dueDate, status: 'not_started' } });
      return { id: task.id, projectId: id, projectName: projectRows[0].name, title, description: description || '', status: 'not_started', assigneeId, reviewerId: actorId, dueDate, createdBy: actorId };
    });
  }

  async function listMine(userid) {
    const [rows] = await pool.query(
      `SELECT t.id, t.project_id, p.name AS project_name, t.title, t.description, t.status, t.priority, t.assignee_id, t.reviewer_id, DATE_FORMAT(t.due_date, '%Y-%m-%d') AS due_date, t.review_history, t.review_last_reason, t.created_at, t.updated_at FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.assignee_id = ? ORDER BY t.created_at DESC, t.id DESC`,
      [userid]
    );
    return rows.map((task) => ({ id: task.id, projectId: task.project_id, projectName: task.project_name, title: task.title, description: task.description || '', status: task.status, priority: task.priority, assigneeId: task.assignee_id, reviewerId: task.reviewer_id, dueDate: task.due_date, reviewHistory: jsonArray(task.review_history), reviewLastReason: task.review_last_reason, createdAt: task.created_at, updatedAt: task.updated_at }));
  }

  async function listForReview() {
    const [rows] = await pool.query(
      `SELECT t.id, t.project_id, p.name AS project_name, t.title, t.description, t.status, t.assignee_id, u.name AS assignee_name, t.reviewer_id, DATE_FORMAT(t.due_date, '%Y-%m-%d') AS due_date, t.review_history, t.review_submitted_at FROM tasks t JOIN projects p ON p.id = t.project_id JOIN users u ON u.userid = t.assignee_id WHERE t.status = 'pending_review' ORDER BY t.review_submitted_at, t.id`
    );
    return rows.map((task) => ({ id: task.id, projectId: task.project_id, projectName: task.project_name, title: task.title, description: task.description || '', status: task.status, assigneeId: task.assignee_id, assigneeName: task.assignee_name, reviewerId: task.reviewer_id, dueDate: task.due_date, reviewHistory: jsonArray(task.review_history), reviewSubmittedAt: task.review_submitted_at }));
  }

  async function lockTask(conn, taskId) {
    const id = Number(taskId);
    if (!Number.isSafeInteger(id) || id < 1) throw new AppError('ไม่พบงาน', 404);
    const [rows] = await conn.execute('SELECT t.id, t.project_id, t.title, t.status, t.assignee_id, t.reviewer_id, t.review_history, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ? FOR UPDATE', [id]);
    if (!rows[0]) throw new AppError('ไม่พบงาน', 404);
    return rows[0];
  }

  async function submitTask({ actorId, taskId, body = {} }) {
    const workDescription = text(body.workDescription, 'รายละเอียดผลงาน', 5000, true);
    return withTx(async (conn) => {
      const task = await lockTask(conn, taskId);
      if (task.assignee_id !== actorId) throw new AppError('ไม่มีสิทธิ์ส่งงานนี้', 403);
      if (!['not_started', 'in_progress'].includes(task.status)) throw new AppError('สถานะงานไม่อนุญาตให้ส่งตรวจ', 409);
      const timestamp = now();
      const history = [...jsonArray(task.review_history), { action: 'submitted', actorId, reviewerId: task.reviewer_id, workDescription, timestamp }];
      await conn.execute(`UPDATE tasks SET status = 'pending_review', progress = 100, review_history = ?, review_submitted_by = ?, review_submitted_at = NOW(), review_last_reason = NULL, updated_at = NOW() WHERE id = ?`, [JSON.stringify(history), actorId, task.id]);
      await addActivity(conn, { projectId: task.project_id, taskId: task.id, actorId, type: 'task_review_submitted', description: 'ส่งงาน “' + task.title + '” ให้ตรวจ', meta: { workDescription } });
      await notify(conn, { userId: task.reviewer_id, title: 'มีงานรอตรวจ', message: '“' + task.title + '” ถูกส่งให้ตรวจ', projectId: task.project_id, taskId: task.id });
      const eventId = 'workflow-task-' + task.id + '-submission-' + history.length;
      await telegramEvent(conn, { task, recipientUserId: task.reviewer_id, eventType: 'TASK_SUBMITTED_FOR_REVIEW', eventId });
      const actor = await actorSnapshot(conn, actorId);
      await centralEvent(conn, { eventId, eventType: 'TASK_SUBMITTED_FOR_REVIEW', payload: { projectName: task.project_name, taskTitle: task.title, actor, actorName: actor.displayName, status: 'รอตรวจ' } });
      return { id: task.id, status: 'pending_review', reviewHistory: history };
    });
  }

  async function reviewTask({ actorId, taskId, body = {}, onTransactionStage }) {
    const action = body.action;
    if (!['approve', 'request_revision'].includes(action)) throw new AppError('การดำเนินการตรวจงานไม่ถูกต้อง', 400);
    const reason = action === 'request_revision' ? text(body.reason, 'เหตุผลการแก้ไข', 2000, true) : text(body.reason, 'หมายเหตุ', 2000);
    return withTx(async (conn) => {
      const task = await lockTask(conn, taskId);
      if (task.status !== 'pending_review') throw new AppError('งานนี้ไม่ได้อยู่ระหว่างรอตรวจ', 409);
      const timestamp = now();
      const history = [...jsonArray(task.review_history), { action: action === 'approve' ? 'approved' : 'changes_requested', actorId, reviewerId: task.reviewer_id, reason: reason || '', timestamp }];
      const status = action === 'approve' ? 'completed' : 'in_progress';
      await conn.execute('UPDATE tasks SET status = ?, progress = ?, review_history = ?, review_last_reason = ?, updated_at = NOW() WHERE id = ?', [status, action === 'approve' ? 100 : 0, JSON.stringify(history), reason, task.id]);
      const eventType = action === 'approve' ? 'task_review_approved' : 'task_changes_requested';
      await addActivity(conn, { projectId: task.project_id, taskId: task.id, actorId, type: eventType, description: action === 'approve' ? 'อนุมัติงาน “' + task.title + '”' : 'ขอให้แก้ไขงาน “' + task.title + '”', meta: { reason: reason || '' } });
      await notify(conn, { userId: task.assignee_id, title: action === 'approve' ? 'งานได้รับการอนุมัติ' : 'กรุณาแก้ไขงาน', message: action === 'approve' ? '“' + task.title + '” ผ่านการตรวจแล้ว' : '“' + task.title + '”: ' + reason, projectId: task.project_id, taskId: task.id });
      const eventId = 'workflow-task-' + task.id + '-' + action + '-' + history.length;
      const centralEventType = action === 'approve' ? 'TASK_APPROVED' : 'TASK_REVISION_REQUESTED';
      await telegramEvent(conn, { task, recipientUserId: task.assignee_id, eventType: centralEventType, eventId });
      const actor = await actorSnapshot(conn, actorId);
      await centralEvent(conn, { eventId, eventType: centralEventType, payload: { projectName: task.project_name, taskTitle: task.title, actor, actorName: actor.displayName, status: status === 'completed' ? 'อนุมัติแล้ว' : 'ขอแก้ไข', reason } });
      return { id: task.id, status, reviewLastReason: reason || null, reviewHistory: history };
    }, onTransactionStage);
  }

  return { createProject, createTask, listMine, listForReview, submitTask, reviewTask };
}

module.exports = { createWorkflowService };
