// backend/db/companyHolidays.js — SQL ของวันหยุดบริษัท (ตาราง company_holidays) ที่เดียว
'use strict';

const { query } = require('./pool');

const COLUMNS = "id, title, DATE_FORMAT(date, '%Y-%m-%d') AS date, description, color, created_by, created_at, updated_at";

const list = async () => {
  const [rows] = await query(`SELECT ${COLUMNS} FROM company_holidays ORDER BY date, id`);
  return rows;
};

const find = async (id) => {
  const [rows] = await query(`SELECT ${COLUMNS} FROM company_holidays WHERE id = ?`, [id]);
  return rows[0] || null;
};

const create = async ({ title, date, description, color, createdBy }) => {
  const [result] = await query(
    'INSERT INTO company_holidays (title, date, description, color, created_by) VALUES (?, ?, ?, ?, ?)',
    [title, date, description || null, color || null, createdBy],
  );
  return find(result.insertId);
};

const update = async (id, { title, date, description, color }) => {
  await query(
    'UPDATE company_holidays SET title = ?, date = ?, description = ?, color = ?, updated_at = NOW() WHERE id = ?',
    [title, date, description || null, color || null, id],
  );
  return find(id);
};

const remove = (id) => query('DELETE FROM company_holidays WHERE id = ?', [id]);

module.exports = { list, find, create, update, remove };
