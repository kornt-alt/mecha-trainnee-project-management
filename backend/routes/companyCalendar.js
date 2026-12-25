// backend/routes/companyCalendar.js — proxy ปฏิทินบริษัทของ Minebea (browser ยิงตรงไม่ได้เพราะ CORS)
//
// GET /company-calendar?start=&end= (ISO) → array ดิบจากต้นทาง · login ทุกคน · อ่านอย่างเดียว
// ต้นทางล่ม / ช้าเกิน 8 วินาที / ตอบไม่ใช่ JSON = 502 (หน้าเว็บขึ้นข้อความแล้วใช้ปฏิทินส่วนอื่นต่อได้)
// ⚠️ เครื่อง server ต้องออกไปถึง dmail2.minebea.co.th ได้
'use strict';

const express = require('express');
const { requireLogin } = require('../middleware/auth');
const { AppError, wrap } = require('../middleware/errorHandler');

const router = express.Router();
const SOURCE = 'https://dmail2.minebea.co.th/Employee_Service/Calendar/json/Cal_Normal.json';
const TIMEOUT_MS = 8000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})?)?$/;

router.get('/', requireLogin, wrap(async (req, res) => {
  const url = new URL(SOURCE);
  url.searchParams.set('v', '10');
  for (const key of ['start', 'end']) {
    const value = req.query[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || !ISO_DATE.test(value)) throw new AppError('ช่วงวันที่ไม่ถูกต้อง', 400);
    url.searchParams.set(key, value);
  }
  let data;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
    if (!Array.isArray(data)) throw new Error('ไม่ใช่ array');
  } catch (err) {
    console.warn(`[company-calendar] โหลดไม่สำเร็จ: ${err.message}`);
    throw new AppError('ไม่สามารถโหลดปฏิทินบริษัทได้', 502);
  }
  res.json(data);
}));

module.exports = router;
