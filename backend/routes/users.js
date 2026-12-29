// backend/routes/users.js — จัดการผู้ใช้ (ADMIN เท่านั้นทั้งไฟล์) · ลอกจาก MECHA2_QC_GAUGE_SYSTEM
//
// รับ / ส่งสังกัดหลาย Section (sectionIds), ทีม (teamIds), ขอบเขต Management (scope) ตาม docs/api-contract.md
// ข้อความ error ตรงกับ frontend/src/context/MockDataContext.js validateUser (หน้าเว็บ mock ใช้กฎเดียวกัน)
'use strict';

const express = require('express');
const users = require('../db/users');
const org = require('../db/org');
const { withTx, query } = require('../db/pool');
const { ROLES, MIN_PASSWORD, hashPassword, normalizeRfid, publicUser } = require('../services/auth');
const { requireAdmin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();
router.use(requireAdmin);

const USERID_PATTERN = /^emp-\d{3,}$/;
const uniq = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter(Boolean))];

// คำขอสมัครเอง (POST /auth/register) = pendingApproval · อนุมัติ = PATCH isActive true · ปฏิเสธ = DELETE (เฉพาะ pending)
// rfid ส่งออกเฉพาะเส้นนี้ (ADMIN) ไว้ผูก/เปลี่ยนบัตร — publicUser / token / me ไม่มี
// id / department = alias ให้ตรง shape พนักงานฝั่งหน้าเว็บ (MockDataContext.employees)
const view = (u, o = org.EMPTY_ORG) => ({
  ...publicUser(u), id: u.userid, department: u.department_name ?? '',
  email: u.email ?? null, rfid: u.rfid ?? null, isActive: !!Number(u.is_active), pendingApproval: Number(u.pending_approval) === 1,
  sectionIds: o.sectionIds, teamIds: o.teamIds, scope: o.scope,
  createdAt: u.created_at, updatedAt: u.updated_at,
});

// ตรวจสังกัด / ทีม / ขอบเขต — คืนค่าที่ทำความสะอาดแล้ว · merged = ค่าใหม่ทับค่าเดิม (PATCH) หรือค่าทั้งหมด (POST)
const checkOrg = async (conn, merged) => {
  const sectionIds = uniq(merged.sectionIds);
  if (!sectionIds.length) throw new AppError('เลือกสังกัดอย่างน้อย 1 Section', 400);
  if (!(await org.idsExist(conn, 'departments', sectionIds))) throw new AppError('ไม่พบ Section ที่เลือก', 400);
  const departmentId = merged.departmentId ? String(merged.departmentId) : sectionIds[0];
  if (!sectionIds.includes(departmentId)) throw new AppError('Section หลักต้องอยู่ในสังกัดที่เลือก', 400);
  const teamIds = uniq(merged.teamIds);
  if (!(await org.idsExist(conn, 'teams', teamIds))) throw new AppError('ไม่พบทีมที่เลือก', 400);
  let scope = { divisionIds: [], sectionIds: [] };
  if (merged.role === 'MANAGEMENT') {
    scope = { divisionIds: uniq(merged.scope?.divisionIds), sectionIds: uniq(merged.scope?.sectionIds) };
    if (!scope.divisionIds.length && !scope.sectionIds.length) {
      throw new AppError('Management ต้องเลือกขอบเขตที่เห็นอย่างน้อย 1 Division หรือ Section', 400);
    }
    if (!(await org.idsExist(conn, 'divisions', scope.divisionIds)) || !(await org.idsExist(conn, 'departments', scope.sectionIds))) {
      throw new AppError('ไม่พบ Division / Section ในขอบเขตที่เลือก', 400);
    }
  }
  return { sectionIds, departmentId, teamIds, scope };
};

const checkEmail = (value) => {
  const email = String(value ?? '').trim();
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw new AppError('รูปแบบอีเมลไม่ถูกต้อง', 400);
  return email || null;
};

const loadView = async (userid) => view(await users.findById(userid), await org.orgForUser(userid));

router.get('/', wrap(async (req, res) => {
  const orgByUser = await org.orgForUsers();
  res.json((await users.list()).map((u) => view(u, orgByUser.get(u.userid))));
}));

// รหัสถัดไปแบบ emp-NNN (เหมือนหน้าเว็บ mock: ไม่กรอก = ออกให้อัตโนมัติ)
const nextUserid = async () => {
  const [rows] = await query("SELECT userid FROM users WHERE userid REGEXP '^emp-[0-9]+$'");
  const max = Math.max(0, ...rows.map((r) => Number(r.userid.slice(4)) || 0));
  return `emp-${String(max + 1).padStart(3, '0')}`;
};

// body: { userid?, password, name, role?, position?, departmentId?, sectionIds, teamIds?, scope?, email?, rfid? } · userid ว่าง = ออกให้
router.post('/', wrap(async (req, res) => {
  const b = req.body || {};
  const userid = String(b.userid ?? b.id ?? '').trim().toLowerCase() || await nextUserid();
  const name = String(b.name ?? '').trim();
  const role = b.role || 'USER';
  if (!USERID_PATTERN.test(userid)) throw new AppError('รหัสพนักงานต้องเป็นรูปแบบ emp-001', 400);
  if (!name) throw new AppError('ชื่อห้ามว่าง', 400);
  if (!ROLES.includes(role)) throw new AppError('เลือกสิทธิ์ผู้ใช้', 400);
  if (String(b.password ?? '').length < MIN_PASSWORD) throw new AppError(`รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`, 400);
  const email = checkEmail(b.email);
  const rfid = normalizeRfid(b.rfid);
  if (await users.findById(userid)) throw new AppError('รหัสพนักงานนี้มีอยู่แล้ว', 409);
  if (rfid && await users.findByRfid(rfid)) throw new AppError('รหัสบัตรนี้ผูกกับบัญชีอื่นแล้ว', 409);
  const passwordHash = await hashPassword(b.password);

  await withTx(async (conn) => {
    const o = await checkOrg(conn, { ...b, role });
    await conn.execute(
      `INSERT INTO users (userid, rfid, password, name, position, department_id, email, role, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())`,
      [userid, rfid, passwordHash, name, String(b.position ?? '').trim() || null, o.departmentId, email, role]
    );
    await org.replaceUserOrg(conn, userid, o);
  });
  await users.logAction('USER_CREATE', userid, 'USER', `by ${req.user.userid}: role ${role}`);
  res.status(201).json(await loadView(userid));
}));

// body: { name?, role?, position?, departmentId?, email?, isActive?, rfid?, password?, sectionIds?, teamIds?, scope? }
// ส่งเฉพาะที่จะแก้ · rfid: '' = ถอดบัตร
router.patch('/:userid', wrap(async (req, res) => {
  const { userid } = req.params;
  const b = req.body || {};
  const current = await users.findById(userid);
  if (!current) throw new AppError('ไม่พบผู้ใช้', 404);
  const currentOrg = await org.orgForUser(userid);

  // ⚠️ ชื่อคอลัมน์ถูกต่อเข้า SQL ตรง ๆ — ใส่ได้เฉพาะ key ที่เขียนไว้ตรงนี้
  const fields = {};
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name) throw new AppError('ชื่อห้ามว่าง', 400);
    fields.name = name;
  }
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) throw new AppError('เลือกสิทธิ์ผู้ใช้', 400);
    fields.role = b.role;
  }
  if (b.position !== undefined) fields.position = String(b.position).trim() || null;
  if (b.email !== undefined) fields.email = checkEmail(b.email);
  if (b.isActive !== undefined) fields.is_active = b.isActive ? 1 : 0;
  // เปิดบัญชีที่รออนุมัติ = อนุมัติคำขอสมัคร
  const approving = Number(current.pending_approval) === 1 && fields.is_active === 1;
  if (approving) fields.pending_approval = 0;
  if (b.rfid !== undefined) {
    const rfid = normalizeRfid(b.rfid);
    if (rfid && await users.findByRfidExcept(rfid, userid)) throw new AppError('รหัสบัตรนี้ผูกกับบัญชีอื่นแล้ว', 409);
    fields.rfid = rfid;
  }

  // กันล็อกตัวเองออก — ถ้าไม่มี ADMIN เหลือต้องไปแก้ด้วย npm run user:role บนเครื่อง server
  if (userid === req.user.userid && ((fields.role && fields.role !== 'ADMIN') || fields.is_active === 0)) {
    throw new AppError('ลดสิทธิ์หรือปิดบัญชีของตัวเองไม่ได้', 409);
  }

  let passwordHash = null;
  if (b.password !== undefined && b.password !== '') {
    if (String(b.password).length < MIN_PASSWORD) throw new AppError(`รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD} ตัวอักษร`, 400);
    passwordHash = await hashPassword(b.password);
  }

  // สังกัด / ทีม / ขอบเขต — ตรวจใหม่ทั้งชุดเมื่อแตะส่วนใดส่วนหนึ่ง หรือเปลี่ยน role (เช่นเป็น MANAGEMENT ต้องมีขอบเขต)
  const orgTouched = ['sectionIds', 'teamIds', 'scope', 'departmentId'].some((k) => b[k] !== undefined) || fields.role !== undefined;
  await withTx(async (conn) => {
    if (orgTouched) {
      const o = await checkOrg(conn, {
        role: fields.role ?? current.role,
        sectionIds: b.sectionIds ?? currentOrg.sectionIds,
        departmentId: b.departmentId ?? (b.sectionIds ? undefined : current.department_id),
        teamIds: b.teamIds ?? currentOrg.teamIds,
        scope: b.scope ?? currentOrg.scope,
      });
      fields.department_id = o.departmentId;
      await org.replaceUserOrg(conn, userid, {
        sectionIds: o.sectionIds, teamIds: b.teamIds !== undefined ? o.teamIds : undefined, scope: o.scope,
      });
    }
    const sets = Object.keys(fields).map((k) => `${k} = ?`);
    const params = Object.values(fields);
    if (passwordHash) { sets.push('password = ?'); params.push(passwordHash); }
    if (sets.length) await conn.execute(`UPDATE users SET ${sets.join(', ')}, updated_at = NOW() WHERE userid = ?`, [...params, userid]);
  });

  const changed = [...Object.keys(fields), ...(passwordHash ? ['password'] : [])].join(', ');
  await users.logAction(approving ? 'USER_APPROVE' : 'USER_UPDATE', userid, 'USER', `by ${req.user.userid}: ${changed || '-'}`);
  res.json(await loadView(userid));
}));

// ปฏิเสธคำขอสมัคร — บัญชีที่ใช้งานแล้วลบไม่ได้ (งาน / ประวัติยังอ้างชื่ออยู่) ให้ปิดบัญชีด้วย PATCH isActive false แทน
router.delete('/:userid', wrap(async (req, res) => {
  const { userid } = req.params;
  const current = await users.findById(userid);
  if (!current) throw new AppError('ไม่พบผู้ใช้', 404);
  if (!(await users.removePending(userid))) throw new AppError('ลบได้เฉพาะคำขอที่รออนุมัติ — บัญชีที่ใช้งานแล้วให้ปิดบัญชีแทน', 409);
  await users.logAction('USER_REJECT', userid, 'USER', `by ${req.user.userid}: rejected registration`);
  res.json({ ok: true });
}));

module.exports = router;
