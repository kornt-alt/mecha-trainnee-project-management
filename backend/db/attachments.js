// backend/db/attachments.js — SQL ของตาราง attachments (ไฟล์แนบของงาน) · ตัวไฟล์อยู่ที่ env.UPLOAD_PATH
'use strict';

const { query } = require('./pool');

const insert = async ({ id, name, mime, size, storedName, uploadedBy }) => {
  await query(
    'INSERT INTO attachments (id, name, mime, size, stored_name, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())',
    [id, name, mime, size, storedName, uploadedBy]
  );
};

// พร้อม project_id ของงานที่ผูก (NULL = ยังไม่ผูก) — ใช้ตรวจสิทธิ์ตอนดาวน์โหลด
const findById = async (id) => {
  const [rows] = await query(
    `SELECT a.id, a.task_id, a.name, a.mime, a.size, a.stored_name, a.uploaded_by, t.project_id
     FROM attachments a LEFT JOIN tasks t ON t.id = a.task_id WHERE a.id = ?`,
    [String(id)]
  );
  return rows[0] ?? null;
};

// ผูกไฟล์กับงานตอนบันทึกงาน (เรียกใน transaction) — ผูกได้เฉพาะไฟล์ที่ยังไม่ผูก และคนบันทึกเป็นคนอัปโหลดเอง
// (กันเอา id ไฟล์ของคนอื่นมาใส่ในงานตัวเองเพื่อแอบโหลด) · attachments = metadata ในงาน [{ fileId, … }]
const linkToTask = async (conn, taskId, uploadedBy, attachments) => {
  const ids = [...new Set((Array.isArray(attachments) ? attachments : []).map((a) => a && a.fileId).filter((v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)))];
  if (!ids.length) return;
  await conn.query(
    'UPDATE attachments SET task_id = ? WHERE id IN (?) AND task_id IS NULL AND uploaded_by = ?',
    [Number(taskId), ids, String(uploadedBy)]
  );
};

module.exports = { insert, findById, linkToTask };
