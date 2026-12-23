// backend/db/companyHolidays.js — SQL access for shared company holidays.
'use strict';
const { query } = require('./pool');
let colorColumn;
const hasColorColumn = async () => { if (colorColumn === undefined) { const [rows] = await query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'company_holidays' AND COLUMN_NAME = 'color'"); colorColumn = Number(rows[0].n) > 0; } return colorColumn; };
const selectColumns = async () => `id, title, DATE_FORMAT(date, '%Y-%m-%d') AS date, description${(await hasColorColumn()) ? ', color' : ', NULL AS color'}, created_by, created_at, updated_at`;

const list = async () => {
  const [rows] = await query(`SELECT ${await selectColumns()} FROM company_holidays ORDER BY date, id`);
  return rows;
};
const create = async ({ title, date, description, color, createdBy }) => {
  const withColor = await hasColorColumn();
  const sql = withColor ? 'INSERT INTO company_holidays (title, date, description, color, created_by) VALUES (?, ?, ?, ?, ?)' : 'INSERT INTO company_holidays (title, date, description, created_by) VALUES (?, ?, ?, ?)';
  const params = withColor ? [title, date, description || null, color || null, createdBy] : [title, date, description || null, createdBy];
  const [result] = await query(sql, params);
  const [rows] = await query(`SELECT ${await selectColumns()} FROM company_holidays WHERE id = ?`, [result.insertId]);
  return rows[0];
};
const update = async (id, { title, date, description, color }) => {
  const withColor = await hasColorColumn();
  const sql = withColor ? 'UPDATE company_holidays SET title = ?, date = ?, description = ?, color = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?' : 'UPDATE company_holidays SET title = ?, date = ?, description = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?';
  const params = withColor ? [title, date, description || null, color || null, id] : [title, date, description || null, id];
  await query(sql, params);
  const [rows] = await query(`SELECT ${await selectColumns()} FROM company_holidays WHERE id = ?`, [id]);
  return rows[0];
};
const remove = async (id) => query('DELETE FROM company_holidays WHERE id = ?', [id]);
const find = async (id) => { const [rows] = await query('SELECT id FROM company_holidays WHERE id = ?', [id]); return rows[0]; };
module.exports = { list, create, update, remove, find };
