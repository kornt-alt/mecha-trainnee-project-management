// frontend/src/utils/projectClosure.test.js — เทสกฎเปิดโปรเจกต์ใหม่ (ต้องได้ผลเดียวกับ backend rules.test.js)
import { reopenClosure } from './projectClosure';

test('reopenClosure: กลับเป็น draft และจำว่าเคยปิดเมื่อไหร่', () => {
  const closed = { status: 'closed', closedAt: 'n', closedBy: 'l', approvedAt: 'n', submittedAt: 'm' };
  expect(reopenClosure(closed, { actorId: 'a', now: 'n2' }))
    .toEqual({ status: 'draft', reopenedAt: 'n2', reopenedBy: 'a', lastClosedAt: 'n', lastClosedBy: 'l' });
  expect(reopenClosure(null, { actorId: 'a', now: 'n2' }).lastClosedAt).toBeNull();
});
