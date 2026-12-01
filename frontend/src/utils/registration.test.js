// frontend/src/utils/registration.test.js — เทสกฎฟอร์มสมัครใช้งาน
import { validateRegistration, sectionGroups, normalizeUserid } from './registration';

const valid = { userid: ' EMP-123 ', name: 'สมชาย ใจดี', password: 'secret1', confirm: 'secret1', departmentId: 'dept-1' };

test('ข้อมูลครบ = ไม่มี error', () => {
  expect(validateRegistration(valid)).toEqual({});
  expect(normalizeUserid(valid.userid)).toBe('emp-123');
});

test('ช่องว่าง / สั้น / ไม่ตรง', () => {
  const errors = validateRegistration({ userid: '', name: ' ', password: '123', confirm: '', departmentId: '' });
  expect(Object.keys(errors).sort()).toEqual(['departmentId', 'name', 'password', 'userid']);
  expect(validateRegistration({ ...valid, confirm: 'other' })).toEqual({ confirm: 'รหัสผ่านทั้งสองช่องไม่ตรงกัน' });
});

test('รหัสพนักงานยาวเกิน / มีช่องว่าง', () => {
  expect(validateRegistration({ ...valid, userid: 'x'.repeat(21) }).userid).toMatch('ไม่เกิน 20');
  expect(validateRegistration({ ...valid, userid: 'emp 1' }).userid).toMatch('ช่องว่าง');
});

test('รหัสบัตรไม่บังคับ แต่ยาวเกิน 50 ไม่ได้ (แตะซ้ำหลายครั้งต่อกัน)', () => {
  expect(validateRegistration({ ...valid, rfid: '' })).toEqual({});
  expect(validateRegistration({ ...valid, rfid: '0012345678' })).toEqual({});
  expect(validateRegistration({ ...valid, rfid: '1'.repeat(51) }).rfid).toMatch('ไม่เกิน 50');
});

test('sectionGroups จัดกลุ่มตาม Division + Section ที่ไม่มี Division ไปกลุ่มอื่น ๆ', () => {
  const groups = sectionGroups({
    divisions: [{ id: 'div-1', name: 'Engineering' }, { id: 'div-2', name: 'ว่าง' }],
    sections: [{ id: 'dept-1', name: 'A', divisionId: 'div-1' }, { id: 'dept-9', name: 'Z', divisionId: null }],
  });
  expect(groups.map((group) => [group.name, group.sections.map((section) => section.id)])).toEqual([
    ['Engineering', ['dept-1']], ['อื่น ๆ', ['dept-9']],
  ]);
});
