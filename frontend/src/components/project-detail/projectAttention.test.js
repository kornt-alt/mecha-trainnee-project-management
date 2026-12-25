// Covers the Project Workspace attention categories and deadline boundaries.
import { buildAttention } from './projectAttention';

test('uses one category per task and includes today through day seven', () => {
  const tasks = [
    { id: 'seven', dueDate: '2026-03-09' },
    { id: 'eight', dueDate: '2026-03-10' },
    { id: 'today', dueDate: '2026-03-02' },
    { id: 'overdue-review', status: 'pending_review', dueDate: '2026-03-01' },
    { id: 'blocked', blocked: { reason: 'Waiting' }, dueDate: '2026-03-01' },
    { id: 'review', status: 'pending_review', blocked: { reason: 'Waiting' }, dueDate: '2026-03-03' },
    { id: 'completed', status: 'completed', dueDate: '2026-03-02' },
    { id: 'missing' },
    { id: 'invalid', dueDate: '2026-02-30' },
    { id: 'invalid-review', status: 'pending_review', dueDate: 'invalid' },
  ];
  const items = buildAttention(tasks, '2026-03-02');
  expect(items.map(({ task, kind }) => [task.id, kind])).toEqual([
    ['blocked', 'ติดปัญหา'], ['overdue-review', 'เลยกำหนด'],
    ['review', 'รอตรวจ'], ['invalid-review', 'รอตรวจ'],
    ['today', 'ใกล้ครบกำหนด'], ['seven', 'ใกล้ครบกำหนด'],
  ]);
  expect(items.find(({ task }) => task.id === 'invalid-review').detail).toBe('รอการตรวจสอบ');
});
