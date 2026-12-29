// frontend/src/utils/projectStatus.test.js — เทสสถานะโปรเจกต์อัตโนมัติ (ต้องได้ผลเดียวกับ backend rules.test.js)
import { autoProjectStatus, computedProjectStatus } from './projectStatus';

test('autoProjectStatus: วางแผน ↔ กำลังดำเนินการตามงาน · พักไว้ / ยกเลิก / เสร็จแล้วไม่แตะ', () => {
  expect(autoProjectStatus('planning', ['not_started', 'in_progress'])).toBe('in_progress');
  expect(autoProjectStatus('planning', ['not_started'])).toBeNull();
  expect(autoProjectStatus('planning', [])).toBeNull();
  expect(autoProjectStatus('in_progress', ['not_started', 'not_started'])).toBe('planning');
  expect(autoProjectStatus('in_progress', [])).toBe('planning');
  expect(autoProjectStatus('in_progress', ['completed'])).toBeNull();
  ['on_hold', 'cancelled', 'done'].forEach((s) => expect(autoProjectStatus(s, ['in_progress'])).toBeNull());
});

test('computedProjectStatus: ค่าที่แสดงในตัวเลือกอัตโนมัติ', () => {
  expect(computedProjectStatus(['pending_review'])).toBe('in_progress');
  expect(computedProjectStatus(['not_started'])).toBe('planning');
  expect(computedProjectStatus([])).toBe('planning');
});
