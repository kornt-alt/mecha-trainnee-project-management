// frontend/src/utils/orgRules.js — กฎแก้โครงองค์กร Division → Section → ทีม (pure, มีเทส) สำหรับโหมด mock
//
// กฎ / ข้อความเดียวกับ backend/routes/org.js + db/orgAdmin.js (โหมด api server ตัดสิน) · แก้ที่หนึ่งต้องแก้อีกที่
// org = { divisions, sections, teams } · kind = 'divisions' | 'sections' | 'teams'

export const ORG_KINDS = {
  divisions: { label: 'Division', prefix: 'div-', pad: 1 },
  sections: { label: 'Section', prefix: 'dept-', pad: 1 },
  teams: { label: 'ทีม', prefix: 'team-', pad: 3 },
};
const MAX_NAME = 100;

export function nextOrgId(kind, list) {
  const { prefix, pad } = ORG_KINDS[kind];
  const max = Math.max(0, ...(list || []).map((item) => String(item.id)).filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length)) || 0));
  return `${prefix}${String(max + 1).padStart(pad, '0')}`;
}

// คืนข้อความ error หรือ null · values = { name, divisionId?, sectionId? } · partial = แก้ (ไม่ส่ง = ไม่แตะ)
export function validateOrgItem(kind, values, org, partial = false) {
  if (!partial || values.name !== undefined) {
    const name = String(values.name ?? '').trim();
    if (!name) return 'ชื่อห้ามว่าง';
    if (name.length > MAX_NAME) return `ชื่อยาวได้ไม่เกิน ${MAX_NAME} ตัว`;
  }
  if (kind === 'sections' && (!partial || values.divisionId !== undefined)
    && !(org.divisions || []).some((division) => String(division.id) === String(values.divisionId))) return 'เลือก Division ที่มีอยู่';
  if (kind === 'teams' && (!partial || values.sectionId !== undefined)
    && !(org.sections || []).some((section) => String(section.id) === String(values.sectionId))) return 'เลือก Section ที่มีอยู่';
  return null;
}

// ของที่ยังอ้างถึง → ข้อความ 409 หรือ null (ลบได้) · employees / projects = state ดิบ (ไม่กรองสิทธิ์)
export function orgDeleteBlocker(kind, id, { org, employees = [], projects = [] }) {
  const key = String(id);
  const found = [];
  if (kind === 'divisions') {
    const n = (org.sections || []).filter((section) => String(section.divisionId) === key).length;
    if (n) found.push(`Section ข้างใต้ ${n}`);
  }
  if (kind === 'sections') {
    const teams = (org.teams || []).filter((team) => String(team.sectionId) === key).length;
    const people = employees.filter((person) => String(person.departmentId) === key || (person.sectionIds || []).map(String).includes(key)).length;
    const projectCount = projects.filter((project) => String(project.departmentId) === key).length;
    if (teams) found.push(`ทีม ${teams}`);
    if (people) found.push(`ผู้ใช้ที่สังกัด ${people}`);
    if (projectCount) found.push(`โปรเจกต์ ${projectCount}`);
  }
  if (!found.length) return null;
  return `ลบ ${ORG_KINDS[kind].label} นี้ไม่ได้ — ยังมี ${found.join(' · ')} (ย้ายหรือลบออกก่อน)`;
}

// ใช้การเพิ่ม / แก้กับ org (คืน org ใหม่ ไม่แก้ของเดิม) — ผ่าน validateOrgItem มาแล้ว
export function applyOrgSave(kind, values, org) {
  const list = org[kind] || [];
  const clean = {
    name: values.name !== undefined ? String(values.name).trim() : undefined,
    ...(kind !== 'teams' && values.code !== undefined ? { code: String(values.code ?? '').trim() } : {}),
    ...(kind === 'sections' && values.divisionId !== undefined ? { divisionId: String(values.divisionId) } : {}),
    ...(kind === 'teams' && values.sectionId !== undefined ? { sectionId: String(values.sectionId) } : {}),
  };
  if (clean.name === undefined) delete clean.name;
  if (values.id) {
    return { org: { ...org, [kind]: list.map((item) => (String(item.id) === String(values.id) ? { ...item, ...clean } : item)) }, id: values.id };
  }
  const id = nextOrgId(kind, list);
  const base = kind === 'teams' ? { memberEmployeeIds: [] } : { code: '' };
  return { org: { ...org, [kind]: [...list, { id, ...base, ...clean }] }, id };
}
