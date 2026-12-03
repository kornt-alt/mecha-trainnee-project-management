// frontend/src/utils/departmentAbbreviations.test.js — ป้ายย่อแผนกบนบัตรพนักงาน
// (รหัสต้องมาจาก MOCK_DEPARTMENTS เท่านั้น ไม่ประดิษฐ์ขึ้นใหม่)
import { MOCK_DEPARTMENTS } from '../data/mockData';
import { abbreviateDepartment, DEPARTMENT_ABBREVIATIONS } from './departmentAbbreviations';

test('maps every department to the code defined in MOCK_DEPARTMENTS', () => {
  expect(abbreviateDepartment('PRODUCTION ENGINEER')).toBe('PE');
  expect(abbreviateDepartment('Electrical & Control')).toBe('EC');
  expect(abbreviateDepartment('Mechanical')).toBe('MECH');
  expect(abbreviateDepartment('Quality Assurance')).toBe('QA');
  expect(abbreviateDepartment('Documentation & Training')).toBe('DOC');
  expect(abbreviateDepartment('Materials & Supply Chain')).toBe('MSC');
});

test('cannot drift from the department table in mockData', () => {
  // Guards against mockData.js being edited without the card following along.
  for (const department of MOCK_DEPARTMENTS) {
    expect(abbreviateDepartment(department.name)).toBe(department.code);
  }
});

test('the table holds exactly the departments, not unrelated named entries', () => {
  // mockData.js also defines teams with `name`/`code`; only departments may reach the card.
  expect(Object.keys(DEPARTMENT_ABBREVIATIONS)).toHaveLength(MOCK_DEPARTMENTS.length);
  expect(abbreviateDepartment('MSE')).toBe('MSE');
  expect(abbreviateDepartment('MECHA1')).toBe('MECHA1');
});

test('ignores case and irregular spacing', () => {
  expect(abbreviateDepartment('production engineer')).toBe('PE');
  expect(abbreviateDepartment('  Electrical   &   Control ')).toBe('EC');
  expect(abbreviateDepartment('MECHANICAL')).toBe('MECH');
});

test('returns unknown departments trimmed, preserving their casing', () => {
  expect(abbreviateDepartment('  Head of R&D  ')).toBe('Head of R&D');
  expect(abbreviateDepartment('Chief Happiness Office')).toBe('Chief Happiness Office');
});

test('handles missing or empty input without throwing', () => {
  expect(abbreviateDepartment('')).toBe('');
  expect(abbreviateDepartment('   ')).toBe('');
  expect(abbreviateDepartment(null)).toBe('');
  expect(abbreviateDepartment(undefined)).toBe('');
  expect(abbreviateDepartment(0)).toBe('');
});

test('does not leak Object.prototype members as codes', () => {
  for (const department of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
    const result = abbreviateDepartment(department);
    expect(typeof result).toBe('string');
    expect(result).toBe(department);
  }
});
