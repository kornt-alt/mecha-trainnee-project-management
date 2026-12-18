// Verifies personal calendar storage is CRUD-safe and isolated by user.
import { addPersonalEvent, deletePersonalEvent, readPersonalEvents, updatePersonalEvent } from './personalCalendarEvents';

beforeEach(() => localStorage.clear());

test('personal event CRUD validates fields and isolates users', () => {
  const first = addPersonalEvent('user-a', { date: '2026-04-02', title: 'A', description: 'Note', color: '#123456' });
  expect(first).toMatchObject({ title: 'A', color: '#123456' });
  expect(readPersonalEvents('user-b')).toEqual([]);
  expect(addPersonalEvent('user-a', { date: '2026-02-30', title: 'bad', color: '#123456' })).toBeNull();
  expect(updatePersonalEvent('user-b', first.id, { date: '2026-04-02', title: 'stolen', color: '#ffffff' })).toBe(false);
  expect(updatePersonalEvent('user-a', first.id, { date: '2026-04-03', title: 'Updated', color: '#abcdef' })).toBe(true);
  expect(readPersonalEvents('user-a')[0]).toMatchObject({ date: '2026-04-03', title: 'Updated', color: '#abcdef' });
  expect(deletePersonalEvent('user-b', first.id)).toBe(false);
  expect(deletePersonalEvent('user-a', first.id)).toBe(true);
  expect(readPersonalEvents('user-a')).toEqual([]);
});

test('supports multiple personal events on one date', () => {
  addPersonalEvent('user-a', { date: '2026-04-02', title: 'A', color: '#123456' });
  addPersonalEvent('user-a', { date: '2026-04-02', title: 'B', color: '#654321' });
  expect(readPersonalEvents('user-a')).toHaveLength(2);
});

test('reload preserves selected event colors and normalizes missing or invalid colors', () => {
  addPersonalEvent('user-a', { date: '2026-04-02', title: 'Colored', color: '#12abef' });
  localStorage.setItem('mecha.personal-calendar.v1.user-a', JSON.stringify([
    { id: 'legacy-missing', date: '2026-04-02', title: 'Legacy missing' },
    { id: 'legacy-invalid', date: '2026-04-02', title: 'Legacy invalid', color: 'coral' },
  ]));
  expect(readPersonalEvents('user-a')).toEqual([
    expect.objectContaining({ id: 'legacy-missing', color: '#7c3aed' }),
    expect.objectContaining({ id: 'legacy-invalid', color: '#7c3aed' }),
  ]);
});
