// frontend/src/utils/registration.js — ตรวจฟอร์มสมัครใช้งาน (pure, มีเทส) · กฎเดียวกับ backend/routes/auth.js POST /auth/register
//
// คืน { field: 'ข้อความไทย' } เฉพาะช่องที่ผิด — object ว่าง = ส่งได้

export const REGISTER_MIN_PASSWORD = 6; // ต้องตรงกับ backend/services/auth.js MIN_PASSWORD
export const REGISTER_MAX_USERID = 20; // ตรงกับ VARCHAR(20) ของ users.userid
export const REGISTER_MAX_RFID = 50; // ตรงกับ VARCHAR(50) ของ users.rfid

export const normalizeUserid = (value) => String(value ?? '').trim().toLowerCase();

// rfid = รหัสบัตรจากเครื่องอ่าน (ไม่บังคับ)
export function validateRegistration({ userid, name, password, confirm, departmentId, rfid } = {}) {
  const errors = {};
  const id = normalizeUserid(userid);
  if (!id) errors.userid = 'กรอกรหัสพนักงาน';
  else if (id.length > REGISTER_MAX_USERID) errors.userid = `รหัสพนักงานยาวได้ไม่เกิน ${REGISTER_MAX_USERID} ตัว`;
  else if (/\s/.test(id)) errors.userid = 'รหัสพนักงานห้ามมีช่องว่าง';
  if (!String(name ?? '').trim()) errors.name = 'กรอกชื่อ-นามสกุล';
  if (!departmentId) errors.departmentId = 'เลือก Section ที่สังกัด';
  if (String(password ?? '').length < REGISTER_MIN_PASSWORD) errors.password = `รหัสผ่านต้องยาวอย่างน้อย ${REGISTER_MIN_PASSWORD} ตัว`;
  if (!errors.password && password !== confirm) errors.confirm = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน';
  if (String(rfid ?? '').trim().length > REGISTER_MAX_RFID) errors.rfid = `รหัสบัตรยาวได้ไม่เกิน ${REGISTER_MAX_RFID} ตัว — ล้างช่องแล้วแตะบัตรใหม่ครั้งเดียว`;
  return errors;
}

// รายการ Section จัดกลุ่มตาม Division สำหรับ <optgroup> — org = ผลของ GET /org
export function sectionGroups(org) {
  const sections = org?.sections || [];
  const groups = (org?.divisions || []).map((division) => ({
    id: division.id, name: division.name,
    sections: sections.filter((section) => String(section.divisionId) === String(division.id)),
  })).filter((group) => group.sections.length);
  const loose = sections.filter((section) => !(org?.divisions || []).some((division) => String(division.id) === String(section.divisionId)));
  if (loose.length) groups.push({ id: 'other', name: 'อื่น ๆ', sections: loose });
  return groups;
}
