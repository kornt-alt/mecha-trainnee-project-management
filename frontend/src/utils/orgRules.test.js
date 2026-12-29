// frontend/src/utils/orgRules.test.js — เทสกฎแก้โครงองค์กร (ข้อความต้องตรงกับ backend/routes/org.js)
import { applyOrgSave, nextOrgId, orgDeleteBlocker, validateOrgItem } from './orgRules';

const org = {
  divisions: [{ id: 'div-1', name: 'Engineering' }, { id: 'div-2', name: 'ว่าง' }],
  sections: [{ id: 'dept-1', name: 'A', divisionId: 'div-1' }, { id: 'dept-2', name: 'B', divisionId: 'div-1' }],
  teams: [{ id: 'team-001', name: 'IT', sectionId: 'dept-1', memberEmployeeIds: ['emp-1'] }],
};

test('id ถัดไปต่อจากเลขมากสุด ตามรูปแบบเดิม', () => {
  expect(nextOrgId('divisions', org.divisions)).toBe('div-3');
  expect(nextOrgId('teams', org.teams)).toBe('team-002');
  expect(nextOrgId('sections', [])).toBe('dept-1');
});

test('ตรวจชื่อ / Division / Section ที่อ้างถึง', () => {
  expect(validateOrgItem('divisions', { name: ' ' }, org)).toBe('ชื่อห้ามว่าง');
  expect(validateOrgItem('sections', { name: 'S', divisionId: 'nope' }, org)).toBe('เลือก Division ที่มีอยู่');
  expect(validateOrgItem('teams', { name: 'T', sectionId: 'dept-2' }, org)).toBeNull();
  expect(validateOrgItem('sections', { name: 'แก้ชื่อ' }, org, true)).toBeNull(); // แก้บางช่องไม่ต้องส่ง Division
});

test('ลบไม่ได้เมื่อยังมีของอ้างถึง — ข้อความบอกจำนวน', () => {
  expect(orgDeleteBlocker('divisions', 'div-1', { org })).toBe('ลบ Division นี้ไม่ได้ — ยังมี Section ข้างใต้ 2 (ย้ายหรือลบออกก่อน)');
  expect(orgDeleteBlocker('divisions', 'div-2', { org })).toBeNull();
  const employees = [{ id: 'emp-1', departmentId: 'dept-2' }, { id: 'emp-2', sectionIds: ['dept-1'] }];
  expect(orgDeleteBlocker('sections', 'dept-1', { org, employees, projects: [{ departmentId: 'dept-1' }] }))
    .toBe('ลบ Section นี้ไม่ได้ — ยังมี ทีม 1 · ผู้ใช้ที่สังกัด 1 · โปรเจกต์ 1 (ย้ายหรือลบออกก่อน)');
  expect(orgDeleteBlocker('teams', 'team-001', { org })).toBeNull(); // ลบทีม = สมาชิกภาพหายไปด้วย
});

test('เพิ่ม / แก้ คืน org ใหม่ ไม่แก้ของเดิม', () => {
  const added = applyOrgSave('sections', { name: ' C ', divisionId: 'div-2' }, org);
  expect(added.id).toBe('dept-3');
  expect(added.org.sections.at(-1)).toEqual({ id: 'dept-3', code: '', name: 'C', divisionId: 'div-2' });
  expect(org.sections).toHaveLength(2);
  const renamed = applyOrgSave('teams', { id: 'team-001', name: 'IT ใหม่' }, org);
  expect(renamed.org.teams[0]).toEqual({ id: 'team-001', name: 'IT ใหม่', sectionId: 'dept-1', memberEmployeeIds: ['emp-1'] });
});
