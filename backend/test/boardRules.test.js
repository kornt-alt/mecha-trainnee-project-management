// backend/test/boardRules.test.js — กฎสิทธิ์ / ทำความสะอาดข้อมูลบอร์ด Post-it
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../services/boardRules');

const board = {
  id: 'board-1', title: 'B', visibility: 'private', owner_id: 'emp-001', project_id: null, version: 3,
  collaborators: [{ userId: 'emp-002', role: 'edit' }, { userId: 'emp-003', role: 'view' }],
  data: { items: [{ id: 'i1' }] },
};
const u = (userid) => ({ userid });

test('เห็น: เจ้าของ / collaborator · คนอื่นไม่เห็นบอร์ดส่วนตัว · public เห็นทุกคนที่ login', () => {
  assert.equal(rules.canSee(board, u('emp-001')), true);
  assert.equal(rules.canSee(board, u('emp-003')), true);
  assert.equal(rules.canSee(board, u('emp-009')), false);
  assert.equal(rules.canSee({ ...board, visibility: 'public' }, u('emp-009')), true);
  assert.equal(rules.canSee({ ...board, visibility: 'public' }, null), false);
});

test('แก้: เจ้าของ / collaborator role edit เท่านั้น', () => {
  assert.equal(rules.canEdit(board, u('emp-001')), true);
  assert.equal(rules.canEdit(board, u('emp-002')), true);
  assert.equal(rules.canEdit(board, u('emp-003')), false);
  assert.equal(rules.canEdit({ ...board, visibility: 'public' }, u('emp-009')), false);
});

test('collaborators: รับ user (mock) / userId · ไม่ซ้ำ · ไม่รวมเจ้าของ · role ผิด = edit', () => {
  assert.deepEqual(
    rules.cleanCollaborators([{ user: 'EMP-002', role: 'view' }, { userId: 'emp-002' }, { userId: 'emp-001' }, { userId: 'emp-004', role: 'x' }, {}], 'emp-001'),
    [{ userId: 'emp-002', role: 'view' }, { userId: 'emp-004', role: 'edit' }],
  );
});

test('เนื้อหาเก็บเฉพาะ key ที่รู้จัก + viewport ที่ถูกต้อง · view มีสิทธิ์ของคนที่ขอ', () => {
  assert.deepEqual(rules.cleanData({ items: [1], hacker: 'x', viewport: { panX: '5', scale: -1 } }),
    { items: [1], groups: [], connectors: [], comments: [], viewport: { panX: 5, panY: 0, scale: 1 } });
  const v = rules.view(board, u('emp-003'));
  assert.equal(v.canEdit, false);
  assert.equal(v.isOwner, false);
  assert.deepEqual(v.items, [{ id: 'i1' }]);
  assert.equal(v.projectId, '');
  assert.equal(rules.cleanTitle('   '), 'Untitled board');
});
