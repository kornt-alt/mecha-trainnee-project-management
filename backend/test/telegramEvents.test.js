// backend/test/telegramEvents.test.js — เหตุการณ์ของงาน → คิว Telegram · Telegram พังต้องไม่ทำให้บันทึกงานไม่ได้
'use strict';

require('./helpers/testEnv');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTelegramEvents, TASK_EVENT_MAP } = require('../services/telegramEvents');
const { ACTIONS } = require('../services/taskRules');
const { createCentralTelegramRoutingService } = require('../services/centralTelegramRoutingService');

const TASK = { id: 9, title: 'งาน A', status: 'pending_review', project_id: 3, due_date: '2026-12-20', project_name: 'โปรเจกต์ X', assignee_name: 'สมชาย' };
const USER = { userid: 'emp-005', role: 'MANAGEMENT' };

const setup = (options = {}) => {
  const log = { sql: [], central: [], personal: [], warn: [] };
  const conn = { query: async (sql) => {
    log.sql.push(sql);
    if (sql.includes('FROM tasks t')) return [[options.task === undefined ? TASK : options.task]];
    if (sql.includes('FROM users')) return [[{ name: 'วิชัย' }]];
    return [{}];
  } };
  const events = createTelegramEvents({
    enabled: () => options.enabled !== false,
    central: { enqueueEvent: async (_c, e) => { if (options.error) throw options.error; log.central.push(e); } },
    personal: { enqueueTelegramDelivery: async (e) => { log.personal.push(e); } },
    logger: { warn: (m) => log.warn.push(m) },
  });
  return { log, conn, events };
};
const submit = { taskId: 9, events: [{ type: 'task_review_submitted_by_project_lead' }], recipients: ['emp-002', 'emp-002'] };

test('ส่งตรวจ → Bot กลาง 1 รายการ + ส่วนตัวคนละ 1 รายการ (id เดียวกัน ไม่ซ้ำคน)', async () => {
  const { log, conn, events } = setup();
  await events.taskEvents(conn, USER, submit);
  assert.equal(log.central.length, 1);
  assert.equal(log.central[0].eventType, 'TASK_SUBMITTED_FOR_REVIEW');
  assert.equal(log.central[0].payload.actor.role, 'MANAGEMENT');
  assert.equal(log.central[0].payload.status, 'รอตรวจ');
  assert.deepEqual(log.personal.map((p) => [p.recipientUserId, p.eventId]), [['emp-002', log.central[0].eventId]]);
  assert.ok(log.central[0].eventId.length <= 100, 'telegram_deliveries.event_id ยาวได้ 100');
  await events.taskEvents(conn, USER, submit);
  assert.notEqual(log.central[0].eventId, log.central[1].eventId, 'ส่งตรวจรอบสองต้องไม่ถูกมองว่าซ้ำ');
});

test('เหตุการณ์ที่ไม่อยู่ใน map / ยังไม่ตั้งกุญแจ → ไม่แตะ DB เลย', async () => {
  const off = setup({ enabled: false });
  await off.events.taskEvents(off.conn, USER, submit);
  await off.events.projectCreated(off.conn, USER, { projectId: 1, name: 'P' });
  const other = setup();
  await other.events.taskEvents(other.conn, USER, { taskId: 9, events: [{ type: 'task_blocked' }, { type: 'checklist_updated' }], recipients: [] });
  assert.deepEqual([...off.log.sql, ...other.log.sql], []);
});

test('คิว Telegram พัง (เช่นยังไม่ db:apply) → ย้อนถึง savepoint แล้วบันทึกงานต่อได้', async () => {
  const { log, conn, events } = setup({ error: Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }) });
  await events.taskEvents(conn, USER, submit);
  assert.equal(log.sql.at(-1), 'ROLLBACK TO SAVEPOINT telegram_enqueue');
  assert.match(log.warn[0], /ER_NO_SUCH_TABLE/);
});

test('deadlock / lock timeout ต้องโยนต่อ ไม่กลืน', async () => {
  for (const code of ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']) {
    const { conn, events } = setup({ error: Object.assign(new Error(code), { code }) });
    await assert.rejects(events.taskEvents(conn, USER, submit), { code });
  }
});

test('map ตรงกับ activity ที่ taskRules สร้างจริง', () => {
  const source = fs.readFileSync(path.join(__dirname, '../services/taskRules.js'), 'utf8');
  assert.ok(Object.keys(ACTIONS).length);
  for (const type of Object.keys(TASK_EVENT_MAP)) assert.ok(source.includes(`'${type}'`), type);
});

test('Bot กลางเก็บ role MANAGEMENT ใน payload และรับเหตุการณ์โอนงาน', async () => {
  const inserts = [];
  const conn = { execute: async (sql, params) => {
    if (sql.startsWith('SELECT')) return [[{ id: 1, display_name: 'T', chat_id: '-100123', message_thread_id: 5, destination_version: 1, bot_version: 1, bot_status: 'connected' }]];
    inserts.push(params); return [{}];
  } };
  await createCentralTelegramRoutingService().enqueueEvent(conn, { eventId: 'e1', eventType: 'TASK_REASSIGNED', payload: { actor: { displayName: 'ก', userId: 'emp-005', role: 'MANAGEMENT' } } });
  assert.equal(JSON.parse(inserts[0].at(-1)).actor.role, 'MANAGEMENT');
});

test('schema: ทุกตาราง telegram สร้างซ้ำได้ และอยู่ในลิสต์ล้างของ seed / reset', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const tables = [...read('db/schema.sql').matchAll(/CREATE TABLE (IF NOT EXISTS )?(\w*telegram\w*)/g)];
  assert.equal(tables.length, 14);
  for (const [, guard, name] of tables) {
    assert.ok(guard, name);
    for (const script of ['scripts/seedMock.js', 'scripts/resetForTrial.js']) assert.ok(read(script).includes(`'${name}'`), `${script}: ${name}`);
  }
});

test('taskFlow.commit ส่งเหตุการณ์ + ผู้รับชุดเดียวกับแจ้งเตือนในเว็บ (ตัดตัวเองออก ยกเว้น force)', async () => {
  const telegram = require('../services/telegramEvents');
  const { commit } = require('../services/taskFlow');
  const original = telegram.taskEvents;
  const calls = [];
  telegram.taskEvents = async (_conn, _user, arg) => { calls.push(arg); };
  const conn = { query: async (sql) => (sql.includes('SELECT name') ? [[{ name: 'ก' }]] : [{}]) };
  const run = (type, notifications) => commit(conn, { userid: 'a' }, { taskId: 9, projectId: 3, title: 'งาน' }, { events: [{ type, description: '' }], notifications }, { resetClosure: false });
  try {
    await run('task_review_approved', [{ userid: 'a', title: 'x' }, { userid: 'b', title: 'x' }]);
    await run('task_assignee_changed', [{ userid: 'a', title: 'x', force: true }, { userid: 'c', title: 'x', force: true }]);
  } finally { telegram.taskEvents = original; }
  assert.deepEqual(calls.map((c) => [c.taskId, c.events[0].type, c.recipients]), [[9, 'task_review_approved', ['b']], [9, 'task_assignee_changed', ['a', 'c']]]);
});
