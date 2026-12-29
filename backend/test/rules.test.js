// backend/test/rules.test.js — unit test ของกฎ pure (ไม่แตะ DB): taskRules / checklistDiff / projectRules / visibility / gitWebhook
//
// รัน: npm test  (node:test ในตัว Node — ไม่ต้องลง dependency) · ไม่ต้องมี .env (ตั้งค่าหลอกให้ config/env.js ไม่ exit)
'use strict';

process.env.DB_HOST = process.env.DB_HOST || 'x';
process.env.DB_USER = process.env.DB_USER || 'x';
process.env.DB_NAME = process.env.DB_NAME || 'x';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../services/taskRules');
const { diffChecklist, applyOps } = require('../services/checklistDiff');
const { parseProjectBody, closureTransition, reopenClosure, autoProjectStatus } = require('../services/projectRules');
const { visibleWhere, manageWhere } = require('../services/visibility');
const git = require('../services/gitWebhook');

const baseTask = (over = {}) => ({
  id: 1, title: 'งาน', status: 'not_started', assigneeId: 'a', reviewerId: 'r', collaborators: ['c'],
  progress: 0, statusHistory: [{ status: 'not_started' }], reviewHistory: [], assignmentHistory: [], checklist: [], dueDate: '2027-01-01', ...over,
});
const ctxOf = (actor, task, role = {}) => ({
  task, actor, role: { isOwner: false, isLead: false, ownsByScope: false, ...role },
  members: new Set(['o', 'l', 'a', 'r', 'c', 'm']), canManage: !!(role.isOwner || role.isLead || role.ownsByScope), projectId: 9, now: '2026-11-30T00:00:00.000Z',
});
const status = (fn) => { try { fn(); return 200; } catch (e) { return e.status; } };

test('start: ผู้รับผิดชอบ / ผู้ร่วมงาน / Owner เริ่มได้ · สมาชิกอื่นไม่ได้', () => {
  const t = baseTask();
  assert.equal(rules.applyAction('start', ctxOf('a', t)).fields.status, 'in_progress');
  assert.equal(rules.applyAction('start', ctxOf('c', t)).events[0].type, 'task_started');
  assert.equal(rules.applyAction('start', ctxOf('o', t, { isOwner: true })).events[0].type, 'task_started_by_project_lead');
  assert.equal(status(() => rules.applyAction('start', ctxOf('m', t))), 403);
});

test('submit → แจ้งผู้ตรวจ + ต่อ statusHistory + ล้าง blocked', () => {
  const out = rules.applyAction('submit', ctxOf('a', baseTask({ status: 'in_progress' })));
  assert.equal(out.fields.status, 'pending_review');
  assert.equal(out.fields.status_history.length, 2);
  assert.equal(out.fields.blocked_at, null);
  assert.deepEqual(out.notifications, [{ userid: 'r', title: 'มีงานรอคุณตรวจ' }]);
});

test('รอตรวจ: แก้รายละเอียดไม่ได้ · ขอแก้ต้องมีเหตุผลและเป็นผู้ตรวจ', () => {
  const t = baseTask({ status: 'pending_review', reviewSubmittedBy: 'a' });
  assert.equal(status(() => rules.patchDetails(ctxOf('a', t), { title: 'x' })), 409);
  assert.equal(status(() => rules.applyAction('request-changes', ctxOf('r', t), {})), 400);
  assert.equal(status(() => rules.applyAction('request-changes', ctxOf('o', t, { isOwner: true }), { reason: 'x' })), 403);
  assert.equal(rules.applyAction('request-changes', ctxOf('r', t), { reason: 'x' }).fields.status, 'in_progress');
  assert.equal(rules.applyAction('withdraw', ctxOf('a', t), { reason: 'x' }).fields.status, 'in_progress');
});

test('งานตรวจเองจบด้วย complete · งานปกติ complete ไม่ได้', () => {
  const self = baseTask({ status: 'in_progress', reviewerId: 'a' });
  const out = rules.applyAction('complete', ctxOf('a', self));
  assert.equal(out.fields.status, 'completed');
  assert.equal(out.fields.review_history.length, 2);
  assert.equal(status(() => rules.applyAction('complete', ctxOf('a', baseTask({ status: 'in_progress' })))), 409);
});

test('reopen-completed: O / L + เหตุผล → กำลังทำ · คนอื่น 403 · ไม่ใช่งานเสร็จ 409', () => {
  const done = baseTask({ status: 'completed', progress: 100, statusHistory: [{ status: 'completed' }],
    checklist: [{ id: 1, completed: true }, { id: 2, completed: false }] });
  const out = rules.applyAction('reopen-completed', ctxOf('o', done, { isOwner: true }), { reason: 'กดเสร็จผิด' });
  assert.equal(out.fields.status, 'in_progress');
  assert.equal(out.fields.status_history.at(-1).status, 'in_progress');
  assert.equal(out.fields.progress, 50);
  assert.equal(out.events[0].type, 'task_reopened_after_completion');
  assert.deepEqual(out.notifications.map((n) => n.userid), ['a']);
  assert.equal(rules.applyAction('reopen-completed', ctxOf('l', done, { isLead: true }), { reason: 'x' }).fields.status, 'in_progress');
  assert.equal(rules.applyAction('reopen-completed', ctxOf('x', done, { ownsByScope: true }), { reason: 'x' }).fields.status, 'in_progress');
  assert.equal(status(() => rules.applyAction('reopen-completed', ctxOf('a', done), { reason: 'x' })), 403);
  assert.equal(status(() => rules.applyAction('reopen-completed', ctxOf('r', done), { reason: 'x' })), 403);
  assert.equal(status(() => rules.applyAction('reopen-completed', ctxOf('o', done, { isOwner: true }), {})), 400);
  assert.equal(status(() => rules.applyAction('reopen-completed', ctxOf('o', baseTask({ status: 'in_progress' }), { isOwner: true }), { reason: 'x' })), 409);
});

test('reassign: O/L + เหตุผล · งานตรวจเองผู้ตรวจย้ายตาม · แจ้งทั้งสองฝั่ง', () => {
  const t = baseTask({ status: 'in_progress', reviewerId: 'a' });
  assert.equal(status(() => rules.applyAction('reassign', ctxOf('a', t), { assigneeId: 'm', reason: 'x' })), 403);
  const out = rules.applyAction('reassign', ctxOf('l', t, { isLead: true }), { assigneeId: 'm', reason: 'ลาพักร้อน' });
  assert.equal(out.fields.reviewer_id, 'm');
  assert.equal(out.notifications.length, 2);
});

test('Management ในขอบเขต (ownsByScope) อนุมัติแทนได้', () => {
  const t = baseTask({ status: 'pending_review' });
  assert.equal(rules.applyAction('approve', ctxOf('x', t, { ownsByScope: true })).events[0].type, 'task_review_approved_by_project_lead');
});

test('เช็กลิสต์: ติ๊กข้อแรก → กำลังทำ · เอาติ๊กออกหมด → ยังไม่เริ่ม', () => {
  const t = baseTask();
  const effect = rules.checklistStatusEffect(ctxOf('a', t), [{ completed: false }], [{ completed: true }]);
  assert.equal(effect.fields.status, 'in_progress');
  const back = rules.checklistStatusEffect(ctxOf('a', baseTask({ status: 'in_progress' })), [{ completed: true }], [{ completed: false }]);
  assert.equal(back.fields.status, 'not_started');
});

test('checklistDiff: แก้รายการคนอื่นไม่ได้ (ยกเว้น Owner) · รายการใหม่ = insert', () => {
  const before = [{ id: 1, title: 'A', completed: false, ownerId: 'a', createdBy: 'a' }];
  assert.equal(status(() => diffChecklist(before, [{ id: 1, title: 'A', completed: true }], { actor: 'c', isOwner: false })), 403);
  const ops = diffChecklist(before, [{ id: 1, title: 'A', completed: true }, { id: 'tmp', title: 'B' }], { actor: 'a', isOwner: false });
  assert.equal(ops.updates[0].completed, true);
  assert.equal(ops.inserts[0].createdBy, 'a');
  assert.equal(applyOps(before, ops).length, 2);
  assert.equal(diffChecklist(before, [], { actor: 'o', isOwner: true }).deletes[0], 1);
});

test('checklistDiff: เจ้าของรายการ + กำหนดเสร็จ', () => {
  const allowedOwners = new Set(['o', 'a', 'c']);
  const before = [{ id: 1, title: 'A', completed: false, ownerId: 'a', createdBy: 'a', dueDate: null }];
  // เจ้าของเปลี่ยนเจ้าของ + ตั้งวันได้
  const ops = diffChecklist(before, [{ id: 1, title: 'A', ownerId: 'c', dueDate: '2027-01-15' }], { actor: 'a', isOwner: false, allowedOwners });
  assert.deepEqual(ops.updates[0], { id: 1, ownerId: 'c', dueDate: '2027-01-15' });
  // วันว่าง = null ไม่ถือว่าเปลี่ยน · วันผิดรูป = 400
  assert.equal(diffChecklist(before, [{ id: 1, title: 'A', dueDate: '' }], { actor: 'a', isOwner: false, allowedOwners }).updates.length, 0);
  assert.equal(status(() => diffChecklist(before, [{ id: 1, title: 'A', dueDate: '2027-13-40' }], { actor: 'a', isOwner: false, allowedOwners })), 400);
  // เจ้าของนอกโปรเจกต์ = 400 (ทั้งรายการเดิมและใหม่) · คนอื่นเปลี่ยนเจ้าของไม่ได้ = 403
  assert.equal(status(() => diffChecklist(before, [{ id: 1, title: 'A', ownerId: 'x' }], { actor: 'a', isOwner: false, allowedOwners })), 400);
  assert.equal(status(() => diffChecklist(before, [...before, { id: 't', title: 'B', ownerId: 'x' }], { actor: 'a', isOwner: false, allowedOwners })), 400);
  assert.equal(status(() => diffChecklist(before, [{ id: 1, title: 'A', ownerId: 'c' }], { actor: 'c', isOwner: false, allowedOwners })), 403);
  const ins = diffChecklist(before, [...before, { id: 't', title: 'B', ownerId: 'c', dueDate: '2027-02-01' }], { actor: 'a', isOwner: false, allowedOwners });
  assert.equal(ins.inserts[0].ownerId, 'c');
  assert.equal(ins.inserts[0].dueDate, '2027-02-01');
});

test('create: เช็กลิสต์ไม่ระบุเจ้าของ = ผู้รับผิดชอบ · เจ้าของนอกโปรเจกต์ / วันผิด = 400', () => {
  const body = { title: 'T', assigneeId: 'a', reviewerId: 'r', dueDate: '2027-01-31' };
  const ctx = ctxOf('o', null, { isOwner: true });
  const out = rules.create(ctx, { ...body, checklist: [{ title: 'x' }, { title: 'y', ownerId: 'c', dueDate: '2027-01-10' }] });
  assert.equal(out.checklist[0].ownerId, 'a');
  assert.deepEqual([out.checklist[1].ownerId, out.checklist[1].dueDate], ['c', '2027-01-10']);
  assert.equal(status(() => rules.create(ctx, { ...body, checklist: [{ title: 'x', ownerId: 'zz' }] })), 400);
  assert.equal(status(() => rules.create(ctx, { ...body, checklist: [{ title: 'x', dueDate: 'bad' }] })), 400);
});

test('projectRules: done ตรง ๆ ไม่ได้ · ช่วงวันที่ · ปิดโปรเจกต์ต้องงานครบ', () => {
  assert.equal(status(() => parseProjectBody({ status: 'done' }, { current: { status: 'in_progress' } })), 409);
  assert.equal(status(() => parseProjectBody({ name: 'x', startDate: '2027-02-01', dueDate: '2027-01-01' }, { isCreate: true })), 400);
  assert.equal(parseProjectBody({ name: 'x' }, { isCreate: true }).fields.visibility, 'private');
  const row = { team_lead_id: 'l', requires_deliverables: 0 };
  assert.equal(status(() => closureTransition('submit', { row, closure: null, facts: { taskStatuses: ['in_progress'], deliverableStatuses: [] }, now: 'n' })), 409);
  const sub = closureTransition('submit', { row, closure: null, facts: { taskStatuses: ['completed'], deliverableStatuses: [] }, actorId: 'o', now: 'n', projectName: 'P' });
  assert.equal(sub.closure.status, 'pending_approval');
  const ok = closureTransition('approve', { row, closure: sub.closure, facts: { taskStatuses: ['completed'], deliverableStatuses: [] }, actorId: 'l', now: 'n', projectName: 'P' });
  assert.equal(ok.status, 'done');
  // เพิ่มงานหลังปิด → closure กลับเป็น draft แล้วขอปิดใหม่ได้
  const reopened = reopenClosure(ok.closure, { actorId: 'a', now: 'n2' });
  assert.deepEqual(reopened, { status: 'draft', reopenedAt: 'n2', reopenedBy: 'a', lastClosedAt: 'n', lastClosedBy: 'l' });
  const again = closureTransition('submit', { row, closure: reopened, facts: { taskStatuses: ['completed', 'completed'], deliverableStatuses: [] }, actorId: 'o', now: 'n3', projectName: 'P' });
  assert.equal(again.closure.status, 'pending_approval');
});

test('autoProjectStatus: วางแผน ↔ กำลังดำเนินการตามงาน · พักไว้ / ยกเลิก / เสร็จแล้วไม่แตะ', () => {
  assert.equal(autoProjectStatus('planning', ['not_started', 'in_progress']), 'in_progress');
  assert.equal(autoProjectStatus('planning', ['not_started']), null);
  assert.equal(autoProjectStatus('planning', []), null);
  assert.equal(autoProjectStatus('in_progress', ['not_started', 'not_started']), 'planning');
  assert.equal(autoProjectStatus('in_progress', []), 'planning');
  assert.equal(autoProjectStatus('in_progress', ['completed']), null);
  for (const s of ['on_hold', 'cancelled', 'done']) assert.equal(autoProjectStatus(s, ['in_progress']), null);
});

test('visibility: placeholder เท่ากับจำนวน params · Management ไม่มีขอบเขต = กฎ USER', () => {
  const count = (q) => (q.sql.match(/\?/g) || []).length;
  const mgr = { userid: 'm', role: 'MANAGEMENT', scopeSectionIds: ['dept-1'] };
  for (const q of [visibleWhere(mgr), manageWhere(mgr), visibleWhere({ userid: 'u', role: 'USER' }), manageWhere(null)]) {
    assert.equal(count(q), q.params.length);
  }
  assert.deepEqual(visibleWhere({ userid: 'm', role: 'MANAGEMENT', scopeSectionIds: [] }), visibleWhere({ userid: 'm', role: 'USER' }));
  assert.equal(visibleWhere(null).sql, "p.visibility = 'public'");
  assert.equal(visibleWhere({ role: 'ADMIN' }).sql, '1 = 1');
});

test('gitWebhook: ลายเซ็นแต่ละเจ้า + หาเลขงาน', () => {
  const raw = Buffer.from('{"a":1}');
  const sig = git.hmac('s', raw);
  assert.equal(git.verify('github', { 'x-hub-signature-256': `sha256=${sig}` }, raw, 's'), true);
  assert.equal(git.verify('github', { 'x-hub-signature-256': 'sha256=00' }, raw, 's'), false);
  assert.equal(git.verify('gitea', { 'x-gitea-signature': sig }, raw, 's'), true);
  assert.equal(git.verify('gitlab', { 'x-gitlab-token': 's' }, raw, 's'), true);
  assert.equal(git.verify('github', {}, raw, ''), false);
  assert.deepEqual(git.extractTaskIds('fix #T-12 and task-7, Task #3, task 12'), [12, 7, 3]);
  assert.equal(git.normalizePush('gitlab', { project: { path_with_namespace: 'Grp/Repo' }, commits: [{ id: 'x', message: 'm' }] }).repoFullName, 'grp/repo');
});
