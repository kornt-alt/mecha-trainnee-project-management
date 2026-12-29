// backend/db/orgAdmin.js — SQL เขียนโครงองค์กร (ADMIN): เพิ่ม / แก้ / ลบ Division · Section (ตาราง departments) · ทีม
//
// ใช้โดย routes/org.js เท่านั้น · อ่านโครงทั้งก้อนยังอยู่ที่ db/org.js + db/reference.js
// ⚠️ ชื่อตาราง / คอลัมน์ต่อเข้า SQL ตรง ๆ — มาจาก KINDS ข้างล่างเท่านั้น ห้ามรับจาก request
'use strict';

// id ออกให้ตามรูปแบบเดิมของข้อมูลตัวอย่าง (div-1 / dept-1 / team-001) — ต่อจากเลขมากสุดที่มีอยู่
const KINDS = {
  division: { table: 'divisions', prefix: 'div-', pad: 1, label: 'Division' },
  section: { table: 'departments', prefix: 'dept-', pad: 1, label: 'Section' },
  team: { table: 'teams', prefix: 'team-', pad: 3, label: 'ทีม' },
};

const nextId = async (conn, kind) => {
  const { table, prefix, pad } = KINDS[kind];
  const [rows] = await conn.query(`SELECT id FROM ${table} WHERE id LIKE ?`, [`${prefix}%`]);
  const max = Math.max(0, ...rows.map((r) => Number(String(r.id).slice(prefix.length)) || 0));
  return `${prefix}${String(max + 1).padStart(pad, '0')}`;
};

const exists = async (conn, kind, id) => {
  const [rows] = await conn.query(`SELECT id FROM ${KINDS[kind].table} WHERE id = ?`, [String(id)]);
  return rows.length > 0;
};

const insert = async (conn, kind, { name, code = null, divisionId = null, sectionId = null }) => {
  const id = await nextId(conn, kind);
  if (kind === 'division') await conn.execute('INSERT INTO divisions (id, name, code) VALUES (?, ?, ?)', [id, name, code]);
  if (kind === 'section') await conn.execute('INSERT INTO departments (id, name, code, division_id) VALUES (?, ?, ?, ?)', [id, name, code, divisionId]);
  if (kind === 'team') await conn.execute('INSERT INTO teams (id, name, section_id) VALUES (?, ?, ?)', [id, name, sectionId]);
  return id;
};

// fields = { name?, code?, divisionId?, sectionId? } ที่ route ตรวจแล้ว — แปลงเป็นคอลัมน์ที่อนุญาตเท่านั้น
const COLUMNS = { name: 'name', code: 'code', divisionId: 'division_id', sectionId: 'section_id' };
const update = async (conn, kind, id, fields) => {
  const keys = Object.keys(fields).filter((key) => COLUMNS[key]);
  if (!keys.length) return;
  await conn.execute(
    `UPDATE ${KINDS[kind].table} SET ${keys.map((key) => `${COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
    [...keys.map((key) => fields[key]), String(id)]
  );
};

// ของที่ยังอ้างถึง (ลบไม่ได้ถ้ามี) → [{ label, n }] เฉพาะที่ n > 0
// ไม่นับ: project_sections / management_scopes (FK cascade — แค่หลุดออกจากรายการ) · สมาชิกทีม (ลบทีม = ลบสมาชิกภาพ)
const usage = async (conn, kind, id) => {
  const checks = {
    division: [['Section ข้างใต้', 'SELECT COUNT(*) AS n FROM departments WHERE division_id = ?']],
    section: [
      ['ทีม', 'SELECT COUNT(*) AS n FROM teams WHERE section_id = ?'],
      ['ผู้ใช้ที่สังกัด', `SELECT COUNT(DISTINCT userid) AS n FROM (
         SELECT userid FROM users WHERE department_id = ? UNION SELECT userid FROM user_sections WHERE department_id = ?) x`],
      ['โปรเจกต์', 'SELECT COUNT(*) AS n FROM projects WHERE department_id = ?'],
    ],
    team: [],
  }[kind];
  const found = [];
  for (const [label, sql] of checks) {
    const params = (sql.match(/\?/g) || []).map(() => String(id));
    const [rows] = await conn.query(sql, params);
    const n = Number(rows[0].n);
    if (n > 0) found.push({ label, n });
  }
  return found;
};

const remove = async (conn, kind, id) => {
  if (kind === 'team') await conn.execute('DELETE FROM team_members WHERE team_id = ?', [String(id)]);
  await conn.execute(`DELETE FROM ${KINDS[kind].table} WHERE id = ?`, [String(id)]);
};

module.exports = { KINDS, exists, insert, update, usage, remove };
