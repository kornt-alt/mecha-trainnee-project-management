// backend/db/boards.js — SQL ของตาราง boards (บอร์ด Post-it) · กฎสิทธิ์อยู่ที่ routes/boards.js
'use strict';

const { query } = require('./pool');
const { parseJson, toJson } = require('../utils/json');

const HEAD = `id, title, visibility, project_id, owner_id, collaborators, version,
  DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at, DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%s') AS updated_at`;

// หัวบอร์ดสำหรับหน้ารวม (ไม่มี data — รูป / Post-it ทั้งก้อนหนัก) · เห็น = public หรือเป็นเจ้าของ หรืออยู่ใน collaborators
// collaborators เก็บเป็น JSON array — กรองคนใน JS (บอร์ดมีไม่มาก ไม่คุ้มพึ่ง JSON function ของ MariaDB 10.3)
const listHeads = async () => {
  const [rows] = await query(`SELECT ${HEAD} FROM boards ORDER BY updated_at DESC`);
  return rows;
};

const findById = async (id, conn = null) => {
  const [rows] = await (conn || { query }).query(`SELECT ${HEAD}, data FROM boards WHERE id = ?`, [String(id)]);
  return rows[0] ?? null;
};

const insert = async (b) => {
  await query(
    `INSERT INTO boards (id, title, visibility, project_id, owner_id, collaborators, data, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, NOW(), NOW())`,
    [b.id, b.title, b.visibility, b.projectId, b.ownerId, toJson(b.collaborators), JSON.stringify(b.data)]
  );
};

// เขียนเมื่อ version ตรงเท่านั้น (optimistic lock) → คืนจำนวนแถวที่แก้ (0 = มีคนแก้ก่อน)
const update = async (id, version, b) => {
  const [result] = await query(
    `UPDATE boards SET title = ?, visibility = ?, project_id = ?, collaborators = ?, data = ?, version = version + 1, updated_at = NOW()
     WHERE id = ? AND version = ?`,
    [b.title, b.visibility, b.projectId, toJson(b.collaborators), JSON.stringify(b.data), String(id), Number(version)]
  );
  return result.affectedRows;
};

const remove = async (id) => { await query('DELETE FROM boards WHERE id = ?', [String(id)]); };

const parseRow = (row) => ({ ...row, collaborators: parseJson(row.collaborators, []), data: row.data === undefined ? undefined : parseJson(row.data, {}) });

module.exports = { listHeads, findById, insert, update, remove, parseRow };
