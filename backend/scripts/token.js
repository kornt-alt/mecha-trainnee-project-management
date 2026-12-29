// backend/scripts/token.js — สร้าง / เพิกถอน / ดู token ส่วนตัว (pmt_…) สำหรับ MCP / สคริปต์ภายนอก (อ่านอย่างเดียว)
//
// ใช้:  npm run token:create -- <userid> "<ชื่อ token>"   → พิมพ์ token ครั้งเดียว (DB เก็บแค่ hash — หายแล้วต้องสร้างใหม่)
//       npm run token:revoke -- <id>
//       npm run token:list
// token เห็นข้อมูลเท่ากับเจ้าของ (กฎ visibility เดิม) แต่เขียนอะไรไม่ได้ — middleware/auth.js ตอบ 403
'use strict';

const apiTokens = require('../db/apiTokens');
const users = require('../db/users');
const { pool } = require('../db/pool');

const [, , command, ...args] = process.argv;

const main = async () => {
  if (command === 'create') {
    const [userid, name] = args;
    if (!userid || !name) throw new Error('ใช้: npm run token:create -- <userid> "<ชื่อ token>"');
    const user = await users.findById(userid);
    if (!user || !Number(user.is_active)) throw new Error(`ไม่พบผู้ใช้ ${userid} หรือบัญชีถูกปิด`);
    const token = await apiTokens.create(userid, name);
    console.log(`[token] สร้างแล้วให้ ${userid} (${name}) — เก็บไว้ให้ดี จะแสดงครั้งเดียว:\n${token}`);
  } else if (command === 'revoke') {
    if (!args[0]) throw new Error('ใช้: npm run token:revoke -- <id>');
    console.log((await apiTokens.revoke(args[0])) ? '[token] เพิกถอนแล้ว' : '[token] ไม่พบ หรือเพิกถอนไปแล้ว');
  } else if (command === 'list') {
    for (const t of await apiTokens.list()) {
      console.log(`${t.id}\t${t.userid}\t${t.name}\t${t.revoked_at ? 'เพิกถอนแล้ว' : 'ใช้งาน'}\tใช้ล่าสุด ${t.last_used_at || '-'}`);
    }
  } else {
    throw new Error('คำสั่ง: create | revoke | list');
  }
};

main().catch((err) => { console.error(`[token] ${err.message}`); process.exitCode = 1; }).finally(() => pool.end());
