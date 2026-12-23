// Verifies private Personal Event preset and recent-color persistence.
import {
  addPersonalEventPreset,
  deletePersonalEventPreset,
  readPersonalEventPresets,
  readPersonalRecentColors,
  rememberPersonalColor,
  updatePersonalEventPreset,
} from './personalCalendarPreferences';

beforeEach(() => localStorage.clear());

test('stores complete date-free presets with validated CRUD and user isolation', () => {
  const preset = addPersonalEventPreset('user/a', { name: 'Doctor', title: 'Appointment', color: '#AA0055', description: 'Checkup', date: '2026-01-01' });
  expect(preset).toMatchObject({ name: 'Doctor', title: 'Appointment', color: '#aa0055', description: 'Checkup' });
  expect(preset).not.toHaveProperty('date');
  expect(addPersonalEventPreset('user/a', { name: ' doctor ', title: 'Other', color: '#ffffff' })).toBeNull();
  expect(addPersonalEventPreset('user/a', { name: '', title: 'Other', color: '#ffffff' })).toBeNull();
  expect(readPersonalEventPresets('user/a')).toHaveLength(1);
  expect(readPersonalEventPresets('user-b')).toEqual([]);
  expect(updatePersonalEventPreset('user/a', preset.id, { ...preset, name: 'Clinic', title: 'New visit' })).toBe(true);
  expect(readPersonalEventPresets('user/a')[0]).toMatchObject({ name: 'Clinic', title: 'New visit' });
  expect(deletePersonalEventPreset('user/a', preset.id)).toBe(true);
  expect(readPersonalEventPresets('user/a')).toEqual([]);
  expect(localStorage.getItem('mecha.personal-calendar-presets.v1.user%2Fa')).not.toBeNull();
});

test('persists normalized unique recent colors in most-recent-first order per user', () => {
  rememberPersonalColor('a', '#AA0055');
  rememberPersonalColor('a', '#123456');
  rememberPersonalColor('a', '#aa0055');
  expect(readPersonalRecentColors('a')).toEqual(['#aa0055', '#123456']);
  expect(readPersonalRecentColors('b')).toEqual([]);
  expect(JSON.parse(localStorage.getItem('mecha.personal-calendar-recent-colors.v1.a'))).toEqual(['#aa0055', '#123456']);
});
