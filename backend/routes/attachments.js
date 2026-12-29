// backend/routes/attachments.js — อัปโหลด / ดาวน์โหลดไฟล์แนบของงาน (โหมด api ของหน้าเว็บ)
//
// mount ที่ `${API}/attachments` · login ทุกเส้น
// POST /attachments?name=<ชื่อไฟล์>  body = ตัวไฟล์ดิบ, header Content-Type = ชนิดไฟล์ → 201 { id, name, type, size }
//   ⚠️ ใช้ express.raw (มีใน express อยู่แล้ว) แทน multer — ไม่เพิ่ม dependency · ทีละไฟล์ ≤ 10MB
// GET /attachments/:id[?inline=1]  ดาวน์โหลด (inline = เปิดดูในเบราว์เซอร์)
//   สิทธิ์: ผูกกับงานแล้ว = เห็นโปรเจกต์ของงานนั้น · ยังไม่ผูก = คนอัปโหลดเท่านั้น · อื่น ๆ = 404 (ไม่บอกว่ามีไฟล์)
// ผูกไฟล์กับงาน: services/taskFlow.js / routes/projects.js ตอนบันทึกงานที่มี attachments[].fileId (db/attachments.linkToTask)
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const env = require('../config/env');
const attachments = require('../db/attachments');
const projects = require('../db/projects');
const { requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();

const MAX_SIZE = 10 * 1024 * 1024; // ต้องตรงกับ MAX_FILE_SIZE ใน frontend/src/utils/attachmentService.js
// ต้องตรงกับ ALLOWED_TYPES ใน frontend/src/utils/attachmentService.js
const ALLOWED_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
]);
const NOT_FOUND = 'ไม่พบไฟล์';

const hasMagicBytes = (mime, body) => {
  if (mime === 'image/jpeg') return body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
  if (mime === 'image/png') return body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/gif') return ['GIF87a', 'GIF89a'].includes(body.subarray(0, 6).toString('ascii'));
  if (mime === 'image/webp') return body.subarray(0, 4).toString('ascii') === 'RIFF' && body.subarray(8, 12).toString('ascii') === 'WEBP';
  if (mime === 'application/pdf') return body.subarray(0, 5).toString('ascii') === '%PDF-';
  return true;
};

// รับทุกชนิด (ตรวจเองข้างล่าง) — limit เกิน = 413 จาก express (errorHandler แปลงเป็นข้อความ)
const rawBody = express.raw({ type: () => true, limit: MAX_SIZE });

router.post('/', requireLogin, rawBody, wrap(async (req, res) => {
  const name = path.basename(String(req.query.name ?? '').trim()).slice(0, 255);
  const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const body = Buffer.isBuffer(req.body) ? req.body : null;
  if (!name) throw new AppError('ไม่พบชื่อไฟล์', 400);
  if (!body || !body.length) throw new AppError('ไฟล์ว่างเปล่า', 400);
  if (body.length > MAX_SIZE) throw new AppError('ไฟล์ใหญ่เกินไป (สูงสุด 10 MB)', 400);
  if (!ALLOWED_TYPES.has(mime)) throw new AppError(`ชนิดไฟล์ "${mime || '-'}" ไม่รองรับ`, 400);
  if (!hasMagicBytes(mime, body)) throw new AppError('ลายเซ็นไฟล์ไม่ตรงกับชนิดไฟล์', 400);

  const id = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(env.UPLOAD_PATH, { recursive: true });
  // ชื่อบนดิสก์ = id สุ่ม (ไม่ใช้ชื่อที่ผู้ใช้ตั้ง — กัน path traversal / ชื่อซ้ำ)
  await fs.promises.writeFile(path.join(env.UPLOAD_PATH, id), body, { flag: 'wx' });
  try {
    await attachments.insert({ id, name, mime, size: body.length, storedName: id, uploadedBy: req.user.userid });
  } catch (err) {
    await fs.promises.unlink(path.join(env.UPLOAD_PATH, id)).catch(() => {});
    throw err;
  }
  res.status(201).json({ id, name, type: mime, size: body.length });
}));

router.get('/:id', requireLogin, wrap(async (req, res) => {
  if (!/^[0-9a-f]{32}$/.test(req.params.id)) throw new AppError(NOT_FOUND, 404);
  const file = await attachments.findById(req.params.id);
  if (!file) throw new AppError(NOT_FOUND, 404);
  if (file.task_id) {
    if (!(await projects.findVisibleById(req.user, file.project_id))) throw new AppError(NOT_FOUND, 404);
  } else if (file.uploaded_by !== req.user.userid) {
    throw new AppError(NOT_FOUND, 404);
  }
  const fullPath = path.join(env.UPLOAD_PATH, file.stored_name);
  if (!fs.existsSync(fullPath)) throw new AppError('ไฟล์หายจากที่เก็บบน server — แจ้งผู้ดูแลระบบ', 410);

  const isSvg = file.mime === 'image/svg+xml';
  const disposition = !isSvg && req.query.inline === '1' ? 'inline' : 'attachment';
  res.setHeader('Content-Type', isSvg ? 'application/octet-stream' : file.mime);
  res.setHeader('Content-Length', String(file.size));
  // ชื่อไทยต้อง encode ตาม RFC 5987 · ห้ามเดาชนิดจากเนื้อไฟล์ (กัน svg / html รันสคริปต์)
  res.setHeader('Content-Disposition', `${disposition}; filename="file"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(fullPath).pipe(res);
}));

module.exports = router;
