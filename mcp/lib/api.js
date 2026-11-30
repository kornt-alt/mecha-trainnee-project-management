// mcp/lib/api.js — เรียก API ของระบบด้วย token ส่วนตัว (fetch ของ Node 18+ ไม่มี dependency)
//
// error ของ API ตอบเป็น { error: "ข้อความไทย" } เสมอ (backend/middleware/errorHandler.js) — โยนต่อเป็น Error ข้อความเดียวกัน
'use strict';

const createApi = ({ base, token }) => {
  const root = String(base || '').replace(/\/+$/, '');
  const get = async (path) => {
    if (!root || !token) throw new Error('ตั้งค่า PM_API_BASE และ PM_TOKEN ก่อน (ดู mcp/README.md)');
    let res;
    try {
      res = await fetch(root + path, { headers: { Authorization: `Bearer ${token}` } });
    } catch (err) {
      throw new Error(`ติดต่อ server ไม่ได้ (${root}): ${err.message}`);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  };
  return { get };
};

module.exports = { createApi };
