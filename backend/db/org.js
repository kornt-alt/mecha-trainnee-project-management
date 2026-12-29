// backend/db/org.js — SQL ของโครงองค์กร Division → Section (departments) → Team + สังกัด / ขอบเขต Management ของผู้ใช้
//
// shape ที่ส่งออกตรงกับ frontend/src/data/mockData.js (MOCK_DIVISIONS / MOCK_DEPARTMENTS / MOCK_TEAMS)
// และ field บัญชีของพนักงาน (sectionIds / teamIds / scope) — ดู docs/api-contract.md หัวข้อผู้ใช้
'use strict';

const { query } = require('./pool');
const { splitList } = require('../utils/json');

const listDivisions = async () => {
  const [rows] = await query('SELECT id, name, code FROM divisions ORDER BY id');
  return rows.map((d) => ({ id: d.id, name: d.name, code: d.code ?? '' }));
};

// สังกัดของผู้ใช้ทุกคน (หรือคนเดียว) ในครั้งเดียว → Map<userid, { sectionIds, teamIds, scope }>
// sectionIds = Section หลัก + user_sections (Section หลักมาก่อนเสมอ)
const orgForUsers = async (userid = null) => {
  const where = userid ? 'WHERE u.userid = ?' : '';
  const params = userid ? [String(userid)] : [];
  const [rows] = await query(
    `SELECT u.userid, u.department_id,
       (SELECT GROUP_CONCAT(us.department_id ORDER BY us.department_id SEPARATOR ',') FROM user_sections us WHERE us.userid = u.userid) AS section_ids,
       (SELECT GROUP_CONCAT(tm.team_id ORDER BY tm.team_id SEPARATOR ',') FROM team_members tm WHERE tm.userid = u.userid) AS team_ids,
       (SELECT GROUP_CONCAT(ms.division_id ORDER BY ms.division_id SEPARATOR ',') FROM management_scopes ms WHERE ms.userid = u.userid AND ms.division_id IS NOT NULL) AS scope_division_ids,
       (SELECT GROUP_CONCAT(ms.department_id ORDER BY ms.department_id SEPARATOR ',') FROM management_scopes ms WHERE ms.userid = u.userid AND ms.department_id IS NOT NULL) AS scope_section_ids
     FROM users u ${where}`,
    params
  );
  const map = new Map();
  for (const r of rows) {
    const sections = [...new Set([r.department_id, ...splitList(r.section_ids)].filter(Boolean))];
    map.set(r.userid, {
      sectionIds: sections,
      teamIds: splitList(r.team_ids),
      scope: { divisionIds: splitList(r.scope_division_ids), sectionIds: splitList(r.scope_section_ids) },
    });
  }
  return map;
};

const EMPTY_ORG = { sectionIds: [], teamIds: [], scope: { divisionIds: [], sectionIds: [] } };
const orgForUser = async (userid) => (await orgForUsers(userid)).get(String(userid)) || EMPTY_ORG;

// Section ทั้งหมดในขอบเขต Management: ติ๊ก Division = ทุก Section ข้างใต้ ∪ Section ที่ติ๊กเอง
const scopeSectionIds = async (userid) => {
  const [rows] = await query(
    `SELECT DISTINCT d.id FROM departments d JOIN management_scopes ms ON ms.userid = ?
       AND (ms.department_id = d.id OR (ms.division_id IS NOT NULL AND ms.division_id = d.division_id))
     ORDER BY d.id`,
    [String(userid)]
  );
  return rows.map((r) => r.id);
};

const idsExist = async (conn, table, ids) => {
  if (!ids.length) return true;
  const [rows] = await conn.query(`SELECT COUNT(*) AS n FROM ${table} WHERE id IN (?)`, [ids]);
  return Number(rows[0].n) === ids.length;
};

// เขียนสังกัด / ทีม / ขอบเขตของผู้ใช้ใหม่ทั้งชุด (เรียกใน withTx) — ส่งเฉพาะส่วนที่จะแก้ (undefined = ไม่แตะ)
const replaceUserOrg = async (conn, userid, { sectionIds, teamIds, scope } = {}) => {
  if (Array.isArray(sectionIds)) {
    await conn.execute('DELETE FROM user_sections WHERE userid = ?', [userid]);
    for (const id of sectionIds) await conn.execute('INSERT INTO user_sections (userid, department_id) VALUES (?, ?)', [userid, id]);
  }
  if (Array.isArray(teamIds)) {
    await conn.execute('DELETE FROM team_members WHERE userid = ?', [userid]);
    for (const id of teamIds) {
      await conn.execute(
        'INSERT INTO team_members (team_id, userid, sort) SELECT ?, ?, COALESCE(MAX(sort), -1) + 1 FROM team_members WHERE team_id = ?',
        [id, userid, id]
      );
    }
  }
  if (scope) {
    await conn.execute('DELETE FROM management_scopes WHERE userid = ?', [userid]);
    for (const id of scope.divisionIds || []) await conn.execute('INSERT INTO management_scopes (userid, division_id) VALUES (?, ?)', [userid, id]);
    for (const id of scope.sectionIds || []) await conn.execute('INSERT INTO management_scopes (userid, department_id) VALUES (?, ?)', [userid, id]);
  }
};

module.exports = { listDivisions, orgForUsers, orgForUser, scopeSectionIds, idsExist, replaceUserOrg, EMPTY_ORG };
