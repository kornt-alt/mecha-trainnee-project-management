// backend/services/telegramEvents.js — แปลงเหตุการณ์ของงาน / โปรเจกต์ → คิวส่ง Telegram (Bot กลาง + Bot ส่วนตัว)
//
// เรียกใน transaction เดียวกับการบันทึก (services/taskFlow.js commit, routes/projects.js) — worker.js เป็นคนส่งจริงทีหลัง
// ⚠️ Telegram พังต้องไม่ทำให้บันทึกงานไม่ได้: ครอบด้วย SAVEPOINT แล้ว log อย่างเดียว
//    ยกเว้น deadlock / lock timeout ต้องโยนต่อ — DB อาจ rollback ทั้ง transaction ไปแล้ว กลืนไว้ = ตอบสำเร็จทั้งที่งานหาย
// ยังไม่ตั้งกุญแจ (.env) = ไม่แตะตาราง Telegram เลย ลงโค้ดก่อน db:apply ได้
'use strict';

const { randomUUID } = require('crypto');
const { isTelegramEnabled } = require('../middleware/telegramReady');
const { createCentralTelegramRoutingService } = require('./centralTelegramRoutingService');
const { createTelegramDeliveryService } = require('./telegramDeliveryService');

// activity type (services/taskRules.js) → ประเภทแจ้งเตือน · ไม่อยู่ในนี้ = ไม่ส่ง Telegram
const TASK_EVENT_MAP = Object.freeze({
  task_created: 'TASK_ASSIGNED',
  task_review_submitted: 'TASK_SUBMITTED_FOR_REVIEW',
  task_review_submitted_by_project_lead: 'TASK_SUBMITTED_FOR_REVIEW',
  task_review_approved: 'TASK_APPROVED',
  task_review_approved_by_project_lead: 'TASK_APPROVED',
  task_changes_requested: 'TASK_REVISION_REQUESTED',
  task_assignee_changed: 'TASK_REASSIGNED',
});
const STATUS_TEXT = { not_started: 'ยังไม่เริ่ม', in_progress: 'กำลังทำ', pending_review: 'รอตรวจ', completed: 'เสร็จแล้ว' };
const TRANSACTION_LOST = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

const createTelegramEvents = (deps = {}) => {
  const enabled = deps.enabled || isTelegramEnabled;
  const central = deps.central || createCentralTelegramRoutingService();
  const personal = deps.personal || createTelegramDeliveryService();
  const logger = deps.logger || console;

  const guarded = async (conn, fn) => {
    if (!enabled()) return;
    await conn.query('SAVEPOINT telegram_enqueue');
    try {
      await fn();
      await conn.query('RELEASE SAVEPOINT telegram_enqueue');
    } catch (err) {
      if (TRANSACTION_LOST.has(err?.code)) throw err;
      await conn.query('ROLLBACK TO SAVEPOINT telegram_enqueue');
      logger.warn(`[telegram] สร้างคิวส่งไม่สำเร็จ (บันทึกงานปกติ): ${err?.code || err?.message}`);
    }
  };

  const actorOf = async (conn, user) => {
    const [rows] = await conn.query('SELECT name FROM users WHERE userid = ?', [user.userid]);
    return { displayName: rows[0]?.name || String(user.userid), userId: String(user.userid), role: user.role };
  };

  // events = activity ที่เพิ่งบันทึก · recipients = userid ที่ได้แจ้งเตือนในเว็บจากการกระทำเดียวกัน (ตัดตัวเองออกแล้ว)
  const taskEvents = async (conn, user, { taskId, events = [], recipients = [] }) => {
    const mapped = events.filter((event) => TASK_EVENT_MAP[event.type]);
    if (!taskId || !mapped.length) return;
    await guarded(conn, async () => {
      const [[task]] = await conn.query(
        `SELECT t.id, t.title, t.status, t.project_id, DATE_FORMAT(t.due_date, '%Y-%m-%d') AS due_date,
                p.name AS project_name, u.name AS assignee_name
         FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.userid = t.assignee_id
         WHERE t.id = ?`, [Number(taskId)]);
      if (!task) return;
      const actor = await actorOf(conn, user);
      for (const event of mapped) {
        const eventType = TASK_EVENT_MAP[event.type];
        const eventId = `task-${task.id}-${randomUUID()}`;
        await central.enqueueEvent(conn, {
          eventId, eventType,
          payload: {
            projectName: task.project_name, taskTitle: task.title, actor, assigneeName: task.assignee_name || undefined,
            dueDate: task.due_date || undefined, status: STATUS_TEXT[task.status], reason: event.reason || undefined,
          },
        });
        for (const recipientUserId of new Set(recipients.map(String))) {
          await personal.enqueueTelegramDelivery({
            eventId, recipientUserId, eventType, connection: conn,
            payload: { taskId: task.id, projectId: task.project_id, taskTitle: task.title },
          });
        }
      }
    });
  };

  const projectCreated = (conn, user, { projectId, name }) => guarded(conn, async () => {
    await central.enqueueEvent(conn, {
      eventId: `project-${projectId}-created`, eventType: 'PROJECT_CREATED',
      payload: { projectName: name, actor: await actorOf(conn, user) },
    });
  });

  return { taskEvents, projectCreated };
};

module.exports = { ...createTelegramEvents(), createTelegramEvents, TASK_EVENT_MAP };
