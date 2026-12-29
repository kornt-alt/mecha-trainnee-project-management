// backend/scripts/smoke.js — ทดสอบ API ทั้งระบบกับ DB dev จริง (การเห็น / ผู้ใช้ / โปรเจกต์ / งาน / ปิดโปรเจกต์ / webhook)
//
// ใช้:  (terminal 1)  npm run dev
//       (terminal 2)  SEED_PASSWORD=demo123 npm run db:seed -- --yes && SEED_PASSWORD=demo123 npm run smoke
//   env: SMOKE_API (default http://localhost:3011/PROJECT-MANAGEMENT/api) · SEED_PASSWORD (รหัสผ่านที่ seed ไว้)
//        GIT_WEBHOOK_SECRET (ถ้าตั้งให้ server ไว้ จะทดสอบ webhook ด้วย)
// ⚠️ ต้องรันหลัง seed ใหม่ — ตัวเลขที่คาดไว้ (จำนวนโปรเจกต์ที่แต่ละคนเห็น) อิงข้อมูลตัวอย่างใน frontend/src/data/mockData.js
// ⚠️ ไม่มี dependency — ใช้ fetch ของ Node 18+ · จบด้วย exit code 1 ถ้ามีข้อไหนไม่ผ่าน
'use strict';

const crypto = require('crypto');

const API = (process.env.SMOKE_API || 'http://localhost:3011/PROJECT-MANAGEMENT/api').replace(/\/+$/, '');
const PASSWORD = process.env.SEED_PASSWORD || '';
const SECRET = process.env.GIT_WEBHOOK_SECRET || '';
if (!PASSWORD) { console.error('ตั้ง SEED_PASSWORD ให้ตรงกับตอน db:seed ก่อน'); process.exit(1); }

const tokens = {};
let failed = 0;
let passed = 0;

const call = async (method, path, { as, body, headers = {}, raw } = {}) => {
  const h = { ...headers };
  if (as) h.Authorization = `Bearer ${tokens[as]}`;
  if (body !== undefined || raw !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(API + path, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};

const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`  ✓ ${label}`); } else { failed += 1; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`); }
};
const expectStatus = async (label, method, path, opts, status) => {
  const res = await call(method, path, opts);
  check(`${label} → ${status}`, res.status === status, `ได้ ${res.status} ${JSON.stringify(res.data)?.slice(0, 160)}`);
  return res;
};

const login = async (userid) => {
  const res = await call('POST', '/auth/login', { body: { userid, password: PASSWORD } });
  if (res.status !== 200) throw new Error(`login ${userid} ไม่ได้ (${res.status}) — seed ใหม่ / SEED_PASSWORD ตรงไหม`);
  tokens[userid] = res.data.token;
  return res.data.user;
};

const ids = (list) => list.map((p) => p.id).sort((a, b) => a - b).join(',');

const main = async () => {
  console.log(`[smoke] ${API}`);
  for (const u of ['emp-001', 'emp-003', 'emp-005', 'emp-007', 'emp-008', 'emp-009', 'emp-013', 'emp-028', 'emp-002']) await login(u);

  console.log('A. ใครเห็นโปรเจกต์ไหน');
  const guest = await call('GET', '/projects');
  check('guest เห็นเฉพาะ public (1,3,5)', ids(guest.data) === '1,3,5', ids(guest.data));
  for (const [user, expected] of [['emp-001', '1,3,5'], ['emp-007', '1,3,5,6,7'], ['emp-005', '1,3,5,6,7'], ['emp-008', '1,3,5,6,7']]) {
    const res = await call('GET', '/projects', { as: user });
    check(`${user} เห็น ${expected}`, ids(res.data) === expected, ids(res.data));
  }
  await expectStatus('emp-003 เปิดโปรเจกต์ private 6', 'GET', '/projects/6', { as: 'emp-003' }, 404);
  const me7 = await call('GET', '/auth/me', { as: 'emp-007' });
  check('/auth/me ของ Management มี scope', me7.data?.user?.scope?.sectionIds?.includes('dept-2'), JSON.stringify(me7.data?.user?.scope));
  const orgRes = await call('GET', '/org');
  check('/org มี divisions / sections / teams', orgRes.data?.divisions?.length > 0 && orgRes.data?.sections?.[0]?.divisionId !== undefined && orgRes.data?.teams?.[0]?.sectionId !== undefined);
  const emps = await call('GET', '/employees', { as: 'emp-001' });
  check('/employees (login) มี sectionIds + isActive', Array.isArray(emps.data?.[0]?.sectionIds) && emps.data[0].isActive !== undefined);

  console.log('B. จัดการผู้ใช้');
  const newUser = { userid: 'emp-901', password: 'secret1', name: 'ทดสอบ Smoke', sectionIds: ['dept-1'], teamIds: ['team-001'], role: 'USER' };
  await call('PATCH', '/users/emp-901', { as: 'emp-008', body: { isActive: false } }); // เผื่อรันซ้ำ
  const created = await call('POST', '/users', { as: 'emp-008', body: newUser });
  check('ADMIN สร้างผู้ใช้ → 201 (หรือ 409 ถ้ารันซ้ำ)', [201, 409].includes(created.status), JSON.stringify(created.data));
  await expectStatus('สร้างรหัสซ้ำ', 'POST', '/users', { as: 'emp-008', body: newUser }, 409);
  const scoped = await expectStatus('เปลี่ยนเป็น Management ทั้ง Division', 'PATCH', '/users/emp-901', { as: 'emp-008', body: { role: 'MANAGEMENT', scope: { divisionIds: ['div-1'] }, isActive: true } }, 200);
  check('ขอบเขตถูกบันทึก', scoped.data?.scope?.divisionIds?.includes('div-1'));
  await expectStatus('Management ไม่มีขอบเขต', 'PATCH', '/users/emp-901', { as: 'emp-008', body: { scope: { divisionIds: [], sectionIds: [] } } }, 400);
  await expectStatus('USER เรียก /users', 'GET', '/users', { as: 'emp-001' }, 403);
  await expectStatus('ADMIN ลดสิทธิ์ตัวเอง', 'PATCH', '/users/emp-008', { as: 'emp-008', body: { role: 'USER' } }, 409);
  await call('PATCH', '/users/emp-901', { as: 'emp-008', body: { role: 'USER', isActive: false } });

  console.log('B2. สมัครเอง → รอ ADMIN อนุมัติ');
  // รหัสใหม่ทุกครั้งที่รัน (คนที่อนุมัติแล้วค้างใน DB dev จนกว่าจะ seed ใหม่) · ⚠️ สมัครได้ 10 ครั้ง / ชม. ต่อ IP
  const stamp = Date.now().toString(36);
  // rfid = แตะบัตรตอนสมัคร (ไม่บังคับ) — ใช้ทดสอบ login-card ก่อน / หลังอนุมัติ
  const applicant = { userid: `smk-a${stamp}`, password: 'secret1', name: 'ผู้สมัคร Smoke', departmentId: 'dept-1', rfid: `SMK-CARD-${stamp}` };
  await expectStatus('สมัครด้วยรหัสบัตรยาวเกิน 50', 'POST', '/auth/register', { body: { ...applicant, rfid: 'x'.repeat(51) } }, 400);
  await expectStatus('สมัครไม่เลือก Section', 'POST', '/auth/register', { body: { ...applicant, departmentId: '' } }, 400);
  const reg = await expectStatus('สมัคร', 'POST', '/auth/register', { body: applicant }, 201);
  check('คำตอบบอกว่ารออนุมัติ', reg.data?.pending === true);
  await expectStatus('สมัครรหัสซ้ำ', 'POST', '/auth/register', { body: applicant }, 409);
  await expectStatus('สมัครด้วยบัตรที่ผูกกับคนอื่นแล้ว', 'POST', '/auth/register', { body: { ...applicant, userid: `smk-d${stamp}` } }, 409);
  await expectStatus('แตะบัตรก่อนอนุมัติ', 'POST', '/auth/login-card', { body: { rfid: applicant.rfid } }, 403);
  await expectStatus('login ก่อนอนุมัติ (รหัสผ่านถูก)', 'POST', '/auth/login', { body: { userid: applicant.userid, password: applicant.password } }, 403);
  await expectStatus('login ก่อนอนุมัติ (รหัสผ่านผิด) ไม่บอกว่ามีบัญชี', 'POST', '/auth/login', { body: { userid: applicant.userid, password: 'wrong-pass' } }, 401);
  const empList = await call('GET', '/employees', { as: 'emp-001' });
  check('/employees ไม่มีคนรออนุมัติ', !empList.data?.some((e) => e.id === applicant.userid));
  const adminList = await call('GET', '/users', { as: 'emp-008' });
  check('GET /users เห็น pendingApproval', adminList.data?.find((u) => u.id === applicant.userid)?.pendingApproval === true);
  const adminNotes = await call('GET', '/notifications', { as: 'emp-008' });
  check('ADMIN ได้แจ้งเตือนคำขอ', JSON.stringify(adminNotes.data || '').includes(applicant.userid));
  const approvedUser = await expectStatus('ADMIN อนุมัติ (จัดสังกัด + เปิดบัญชี)', 'PATCH', `/users/${applicant.userid}`, { as: 'emp-008', body: { sectionIds: ['dept-1'], isActive: true } }, 200);
  check('อนุมัติแล้ว pendingApproval = false', approvedUser.data?.pendingApproval === false && approvedUser.data?.isActive === true);
  await expectStatus('login หลังอนุมัติ', 'POST', '/auth/login', { body: { userid: applicant.userid, password: applicant.password } }, 200);
  const cardLogin = await expectStatus('แตะบัตรหลังอนุมัติ', 'POST', '/auth/login-card', { body: { rfid: applicant.rfid } }, 200);
  check('แตะบัตรได้ผู้ใช้คนที่สมัคร', cardLogin.data?.user?.employeeId === applicant.userid, JSON.stringify(cardLogin.data?.user));
  await expectStatus('ลบบัญชีที่อนุมัติแล้ว', 'DELETE', `/users/${applicant.userid}`, { as: 'emp-008' }, 409);
  const rejectee = { ...applicant, userid: `smk-r${stamp}`, rfid: undefined };
  await expectStatus('สมัครอีกคน', 'POST', '/auth/register', { body: rejectee }, 201);
  await expectStatus('USER ปฏิเสธคำขอ', 'DELETE', `/users/${rejectee.userid}`, { as: 'emp-001' }, 403);
  await expectStatus('ADMIN ปฏิเสธคำขอ', 'DELETE', `/users/${rejectee.userid}`, { as: 'emp-008' }, 200);
  await expectStatus('ปฏิเสธแล้วสมัครรหัสเดิมใหม่ได้', 'POST', '/auth/register', { body: rejectee }, 201);
  await call('DELETE', `/users/${rejectee.userid}`, { as: 'emp-008' });

  console.log('C. โปรเจกต์');
  const proj = await expectStatus('emp-001 สร้างโปรเจกต์ private', 'POST', '/projects', {
    as: 'emp-001', body: { name: `Smoke ${Date.now()}`, dueDate: '2027-03-31', teamMemberIds: ['emp-002'], visibility: 'private', sectionIds: ['dept-1'] },
  }, 201);
  const pid = proj.data?.id;
  check('ผู้สร้างเป็น Owner + สมาชิก', proj.data?.managerId === 'emp-001' && proj.data?.teamMemberIds?.includes('emp-001'));
  await expectStatus('emp-003 แก้โปรเจกต์ private ที่ไม่เห็น', 'PATCH', `/projects/${pid}`, { as: 'emp-003', body: { name: 'x' } }, 404);
  await expectStatus('emp-002 (สมาชิก) แก้โปรเจกต์', 'PATCH', `/projects/${pid}`, { as: 'emp-002', body: { name: 'x' } }, 403);
  await expectStatus('emp-007 (Management dept-2) แก้โปรเจกต์ 6', 'PATCH', '/projects/6', { as: 'emp-007', body: { description: 'smoke' } }, 200);
  await expectStatus('emp-007 ส่งขอปิดโปรเจกต์ 6 (ไม่ใช่ Owner ตัวจริง)', 'POST', '/projects/6/closure/submit', { as: 'emp-007' }, 403);
  await expectStatus('ตั้งสถานะ done ตรง ๆ', 'PATCH', `/projects/${pid}`, { as: 'emp-001', body: { status: 'done' } }, 409);
  await expectStatus('เพิ่มสมาชิก emp-003', 'POST', `/projects/${pid}/members`, { as: 'emp-001', body: { employeeId: 'emp-003' } }, 201);
  await expectStatus('เพิ่มซ้ำ', 'POST', `/projects/${pid}/members`, { as: 'emp-001', body: { employeeId: 'emp-003' } }, 409);
  await expectStatus('ตั้ง Team Lead emp-002', 'PUT', `/projects/${pid}/team-lead`, { as: 'emp-001', body: { employeeId: 'emp-002', reason: 'smoke' } }, 200);
  await call('PUT', `/projects/${pid}/costs/2026-11`, { as: 'emp-001', body: { amount: 1000 } });
  await call('PUT', `/projects/${pid}/costs/2026-11`, { as: 'emp-001', body: { amount: 2500 } });
  const costs = await call('GET', `/projects/${pid}/costs`, { as: 'emp-001' });
  check('ยอดเดือนเดิมถูกแทนค่า (ไม่บวก)', costs.data?.length === 1 && costs.data[0].amount === 2500, JSON.stringify(costs.data));

  console.log('D. งาน');
  const t = await expectStatus('สร้างงาน', 'POST', `/projects/${pid}/tasks`, {
    as: 'emp-001', body: { title: 'งาน smoke', assigneeId: 'emp-003', reviewerId: 'emp-002', dueDate: '2027-01-15', size: 'large', checklist: [{ title: 'ข้อแรก' }] },
  }, 201);
  const tid = t.data?.id;
  check('size / statusHistory / checklist', t.data?.size === 'large' && t.data?.statusHistory?.length === 1 && t.data?.checklist?.length === 1);
  await expectStatus('emp-002 (ไม่ใช่ผู้รับผิดชอบ) เริ่มงาน', 'POST', `/tasks/${tid}/start`, { as: 'emp-002' }, 200); // Lead เริ่มแทนได้
  await expectStatus('ส่งตรวจ (emp-003)', 'POST', `/tasks/${tid}/submit`, { as: 'emp-003' }, 200);
  await expectStatus('แก้งานระหว่างรอตรวจ', 'PATCH', `/tasks/${tid}`, { as: 'emp-003', body: { title: 'x' } }, 409);
  await expectStatus('ขอแก้ไขไม่ใส่เหตุผล', 'POST', `/tasks/${tid}/request-changes`, { as: 'emp-002' }, 400);
  await expectStatus('ขอแก้ไข', 'POST', `/tasks/${tid}/request-changes`, { as: 'emp-002', body: { reason: 'แก้ตาราง' } }, 200);
  const notes3 = await call('GET', '/notifications', { as: 'emp-003' });
  check('ผู้รับผิดชอบได้แจ้งเตือน "ส่งกลับให้แก้ไข"', notes3.data?.some((n) => n.taskId === tid && n.title.includes('ส่งกลับ')));
  await expectStatus('แจ้งติดปัญหา', 'POST', `/tasks/${tid}/block`, { as: 'emp-003', body: { reason: 'รออะไหล่' } }, 200);
  const blocked = await call('GET', `/tasks/${tid}`, { as: 'emp-003' });
  check('blocked มีเหตุผล', blocked.data?.blocked?.reason === 'รออะไหล่');
  const ck = blocked.data.checklist;
  await expectStatus('ติ๊กเช็กลิสต์ (PUT ทั้งชุด + รายการใหม่)', 'PUT', `/tasks/${tid}/checklist`, {
    as: 'emp-001', body: { items: [{ ...ck[0], completed: true }, { id: 'tmp-1', title: 'ข้อสอง' }] },
  }, 200);
  await expectStatus('ส่งตรวจอีกครั้ง', 'POST', `/tasks/${tid}/submit`, { as: 'emp-003' }, 200);
  const approved = await expectStatus('อนุมัติ (emp-002 ผู้ตรวจ)', 'POST', `/tasks/${tid}/approve`, { as: 'emp-002' }, 200);
  check('งานเสร็จ + ล้าง blocked + statusHistory ครบ', approved.data?.status === 'completed' && approved.data?.blocked === null && approved.data?.statusHistory?.length === 6,
    `${approved.data?.status} ${approved.data?.statusHistory?.length}`);
  const self = await call('POST', `/projects/${pid}/tasks`, { as: 'emp-001', body: { title: 'ตรวจเอง', assigneeId: 'emp-001', reviewerId: 'emp-001', dueDate: '2027-01-20' } });
  await call('POST', `/tasks/${self.data.id}/start`, { as: 'emp-001' });
  const selfDone = await expectStatus('งานตรวจเอง กดทำเสร็จ', 'POST', `/tasks/${self.data.id}/complete`, { as: 'emp-001' }, 200);
  check('งานตรวจเองเสร็จ', selfDone.data?.status === 'completed');
  await expectStatus('คอมเมนต์ (emp-003)', 'POST', `/tasks/${tid}/comments`, { as: 'emp-003', body: { text: 'เสร็จแล้วครับ' } }, 201);
  const comments = await call('GET', `/tasks/${tid}/comments`, { as: 'emp-001' });
  check('อ่านคอมเมนต์', comments.data?.length === 1);
  await expectStatus('Management นอกขอบเขต (emp-007) คอมเมนต์โปรเจกต์ dept-1', 'POST', `/tasks/${tid}/comments`, { as: 'emp-007', body: { text: 'x' } }, 404);

  console.log('E. ปิดโปรเจกต์ + สิ่งส่งมอบ');
  const d = await expectStatus('เพิ่มสิ่งส่งมอบ', 'POST', `/projects/${pid}/deliverables`, { as: 'emp-003', body: { title: 'คู่มือ' } }, 201);
  await expectStatus('ส่งขอปิดขณะสิ่งส่งมอบยังไม่เสร็จ', 'POST', `/projects/${pid}/closure/submit`, { as: 'emp-001' }, 409);
  await call('PATCH', `/deliverables/${d.data.id}`, { as: 'emp-003', body: { status: 'completed' } });
  await expectStatus('Owner ส่งขอปิด', 'POST', `/projects/${pid}/closure/submit`, { as: 'emp-001' }, 200);
  await call('PATCH', `/deliverables/${d.data.id}`, { as: 'emp-003', body: { description: 'แก้ระหว่างรออนุมัติ' } });
  const afterReset = await call('GET', `/projects/${pid}`, { as: 'emp-001' });
  check('แก้สิ่งส่งมอบระหว่างรออนุมัติ → กลับเป็น draft', afterReset.data?.closure?.status === 'draft', afterReset.data?.closure?.status);
  await call('POST', `/projects/${pid}/closure/submit`, { as: 'emp-001' });
  const closed = await expectStatus('Team Lead อนุมัติปิด', 'POST', `/projects/${pid}/closure/approve`, { as: 'emp-002' }, 200);
  check('โปรเจกต์ done', closed.data?.status === 'done' && closed.data?.closure?.status === 'closed');
  await expectStatus('ลบโปรเจกต์ที่ยังมีงาน', 'DELETE', `/projects/${pid}`, { as: 'emp-001' }, 409);

  console.log('F. ป้าย / แจ้งเตือน / เส้นรวม');
  const label = await expectStatus('สร้างป้าย', 'POST', '/labels', { as: 'emp-001', body: { name: 'smoke', color: '#123456' } }, 201);
  await expectStatus('ลบป้าย', 'DELETE', `/labels/${label.data.id}`, { as: 'emp-001' }, 200);
  await expectStatus('อ่านแจ้งเตือนทั้งหมด', 'POST', '/notifications/read-all', { as: 'emp-003' }, 200);
  for (const path of ['/tasks', '/deliverables', '/activities?limit=50', '/costs', '/tasks/comments']) {
    const res = await call('GET', path, { as: 'emp-001' });
    check(`GET ${path} → array`, res.status === 200 && Array.isArray(res.data), String(res.status));
  }
  const overdue = await call('GET', '/tasks?overdue=1', { as: 'emp-008' });
  check('GET /tasks?overdue=1', overdue.status === 200);

  if (SECRET) {
    console.log('G. webhook git');
    // ผูก repo ชั่วคราวกับโปรเจกต์ smoke ผ่าน DB ตรง ๆ ไม่ได้จากสคริปต์นี้ — ใช้ repo:link ก่อน หรือทดสอบแค่ลายเซ็น
    const payload = JSON.stringify({ repository: { full_name: 'smoke/repo' }, commits: [{ id: 'abc1234def', message: `fix #T-${tid}`, url: '', author: { name: 'smoke' } }] });
    const sig = `sha256=${crypto.createHmac('sha256', SECRET).update(payload).digest('hex')}`;
    const bad = await call('POST', '/integrations/git/webhook', { raw: payload, headers: { 'X-GitHub-Event': 'push', 'X-Hub-Signature-256': 'sha256=bad' } });
    check('ลายเซ็นผิด → 401', bad.status === 401, String(bad.status));
    const good = await call('POST', '/integrations/git/webhook', { raw: payload, headers: { 'X-GitHub-Event': 'push', 'X-Hub-Signature-256': sig } });
    check('ลายเซ็นถูก (repo ยังไม่ผูก) → 202', good.status === 202, `${good.status} ${JSON.stringify(good.data)}`);
  }

  console.log(`\n[smoke] ผ่าน ${passed} · ไม่ผ่าน ${failed}`);
  process.exit(failed ? 1 : 0);
};

main().catch((err) => { console.error(`[smoke] ล้มเหลว: ${err.message}`); process.exit(1); });
